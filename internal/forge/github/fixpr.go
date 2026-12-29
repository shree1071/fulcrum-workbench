// SPDX-License-Identifier: Apache-2.0

package github

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"
)

// CommitPatchFile represents a single modified file and its unified diff hunk.
type CommitPatchFile struct {
	Path         string
	Status       string
	Patch        string
	PreviousPath string
}

// CommitPatch holds commit metadata, parent SHA, and file-level unified patches.
type CommitPatch struct {
	SHA       string
	ParentSHA string
	HTMLURL   string
	Message   string
	Author    string
	Date      string
	Files     []CommitPatchFile
}

// FixFileChange describes a single file mutation committed in a code-fix PR.
type FixFileChange struct {
	ExpectedBaseSHA string // optional revision from which this edit was generated
	Path            string
	Delete          bool
	Content         []byte
}

// ListRecentCommitsWithDiff returns up to limit recent non-Fulcrum commits on
// the configured base branch along with their unified file patches.
func (c *Client) ListRecentCommitsWithDiff(ctx context.Context, repo string, limit int) ([]CommitPatch, error) {
	owner, name, err := splitGitHubRepo(repo)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 10 {
		limit = 5
	}
	branch := strings.TrimSpace(c.baseBranch)
	if branch == "" {
		branch = "main"
	}
	var list []struct {
		SHA     string `json:"sha"`
		HTMLURL string `json:"html_url"`
		Commit  struct {
			Message string `json:"message"`
			Author  struct {
				Name string `json:"name"`
				Date string `json:"date"`
			} `json:"author"`
		} `json:"commit"`
	}
	path := fmt.Sprintf("/repos/%s/%s/commits?sha=%s&per_page=%d", owner, name, url.QueryEscape(branch), limit)
	if err := c.do(ctx, http.MethodGet, path, nil, &list); err != nil {
		return nil, err
	}

	out := make([]CommitPatch, 0, len(list))
	for _, item := range list {
		msgLower := strings.ToLower(item.Commit.Message)
		if strings.HasPrefix(msgLower, "kb:") || strings.Contains(msgLower, "add kb entry") {
			continue
		}
		var full struct {
			SHA     string `json:"sha"`
			HTMLURL string `json:"html_url"`
			Parents []struct {
				SHA string `json:"sha"`
			} `json:"parents"`
			Commit struct {
				Message string `json:"message"`
				Author  struct {
					Name string `json:"name"`
					Date string `json:"date"`
				} `json:"author"`
			} `json:"commit"`
			Files []struct {
				Filename         string `json:"filename"`
				Status           string `json:"status"`
				Patch            string `json:"patch"`
				PreviousFilename string `json:"previous_filename"`
			} `json:"files"`
		}
		cPath := fmt.Sprintf("/repos/%s/%s/commits/%s", owner, name, url.PathEscape(item.SHA))
		if err := c.do(ctx, http.MethodGet, cPath, nil, &full); err != nil {
			continue
		}
		parentSHA := ""
		if len(full.Parents) > 0 {
			parentSHA = full.Parents[0].SHA
		}
		files := make([]CommitPatchFile, 0, len(full.Files))
		for _, f := range full.Files {
			if strings.HasPrefix(f.Filename, "incidents/") {
				continue
			}
			files = append(files, CommitPatchFile{
				Path:         f.Filename,
				Status:       f.Status,
				Patch:        f.Patch,
				PreviousPath: f.PreviousFilename,
			})
		}
		if len(files) == 0 {
			continue
		}
		out = append(out, CommitPatch{
			SHA:       full.SHA,
			ParentSHA: parentSHA,
			HTMLURL:   full.HTMLURL,
			Message:   full.Commit.Message,
			Author:    full.Commit.Author.Name,
			Date:      full.Commit.Author.Date,
			Files:     files,
		})
		if len(out) >= 3 {
			break
		}
	}
	return out, nil
}

// OpenCodeFixPR atomically commits actual source/config fixes (plus optional KB
// entry) on a new branch from baseBranch and opens a pull request with labels.
func (c *Client) OpenCodeFixPR(ctx context.Context, repo, baseBranch, headBranch, commitMsg, title, body string, labels []string, files []FixFileChange) (string, int, error) {
	owner, name, err := splitGitHubRepo(repo)
	if err != nil {
		return "", 0, err
	}
	if baseBranch == "" {
		baseBranch = c.baseBranch
	}
	if baseBranch == "" {
		baseBranch = "main"
	}

	// A branch response includes both the current commit and its tree. Check
	// the revision before creating any objects, even for an all-text patch.
	var branch struct {
		Commit struct {
			SHA    string
			Commit struct{ Tree struct{ SHA string } }
		}
	}
	if err := c.do(ctx, http.MethodGet, fmt.Sprintf("/repos/%s/%s/branches/%s", owner, name, url.PathEscape(baseBranch)), nil, &branch); err != nil {
		return "", 0, err
	}
	baseSHA, baseTree := branch.Commit.SHA, branch.Commit.Commit.Tree.SHA
	if baseSHA == "" || baseTree == "" {
		return "", 0, fmt.Errorf("missing commit or tree for branch %s", baseBranch)
	}
	for _, f := range files {
		if f.ExpectedBaseSHA != "" && f.ExpectedBaseSHA != baseSHA {
			return "", 0, fmt.Errorf("base branch moved while preparing %s, retry against the current revision", f.Path)
		}
	}

	// GitHub accepts text inline in the tree. Preserve explicit null SHA for
	// deletes and base64 uploads for bytes that JSON strings cannot represent.
	entries := make([]map[string]any, 0, len(files))
	for _, f := range files {
		entry := map[string]any{"path": f.Path, "mode": "100644", "type": "blob"}
		switch {
		case f.Delete:
			entry["sha"] = nil
		case utf8.Valid(f.Content):
			entry["content"] = string(f.Content)
		default:
			var blob struct{ SHA string }
			if err := c.do(ctx, http.MethodPost, fmt.Sprintf("/repos/%s/%s/git/blobs", owner, name), map[string]any{
				"content": base64.StdEncoding.EncodeToString(f.Content), "encoding": "base64",
			}, &blob); err != nil {
				return "", 0, err
			}
			entry["sha"] = blob.SHA
		}
		entries = append(entries, entry)
	}
	var newTree struct {
		SHA string `json:"sha"`
	}
	if err := c.do(ctx, http.MethodPost, fmt.Sprintf("/repos/%s/%s/git/trees", owner, name), map[string]any{
		"base_tree": baseTree,
		"tree":      entries,
	}, &newTree); err != nil {
		return "", 0, err
	}

	var newCommit struct {
		SHA string `json:"sha"`
	}
	if err := c.do(ctx, http.MethodPost, fmt.Sprintf("/repos/%s/%s/git/commits", owner, name), map[string]any{
		"message": commitMsg,
		"tree":    newTree.SHA,
		"parents": []string{baseSHA},
	}, &newCommit); err != nil {
		return "", 0, err
	}

	if err := c.do(ctx, http.MethodPost, fmt.Sprintf("/repos/%s/%s/git/refs", owner, name), map[string]any{
		"ref": "refs/heads/" + headBranch,
		"sha": newCommit.SHA,
	}, nil); err != nil {
		return "", 0, err
	}

	var pr struct {
		HTMLURL string `json:"html_url"`
		Number  int    `json:"number"`
	}
	if err := c.do(ctx, http.MethodPost, fmt.Sprintf("/repos/%s/%s/pulls", owner, name), map[string]any{
		"title": title,
		"head":  headBranch,
		"base":  baseBranch,
		"body":  body,
		"draft": false,
	}, &pr); err != nil {
		return "", 0, err
	}

	if len(labels) > 0 && pr.Number > 0 {
		// Labels are best effort. A completed PR must remain visible even if
		// the original request ends before the label endpoint responds.
		queued := append([]string(nil), labels...)
		go func() {
			labelCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			_ = c.do(labelCtx, http.MethodPost, fmt.Sprintf("/repos/%s/%s/issues/%d/labels", owner, name, pr.Number), map[string]any{"labels": queued}, nil)
		}()
	}
	return pr.HTMLURL, pr.Number, nil
}

// MergePullRequest merges an open pull request on GitHub using squash merge.
func (c *Client) MergePullRequest(ctx context.Context, repo string, number int, commitTitle string) error {
	owner, name, err := splitGitHubRepo(repo)
	if err != nil {
		return err
	}
	payload := map[string]any{
		"commit_title": nonEmptyStr(commitTitle, fmt.Sprintf("Merge pull request #%d via Fulcrum SRE", number)),
		"merge_method": "squash",
	}
	p := fmt.Sprintf("/repos/%s/%s/pulls/%d/merge", owner, name, number)
	return c.do(ctx, http.MethodPut, p, payload, nil)
}

func nonEmptyStr(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// RepoPullSummary holds live GitHub PR metadata for the Workbench UI.
type RepoPullSummary struct {
	Number    int      `json:"number"`
	Title     string   `json:"title"`
	State     string   `json:"state"`
	URL       string   `json:"url"`
	Author    string   `json:"author"`
	Branch    string   `json:"branch"`
	CreatedAt string   `json:"created_at"`
	MergedAt  string   `json:"merged_at,omitempty"`
	Labels    []string `json:"labels,omitempty"`
}

// ListRepoPullRequests lists recent pull requests (all states) for repo.
func (c *Client) ListRepoPullRequests(ctx context.Context, repo string, limit int) ([]RepoPullSummary, error) {
	owner, name, err := splitGitHubRepo(repo)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 20 {
		limit = 10
	}
	var raw []struct {
		Number    int    `json:"number"`
		Title     string `json:"title"`
		State     string `json:"state"`
		HTMLURL   string `json:"html_url"`
		CreatedAt string `json:"created_at"`
		MergedAt  string `json:"merged_at"`
		User      struct {
			Login string `json:"login"`
		} `json:"user"`
		Head struct {
			Ref string `json:"ref"`
		} `json:"head"`
		Labels []struct {
			Name string `json:"name"`
		} `json:"labels"`
	}
	p := fmt.Sprintf("/repos/%s/%s/pulls?state=all&sort=created&direction=desc&per_page=%d", owner, name, limit)
	if err := c.do(ctx, http.MethodGet, p, nil, &raw); err != nil {
		return nil, err
	}
	out := make([]RepoPullSummary, 0, len(raw))
	for _, r := range raw {
		lbls := make([]string, 0, len(r.Labels))
		for _, l := range r.Labels {
			lbls = append(lbls, l.Name)
		}
		state := r.State
		if r.MergedAt != "" {
			state = "merged"
		}
		out = append(out, RepoPullSummary{
			Number:    r.Number,
			Title:     r.Title,
			State:     state,
			URL:       r.HTMLURL,
			Author:    r.User.Login,
			Branch:    r.Head.Ref,
			CreatedAt: r.CreatedAt,
			MergedAt:  r.MergedAt,
			Labels:    lbls,
		})
	}
	return out, nil
}
