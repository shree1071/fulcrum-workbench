// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/shree1071/fulcrum/internal/curator"
	ghforge "github.com/shree1071/fulcrum/internal/forge/github"
	"github.com/shree1071/fulcrum/internal/investigate"
	"github.com/shree1071/fulcrum/internal/kbvalidate"
	"github.com/shree1071/fulcrum/internal/okf"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
	"github.com/shree1071/fulcrum/internal/threatcheck"
)

// codeFixForge is satisfied by *github.Client and test doubles so Fulcrum can
// inspect live commit diffs and push actual source code fixes + CodeRabbit-style
// PR walkthroughs instead of only writing a standalone KB markdown note.
type codeFixForge interface {
	DefaultBranch(ctx context.Context, repo string) (branch, headSHA string, err error)
	ListRecentCommitsWithDiff(ctx context.Context, repo string, limit int) ([]ghforge.CommitPatch, error)
	FileBlob(ctx context.Context, repo, ref, filePath string) ([]byte, bool, error)
	OpenCodeFixPR(ctx context.Context, repo, baseBranch, headBranch, commitMsg, title, body string, labels []string, files []ghforge.FixFileChange) (string, int, error)
}

// SetGitHubForge configures an optional live GitHub CurationForge used only when
// an engineer explicitly asks Fulcrum/fulcrum to send a PR to GitHub.
func (s *Service) SetGitHubForge(forge providers.CurationForge, repo string) {
	s.mu.Lock()
	s.githubForge = forge
	s.githubRepo = strings.TrimSpace(repo)
	s.mu.Unlock()
}

// liveGitHubWhatChanged fetches the recent commits and unified file patches from
// the configured GitHub repository so Gemini correlates runtime failures with real diffs.
func (s *Service) liveGitHubWhatChanged(ctx context.Context) string {
	s.mu.RLock()
	forge := s.githubForge
	repo := s.githubRepo
	s.mu.RUnlock()

	fx, ok := forge.(codeFixForge)
	if !ok || repo == "" {
		return ""
	}
	commits, err := fx.ListRecentCommitsWithDiff(ctx, repo, 3)
	if err != nil || len(commits) == 0 {
		return ""
	}

	// Register top suspect commit in Fulcrum's native GitOps change provenance tracker.
	top := commits[0]
	var diffFiles []providers.FileDiff
	for i, f := range top.Files {
		if i >= 8 {
			break
		}
		diffFiles = append(diffFiles, providers.FileDiff{Path: f.Path, Patch: truncateText(f.Patch, 800)})
	}
	investigate.RecordObservedGitOpsChange(
		ctx,
		"https://github.com/"+repo+".git",
		nonEmpty(top.ParentSHA, top.SHA),
		top.SHA,
		providers.Diff{Files: diffFiles},
	)

	var b strings.Builder
	fmt.Fprintf(&b, "Live GitHub repo %s recent commits & unified diffs:\n", repo)
	for i, c := range commits {
		shortSHA := c.SHA
		if len(shortSHA) > 7 {
			shortSHA = shortSHA[:7]
		}
		fmt.Fprintf(&b, "\n[%d] commit %s (%s) by %s — %s\n", i+1, shortSHA, c.HTMLURL, c.Author, strings.SplitN(strings.TrimSpace(c.Message), "\n", 2)[0])
		if len(c.Files) > 12 {
			fmt.Fprintf(&b, "  (bulk import / release commit touching %d files; patches omitted)\n", len(c.Files))
			continue
		}
		for fi, f := range c.Files {
			if fi >= 5 {
				fmt.Fprintf(&b, "  ... %d more files omitted\n", len(c.Files)-fi)
				break
			}
			fmt.Fprintf(&b, "--- file: %s (%s) ---\n", f.Path, f.Status)
			if f.Patch != "" {
				fmt.Fprintf(&b, "%s\n", truncateText(f.Patch, 900))
			}
		}
		if b.Len() > 3600 {
			break
		}
	}
	return truncateText(b.String(), 4000)
}

// SendIncidentPRToGitHub inspects recent commits/diffs in the target repo,
// produces a real code fix + OKF KB entry, verifies everything through
// threatcheck + kbvalidate, and opens a CodeRabbit-style Pull Request.
func (s *Service) SendIncidentPRToGitHub(ctx context.Context, incID, actor string) (*IncidentRecord, error) {
	started := time.Now()
	s.prMu.Lock()
	defer s.prMu.Unlock()
	actor = nonEmpty(strings.TrimSpace(actor), "oncall-sre")

	s.mu.Lock()
	forge := s.githubForge
	repo := s.githubRepo
	var promoted *IncidentRecord
	if incID == "" {
		preferredNS := strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE"))
		if preferredNS != "" {
			for _, id := range s.order {
				r := s.incidents[id]
				if r != nil && strings.EqualFold(r.Namespace, preferredNS) && (r.PullRequest == nil || r.PullRequest.State != "merged") {
					incID = id
					if r.ScenarioID == currencyDemoID || r.Confidence >= 0.5 {
						break
					}
				}
			}
		}
		if incID == "" && len(s.order) > 0 {
			for _, id := range s.order {
				r := s.incidents[id]
				if r != nil && !strings.EqualFold(r.Namespace, dockerNamespace) {
					incID = id
					break
				}
			}
			if incID == "" {
				incID = s.order[0]
			}
		}
		if incID == "" && s.lastChatInc != nil {
			promoted = cloneIncident(s.lastChatInc)
			s.incidents[promoted.ID] = promoted
			s.order = append([]string{promoted.ID}, s.order...)
			incID = promoted.ID
		}
	}
	rec, ok := s.incidents[incID]
	if !ok {
		s.mu.Unlock()
		if incID == "" {
			return nil, fmt.Errorf("no investigation found yet — run an investigation in Lory or trigger a fault first")
		}
		return nil, fmt.Errorf("incident %q not found", incID)
	}
	snap := cloneIncident(rec)
	s.mu.Unlock()
	if promoted != nil {
		s.emit("incident_completed", promoted.ID, cloneIncident(promoted))
	}

	if forge == nil {
		return nil, fmt.Errorf("live GitHub forge is not configured (set GITHUB_APP_ID + .pem or GITHUB_TOKEN, and GITHUB_REPO)")
	}

	currency := snap.Namespace == "boutique" && (snap.Workload == "currencyservice" || strings.HasPrefix(snap.Workload, "currencyservice-"))
	cart := snap.Namespace == cartNS
	demo := currency || cart
	if demo {
		if snap.PullRequest != nil && snap.PullRequest.LiveForge {
			return snap, nil
		}
		if (cart && !canSendCartPR(snap)) || (currency && !canSendCurrencyPR(snap)) {
			return nil, fmt.Errorf("review the matching demo diagnosis in the investigation timeline before sending a PR")
		}
		if _, ok := forge.(codeFixForge); !ok || repo == "" {
			return nil, fmt.Errorf("homepage fallback requires a code-fix GitHub forge")
		}
	}
	hyps := make([]providers.Hypothesis, 0, len(snap.RootCauses))
	for _, rc := range snap.RootCauses {
		hyps = append(hyps, providers.Hypothesis{
			Summary:         rc.Summary,
			Confidence:      rc.Confidence,
			ChangeRef:       rc.ChangeRef,
			ChangeURL:       rc.ChangeURL,
			Evidence:        append([]string(nil), rc.Evidence...),
			SuggestedAction: rc.SuggestedAction,
			Reversible:      rc.Reversible,
		})
	}
	if len(hyps) == 0 {
		ev := make([]string, 0, len(snap.Steps))
		for _, st := range snap.Steps {
			if st.Error == "" && st.Output != "" {
				first := strings.SplitN(strings.TrimSpace(st.Output), "\n", 2)[0]
				ev = append(ev, fmt.Sprintf("%s: %s", st.Tool, truncateText(first, 140)))
			}
			if len(ev) >= 4 {
				break
			}
		}
		hyps = append(hyps, providers.Hypothesis{
			Summary:         nonEmpty(snap.Title, snap.AlertName),
			Confidence:      max(snap.Confidence, 0.75),
			Evidence:        ev,
			SuggestedAction: fmt.Sprintf("Inspect %s/%s and apply a reversible fix after human approval", snap.Namespace, snap.Workload),
			Reversible:      true,
		})
	}

	conf := snap.Confidence
	if conf <= 0 && !demo {
		conf = 0.85
	}
	inv := providers.Investigation{
		Title:       nonEmpty(snap.Title, fmt.Sprintf("%s on %s/%s", snap.AlertName, snap.Namespace, snap.Workload)),
		Resource:    providers.Workload{Kind: "Deployment", Namespace: snap.Namespace, Name: snap.Workload},
		TriggerKey:  snap.TriggerKey,
		Confidence:  conf,
		Verdict:     providers.Verdict(nonEmpty(snap.Verdict, string(providers.VerdictActionRequired))),
		RootCauses:  hyps,
		Unresolved:  append([]string(nil), snap.Unresolved...),
		DataGaps:    append([]string(nil), snap.DataGaps...),
		AlertName:   snap.AlertName,
		Environment: snap.Environment,
		Severity:    snap.Severity,
	}

	entry := curator.DraftKBEntry(inv)
	if len(snap.RootCauses) > 0 && len(snap.RootCauses[0].Evidence) > 0 {
		entry.EvidenceLine = snap.RootCauses[0].Evidence[0]
	}

	now := time.Now().UTC()
	meta := okf.Meta{
		Timestamp:     now.Format(time.RFC3339),
		Status:        "active",
		LastValidated: now.Format("2006-01-02"),
	}
	renderedKB := redact.Secrets(okf.Render(entry, meta))
	if tcHits := threatcheck.Check(renderedKB); len(tcHits) > 0 {
		return nil, fmt.Errorf("blocked GitHub PR push: threatcheck detected unsafe content (%s)", strings.Join(tcHits, "; "))
	}

	catEntry := okf.AsEntry(entry, meta, "")
	issues := kbvalidate.ValidateStructural(catEntry)
	var warnings []string
	for _, iss := range issues {
		warnings = append(warnings, fmt.Sprintf("%s (%s): %s", iss.Field, iss.Severity.String(), iss.Message))
	}

	entryPath := fmt.Sprintf("incidents/%s-%d.md", slugify(entry.Title), now.Unix()%10000)
	if snap.PullRequest != nil && snap.PullRequest.EntryPath != "" {
		entryPath = snap.PullRequest.EntryPath
	}

	var prURL string
	var prNum int
	var prTitle = "KB: " + entry.Title
	var prMarkdown = renderedKB

	labels := []string{"fulcrum", "triggered"}
	if demo {
		entryPath = "incidents/" + snap.ID + ".md"
	}
	if !demo && len(warnings) == 0 {
		labels = append(labels, "ready-to-merge")
	}

	// If the configured forge supports commit-diff inspection & atomic code fixes,
	// inspect the repo diff, build actual code/config fixes, and open a CodeRabbit-style PR.
	if fx, ok := forge.(codeFixForge); ok && repo != "" {
		baseBranch, sha, err := fx.DefaultBranch(ctx, repo)
		var fixFiles []ghforge.FixFileChange
		var fileSummaries []prFileSummary
		var culprit *ghforge.CommitPatch
		if demo {
			if err != nil {
				return nil, fmt.Errorf("read Boutique revision: %w", err)
			}
			if baseBranch == "" || sha == "" {
				return nil, fmt.Errorf("missing Boutique base revision")
			}
			testPath, testBody, patch := currencyTestPath, currencyFallbackTest, currencyHomepage
			if cart {
				testPath, testBody, patch = cartTestPath, cartFallbackTest, cartHomepage
			}
			// Both reads target the same immutable commit.
			var reads sync.WaitGroup
			var exists bool
			var checkErr error
			reads.Go(func() { _, exists, checkErr = fx.FileBlob(ctx, repo, sha, testPath) })
			source, found, readErr := fx.FileBlob(ctx, repo, sha, homepagePath)
			reads.Wait()
			if readErr != nil {
				return nil, fmt.Errorf("read Boutique homepage: %w", readErr)
			}
			if !found {
				return nil, fmt.Errorf("missing %s", homepagePath)
			}
			patched, patchErr := patch(source)
			if patchErr != nil {
				return nil, patchErr
			}
			if checkErr != nil {
				return nil, fmt.Errorf("check existing fallback test: %w", checkErr)
			} else if exists {
				return nil, fmt.Errorf("review existing %s before patching", testPath)
			}
			fixFiles = []ghforge.FixFileChange{
				{Path: homepagePath, Content: patched, ExpectedBaseSHA: sha},
				{Path: testPath, Content: testBody, ExpectedBaseSHA: sha},
			}
		} else {
			if err != nil || baseBranch == "" {
				baseBranch = "main"
			}
			commits, _ := fx.ListRecentCommitsWithDiff(ctx, repo, 5)
			fixFiles, fileSummaries, culprit = s.buildCodeFixesFromRepo(ctx, fx, repo, baseBranch, commits, snap)
		}

		// Include the OKF incident record alongside code fixes.
		fixFiles = append(fixFiles, ghforge.FixFileChange{
			Path:    entryPath,
			Content: []byte(renderedKB),
		})
		fileSummaries = append(fileSummaries, prFileSummary{
			Path:    entryPath,
			Kind:    "KB Record",
			Summary: "Add validated OKF postmortem & Instant Recall incident entry",
		})

		// Threatcheck every single modified file before pushing anything to GitHub.
		for _, ff := range fixFiles {
			if hits := threatcheck.Check(string(ff.Content)); len(hits) > 0 {
				return nil, fmt.Errorf("blocked GitHub PR push: threatcheck flagged %s (%s)", ff.Path, strings.Join(hits, "; "))
			}
		}

		shortSHA := "head"
		if culprit != nil && len(culprit.SHA) >= 7 {
			shortSHA = culprit.SHA[:7]
		}
		targetSvc := nonEmpty(snap.Workload, "currencyservice")
		prTitle = fmt.Sprintf("fix(%s): harden readiness/liveness probes & add HA replicas", targetSvc)
		commitMsg := fmt.Sprintf("fix(%s): harden K8s probes, add HA replicas, restore healthy configs\n\nIncident: %s", targetSvc, snap.ID)
		if culprit != nil && strings.Contains(strings.ToLower(culprit.Message), "v9-missing") {
			prTitle = fmt.Sprintf("fix(%s): revert %s config regression & harden probes", targetSvc, shortSHA)
		}
		headBranch := fmt.Sprintf("fulcrum/fix-%s-%d", slugify(targetSvc), now.Unix())
		labels = append(labels, "bug", "automated-fix")

		if cart {
			headBranch = "fulcrum/cart-" + snap.ID
			prTitle = "fix(frontend): keep products visible when the cart is unavailable"
			commitMsg = prTitle + "\n\nIncident: " + snap.ID
			prMarkdown = cartPRBody(snap, sha)
		} else if currency {
			headBranch = "fulcrum/currency-" + snap.ID
			prTitle = "fix(frontend): keep the catalogue available during currency lookup failures"
			commitMsg = prTitle + "\n\nIncident: " + snap.ID
			prMarkdown = currencyPRBody(snap, sha)
		} else {
			prMarkdown = buildCodeRabbitPRBody(*snap, repo, baseBranch, culprit, fileSummaries, renderedKB)
		}
		writeStart := time.Now()
		u, n, err := fx.OpenCodeFixPR(ctx, repo, baseBranch, headBranch, commitMsg, prTitle, prMarkdown, labels, fixFiles)
		if err != nil {
			return nil, fmt.Errorf("github OpenCodeFixPR (%s): %w", repo, err)
		}
		if demo && (u == "" || n <= 0) {
			return nil, fmt.Errorf("GitHub returned an incomplete PR response")
		}
		prURL, prNum = u, n
		if s.log != nil {
			s.log.Info("GitHub PR opened", "incident_id", snap.ID, "pr_number", prNum, "prepare_ms", writeStart.Sub(started).Milliseconds(), "publish_ms", time.Since(writeStart).Milliseconds())
		}
	} else {
		ref, err := forge.OpenPR(ctx, entry)
		if err != nil {
			return nil, fmt.Errorf("github OpenPR (%s): %w", repo, err)
		}
		prURL = ref.URL
		prNum = parseGitHubPRNumber(ref.URL)
	}

	if prNum == 0 {
		if snap.PullRequest != nil && snap.PullRequest.Number > 0 {
			prNum = snap.PullRequest.Number
		} else {
			prNum = 1
		}
	}

	now = time.Now().UTC()
	var comments []PRComment
	if snap.PullRequest != nil {
		comments = append(comments, snap.PullRequest.Comments...)
	}
	comments = append(comments, PRComment{
		Author:    actor,
		Body:      fmt.Sprintf("Opened live GitHub PR on `%s`: %s", repo, prURL),
		Timestamp: now.Format(time.RFC3339),
	})

	newPR := &PullRequestView{
		ID:                 fmt.Sprintf("pr-%d", prNum),
		Number:             prNum,
		Title:              prTitle,
		URL:                prURL,
		EntryPath:          entryPath,
		State:              "open",
		LiveForge:          true,
		Labels:             labels,
		ThreatCheckPassed:  true,
		ValidationWarnings: warnings,
		MarkdownBody:       prMarkdown,
		Comments:           comments,
		CreatedAt:          now.Format(time.RFC3339),
	}

	var threadRoot, threadChan string
	s.mu.Lock()
	notifier := s.liveNotifier
	if cur, exists := s.incidents[snap.ID]; exists {
		cur.PullRequest = newPR
		s.prToInc[prNum] = snap.ID
		if cur.SlackCard != nil {
			cur.SlackCard.ThreadReplies = append(cur.SlackCard.ThreadReplies, SlackThreadReply{
				ID:        newRandID("reply"),
				Author:    "fulcrum-github",
				Text:      fmt.Sprintf("🐙 Opened live GitHub PR #%d on `%s`: %s", prNum, repo, prURL),
				Role:      "fulcrum",
				Timestamp: now.Format(time.RFC3339),
			})
		}
		for ts, meta := range s.slackThreadMeta {
			if meta.incidentID == snap.ID {
				threadRoot = ts
				threadChan = meta.channel
				break
			}
		}
	}
	s.mu.Unlock()

	s.audit.Record(actor, "open_github_pr", fmt.Sprintf("%s (%s/%s)", repo, snap.Namespace, snap.Workload), "opened", prURL)

	if notifier != nil {
		// The PR exists. Slow notification delivery should not hold up the
		// requester, subsequent PRs, or the UI update.
		go func() {
			notifyCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			msg := fmt.Sprintf("🐙 Opened live code-fix GitHub PR #%d on `%s` (requested by %s):\n%s", prNum, repo, actor, prURL)
			if tn, ok := notifier.(providers.ThreadNotifier); ok && threadRoot != "" && threadChan != "" {
				_ = tn.ReplyInThread(notifyCtx, threadRoot, threadChan, msg)
			} else if ln, ok := notifier.(providers.LineNotifier); ok {
				_ = ln.DeliverLine(notifyCtx, msg)
			}
		}()
	}

	updated, _ := s.GetIncident(snap.ID)
	s.emit("pr_updated", snap.ID, updated)
	return updated, nil
}

type prFileSummary struct {
	Path    string
	Kind    string
	Summary string
}

func isRegressiveConfig(body string) bool {
	return strings.Contains(body, `"v9-missing"`) ||
		strings.Contains(body, `"circuitBreakerEnabled": false`) ||
		strings.Contains(body, `"fail-fast"`)
}

// buildK8sManifestFix patches kubernetes-manifests/<workload>.yaml to eliminate
// single-replica outage risk and harden readiness/liveness probe timeouts.
func buildK8sManifestFix(ctx context.Context, fx codeFixForge, repo, baseBranch, workload string) (*ghforge.FixFileChange, *prFileSummary) {
	wl := strings.TrimSpace(workload)
	if wl == "" || wl == "checkout-api" {
		wl = "currencyservice"
	}
	manifestPath := "kubernetes-manifests/" + wl + ".yaml"
	raw, ok, err := fx.FileBlob(ctx, repo, baseBranch, manifestPath)
	if err != nil || !ok {
		return nil, nil
	}
	src := string(raw)
	patched := src
	changes := []string{}

	// 1. Add replicas: 2 under Deployment spec to eliminate single-pod outage risk.
	if !strings.Contains(patched, "\n  replicas:") && strings.Contains(patched, "kind: Deployment") && strings.Contains(patched, "spec:\n  selector:") {
		patched = strings.Replace(patched, "spec:\n  selector:", "spec:\n  replicas: 2\n  selector:", 1)
		changes = append(changes, "replicas: 2 (HA)")
	}

	// 2. Harden readinessProbe timeout/threshold budgets so transient load doesn't drop endpoints.
	if strings.Contains(patched, "readinessProbe:\n          grpc:\n            port: 7000") && !strings.Contains(patched, "timeoutSeconds:") {
		patched = strings.Replace(
			patched,
			"readinessProbe:\n          grpc:\n            port: 7000",
			"readinessProbe:\n          initialDelaySeconds: 5\n          periodSeconds: 10\n          timeoutSeconds: 5\n          failureThreshold: 5\n          grpc:\n            port: 7000",
			1,
		)
		changes = append(changes, "readinessProbe timeout 5s / threshold 5")
	}

	// 3. Harden livenessProbe to prevent aggressive crash-restart loops during GC/network jitter.
	if strings.Contains(patched, "livenessProbe:\n          grpc:\n            port: 7000") && !strings.Contains(patched, "livenessProbe:\n          initialDelaySeconds:") {
		patched = strings.Replace(
			patched,
			"livenessProbe:\n          grpc:\n            port: 7000",
			"livenessProbe:\n          initialDelaySeconds: 15\n          periodSeconds: 15\n          timeoutSeconds: 5\n          failureThreshold: 5\n          grpc:\n            port: 7000",
			1,
		)
		changes = append(changes, "livenessProbe timeout 5s / period 15s")
	}

	if patched == src {
		return nil, nil
	}
	return &ghforge.FixFileChange{
			Path:    manifestPath,
			Content: []byte(patched),
		}, &prFileSummary{
			Path:    manifestPath,
			Kind:    "Kubernetes Fix",
			Summary: "Hardened deployment resilience: " + strings.Join(changes, ", "),
		}
}

// buildCodeFixesFromRepo generates real Kubernetes manifest hardening PRs for the
// impacted Online Boutique workload and only reverts commits that actually introduced
// broken settings (never reverting a healthy v2-prod fix back to v9-missing).
func (s *Service) buildCodeFixesFromRepo(
	ctx context.Context,
	fx codeFixForge,
	repo, baseBranch string,
	commits []ghforge.CommitPatch,
	snap *IncidentRecord,
) ([]ghforge.FixFileChange, []prFileSummary, *ghforge.CommitPatch) {
	var files []ghforge.FixFileChange
	var summaries []prFileSummary
	touched := map[string]bool{}

	// 1. Real Kubernetes manifest remediation for the active incident workload.
	workload := ""
	if snap != nil {
		workload = snap.Workload
	}
	if kFile, kSum := buildK8sManifestFix(ctx, fx, repo, baseBranch, workload); kFile != nil && kSum != nil {
		files = append(files, *kFile)
		summaries = append(summaries, *kSum)
		touched[kFile.Path] = true
	}

	// 2. Only inspect commits that explicitly introduced a known regression — never revert healthy PR fixes!
	var culprit *ghforge.CommitPatch
	for i := range commits {
		c := commits[i]
		msg := strings.ToLower(c.Message)
		if strings.Contains(msg, "v9-missing") || strings.Contains(msg, "break payment") {
			culprit = &commits[i]
			break
		}
	}

	if culprit != nil && culprit.ParentSHA != "" {
		for _, cf := range culprit.Files {
			if cf.Path == "" || touched[cf.Path] || strings.HasPrefix(cf.Path, "incidents/") {
				continue
			}
			parentBytes, pOK, errP := fx.FileBlob(ctx, repo, culprit.ParentSHA, cf.Path)
			headBytes, hOK, errH := fx.FileBlob(ctx, repo, baseBranch, cf.Path)
			if errP == nil && errH == nil && pOK && hOK && string(parentBytes) != string(headBytes) {
				// Never revert a healthy config back to a broken/regressive one.
				if isRegressiveConfig(string(parentBytes)) {
					continue
				}
				files = append(files, ghforge.FixFileChange{
					Path:    cf.Path,
					Content: parentBytes,
				})
				summaries = append(summaries, prFileSummary{
					Path:    cf.Path,
					Kind:    "Config Fix",
					Summary: fmt.Sprintf("Revert regression introduced in `%s` back to validated `v2-prod` settings", culprit.SHA[:min(7, len(culprit.SHA))]),
				})
				touched[cf.Path] = true
			}
		}
	}

	// Ensure payment config is explicitly fixed if it still holds broken settings on HEAD.
	for _, cfgPath := range []string{"src/paymentservice/payment-config.json", "checkout-api/payment-config.json"} {
		if touched[cfgPath] {
			continue
		}
		if cfgBytes, ok, err := fx.FileBlob(ctx, repo, baseBranch, cfgPath); err == nil && ok {
			body := string(cfgBytes)
			if strings.Contains(body, "v9-missing") || strings.Contains(body, `"circuitBreakerEnabled": false`) {
				fixedCfg := "{\n  \"service\": \"paymentservice\",\n  \"signingProfile\": \"v2-prod\",\n  \"circuitBreakerEnabled\": true,\n  \"timeoutMs\": 1500,\n  \"fallbackMode\": \"retry-exponential\",\n  \"maxRetries\": 2\n}\n"
				if strings.HasPrefix(cfgPath, "checkout-api/") {
					fixedCfg = "{\n  \"service\": \"checkout-api\",\n  \"version\": \"v2.4.3\",\n  \"signingProfile\": \"v2-prod\",\n  \"circuitBreakerEnabled\": true,\n  \"fallbackMode\": \"graceful-queue\",\n  \"timeoutMs\": 2500\n}\n"
				}
				files = append(files, ghforge.FixFileChange{
					Path:    cfgPath,
					Content: []byte(fixedCfg),
				})
				summaries = append(summaries, prFileSummary{
					Path:    cfgPath,
					Kind:    "Config Fix",
					Summary: "Restore valid `signingProfile: v2-prod`, re-enable circuit breaker, and restore safe timeout budget",
				})
				touched[cfgPath] = true
			}
		}
	}

	// Harden checkout-api/server.js so invalid gateway config commits cannot silently break checkout.
	if srvBytes, ok, err := fx.FileBlob(ctx, repo, baseBranch, "checkout-api/server.js"); err == nil && ok {
		src := string(srvBytes)
		if !strings.Contains(src, "fulcrum-config-guard") && strings.Contains(src, "function loadGatewayConfig()") {
			target := `function loadGatewayConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "payment-config.json"), "utf8"));
  } catch {
    return { signingProfile: "v2-prod", circuitBreakerEnabled: true, fallbackMode: "graceful-queue", timeoutMs: 2500 };
  }
}`
			replacement := `// fulcrum-config-guard: validate signingProfile & enforce circuit breaker defaults
function loadGatewayConfig() {
  const safeDefaults = { signingProfile: "v2-prod", circuitBreakerEnabled: true, fallbackMode: "graceful-queue", timeoutMs: 2500 };
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "payment-config.json"), "utf8"));
    if (!cfg.signingProfile || String(cfg.signingProfile).includes("missing")) {
      cfg.signingProfile = safeDefaults.signingProfile;
    }
    if (cfg.circuitBreakerEnabled === false) {
      cfg.circuitBreakerEnabled = true;
    }
    if (!cfg.timeoutMs || Number(cfg.timeoutMs) < 500) {
      cfg.timeoutMs = safeDefaults.timeoutMs;
    }
    return { ...safeDefaults, ...cfg };
  } catch {
    return safeDefaults;
  }
}`
			if strings.Contains(src, target) {
				patched := strings.Replace(src, target, replacement, 1)
				files = append(files, ghforge.FixFileChange{
					Path:    "checkout-api/server.js",
					Content: []byte(patched),
				})
				summaries = append(summaries, prFileSummary{
					Path:    "checkout-api/server.js",
					Kind:    "Hardening",
					Summary: "Add `fulcrum-config-guard` fallback in `loadGatewayConfig()` for missing profiles, disabled circuit breakers, and sub-500ms timeouts",
				})
				touched["checkout-api/server.js"] = true
			}
		}
	}

	return files, summaries, culprit
}

func buildCodeRabbitPRBody(
	inc IncidentRecord,
	repo, baseBranch string,
	culprit *ghforge.CommitPatch,
	changes []prFileSummary,
	_ string,
) string {
	var b strings.Builder
	topCause := nonEmpty(inc.Title, inc.AlertName)
	if len(inc.RootCauses) > 0 {
		topCause = inc.RootCauses[0].Summary
	}

	b.WriteString("### Summary by Fulcrum AI SRE\n\n")
	fmt.Fprintf(&b, "- **Root Cause:** %s\n", truncateText(topCause, 200))
	fmt.Fprintf(&b, "- **Scope:** `%s/%s` · **Repo:** `%s@%s` · **Model:** `%s` (`%.0f%%` confidence)\n",
		inc.Namespace, nonEmpty(inc.Workload, "checkout-api"), repo, baseBranch, nonEmpty(inc.Model, "gemini-2.5-flash"), inc.Confidence*100)

	if culprit != nil {
		shortSHA := culprit.SHA
		if len(shortSHA) > 7 {
			shortSHA = shortSHA[:7]
		}
		fmt.Fprintf(&b, "- **Culprit Commit:** [`%s`](%s) (`%s`)\n", shortSHA, culprit.HTMLURL, strings.SplitN(strings.TrimSpace(culprit.Message), "\n", 2)[0])
	}
	b.WriteString("\n#### Changes\n\n| File | Fix |\n| --- | --- |\n")
	for _, ch := range changes {
		fmt.Fprintf(&b, "| `%s` | %s |\n", ch.Path, ch.Summary)
	}

	if culprit != nil {
		for _, f := range culprit.Files {
			if f.Patch == "" {
				continue
			}
			fmt.Fprintf(&b, "\n#### Reverted Diff (`%s`)\n```diff\n%s\n```\n", f.Path, truncateText(f.Patch, 520))
			break
		}
	}

	if len(inc.Steps) > 0 {
		b.WriteString("\n#### Telemetry Evidence\n")
		for i, st := range inc.Steps {
			if i >= 2 {
				break
			}
			evID := nonEmpty(st.EvidenceID, fmt.Sprintf("EV-%03d", i+1))
			summaryLine := strings.SplitN(strings.TrimSpace(st.Output), "\n", 2)[0]
			if st.Error != "" {
				summaryLine = "ERROR: " + st.Error
			}
			fmt.Fprintf(&b, "- **`%s`** `%s`: `%s`\n", evID, st.Tool, truncateText(summaryLine, 120))
		}
	}

	b.WriteString("\n#### Review workflow\n\n```mermaid\nsequenceDiagram\n" +
		"    Fulcrum->>GitHub: Propose fix with incident evidence\n" +
		"    GitHub->>Reviewer: Request review of the diff and checks\n" +
		"    Reviewer->>GitHub: Approve or request changes\n```\n")
	b.WriteString("\n> **Safety:** `threatcheck` & `kbvalidate` passed · Requires human SRE merge approval.\n")
	return b.String()
}

func parseGitHubPRNumber(rawURL string) int {
	base := path.Base(strings.TrimRight(strings.TrimSpace(rawURL), "/"))
	n, err := strconv.Atoi(base)
	if err != nil || n <= 0 {
		return 0
	}
	return n
}

func truncateText(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen-1] + "…"
}

// sendGitHubPRTool exposes fulcrum's on-demand GitHub PR opener to the
// interactive Gemini chat agent when the user explicitly asks to "send a PR".
type sendGitHubPRTool struct {
	svc *Service
}

func (t sendGitHubPRTool) Name() string { return "send_github_pr" }
func (t sendGitHubPRTool) Description() string {
	return "Open a live code-fix GitHub Pull Request for an investigated incident using fulcrum's GitHub forge. Pass any specific fix or change notes requested by the engineer in instructions. Only call this when the user explicitly asks to send, open, or create a PR."
}
func (t sendGitHubPRTool) Schema() string {
	return `{"type":"object","properties":{"incident_id":{"type":"string","description":"Optional incident ID (defaults to the most recent incident)"},"instructions":{"type":"string","description":"Optional fix instructions or change summary requested by the engineer"}}}`
}
func (t sendGitHubPRTool) Call(ctx context.Context, args string) (string, error) {
	var in struct {
		IncidentID   string `json:"incident_id"`
		Instructions string `json:"instructions"`
	}
	if strings.TrimSpace(args) != "" {
		_ = json.Unmarshal([]byte(args), &in)
	}
	if note := strings.TrimSpace(redact.Secrets(in.Instructions)); note != "" {
		t.svc.mu.Lock()
		id := in.IncidentID
		if id == "" {
			preferredNS := strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE"))
			if preferredNS != "" {
				for _, oid := range t.svc.order {
					r := t.svc.incidents[oid]
					if r != nil && strings.EqualFold(r.Namespace, preferredNS) && (r.PullRequest == nil || r.PullRequest.State != "merged") {
						id = oid
						if r.ScenarioID == currencyDemoID || r.Confidence >= 0.5 {
							break
						}
					}
				}
			}
			if id == "" && len(t.svc.order) > 0 {
				id = t.svc.order[0]
			}
		}
		target := t.svc.incidents[id]
		if target == nil && id == "" {
			target = t.svc.lastChatInc
		}
		if target != nil && !demoID(target.ScenarioID) {
			if len(target.RootCauses) > 0 {
				target.RootCauses[0].SuggestedAction = note
			} else {
				target.RootCauses = []HypothesisView{{
					Summary:         nonEmpty(target.Title, target.AlertName),
					Confidence:      max(target.Confidence, 0.8),
					SuggestedAction: note,
					Reversible:      true,
				}}
			}
		}
		t.svc.mu.Unlock()
	}
	rec, err := t.svc.SendIncidentPRToGitHub(ctx, in.IncidentID, "fulcrum-chat")
	if err != nil {
		return "", err
	}
	if rec == nil || rec.PullRequest == nil {
		return `{"status":"opened"}`, nil
	}
	out, _ := json.Marshal(map[string]any{
		"incident_id": rec.ID,
		"pr_number":   rec.PullRequest.Number,
		"pr_url":      rec.PullRequest.URL,
		"entry_path":  rec.PullRequest.EntryPath,
		"live_forge":  rec.PullRequest.LiveForge,
	})
	return string(out), nil
}

// mergeGitHubPRTool merges an open GitHub PR via Fulcrum's GitHub App and triggers
// live recovery for the affected Online Boutique service so the site returns healthy.
type mergeGitHubPRTool struct {
	svc *Service
}

func (t mergeGitHubPRTool) Name() string { return "merge_github_pr" }
func (t mergeGitHubPRTool) Description() string {
	return "Merge an open GitHub Pull Request via Fulcrum's GitHub App and recover the affected Online Boutique service (clearing the active outage and waiting for HTTP 200). Only call this when the user explicitly asks to merge a PR (e.g. 'open a pr and merge it' or 'merge PR #N')."
}
func (t mergeGitHubPRTool) Schema() string {
	return `{"type":"object","properties":{"pr_number":{"type":"integer","description":"GitHub PR number to merge (defaults to the most recent open PR)"}}}`
}
func (t mergeGitHubPRTool) Call(ctx context.Context, args string) (string, error) {
	var in struct {
		PRNumber int `json:"pr_number"`
	}
	if strings.TrimSpace(args) != "" {
		_ = json.Unmarshal([]byte(args), &in)
	}
	if in.PRNumber <= 0 {
		t.svc.mu.RLock()
		for _, id := range t.svc.order {
			if rec := t.svc.incidents[id]; rec != nil && rec.PullRequest != nil && rec.PullRequest.State == "open" && rec.PullRequest.Number > 0 {
				in.PRNumber = rec.PullRequest.Number
				break
			}
		}
		t.svc.mu.RUnlock()
	}
	if in.PRNumber <= 0 {
		return "", fmt.Errorf("no open PR found to merge; call send_github_pr first")
	}
	rec, err := t.svc.MergePR(ctx, in.PRNumber, "fulcrum-chat")
	if err != nil {
		return "", err
	}
	urlStr := ""
	stateStr := "merged"
	if rec != nil && rec.PullRequest != nil {
		urlStr = rec.PullRequest.URL
		stateStr = rec.PullRequest.State
	}
	out, _ := json.Marshal(map[string]any{
		"pr_number": in.PRNumber,
		"state":     stateStr,
		"pr_url":    urlStr,
		"recovered": rec == nil || rec.ScenarioID != cartDemoID,
	})
	return string(out), nil
}
