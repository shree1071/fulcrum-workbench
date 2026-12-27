// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	"context"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/shree1071/fulcrum/internal/redact"
)

// acceptThreadMessage collapses message/app_mention pairs and Socket Mode retries.
func (s *Service) acceptThreadMessage(channel, root, ts string) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	meta, ok := s.slackThreadMeta[root]
	if !ok || meta.channel != channel || ts == "" {
		return "", false
	}
	if s.slackSeen == nil {
		s.slackSeen = make(map[string]time.Time)
	}
	now := time.Now()
	for id, expiry := range s.slackSeen {
		if now.After(expiry) {
			delete(s.slackSeen, id)
		}
	}
	id := channel + "/" + ts
	if _, ok := s.slackSeen[id]; ok {
		return "", false
	}
	s.slackSeen[id] = now.Add(15 * time.Minute)
	return meta.incidentID, true
}

// sendThreadReply uses only the channel recorded by the live delivery. Never
// redirect an old draft to a newer incident or a webhook placeholder.
func (s *Service) sendThreadReply(ctx context.Context, req SlackInteractRequest) error {
	text := redact.Secrets(strings.TrimSpace(req.Text))
	if text == "" || len(text) > 3500 {
		return errors.New("enter a Slack reply of up to 3500 bytes")
	}
	s.mu.RLock()
	meta, ok := s.slackThreadMeta[req.ThreadTS]
	rec := s.incidents[req.IncidentID]
	linked := ok && meta.channel != "" && meta.incidentID == req.IncidentID && rec != nil && rec.SlackCard != nil && rec.SlackCard.DeliveredLive && rec.SlackCard.MessageTS == req.ThreadTS && rec.SlackCard.Channel == meta.channel
	s.mu.RUnlock()
	token := strings.TrimSpace(os.Getenv("SLACK_BOT_TOKEN"))
	if !linked || token == "" {
		return errors.New("no matching live Slack thread, refresh this incident")
	}
	if err := slackPostJSON(ctx, token, "chat.postMessage", map[string]any{
		"channel": meta.channel, "thread_ts": req.ThreadTS, "text": text, "mrkdwn": false, "unfurl_links": false, "unfurl_media": false,
	}); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies, SlackThreadReply{ID: newRandID("msg"), Author: "Workbench", Role: "engineer", Text: text, Timestamp: time.Now().UTC().Format(time.RFC3339)})
	return nil
}
