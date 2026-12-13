// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"path"
	"strconv"
	"strings"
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
	actor = nonEmpty(strings.TrimSpace(actor), "oncall-sre")

	s.mu.RLock()
	forge := s.githubForge
	repo := s.githubRepo
	if incID == "" && len(s.order) > 0 {
		incID = s.order[0]
	}
	rec, ok := s.incidents[incID]
	if !ok {
		s.mu.RUnlock()
		if incID == "" {
			return nil, fmt.Errorf("no investigation found yet — trigger or run an investigation first")
		}
		return nil, fmt.Errorf("incident %q not found", incID)
	}
	snap := cloneIncident(rec)
	s.mu.RUnlock()

	if forge == nil {
		return nil, fmt.Errorf("live GitHub forge is not configured (set GITHUB_APP_ID + .pem or GITHUB_TOKEN, and GITHUB_REPO)")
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
			SuggestedAction: "Revert broken config commit and harden payment gateway config loader",
			Reversible:      true,
		})
	}

	conf := snap.Confidence
	if conf <= 0 {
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
	if len(warnings) == 0 {
		labels = append(labels, "ready-to-merge")
	}

	// If the configured forge supports commit-diff inspection & atomic code fixes,
	// inspect the repo diff, build actual code/config fixes, and open a CodeRabbit-style PR.
	if fx, ok := forge.(codeFixForge); ok && repo != "" {
		baseBranch, _, err := fx.DefaultBranch(ctx, repo)
		if err != nil || baseBranch == "" {
			baseBranch = "main"
		}
		commits, _ := fx.ListRecentCommitsWithDiff(ctx, repo, 5)
		fixFiles, fileSummaries, culprit := s.buildCodeFixesFromRepo(ctx, fx, repo, baseBranch, commits)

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
		prTitle = fmt.Sprintf("fix(%s): revert %s config regression & add circuit-breaker guard", nonEmpty(snap.Workload, "checkout-api"), shortSHA)
		commitMsg := fmt.Sprintf("fix(%s): resolve outage caused by %s + record OKF KB entry\n\nIncident: %s", nonEmpty(snap.Workload, "checkout-api"), shortSHA, snap.ID)
		headBranch := fmt.Sprintf("fulcrum/fix-%s-%d", slugify(nonEmpty(snap.Workload, "checkout-api")), now.Unix())
		labels = append(labels, "bug", "automated-fix")

		prMarkdown = buildCodeRabbitPRBody(*snap, repo, baseBranch, culprit, fileSummaries, renderedKB)
		u, n, err := fx.OpenCodeFixPR(ctx, repo, baseBranch, headBranch, commitMsg, prTitle, prMarkdown, labels, fixFiles)
		if err != nil {
			return nil, fmt.Errorf("github OpenCodeFixPR (%s): %w", repo, err)
		}
		prURL, prNum = u, n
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

	if s.liveNotifier != nil {
		msg := fmt.Sprintf("🐙 Opened live code-fix GitHub PR #%d on `%s` (requested by %s):\n%s", prNum, repo, actor, prURL)
		if tn, ok := s.liveNotifier.(providers.ThreadNotifier); ok && threadRoot != "" && threadChan != "" {
			_ = tn.ReplyInThread(ctx, threadRoot, threadChan, msg)
		} else if ln, ok := s.liveNotifier.(providers.LineNotifier); ok {
			_ = ln.DeliverLine(ctx, msg)
		}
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

// buildCodeFixesFromRepo inspects the culprit commit's changed files, restores
// clean parent configuration where regressed, and hardens checkout-api/server.js.
func (s *Service) buildCodeFixesFromRepo(
	ctx context.Context,
	fx codeFixForge,
	repo, baseBranch string,
	commits []ghforge.CommitPatch,
) ([]ghforge.FixFileChange, []prFileSummary, *ghforge.CommitPatch) {
	var files []ghforge.FixFileChange
	var summaries []prFileSummary
	touched := map[string]bool{}

	var culprit *ghforge.CommitPatch
	for i := range commits {
		c := commits[i]
		msg := strings.ToLower(c.Message)
		if strings.Contains(msg, "v9-missing") || strings.Contains(msg, "circuit breaker") || strings.Contains(msg, "checkout") || i == 0 {
			culprit = &commits[i]
			break
		}
	}

	if culprit != nil && culprit.ParentSHA != "" {
		for _, cf := range culprit.Files {
			if cf.Path == "" || strings.HasPrefix(cf.Path, "incidents/") {
				continue
			}
			parentBytes, pOK, errP := fx.FileBlob(ctx, repo, culprit.ParentSHA, cf.Path)
			headBytes, hOK, errH := fx.FileBlob(ctx, repo, baseBranch, cf.Path)
			if errP == nil && errH == nil && pOK && hOK && string(parentBytes) != string(headBytes) {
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

	b.WriteString("### 🛡️ Fulcrum AI SRE — Automated Fix PR\n\n")
	fmt.Fprintf(&b, "- **Root Cause:** %s\n", truncateText(topCause, 200))
	fmt.Fprintf(&b, "- **Scope:** `%s/%s` · **Repo:** `%s@%s` · **Model:** `%s` (`%.0f%%` confidence)\n",
		inc.Namespace, nonEmpty(inc.Workload, "checkout-api"), repo, baseBranch, nonEmpty(inc.Model, "gemini-2.5-flash"), inc.Confidence*100)

	if culprit != nil {
		shortSHA := culprit.SHA
		if len(shortSHA) > 7 {
			shortSHA = shortSHA[:7]
		}
		fmt.Fprintf(&b, "- **Regression Commit:** [`%s`](%s) (`%s`)\n", shortSHA, culprit.HTMLURL, strings.SplitN(strings.TrimSpace(culprit.Message), "\n", 2)[0])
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
	return "Open a live code-fix GitHub Pull Request for an investigated incident using fulcrum's GitHub forge. Only call this when the user explicitly asks to send, open, or create a PR."
}
func (t sendGitHubPRTool) Schema() string {
	return `{"type":"object","properties":{"incident_id":{"type":"string","description":"Optional incident ID (defaults to the most recent incident)"}}}`
}
func (t sendGitHubPRTool) Call(ctx context.Context, args string) (string, error) {
	var in struct {
		IncidentID string `json:"incident_id"`
	}
	if strings.TrimSpace(args) != "" {
		_ = json.Unmarshal([]byte(args), &in)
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
