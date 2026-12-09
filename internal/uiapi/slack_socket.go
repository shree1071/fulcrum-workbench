// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/websocket"

	ghforge "github.com/shree1071/fulcrum/internal/forge/github"
	"github.com/shree1071/fulcrum/internal/httpx"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
	"github.com/shree1071/fulcrum/internal/slackcard"
)

// workbenchThreadSink implements notify.ThreadSink so SlackBot deliveries
// record real Slack thread timestamps back onto the workbench IncidentRecord.
type workbenchThreadSink struct {
	svc *Service
}

// ThreadSink returns a notify.ThreadSink bound to svc for live SlackBot thread capture.
func (s *Service) ThreadSink() *workbenchThreadSink {
	return &workbenchThreadSink{svc: s}
}

func (w *workbenchThreadSink) Register(_transport, rootTS, channel string, inv providers.Investigation) {
	if w == nil || w.svc == nil || rootTS == "" {
		return
	}
	w.svc.mu.Lock()
	defer w.svc.mu.Unlock()
	if w.svc.slackThreads == nil {
		w.svc.slackThreads = make(map[string]string)
	}
	// Match newest incident with matching trigger key or title. The incident
	// record may not exist yet (Register fires during Deliver, before the
	// caller assigns the SlackCard), so always record the thread mapping and
	// stash the real ts/channel for the card assignment to pick up.
	var matchedID string
	for _, id := range w.svc.order {
		rec := w.svc.incidents[id]
		if rec == nil {
			continue
		}
		if (inv.TriggerKey != "" && rec.TriggerKey == inv.TriggerKey) || rec.Title == inv.Title {
			matchedID = id
			break
		}
	}
	if matchedID == "" && len(w.svc.order) > 0 {
		matchedID = w.svc.order[0]
	}
	if matchedID == "" {
		return
	}
	w.svc.slackThreads[rootTS] = matchedID
	w.svc.slackThreadMeta[rootTS] = slackThreadInfo{channel: channel, incidentID: matchedID}
	if rec := w.svc.incidents[matchedID]; rec != nil && rec.SlackCard != nil {
		rec.SlackCard.MessageTS = rootTS
		if channel != "" {
			rec.SlackCard.Channel = channel
		}
		rec.SlackCard.DeliveredLive = true
	}
}

// slackThreadInfo remembers the real Slack channel/ts a live delivery landed
// on, so the incident card (assigned after Deliver returns) shows the truth
// instead of the "#sre-incidents" placeholder.
type slackThreadInfo struct {
	channel    string
	incidentID string
}

func (s *Service) incidentByThreadOrTrigger(threadTS, triggerKey string) string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if threadTS != "" && s.slackThreads != nil {
		if id, ok := s.slackThreads[threadTS]; ok {
			return id
		}
	}
	for _, id := range s.order {
		rec := s.incidents[id]
		if rec == nil {
			continue
		}
		if threadTS != "" && rec.SlackCard != nil && rec.SlackCard.MessageTS == threadTS {
			return id
		}
		if triggerKey != "" && rec.TriggerKey == triggerKey {
			return id
		}
	}
	return ""
}

// slackAPIBase is the Slack Web API root. Overridable in tests; production
// always uses https://slack.com/api.
var slackAPIBase = "https://slack.com/api"

// slackPostJSON posts a Web API call and surfaces both transport failures and
// Slack's logical errors. Slack answers HTTP 200 with {"ok":false,"error":...}
// for failures like not_in_channel, so the body must be read and checked; a
// fire-and-forget post silently drops every reply the bot tries to send.
func slackPostJSON(ctx context.Context, botToken, endpoint string, payload any) error {
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, slackAPIBase+"/"+endpoint, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+botToken)
	resp, err := httpx.SecureClient(10 * time.Second).Do(req)
	if err != nil {
		return httpx.SanitizeURLError(err)
	}
	defer func() { httpx.Drain(resp.Body); _ = resp.Body.Close() }()
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("slack %s: HTTP %d", endpoint, resp.StatusCode)
	}
	var out struct {
		OK    bool   `json:"ok"`
		Error string `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&out); err != nil {
		return fmt.Errorf("slack %s: decode response: %w", endpoint, err)
	}
	if !out.OK {
		return fmt.Errorf("slack %s: %s", endpoint, out.Error)
	}
	return nil
}

// postSlackReply posts a chat.postMessage and logs the failure instead of
// dropping it. The reply is best-effort from the caller's perspective, but a
// silent failure is how a misconfigured channel or revoked token stays
// invisible for days.
func (s *Service) postSlackReply(ctx context.Context, botToken string, payload map[string]any) {
	if err := slackPostJSON(ctx, botToken, "chat.postMessage", payload); err != nil {
		s.log.Warn("slack reply post failed", "err", err)
	}
}

// StartSlackSocketMode connects to Slack Socket Mode (apps.connections.open) using
// appToken (xapp-...) and handles live interactive buttons and @fulcrum mentions.
func (s *Service) StartSlackSocketMode(ctx context.Context, botToken, appToken, defaultChannel string) {
	if strings.TrimSpace(botToken) == "" || strings.TrimSpace(appToken) == "" {
		return
	}
	go func() {
		backoff := time.Second
		for {
			if ctx.Err() != nil {
				return
			}
			err := s.runSocketSession(ctx, botToken, appToken, defaultChannel)
			if ctx.Err() != nil {
				return
			}
			if s.log != nil && err != nil {
				s.log.Warn("slack socket mode reconnecting", "err", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			if backoff < 15*time.Second {
				backoff *= 2
			}
		}
	}()
}

func openSocketURL(ctx context.Context, appToken string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, slackAPIBase+"/apps.connections.open", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+appToken)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	c := &http.Client{Timeout: 10 * time.Second}
	resp, err := c.Do(req)
	if err != nil {
		return "", err
	}
	defer func() { _ = resp.Body.Close() }()
	var out struct {
		OK    bool   `json:"ok"`
		URL   string `json:"url"`
		Error string `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&out); err != nil {
		return "", err
	}
	if !out.OK || out.URL == "" {
		return "", fmt.Errorf("apps.connections.open: %s", out.Error)
	}
	return out.URL, nil
}

func (s *Service) runSocketSession(ctx context.Context, botToken, appToken, defaultChannel string) error {
	wsURL, err := openSocketURL(ctx, appToken)
	if err != nil {
		return err
	}
	ws, err := websocket.Dial(wsURL, "", "https://slack.com")
	if err != nil {
		return err
	}
	defer func() { _ = ws.Close() }()

	if s.log != nil {
		s.log.Info("slack socket mode connected")
	}

	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			_ = ws.Close()
		case <-done:
		}
	}()

	for {
		var raw string
		if err := websocket.Message.Receive(ws, &raw); err != nil {
			return err
		}
		var env struct {
			EnvelopeID string          `json:"envelope_id"`
			Type       string          `json:"type"`
			Payload    json.RawMessage `json:"payload"`
		}
		if err := json.Unmarshal([]byte(raw), &env); err != nil {
			continue
		}
		if env.EnvelopeID != "" {
			ack, _ := json.Marshal(map[string]string{"envelope_id": env.EnvelopeID})
			_ = websocket.Message.Send(ws, string(ack))
		}
		switch env.Type {
		case "disconnect":
			return fmt.Errorf("slack requested disconnect")
		case "interactive":
			go s.handleSocketInteractive(ctx, botToken, env.Payload)
		case "events_api":
			go s.handleSocketEvent(ctx, botToken, defaultChannel, env.Payload)
		}
	}
}

func (s *Service) handleSocketInteractive(ctx context.Context, botToken string, raw json.RawMessage) {
	var p struct {
		User struct {
			ID       string `json:"id"`
			Username string `json:"username"`
			Name     string `json:"name"`
		} `json:"user"`
		Channel struct {
			ID string `json:"id"`
		} `json:"channel"`
		Container struct {
			MessageTS string `json:"message_ts"`
		} `json:"container"`
		Actions []struct {
			ActionID       string `json:"action_id"`
			BlockID        string `json:"block_id"`
			Value          string `json:"value"`
			SelectedOption struct {
				Value string `json:"value"`
			} `json:"selected_option"`
		} `json:"actions"`
	}
	if err := json.Unmarshal(raw, &p); err != nil || len(p.Actions) == 0 {
		return
	}
	act := p.Actions[0]
	actor := nonEmpty(p.User.Username, nonEmpty(p.User.Name, p.User.ID))
	ch := p.Channel.ID
	ts := p.Container.MessageTS

	reply := func(text string) {
		if ch == "" || ts == "" {
			return
		}
		s.postSlackReply(ctx, botToken, map[string]any{
			"channel":   ch,
			"thread_ts": ts,
			"text":      text,
		})
	}

	switch act.ActionID {
	case slackcard.ApproveActionID:
		rec, err := s.ApproveAction(ctx, act.Value, "slack:"+actor)
		if err != nil {
			reply(fmt.Sprintf("❌ Approval failed for `@%s`: %s", actor, err.Error()))
			return
		}
		extra := ""
		if rec != nil && rec.Namespace == dockerNamespace {
			st := ProbeDockerEcommerce(ctx)
			extra = fmt.Sprintf(" (Storefront probe: HTTP %d, healthy=%t)", st.HTTPStatus, st.Healthy)
		}
		reply(fmt.Sprintf("✅ Approved & executed by @%s.%s", actor, extra))

	case slackcard.RejectActionID:
		if _, err := s.RejectAction(act.Value, "slack:"+actor, "Rejected in Slack"); err != nil {
			reply(fmt.Sprintf("⚠️ Reject failed: %s", err.Error()))
			return
		}
		reply(fmt.Sprintf("🚫 Blocked/rejected by @%s (no system change applied).", actor))

	case slackcard.FeedbackUpActionID, slackcard.FeedbackDownActionID:
		incID := s.incidentByThreadOrTrigger(ts, act.Value)
		if incID == "" {
			return
		}
		actionName := "feedback_up"
		label := "👍"
		if act.ActionID == slackcard.FeedbackDownActionID {
			actionName = "feedback_down"
			label = "👎"
		}
		if _, err := s.HandleSlackSimulate(ctx, SlackInteractRequest{
			IncidentID: incID,
			Action:     actionName,
			User:       actor,
		}); err == nil {
			reply(fmt.Sprintf("%s Feedback recorded by @%s into Fulcrum outcome ledger.", label, actor))
		}

	case slackcard.SilenceActionID:
		trigKey := strings.TrimPrefix(act.BlockID, slackcard.SilenceBlockIDPrefix)
		incID := s.incidentByThreadOrTrigger(ts, trigKey)
		if incID == "" {
			return
		}
		win := nonEmpty(act.SelectedOption.Value, "1h")
		if _, err := s.HandleSlackSimulate(ctx, SlackInteractRequest{
			IncidentID: incID,
			Action:     "silence",
			User:       actor,
			Window:     win,
		}); err == nil {
			reply(fmt.Sprintf("🔕 Silenced by @%s for `%s`.", actor, win))
		}
	}
}

func (s *Service) handleSocketEvent(ctx context.Context, botToken, defaultChannel string, raw json.RawMessage) {
	var ev struct {
		Event struct {
			Type        string `json:"type"`
			Subtype     string `json:"subtype"`
			User        string `json:"user"`
			BotID       string `json:"bot_id"`
			Channel     string `json:"channel"`
			ChannelType string `json:"channel_type"`
			Text        string `json:"text"`
			TS          string `json:"ts"`
			ThreadTS    string `json:"thread_ts"`
		} `json:"event"`
	}
	if err := json.Unmarshal(raw, &ev); err != nil {
		return
	}
	e := ev.Event
	// Ignore the bot's own messages, edits/deletes, and empty texts.
	if e.BotID != "" || e.Subtype != "" || strings.TrimSpace(e.Text) == "" {
		return
	}
	if e.Type != "app_mention" && e.Type != "message" {
		return
	}

	ch := nonEmpty(e.Channel, defaultChannel)
	threadRoot := nonEmpty(e.ThreadTS, e.TS)
	user := nonEmpty(e.User, "slack-user")
	isDM := e.ChannelType == "im"
	question := stripSlackMention(e.Text)
	lower := strings.ToLower(question)

	// Reply inside an incident thread: handle explicit PR push or capture the note & answer.
	if e.ThreadTS != "" {
		if incID := s.incidentByThreadOrTrigger(e.ThreadTS, ""); incID != "" {
			if isSendPRPhrase(lower) {
				rec, err := s.SendIncidentPRToGitHub(ctx, incID, "slack:"+user)
				if err != nil {
					s.postSlackReply(ctx, botToken, map[string]any{
						"channel":   ch,
						"thread_ts": e.ThreadTS,
						"text":      fmt.Sprintf("⚠️ Could not open GitHub PR: %s", err.Error()),
					})
				} else if rec != nil && rec.PullRequest != nil {
					s.postSlackReply(ctx, botToken, map[string]any{
						"channel":   ch,
						"thread_ts": e.ThreadTS,
						"text":      fmt.Sprintf("✅ Opened live GitHub PR #%d: %s", rec.PullRequest.Number, rec.PullRequest.URL),
					})
				}
				return
			}
			_, _ = s.HandleSlackSimulate(ctx, SlackInteractRequest{
				IncidentID: incID,
				Action:     "thread_reply",
				User:       user,
				Text:       e.Text,
			})
			rec, _ := s.GetIncident(incID)
			answer := s.AnswerSlackQuestion(ctx, question, rec)
			s.recordSlackQA(incID, user, question, answer)
			s.postSlackReply(ctx, botToken, map[string]any{
				"channel":   ch,
				"thread_ts": e.ThreadTS,
				"text":      answer,
			})
			return
		}
	}

	// Channel-level messages need an explicit @mention; DMs are always answered.
	if e.Type != "app_mention" && !isDM {
		return
	}

	if isSendPRPhrase(lower) {
		rec, err := s.SendIncidentPRToGitHub(ctx, "", "slack:"+user)
		msg := ""
		if err != nil {
			msg = fmt.Sprintf("⚠️ Could not open GitHub PR: %s", err.Error())
		} else if rec != nil && rec.PullRequest != nil {
			msg = fmt.Sprintf("🐙 Opened live GitHub PR #%d for `%s`:\n%s", rec.PullRequest.Number, rec.Title, rec.PullRequest.URL)
		}
		s.postSlackReply(ctx, botToken, map[string]any{
			"channel":   ch,
			"thread_ts": threadRoot,
			"text":      msg,
		})
		return
	}

	// Guarded recovery verbs still require the Approve button on the card.
	if strings.Contains(lower, "fix") || strings.Contains(lower, "recover") || strings.Contains(lower, "restart") {
		s.postSlackReply(ctx, botToken, map[string]any{
			"channel":   ch,
			"thread_ts": threadRoot,
			"text":      "🛡️ Guarded human-in-the-loop rule: please click **Approve** on the incident card (or inspect Dry-Run in the Fulcrum Dashboard) before any recovery runs. I can still answer questions about the project right here.",
		})
		return
	}

	// Explicit investigation request: "@fulcrum investigate …" / "run investigation".
	if strings.Contains(lower, "investigate") || strings.Contains(lower, "investigation") {
		s.postSlackReply(ctx, botToken, map[string]any{
			"channel":   ch,
			"thread_ts": threadRoot,
			"text":      "🔎 Fulcrum is running an investigation over live Docker logs, containers, and recent changes…",
		})
		_, _ = s.TriggerInvestigation(ctx, TriggerRequest{
			AlertName: "SlackTriggeredInvestigation",
			Namespace: dockerNamespace,
			Workload:  "checkout-api",
			Severity:  "critical",
			Prompt:    fmt.Sprintf("Slack mention request: %q. Inspect Docker logs, container status, and recent changes.", question),
		})
		return
	}

	// Everything else is a project question: answer in-thread.
	answer := s.AnswerSlackQuestion(ctx, question, nil)
	s.postSlackReply(ctx, botToken, map[string]any{
		"channel":   ch,
		"thread_ts": threadRoot,
		"text":      answer,
	})
}

func isSendPRPhrase(lower string) bool {
	return strings.Contains(lower, "send pr") ||
		strings.Contains(lower, "send a pr") ||
		strings.Contains(lower, "open pr") ||
		strings.Contains(lower, "open a pr") ||
		strings.Contains(lower, "create pr") ||
		strings.Contains(lower, "create a pr")
}

// SlackChannelMessage represents a real Slack channel message or delivered card.
type SlackChannelMessage struct {
	TS        string `json:"ts"`
	Timestamp string `json:"timestamp"`
	Author    string `json:"author"`
	IsBot     bool   `json:"is_bot"`
	Channel   string `json:"channel"`
	Text      string `json:"text"`
	Source    string `json:"source"` // live_slack | local_card
}

// SlackActivitySnapshot surfaces real messages sent to the configured Slack
// channel plus recent live Pull Requests from the target GitHub repository.
type SlackActivitySnapshot struct {
	Channel      string                    `json:"channel"`
	SlackLive    bool                      `json:"slack_live"`
	Messages     []SlackChannelMessage     `json:"messages"`
	GitHubRepo   string                    `json:"github_repo,omitempty"`
	PullRequests []ghforge.RepoPullSummary `json:"pull_requests"`
}

type githubPRLister interface {
	ListRepoPullRequests(ctx context.Context, repo string, limit int) ([]ghforge.RepoPullSummary, error)
}

// GetSlackActivity fetches live Slack channel history (if SLACK_BOT_TOKEN &
// SLACK_CHANNEL are configured), merges in-memory Slack cards/replies, and
// fetches recent GitHub PRs from the target repository.
func (s *Service) GetSlackActivity(ctx context.Context) SlackActivitySnapshot {
	botToken := strings.TrimSpace(os.Getenv("SLACK_BOT_TOKEN"))
	channel := strings.TrimSpace(os.Getenv("SLACK_CHANNEL"))

	s.mu.RLock()
	repo := s.githubRepo
	forge := s.githubForge
	var localMsgs []SlackChannelMessage
	for _, id := range s.order {
		rec := s.incidents[id]
		if rec == nil || rec.SlackCard == nil {
			continue
		}
		localMsgs = append(localMsgs, SlackChannelMessage{
			TS:        rec.SlackCard.MessageTS,
			Timestamp: nonEmpty(rec.CompletedAt, rec.StartedAt),
			Author:    "Fulcrum APP",
			IsBot:     true,
			Channel:   rec.SlackCard.Channel,
			Text:      fmt.Sprintf("[%s] %s (confidence %.0f%%)", rec.AlertName, rec.Title, rec.Confidence*100),
			Source:    "local_card",
		})
		for _, rep := range rec.SlackCard.ThreadReplies {
			localMsgs = append(localMsgs, SlackChannelMessage{
				TS:        rep.ID,
				Timestamp: rep.Timestamp,
				Author:    rep.Author,
				IsBot:     rep.Role == "fulcrum" || rep.Role == "fulcrum",
				Channel:   rec.SlackCard.Channel,
				Text:      rep.Text,
				Source:    "local_thread",
			})
		}
	}
	s.mu.RUnlock()

	out := SlackActivitySnapshot{
		Channel:      nonEmpty(channel, "#sre-incidents"),
		SlackLive:    s.liveNotifier != nil,
		Messages:     []SlackChannelMessage{},
		GitHubRepo:   repo,
		PullRequests: []ghforge.RepoPullSummary{},
	}

	if botToken != "" && channel != "" {
		if liveMsgs, err := fetchSlackChannelHistory(ctx, botToken, channel); err == nil {
			out.Messages = append(out.Messages, liveMsgs...)
		}
	}
	if len(out.Messages) == 0 {
		out.Messages = localMsgs
	}

	if lister, ok := forge.(githubPRLister); ok && repo != "" {
		if prs, err := lister.ListRepoPullRequests(ctx, repo, 10); err == nil {
			out.PullRequests = prs
		}
	}
	return out
}

func fetchSlackChannelHistory(ctx context.Context, botToken, channel string) ([]SlackChannelMessage, error) {
	url := fmt.Sprintf("https://slack.com/api/conversations.history?channel=%s&limit=15", channel)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+botToken)
	resp, err := httpx.SecureClient(8 * time.Second).Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { httpx.Drain(resp.Body); _ = resp.Body.Close() }()
	var payload struct {
		OK       bool `json:"ok"`
		Messages []struct {
			TS     string `json:"ts"`
			User   string `json:"user"`
			BotID  string `json:"bot_id"`
			Text   string `json:"text"`
			Blocks []struct {
				Type string `json:"type"`
				Text *struct {
					Text string `json:"text"`
				} `json:"text"`
			} `json:"blocks"`
		} `json:"messages"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil || !payload.OK {
		return nil, fmt.Errorf("slack history unavailable")
	}
	msgs := make([]SlackChannelMessage, 0, len(payload.Messages))
	for _, m := range payload.Messages {
		txt := strings.TrimSpace(m.Text)
		if txt == "" || txt == "This content can't be displayed." {
			var parts []string
			for _, bl := range m.Blocks {
				if bl.Text != nil && strings.TrimSpace(bl.Text.Text) != "" {
					parts = append(parts, strings.TrimSpace(bl.Text.Text))
				}
			}
			txt = strings.Join(parts, " — ")
		}
		if txt == "" {
			continue
		}
		tsFormatted := ""
		if secStr, _, _ := strings.Cut(m.TS, "."); secStr != "" {
			if sec, err := strconv.ParseInt(secStr, 10, 64); err == nil {
				tsFormatted = time.Unix(sec, 0).UTC().Format(time.RFC3339)
			}
		}
		author := m.User
		if m.BotID != "" || author == "" {
			author = "Fulcrum APP"
		}
		msgs = append(msgs, SlackChannelMessage{
			TS:        m.TS,
			Timestamp: tsFormatted,
			Author:    author,
			IsBot:     m.BotID != "",
			Channel:   channel,
			Text:      redact.Secrets(txt),
			Source:    "live_slack",
		})
	}
	return msgs, nil
}
