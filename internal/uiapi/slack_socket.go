// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/websocket"

	ghforge "github.com/shree1071/fulcrum/internal/forge/github"
	"github.com/shree1071/fulcrum/internal/httpx"
	"github.com/shree1071/fulcrum/internal/notify"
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
	matchedID := inv.WorkbenchID
	if matchedID == "" || w.svc.incidents[matchedID] == nil {
		return
	}
	for ts, meta := range w.svc.slackThreadMeta {
		if meta.incidentID == matchedID {
			delete(w.svc.slackThreadMeta, ts)
			delete(w.svc.slackThreads, ts)
		}
	}
	w.svc.slackThreads[rootTS] = matchedID
	w.svc.slackThreadMeta[rootTS] = slackThreadInfo{channel: channel, incidentID: matchedID}
	if rec := w.svc.incidents[matchedID]; rec != nil && rec.SlackCard != nil {
		rec.SlackCard.MessageTS = rootTS
		if channel != "" {
			rec.SlackCard.Channel = channel
		}
		rec.SlackCard.DeliveredLive = true
		rec.SlackCard.ThreadLinked = true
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

// updateSlackMessage edits an existing Slack card in place (chat.update), matching
// Aurora's single evolving incident card pattern instead of spamming new messages.
func (s *Service) updateSlackMessage(ctx context.Context, botToken, ch, ts, text string) {
	if botToken == "" || ch == "" || ts == "" {
		return
	}
	if err := slackPostJSON(ctx, botToken, "chat.update", map[string]any{
		"channel": ch,
		"ts":      ts,
		"text":    text,
	}); err != nil {
		s.log.Warn("slack chat.update failed", "err", err)
	}
}

// fetchSlackThreadContext loads recent replies in an incident thread via
// conversations.replies so Lory answers with full thread context (Aurora pattern).
func fetchSlackThreadContext(ctx context.Context, botToken, ch, threadTS string) string {
	if botToken == "" || ch == "" || threadTS == "" {
		return ""
	}
	u := slackAPIBase + "/conversations.replies?channel=" + url.QueryEscape(ch) + "&ts=" + url.QueryEscape(threadTS) + "&limit=10"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return ""
	}
	req.Header.Set("Authorization", "Bearer "+botToken)
	resp, err := httpx.SecureClient(6 * time.Second).Do(req)
	if err != nil {
		return ""
	}
	defer func() { httpx.Drain(resp.Body); _ = resp.Body.Close() }()
	var payload struct {
		OK       bool `json:"ok"`
		Messages []struct {
			User  string `json:"user"`
			BotID string `json:"bot_id"`
			Text  string `json:"text"`
		} `json:"messages"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 32<<10)).Decode(&payload) != nil || !payload.OK || len(payload.Messages) <= 1 {
		return ""
	}
	var b strings.Builder
	b.WriteString("Prior Slack thread context:\n")
	for _, m := range payload.Messages {
		who := m.User
		if m.BotID != "" {
			who = "Fulcrum"
		}
		line := strings.TrimSpace(m.Text)
		if line == "" {
			continue
		}
		fmt.Fprintf(&b, "- %s: %s\n", nonEmpty(who, "user"), trimRunes(line, 240))
	}
	return strings.TrimSpace(b.String())
}

func postSlackResponseURL(ctx context.Context, responseURL, text string) bool {
	if strings.TrimSpace(responseURL) == "" {
		return false
	}
	body, err := json.Marshal(map[string]any{
		"text":             text,
		"replace_original": false,
		"response_type":    "in_channel",
	})
	if err != nil {
		return false
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, responseURL, bytes.NewReader(body))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := httpx.SecureClient(6 * time.Second).Do(req)
	if err != nil {
		return false
	}
	httpx.Drain(resp.Body)
	_ = resp.Body.Close()
	return resp.StatusCode/100 == 2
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
		ResponseURL string `json:"response_url"`
		Actions     []struct {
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
		if ch != "" && ts != "" {
			s.postSlackReply(ctx, botToken, map[string]any{
				"channel":   ch,
				"thread_ts": ts,
				"text":      text,
			})
			return
		}
		_ = postSlackResponseURL(ctx, p.ResponseURL, text)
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

	case "fulcrum_send_currency_pr", "fulcrum_send_cart_pr":
		rec, ok := s.GetIncident(act.Value)
		if !ok || !demoID(rec.ScenarioID) {
			return
		}
		updated, err := s.SendIncidentPRToGitHub(ctx, rec.ID, "slack:"+actor)
		if err != nil {
			reply(err.Error())
			return
		}
		reply(updated.PullRequest.Title + " " + updated.PullRequest.URL)
	case "fulcrum_open_merge_pr":
		reply(fmt.Sprintf("🛠️ @%s triggered automated fix PR & merge via *app/fulcrum-sre*…", actor))
		s.handleSlackOpenAndMerge(ctx, botToken, ch, ts, act.Value, actor, true)

	case "fulcrum_investigate_incident":
		incID := nonEmpty(act.Value, s.incidentByThreadOrTrigger(ts, ""))
		var incPtr *IncidentRecord
		if r, ok := s.GetIncident(incID); ok {
			incPtr = r
		}
		if incPtr != nil && demoID(incPtr.ScenarioID) {
			brief, _ := incidentBrief(incPtr, "podchaos deployments storefront frontend_logs")
			reply(brief)
			return
		}
		ans := s.AnswerSlackQuestion(ctx, "Summarize root cause, failing pods, and exact Grafana impact for this incident.", incPtr)
		reply(fmt.Sprintf("🔎 *Lory diagnosis* (requested by @%s):\n%s", actor, ans))
	}
}

func buildIncidentSlackBlocksWithGrafana(rec *IncidentRecord, grafBase string) []any {
	sev := strings.ToUpper(nonEmpty(rec.Severity, "HIGH"))
	emoji := "⚠️"
	switch strings.ToLower(rec.Severity) {
	case "critical":
		emoji = "🚨"
	case "medium":
		emoji = "🟠"
	case "low", "info":
		emoji = "ℹ️"
	}
	wl := nonEmpty(rec.Workload, "currencyservice")
	ns := nonEmpty(rec.Namespace, "boutique")
	title := fmt.Sprintf("%s %s · %s/%s", emoji, nonEmpty(rec.AlertName, "Incident"), ns, wl)
	if rec.AlertName == "BoutiqueStorefrontHTTP500" {
		title = "🚨 Critical Incident · Online Boutique Storefront 500"
	}
	if len(title) > 140 {
		title = title[:137] + "…"
	}
	grafBase = strings.TrimRight(strings.TrimSpace(grafBase), "/")
	if grafBase == "" {
		grafBase = "http://127.0.0.1:3001"
	}
	grafURL := grafBase + "/d/google-online-boutique/google-online-boutique-microservices"
	wbBase := strings.TrimRight(nonEmpty(os.Getenv("FULCRUM_WORKBENCH_URL"), "http://127.0.0.1:8080"), "/")
	wbURL := wbBase + "/?workspace=investigations&incident=" + rec.ID

	impact := fmt.Sprintf("💥 *Impact:* `%s/%s` triggered `%s` — investigating live pods, events & Grafana metrics.", ns, wl, rec.AlertName)
	if rec.AlertName == "BoutiqueStorefrontHTTP500" {
		impact = fmt.Sprintf("💥 *Impact:* `GET http://127.0.0.1:8081/` is returning *HTTP 500* (`could not retrieve currencies` / gRPC `Unavailable`).\n🔎 *Suspected dependency:* `%s` — checking replica readiness, pod restarts & live Grafana panels.", wl)
	}

	prAction, prLabel := "fulcrum_open_merge_pr", "🛠️ Open & Merge Fix PR"
	if rec.ScenarioID == cartDemoID {
		prAction, prLabel = "fulcrum_send_cart_pr", "Open cart fallback PR"
		impact = "The isolated storefront on port 8084 returned HTTP 500. Checking cart readiness, frontend logs and Prometheus."
	} else if rec.ScenarioID == currencyDemoID {
		prAction, prLabel = "fulcrum_send_currency_pr", "Open currency fallback PR"
		impact = "The homepage probe reported HTTP 500. Checking the currency experiment, deployment readiness and the current storefront response."
	}
	return []any{
		map[string]any{
			"type": "header",
			"text": map[string]any{"type": "plain_text", "text": title, "emoji": true},
		},
		map[string]any{
			"type": "section",
			"fields": []map[string]string{
				{"type": "mrkdwn", "text": fmt.Sprintf("*Service:*\n`%s/%s`", ns, wl)},
				{"type": "mrkdwn", "text": fmt.Sprintf("*Severity:*\n%s `%s`", emoji, sev)},
				{"type": "mrkdwn", "text": fmt.Sprintf("*Incident ID:*\n`%s`", rec.ID)},
				{"type": "mrkdwn", "text": fmt.Sprintf("*Alert:*\n`%s`", nonEmpty(rec.AlertName, "Alert"))},
			},
		},
		map[string]any{
			"type": "section",
			"text": map[string]string{"type": "mrkdwn", "text": impact},
		},
		map[string]any{
			"type": "actions",
			"elements": []map[string]any{
				{
					"type":      "button",
					"style":     "primary",
					"action_id": prAction,
					"value":     rec.ID,
					"text":      map[string]any{"type": "plain_text", "text": prLabel, "emoji": true},
				},
				{
					"type":      "button",
					"action_id": "fulcrum_investigate_incident",
					"value":     rec.ID,
					"text":      map[string]any{"type": "plain_text", "text": "🔎 Investigate", "emoji": true},
				},
				{
					"type": "button",
					"url":  grafURL,
					"text": map[string]any{"type": "plain_text", "text": "📈 Grafana", "emoji": true},
				},
				{
					"type": "button",
					"url":  wbURL,
					"text": map[string]any{"type": "plain_text", "text": "🧭 Open Fulcrum", "emoji": true},
				},
			},
		},
		map[string]any{
			"type": "context",
			"elements": []map[string]string{
				{"type": "mrkdwn", "text": "🤖 *Fulcrum AI SRE*  ·  📊 Prometheus + Grafana correlated  ·  💬 Reply in thread to chat with Lory"},
			},
		},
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

	// Reply inside an incident thread: handle explicit PR push/merge or capture full thread context & answer.
	if e.ThreadTS != "" {
		if incID, accept := s.acceptThreadMessage(ch, e.ThreadTS, e.TS); accept {
			if isMergePRPhrase(lower) {
				s.handleSlackOpenAndMerge(ctx, botToken, ch, e.ThreadTS, incID, user, isSendPRPhrase(lower))
				return
			}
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
						"text":      fmt.Sprintf("✅ Opened live GitHub PR #%d (`app/fulcrum-sre`): %s", rec.PullRequest.Number, rec.PullRequest.URL),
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
			threadCtx := fetchSlackThreadContext(ctx, botToken, ch, e.ThreadTS)
			qWithCtx := question
			if threadCtx != "" {
				qWithCtx = threadCtx + "\n\nLatest question: " + question
			}
			rec, _ := s.GetIncident(incID)
			answer := s.AnswerSlackQuestion(ctx, qWithCtx, rec)
			if err := slackPostJSON(ctx, botToken, "chat.postMessage", map[string]any{
				"channel":   ch,
				"thread_ts": e.ThreadTS,
				"text":      answer,
			}); err != nil {
				answer = "Slack delivery failed. " + err.Error()
			}
			s.recordSlackQA(incID, user, "", answer)
		}
		return
	}

	// Channel-level messages need an explicit @mention; DMs are always answered.
	if e.Type != "app_mention" && !isDM {
		return
	}

	if isMergePRPhrase(lower) {
		s.handleSlackOpenAndMerge(ctx, botToken, ch, threadRoot, "", user, isSendPRPhrase(lower))
		return
	}

	if isSendPRPhrase(lower) {
		rec, err := s.SendIncidentPRToGitHub(ctx, "", "slack:"+user)
		msg := ""
		if err != nil {
			msg = fmt.Sprintf("⚠️ Could not open GitHub PR: %s", err.Error())
		} else if rec != nil && rec.PullRequest != nil {
			msg = fmt.Sprintf("🐙 Opened live GitHub PR #%d (`app/fulcrum-sre`) for `%s`:\n%s", rec.PullRequest.Number, rec.Title, rec.PullRequest.URL)
		}
		s.postSlackReply(ctx, botToken, map[string]any{
			"channel":   ch,
			"thread_ts": threadRoot,
			"text":      msg,
		})
		return
	}

	// Guarded recovery verbs still require the Approve button or explicit PR merge.
	if strings.Contains(lower, "fix") || strings.Contains(lower, "recover") || strings.Contains(lower, "restart") {
		s.postSlackReply(ctx, botToken, map[string]any{
			"channel":   ch,
			"thread_ts": threadRoot,
			"text":      "🛡️ Guarded human-in-the-loop rule: say `open a pr and merge it` (or click **Approve** in the Fulcrum Dashboard) before any recovery runs. I can still answer questions right here.",
		})
		return
	}

	// Explicit investigation request: "@fulcrum investigate …" / "run investigation".
	if strings.Contains(lower, "investigate") || strings.Contains(lower, "investigation") {
		ns := nonEmpty(strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_NAMESPACE")), dockerNamespace)
		workload := "checkout-api"
		if strings.TrimSpace(os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT")) != "" {
			workload = "currencyservice"
		}
		s.postSlackReply(ctx, botToken, map[string]any{
			"channel":   ch,
			"thread_ts": threadRoot,
			"text":      fmt.Sprintf("🔎 Fulcrum is investigating `%s/%s` over live Kubernetes, Prometheus/Grafana metrics, and recent commits…", ns, workload),
		})
		_, _ = s.TriggerInvestigation(ctx, TriggerRequest{
			AlertName: "SlackTriggeredInvestigation",
			Namespace: ns,
			Workload:  workload,
			Severity:  "critical",
			Prompt:    fmt.Sprintf("Slack mention request: %q. Inspect live readiness, Prometheus/Grafana metrics, logs, and recent changes.", question),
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

func isMergePRPhrase(lower string) bool {
	return strings.Contains(lower, "merge pr") ||
		strings.Contains(lower, "merge the pr") ||
		strings.Contains(lower, "merge it") ||
		strings.Contains(lower, "merge fix")
}

func (s *Service) handleSlackOpenAndMerge(ctx context.Context, botToken, ch, threadTS, incID, user string, openFirst bool) {
	var prNum int
	var prURL string
	if openFirst {
		rec, err := s.SendIncidentPRToGitHub(ctx, incID, "slack:"+user)
		if err != nil {
			s.postSlackReply(ctx, botToken, map[string]any{"channel": ch, "thread_ts": threadTS, "text": "⚠️ Could not open PR: " + err.Error()})
			return
		}
		if rec != nil && rec.PullRequest != nil {
			prNum = rec.PullRequest.Number
			prURL = rec.PullRequest.URL
		}
	}
	if prNum <= 0 {
		s.mu.RLock()
		for _, id := range s.order {
			if r := s.incidents[id]; r != nil && r.PullRequest != nil && r.PullRequest.State == "open" && r.PullRequest.Number > 0 {
				prNum = r.PullRequest.Number
				prURL = r.PullRequest.URL
				break
			}
		}
		s.mu.RUnlock()
	}
	if prNum <= 0 {
		s.postSlackReply(ctx, botToken, map[string]any{"channel": ch, "thread_ts": threadTS, "text": "⚠️ No open PR found — say `open a pr and merge it` to create & merge one."})
		return
	}
	merged, err := s.MergePR(ctx, prNum, "slack:"+user)
	if err != nil {
		s.postSlackReply(ctx, botToken, map[string]any{"channel": ch, "thread_ts": threadTS, "text": fmt.Sprintf("⚠️ Failed to merge PR #%d: %s", prNum, err.Error())})
		return
	}
	if merged != nil && merged.ScenarioID == cartDemoID {
		s.postSlackReply(ctx, botToken, map[string]any{"channel": ch, "thread_ts": threadTS, "text": "Cart PR merged. Run demo-cart recover to remove the cart fault. " + prURL})
		return
	}
	s.postSlackReply(ctx, botToken, map[string]any{
		"channel":   ch,
		"thread_ts": threadTS,
		"text":      fmt.Sprintf("✅ Opened & merged PR #%d (`app/fulcrum-sre`), updated Learning Loop KB, and recovered Online Boutique!\n%s", prNum, prURL),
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
	slack, _ := notify.SplitSlack(s.liveNotifier)
	var localMsgs []SlackChannelMessage
	for _, id := range s.order {
		rec := s.incidents[id]
		if rec == nil || rec.SlackCard == nil {
			continue
		}
		localMsgs = append(localMsgs, SlackChannelMessage{
			TS:        rec.SlackCard.MessageTS,
			Timestamp: rec.StartedAt,
			Author:    "Fulcrum APP",
			IsBot:     true,
			Channel:   rec.SlackCard.Channel,
			Text:      nonEmpty(rec.SlackCard.AlertText, rec.Title),
			Source:    "local_card",
		})
		for _, rep := range rec.SlackCard.ThreadReplies {
			localMsgs = append(localMsgs, SlackChannelMessage{
				TS:        rep.ID,
				Timestamp: rep.Timestamp,
				Author:    rep.Author,
				IsBot:     rep.Role == "fulcrum",
				Channel:   rec.SlackCard.Channel,
				Text:      rep.Text,
				Source:    "local_thread",
			})
		}
	}
	s.mu.RUnlock()

	out := SlackActivitySnapshot{
		Channel:      nonEmpty(channel, "#sre-incidents"),
		SlackLive:    slack != nil,
		Messages:     []SlackChannelMessage{},
		GitHubRepo:   repo,
		PullRequests: []ghforge.RepoPullSummary{},
	}

	var wg sync.WaitGroup
	var liveMsgs []SlackChannelMessage
	var repoPRs []ghforge.RepoPullSummary
	if botToken != "" && channel != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if msgs, err := fetchSlackChannelHistory(ctx, botToken, channel); err == nil {
				liveMsgs = msgs
			} else if s.log != nil {
				s.log.Warn("slack history fetch failed", "channel", channel, "err", err)
			}
		}()
	}
	if lister, ok := forge.(githubPRLister); ok && repo != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if prs, err := lister.ListRepoPullRequests(ctx, repo, 10); err == nil {
				repoPRs = prs
			}
		}()
	}
	wg.Wait()
	if len(liveMsgs) > 0 {
		out.Messages = append(out.Messages, liveMsgs...)
	} else {
		out.Messages = localMsgs
	}
	if len(repoPRs) > 0 {
		out.PullRequests = repoPRs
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
