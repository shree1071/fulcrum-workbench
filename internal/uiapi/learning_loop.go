// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/curator"
	"github.com/shree1071/fulcrum/internal/okf"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
)

// recordMergedPRInCatalog writes a validated OKF entry for a merged live GitHub PR
// into the local KB directory and reloads the catalog so Learning Loop metrics and
// future Instant Recall update immediately.
func (s *Service) recordMergedPRInCatalog(ctx context.Context, rec *IncidentRecord, pr *PullRequestView, actor string) {
	if s.forge == nil || s.forge.KBDir == "" || pr == nil {
		return
	}
	now := time.Now().UTC()
	workload := "online-boutique"
	ns := "boutique"
	alert := "ResolvedIncident"
	title := nonEmpty(pr.Title, fmt.Sprintf("Resolved PR #%d", pr.Number))
	summary := title
	evidence := ""
	suggested := "Apply verified remediation PR"
	conf := 0.9

	if rec != nil {
		workload = nonEmpty(rec.Workload, workload)
		ns = nonEmpty(rec.Namespace, ns)
		alert = nonEmpty(rec.AlertName, alert)
		title = nonEmpty(rec.Title, title)
		if rec.Confidence > 0 {
			conf = rec.Confidence
		}
		if len(rec.RootCauses) > 0 {
			summary = nonEmpty(rec.RootCauses[0].Summary, summary)
			if len(rec.RootCauses[0].Evidence) > 0 {
				evidence = rec.RootCauses[0].Evidence[0]
			}
			suggested = nonEmpty(rec.RootCauses[0].SuggestedAction, suggested)
		}
	}

	inv := providers.Investigation{
		Title:      title,
		Resource:   providers.Workload{Kind: "Deployment", Namespace: ns, Name: workload},
		TriggerKey: fmt.Sprintf("%s/%s:%s", ns, workload, alert),
		Confidence: conf,
		Verdict:    providers.VerdictActionRequired,
		RootCauses: []providers.Hypothesis{{
			Summary:         summary,
			Confidence:      conf,
			Evidence:        compactStrings([]string{evidence, "Merged PR: " + pr.URL}),
			SuggestedAction: suggested,
			Reversible:      true,
		}},
		AlertName: alert,
		Severity:  "critical",
	}
	entry := curator.DraftKBEntry(inv)
	if pr.URL != "" {
		entry.EvidenceLine = fmt.Sprintf("Merged PR #%d (%s)", pr.Number, pr.URL)
	}
	meta := okf.Meta{
		Timestamp:     now.Format(time.RFC3339),
		Status:        "active",
		LastValidated: now.Format("2006-01-02"),
	}
	rendered := redact.Secrets(okf.Render(entry, meta))
	entryPath := fmt.Sprintf("incidents/pr-%d-%s.md", pr.Number, slugify(workload))
	dest := filepath.Join(s.forge.KBDir, filepath.FromSlash(entryPath))
	if err := os.MkdirAll(filepath.Dir(dest), 0o750); err != nil {
		return
	}
	if err := os.WriteFile(dest, []byte(rendered), 0o600); err != nil {
		return
	}
	if s.forge.Catalog != nil {
		_, _ = s.forge.Catalog.ReloadContext(ctx, s.forge.KBDir)
	}
	pr.EntryPath = entryPath
	s.audit.Record(nonEmpty(actor, "fulcrum-learning"), "catalog_learn", entryPath, "learned", pr.URL)
	s.emit("catalog_updated", entryPath, map[string]any{
		"entry_path":      entryPath,
		"pr_number":       pr.Number,
		"catalog_entries": s.catalog.Len(),
	})
}

func compactStrings(in []string) []string {
	out := make([]string, 0, len(in))
	for _, s := range in {
		if trimmed := strings.TrimSpace(s); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

// LearningSyncResult summarizes how many merged GitHub PRs were imported into the Learning Loop KB.
type LearningSyncResult struct {
	Repo                string `json:"repo"`
	Synced              int    `json:"synced"`
	Skipped             int    `json:"skipped"`
	TotalCatalogEntries int    `json:"total_catalog_entries"`
	SyncedAt            string `json:"synced_at"`
}

// SyncMergedPRsFromGitHub imports already-merged fix PRs from the configured GitHub repo
// into the local OKF catalog so Learning Loop reflects real historical resolutions.
func (s *Service) SyncMergedPRsFromGitHub(ctx context.Context) (LearningSyncResult, error) {
	s.mu.RLock()
	repo := s.githubRepo
	s.mu.RUnlock()

	res := LearningSyncResult{
		Repo:     repo,
		SyncedAt: time.Now().UTC().Format(time.RFC3339),
	}
	if repo == "" || s.forge == nil || s.forge.KBDir == "" {
		res.TotalCatalogEntries = s.catalog.Len()
		return res, nil
	}

	type mergedPRRow struct {
		Number   int
		Title    string
		URL      string
		MergedAt string
		Author   string
	}
	var rows []mergedPRRow

	qctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	out, err := exec.CommandContext(qctx, "gh", "pr", "list", "--repo", repo, "--state", "merged", "--limit", "20", "--json", "number,title,url,mergedAt,author").Output()
	if err != nil {
		res.TotalCatalogEntries = s.catalog.Len()
		return res, fmt.Errorf("sync merged PRs: %w", err)
	}
	var ghRows []struct {
		Number   int    `json:"number"`
		Title    string `json:"title"`
		URL      string `json:"url"`
		MergedAt string `json:"mergedAt"`
		Author   struct {
			Login string `json:"login"`
		} `json:"author"`
	}
	if err := json.Unmarshal(out, &ghRows); err != nil {
		res.TotalCatalogEntries = s.catalog.Len()
		return res, err
	}
	for _, p := range ghRows {
		rows = append(rows, mergedPRRow{
			Number:   p.Number,
			Title:    p.Title,
			URL:      p.URL,
			MergedAt: p.MergedAt,
			Author:   p.Author.Login,
		})
	}

	changed := false
	for _, r := range rows {
		workload := parseWorkloadFromPRTitle(r.Title)
		entryPath := fmt.Sprintf("incidents/pr-%d-%s.md", r.Number, slugify(workload))
		dest := filepath.Join(s.forge.KBDir, filepath.FromSlash(entryPath))
		if _, err := os.Stat(dest); err == nil {
			res.Skipped++
			continue
		}
		ts := nonEmpty(r.MergedAt, time.Now().UTC().Format(time.RFC3339))
		day := ts
		if len(day) >= 10 {
			day = day[:10]
		}
		inv := providers.Investigation{
			Title:      r.Title,
			Resource:   providers.Workload{Kind: "Deployment", Namespace: "boutique", Name: workload},
			TriggerKey: fmt.Sprintf("boutique/%s:MergedPR%d", workload, r.Number),
			Confidence: 0.92,
			Verdict:    providers.VerdictActionRequired,
			RootCauses: []providers.Hypothesis{{
				Summary:         fmt.Sprintf("Merged remediation PR #%d on %s (%s)", r.Number, repo, nonEmpty(r.Author, "app/fulcrum-sre")),
				Confidence:      0.92,
				Evidence:        []string{fmt.Sprintf("GitHub PR #%d merged: %s", r.Number, r.URL)},
				SuggestedAction: "Apply verified fix from PR #" + fmt.Sprintf("%d", r.Number),
				Reversible:      true,
			}},
			AlertName: "MergedRemediation",
			Severity:  "high",
		}
		entry := curator.DraftKBEntry(inv)
		entry.EvidenceLine = fmt.Sprintf("Merged PR #%d (%s)", r.Number, r.URL)
		meta := okf.Meta{
			Timestamp:     ts,
			Status:        "active",
			LastValidated: day,
		}
		rendered := redact.Secrets(okf.Render(entry, meta))
		if err := os.MkdirAll(filepath.Dir(dest), 0o750); err != nil {
			continue
		}
		if err := os.WriteFile(dest, []byte(rendered), 0o600); err != nil {
			continue
		}
		s.audit.Record(nonEmpty(r.Author, "fulcrum-learning"), "sync_merged_pr", entryPath, "learned", r.URL)
		res.Synced++
		changed = true
	}

	if changed && s.forge.Catalog != nil {
		_, _ = s.forge.Catalog.ReloadContext(ctx, s.forge.KBDir)
		s.emit("catalog_updated", "sync_merged_prs", map[string]any{
			"synced":          res.Synced,
			"catalog_entries": s.catalog.Len(),
		})
	}
	res.TotalCatalogEntries = s.catalog.Len()
	return res, nil
}

func parseWorkloadFromPRTitle(title string) string {
	if i := strings.Index(title, "("); i >= 0 {
		if j := strings.Index(title[i:], ")"); j > 1 {
			w := strings.TrimSpace(title[i+1 : i+j])
			if w != "" {
				return w
			}
		}
	}
	return "online-boutique"
}

func (h *Handler) handleSyncLearningLoop(w http.ResponseWriter, r *http.Request) {
	res, err := h.svc.SyncMergedPRsFromGitHub(r.Context())
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// StartPRMergeWatcher polls open live GitHub PRs every 15s (zero work when none are open).
// When an engineer clicks Merge directly on GitHub.com, Fulcrum automatically records the
// fix in the Learning Loop KB, recovers the live Online Boutique outage, notifies Slack,
// and flips the Service Graph back to healthy.
func (s *Service) StartPRMergeWatcher(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.reconcileMergedGitHubPRs(ctx)
			}
		}
	}()
}

func (s *Service) reconcileMergedGitHubPRs(ctx context.Context) {
	type openPR struct {
		incID string
		num   int
	}
	s.mu.RLock()
	repo := s.githubRepo
	var open []openPR
	for _, id := range s.order {
		rec := s.incidents[id]
		if rec != nil && rec.PullRequest != nil && rec.PullRequest.LiveForge && rec.PullRequest.State == "open" && rec.PullRequest.Number > 0 {
			open = append(open, openPR{incID: id, num: rec.PullRequest.Number})
		}
	}
	s.mu.RUnlock()
	if repo == "" || len(open) == 0 {
		return
	}

	for _, item := range open {
		qctx, cancel := context.WithTimeout(ctx, 6*time.Second)
		out, err := exec.CommandContext(qctx, "gh", "pr", "view", fmt.Sprintf("%d", item.num), "--repo", repo, "--json", "state,mergedAt").Output()
		cancel()
		if err != nil {
			continue
		}
		var prMeta struct {
			State    string `json:"state"`
			MergedAt string `json:"mergedAt"`
		}
		if json.Unmarshal(out, &prMeta) != nil || !strings.EqualFold(prMeta.State, "MERGED") {
			continue
		}
		s.finalizeExternalPRMerge(ctx, item.incID, item.num, repo, prMeta.MergedAt)
	}
}

func (s *Service) finalizeExternalPRMerge(ctx context.Context, incID string, prNum int, repo, mergedAt string) {
	var threadRoot, threadChan string
	var incSnap *IncidentRecord
	var prCopy *PullRequestView

	s.mu.Lock()
	if rec, ok := s.incidents[incID]; ok && rec.PullRequest != nil && rec.PullRequest.State != "merged" {
		rec.PullRequest.State = "merged"
		rec.PullRequest.MergedAt = nonEmpty(mergedAt, time.Now().UTC().Format(time.RFC3339))
		rec.Verdict = "resolved"
		for i := range rec.Actions {
			if rec.Actions[i].Status == "pending" {
				rec.Actions[i].Status = "executed"
			}
		}
		if rec.SlackCard != nil {
			rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies, SlackThreadReply{
				ID:        newRandID("msg"),
				Author:    "Fulcrum",
				Role:      "fulcrum",
				Text:      fmt.Sprintf("✅ Detected PR #%d merged on GitHub (`%s`). Recovering Online Boutique & updating Learning Loop KB.", prNum, repo),
				Timestamp: time.Now().UTC().Format(time.RFC3339),
			})
		}
		for ts, meta := range s.slackThreadMeta {
			if meta.incidentID == incID {
				threadRoot = ts
				threadChan = meta.channel
				break
			}
		}
		cp := *rec
		incSnap = &cp
		pcp := *rec.PullRequest
		prCopy = &pcp
	}
	s.mu.Unlock()
	if prCopy == nil {
		return
	}

	s.audit.Record("github-merge", "merge_github_pr", prCopy.EntryPath, "merged", prCopy.URL)
	s.recordMergedPRInCatalog(ctx, incSnap, prCopy, "github-merge")
	_, _ = RecoverDockerEcommerce(ctx)
	if s.liveNotifier != nil {
		msg := fmt.Sprintf("✅ Detected PR #%d merged on `%s` — Online Boutique restored & Learning Loop updated!", prNum, repo)
		if tn, ok := s.liveNotifier.(providers.ThreadNotifier); ok && threadRoot != "" && threadChan != "" {
			_ = tn.ReplyInThread(ctx, threadRoot, threadChan, msg)
		} else if ln, ok := s.liveNotifier.(providers.LineNotifier); ok {
			_ = ln.DeliverLine(ctx, msg)
		}
	}
	if updated, ok := s.GetIncident(incID); ok {
		s.emit("pr_merged", incID, updated)
	}
}
