// SPDX-License-Identifier: Apache-2.0
package notify

import (
	"context"
	"errors"
	"net/url"
	"os"
	"strings"

	"github.com/shree1071/fulcrum/internal/providers"
)

// IncidentSlack keeps Slack receipts separate from the success of other sinks.
type IncidentSlack struct {
	bot  *SlackBot
	hook *Slack
}

func SplitSlack(n providers.Notifier) (*IncidentSlack, providers.Notifier) {
	switch v := n.(type) {
	case *SlackBot:
		return &IncidentSlack{bot: v}, nil
	case *Slack:
		return &IncidentSlack{hook: v}, nil
	case *Multi:
		for i, child := range v.notifiers {
			if slack, nested := SplitSlack(child); slack != nil {
				rest := NewMulti(v.log)
				rest.Add(v.notifiers[:i]...)
				if nested != nil {
					rest.Add(nested)
				}
				rest.Add(v.notifiers[i+1:]...)
				return slack, rest
			}
		}
	}
	return nil, n
}

func (s *IncidentSlack) Alert(ctx context.Context, id, text string) (string, error) {
	return s.AlertWithBlocks(ctx, id, text, nil)
}

// AlertWithBlocks sends an incident root alert with optional Slack Block Kit
// blocks (headers, fields, emojis, and interactive buttons) while keeping text
// as the notification fallback.
func (s *IncidentSlack) AlertWithBlocks(ctx context.Context, id, text string, blocks []any) (string, error) {
	payload := map[string]any{"text": escapeMrkdwn(text), "mrkdwn": true, "unfurl_links": false}
	if len(blocks) > 0 {
		payload["blocks"] = blocks
	} else {
		// Only link to an operator-configured UI. Never derive a destination from an incoming alert.
		base, err := url.Parse(strings.TrimSpace(os.Getenv("FULCRUM_WORKBENCH_URL")))
		if err == nil && base.Hostname() != "" && base.User == nil && base.RawQuery == "" && base.Fragment == "" &&
			(base.Scheme == "https" || base.Scheme == "http" && (base.Hostname() == "localhost" || base.Hostname() == "127.0.0.1")) {
			base.Path = strings.TrimSuffix(base.Path, "/") + "/"
			base.RawQuery = "workspace=investigations&incident=" + url.QueryEscape(id)
			payload["blocks"] = []any{
				map[string]any{"type": "section", "text": map[string]string{"type": "plain_text", "text": text}},
				map[string]any{"type": "section", "text": map[string]string{"type": "mrkdwn", "text": "<" + base.String() + "|View incident graph in Fulcrum>"}},
			}
		}
	}
	if s.hook != nil {
		return "", s.hook.post(ctx, payload)
	}
	ts, err := s.bot.post(ctx, payload)
	if err != nil {
		return "", err
	}
	if ts == "" {
		return "", errors.New("missing Slack alert receipt")
	}
	if s.bot.Threads != nil {
		s.bot.Threads.Register("slack", ts, s.bot.channel, providers.Investigation{WorkbenchID: id})
	}
	return ts, nil
}

func (s *IncidentSlack) Result(ctx context.Context, root string, inv providers.Investigation) error {
	if s.hook != nil {
		return s.hook.Deliver(ctx, inv)
	}
	if root == "" {
		return errors.New("missing Slack root")
	}
	return s.bot.deliver(ctx, inv, root)
}

func (s *IncidentSlack) Failed(ctx context.Context, root, id string) error {
	text := "Investigation " + escapeMrkdwn(id) + " failed. Open Fulcrum to review the evidence."
	if s.hook != nil {
		return s.hook.DeliverLine(ctx, text)
	}
	if root == "" {
		return errors.New("missing Slack root")
	}
	return s.bot.ReplyInThread(ctx, root, "", text)
}
