// SPDX-License-Identifier: Apache-2.0

package uiapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/shree1071/fulcrum/internal/action"
	"github.com/shree1071/fulcrum/internal/catalog"
	"github.com/shree1071/fulcrum/internal/config"
	"github.com/shree1071/fulcrum/internal/curator"
	"github.com/shree1071/fulcrum/internal/investigate"
	"github.com/shree1071/fulcrum/internal/mcp"
	"github.com/shree1071/fulcrum/internal/model/gemini"
	"github.com/shree1071/fulcrum/internal/notify"
	"github.com/shree1071/fulcrum/internal/outcome"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/redact"
	"github.com/shree1071/fulcrum/internal/slackcard"
	"github.com/shree1071/fulcrum/internal/thread"
)

const (
	defaultGeminiModel = "gemini-2.5-flash"
)

// Options configures the fulcrum workbench UI API Service.
type Options struct {
	WorkDir        string
	CatalogDir     string
	GeminiModel    string
	GeminiKeyEnv   string
	Actions        *action.Approvals
	LiveNotifier   providers.Notifier
	LiveForge      providers.CurationForge
	ActionPolicy   *action.Policy
	Log            *slog.Logger
	ForceOffline   bool
	SilenceWindows []time.Duration
}

// Service coordinates fulcrum investigations, approvals, Slack card mirroring,
// OKF KB PR curation, and baseline comparison evaluation for the UI.
type Service struct {
	prMu           sync.Mutex
	workDir        string
	kbDir          string
	geminiModel    string
	geminiKeyEnv   string
	forceOffline   bool
	silenceWindows []time.Duration
	log            *slog.Logger

	catalog      *catalog.Catalog
	recallGate   *investigate.Recall
	ledger       *outcome.Ledger
	forge        *SimForge
	curator      *curator.Curator
	approvals    *action.Approvals
	actionPolicy *action.Policy
	liveNotifier providers.Notifier
	githubForge  providers.CurationForge
	githubRepo   string
	audit        *AuditTrail
	// chatModel overrides the model used by the workbench chat agent. Nil in
	// production (the live Gemini client is used); tests inject a scripted model.
	chatModel providers.ModelProvider

	mu              sync.RWMutex
	incidents       map[string]*IncidentRecord
	order           []string
	actionToInc     map[string]string
	prToInc         map[int]string
	slackThreads    map[string]string
	slackThreadMeta map[string]slackThreadInfo
	slackSeen       map[string]time.Time
	rawActions      map[string]providers.Action
	lastChatInc     *IncidentRecord
	lastReport      *EvalCompareReport
	webhook         *webhookState
	totalRetries    int
	mcpServer       *mcp.Server
	mcpConns        map[string]*managedMCPServer
	connState       map[string]connectorOverride
	composioKey     string
	promURL         string
	grafanaURL      string
	grafanaToken    string
	grafanaDSUID    string
	grafCacheMu     sync.Mutex
	grafCacheAt     time.Time
	grafCacheDash   []grafanaDashboardSummary
	subscribers     map[chan SSEEvent]struct{}
	subMu           sync.Mutex
}

// NewService constructs a ready-to-serve workbench Service.
func NewService(opts Options) (*Service, error) {
	if opts.Log == nil {
		opts.Log = slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
	}
	workDir := opts.WorkDir
	if workDir == "" {
		workDir = filepath.Join(os.TempDir(), "fulcrum-workbench")
	}
	kbDir := opts.CatalogDir
	if kbDir == "" {
		kbDir = filepath.Join(workDir, "kb")
	}
	if err := os.MkdirAll(filepath.Join(kbDir, "incidents"), 0o750); err != nil {
		return nil, fmt.Errorf("create kb dir: %w", err)
	}
	ledgerPath := filepath.Join(workDir, "outcome.jsonl")
	ledger, err := outcome.NewWithMaxEvents(ledgerPath, outcome.DefaultMaxEvents)
	if err != nil {
		return nil, fmt.Errorf("open outcome ledger: %w", err)
	}
	ledger.SetMaxSilenceWindow(24 * time.Hour)

	cat, err := catalog.New(kbDir)
	if err != nil {
		cat = catalog.NewEmpty()
	}

	modelName := opts.GeminiModel
	if modelName == "" {
		if envM := os.Getenv("fulcrum_GEMINI_MODEL"); envM != "" {
			modelName = envM
		} else {
			modelName = defaultGeminiModel
		}
	}
	keyEnv := opts.GeminiKeyEnv
	if keyEnv == "" {
		keyEnv = "GEMINI_API_KEY"
	}

	policy := opts.ActionPolicy
	if policy == nil {
		policy = action.New(config.ActionPolicy{
			Mode: config.ActionApprove,
			Allow: config.ActionAllow{
				ReversibleOnly: true,
				MaxBlastRadius: 5,
				Namespaces:     []string{"boutique", "apps", "demo", "tooling", "monitoring", dockerNamespace},
			},
			RevertPR: config.RevertPRPolicy{
				Enabled:      true,
				AllowedRepos: []string{"online-boutique/gitops"},
			},
		})
	}
	approvals := opts.Actions
	if approvals == nil {
		approvals = action.NewApprovals(SimExecutor{}, policy, nil, opts.Log)
	}

	simForge := NewSimForge(kbDir, cat, opts.LiveForge)
	cur := &curator.Curator{
		Forge:         simForge,
		Catalog:       cat,
		DupScore:      5.0,
		MinConfidence: 0.65,
		SkipVerdicts:  map[providers.Verdict]bool{providers.VerdictNoAction: true},
		Confirmations: ledger,
		Log:           opts.Log,
	}

	silenceWins := opts.SilenceWindows
	if len(silenceWins) == 0 {
		silenceWins = []time.Duration{1 * time.Hour, 4 * time.Hour, 24 * time.Hour}
	}

	svc := &Service{
		workDir:         workDir,
		kbDir:           kbDir,
		geminiModel:     modelName,
		geminiKeyEnv:    keyEnv,
		forceOffline:    opts.ForceOffline,
		silenceWindows:  silenceWins,
		log:             opts.Log,
		catalog:         cat,
		ledger:          ledger,
		forge:           simForge,
		curator:         cur,
		approvals:       approvals,
		actionPolicy:    policy,
		liveNotifier:    opts.LiveNotifier,
		audit:           NewAuditTrail(),
		incidents:       make(map[string]*IncidentRecord),
		actionToInc:     make(map[string]string),
		prToInc:         make(map[int]string),
		slackThreads:    make(map[string]string),
		slackThreadMeta: make(map[string]slackThreadInfo),
		rawActions:      make(map[string]providers.Action),
		mcpConns:        make(map[string]*managedMCPServer),
		connState:       make(map[string]connectorOverride),
		subscribers:     make(map[chan SSEEvent]struct{}),
	}
	svc.initBuiltinMCP()
	svc.recallGate = &investigate.Recall{
		Catalog:              cat,
		MinScore:             0.001,
		SoloFloor:            0.001,
		MarginGap:            0.05,
		RequireWorkloadMatch: true,
		OutcomePrior:         2.0,
		OutcomeFloor:         0.5,
		Outcome:              ledger,
		Log:                  opts.Log,
	}
	return svc, nil
}

// SetLiveNotifier attaches or replaces the live chat notifier after construction.
func (s *Service) SetLiveNotifier(n providers.Notifier) {
	s.mu.Lock()
	s.liveNotifier = n
	s.mu.Unlock()
}

// SetChatModel overrides the chat agent's model. Intended for tests.
func (s *Service) SetChatModel(m providers.ModelProvider) {
	s.mu.Lock()
	s.chatModel = m
	s.mu.Unlock()
}

func (s *Service) chatModelOrLive() providers.ModelProvider {
	s.mu.RLock()
	m := s.chatModel
	s.mu.RUnlock()
	if m != nil {
		return m
	}
	return s.newLiveGeminiClient()
}

func (s *Service) hasChatModelOverride() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.chatModel != nil
}

func (s *Service) geminiAPIKeys() []string {
	if s.forceOffline {
		return nil
	}
	var out []string
	seen := make(map[string]bool)
	add := func(raw string) {
		for _, part := range strings.Split(raw, ",") {
			k := strings.TrimSpace(part)
			if k == "" || seen[k] {
				continue
			}
			seen[k] = true
			out = append(out, k)
		}
	}
	add(os.Getenv(s.geminiKeyEnv))
	add(os.Getenv("GEMINI_API_KEYS"))
	add(os.Getenv("GEMINI_FALLBACK_KEYS"))
	return out
}

func (s *Service) geminiAPIKey() string {
	keys := s.geminiAPIKeys()
	if len(keys) == 0 {
		return ""
	}
	return keys[0]
}

func (s *Service) newLiveGeminiClient() *gemini.Client {
	keys := s.geminiAPIKeys()
	primary := ""
	var fallbacks []string
	if len(keys) > 0 {
		primary = keys[0]
		if len(keys) > 1 {
			fallbacks = keys[1:]
		}
	}
	return gemini.New("", s.geminiModel, primary, 4096, "").WithFallbackKeys(fallbacks)
}

func (s *Service) buildScenarioModel(f scenarioFixture, liveMode, simulate429 bool) (providers.ModelProvider, *retryingModel) {
	var base providers.ModelProvider
	if liveMode {
		base = s.newLiveGeminiClient()
	} else {
		base = &fallbackScriptedModel{fixture: f}
	}
	inject := 0
	if simulate429 {
		inject = 2
	}
	rm := &retryingModel{inner: base, inject429s: inject}
	return rm, rm
}

// Subscribe registers an SSE listener channel.
func (s *Service) Subscribe() chan SSEEvent {
	ch := make(chan SSEEvent, 32)
	s.subMu.Lock()
	s.subscribers[ch] = struct{}{}
	s.subMu.Unlock()
	return ch
}

// Unsubscribe removes an SSE listener channel.
func (s *Service) Unsubscribe(ch chan SSEEvent) {
	s.subMu.Lock()
	delete(s.subscribers, ch)
	s.subMu.Unlock()
	close(ch)
}

func (s *Service) emit(eventType, incidentID string, payload any) {
	ev := SSEEvent{
		Type:       eventType,
		IncidentID: incidentID,
		Payload:    payload,
		Timestamp:  time.Now().UTC().Format(time.RFC3339),
	}
	s.subMu.Lock()
	for ch := range s.subscribers {
		select {
		case ch <- ev:
		default:
		}
	}
	s.subMu.Unlock()
}

// State returns the current system status, scenario catalog, and audit trail.
func (s *Service) State() SystemState {
	s.mu.RLock()
	slack, _ := notify.SplitSlack(s.liveNotifier)
	retries := s.totalRetries
	s.mu.RUnlock()

	mode := "offline_replay"
	configured := s.geminiAPIKey() != ""
	if configured {
		mode = "live_gemini"
	}
	fixtures := builtinScenarios()
	specs := make([]ScenarioSpec, 0, len(fixtures))
	for _, f := range fixtures {
		specs = append(specs, f.Spec)
	}
	return SystemState{
		CartDemo:              configured && os.Getenv("FULCRUM_GRAPH_KUBE_CONTEXT") == labContext && os.Getenv("FULCRUM_GRAPH_NAMESPACE") == "boutique",
		Mode:                  mode,
		GeminiConfigured:      configured,
		GeminiModel:           s.geminiModel,
		SlackLive:             slack != nil,
		ForgeLive:             s.forge.LiveForge != nil || s.githubForge != nil,
		GitHubRepo:            s.githubRepo,
		ActionsMode:           "approve (dry-run supported, fail-closed)",
		CatalogEntries:        s.catalog.Len(),
		RateLimitRetriesTotal: retries,
		Scenarios:             specs,
		AuditLog:              s.audit.List(),
	}
}

// TriggerRequest starts an investigation from a scenario ID or custom alert payload.
type TriggerRequest struct {
	ScenarioID       string   `json:"scenario_id"`
	AlertName        string   `json:"alert_name"`
	Namespace        string   `json:"namespace"`
	Workload         string   `json:"workload"`
	Severity         string   `json:"severity"`
	Prompt           string   `json:"prompt"`
	InjectMissingLog bool     `json:"inject_missing_logs"`
	Simulate429      bool     `json:"simulate_429"`
	ForceOffline     bool     `json:"force_offline"`
	ExtraAlerts      []string `json:"extra_alerts"`
}

// TriggerInvestigation creates an incident record and runs fulcrum's real loop asynchronously.
func (s *Service) TriggerInvestigation(ctx context.Context, req TriggerRequest) (*IncidentRecord, error) {
	fixture, ok := findScenario(req.ScenarioID)
	if !ok {
		if req.Prompt == "" {
			return nil, fmt.Errorf("unknown scenario %q and empty custom prompt", req.ScenarioID)
		}
		fixture = customScenarioFixture(req)
	}
	if req.AlertName != "" {
		fixture.Spec.AlertName = req.AlertName
	}
	if req.Namespace != "" {
		fixture.Spec.Namespace = req.Namespace
	}
	if req.Workload != "" {
		fixture.Spec.Workload = req.Workload
	}
	if req.Prompt != "" {
		fixture.Spec.Prompt = req.Prompt
	}

	incID := newRandID("inc")
	liveMode := s.geminiAPIKey() != "" && !req.ForceOffline
	mode := "offline_replay"
	if liveMode {
		mode = "live_gemini"
	}
	sim429 := req.Simulate429 || fixture.Spec.Simulates429
	if sim429 && !liveMode {
		mode = "simulated_429"
	}
	if !ok && liveMode && !sim429 && !req.InjectMissingLog && (currencyDemoTrigger(req) || cartDemoTrigger(req)) {
		fixture.Spec.ID = currencyDemoID
		if cartDemoTrigger(req) {
			fixture.Spec.ID = cartDemoID
		}
		fixture.Spec.Environment = "lab"
		fixture.Spec.Category = "dependency-outage"
	}
	triggerKey := fmt.Sprintf("%s/%s:%s", fixture.Spec.Namespace, fixture.Spec.Workload, fixture.Spec.AlertName)
	coalesced := append([]string(nil), fixture.Spec.CoalescedAlerts...)
	coalesced = append(coalesced, req.ExtraAlerts...)

	rec := &IncidentRecord{
		ID:                 incID,
		ScenarioID:         fixture.Spec.ID,
		FaultCategory:      fixture.Spec.Category,
		Title:              fixture.Spec.Name,
		AlertName:          fixture.Spec.AlertName,
		Severity:           fixture.Spec.Severity,
		Environment:        fixture.Spec.Environment,
		Namespace:          fixture.Spec.Namespace,
		Workload:           fixture.Spec.Workload,
		TriggerKey:         triggerKey,
		CoalescedWorkloads: coalesced,
		Status:             "investigating",
		Mode:               mode,
		Model:              s.geminiModel,
		StartedAt:          time.Now().UTC().Format(time.RFC3339),
		Steps:              []ToolEvent{},
		Actions:            []ActionView{},
		RuledOut:           []string{},
		DataGaps:           []string{},
		Unresolved:         []string{},
		DiagnosisReview:    DiagnosisReview{Status: DiagnosisPending},
	}

	grafBase := strings.TrimRight(s.observabilityConfig().grafanaURL, "/")
	if grafBase == "" {
		grafBase = "http://127.0.0.1:3001"
	}
	s.mu.Lock()
	slack, _ := notify.SplitSlack(s.liveNotifier)
	status := "local"
	if slack != nil {
		status = "sending"
	}
	alertText := fmt.Sprintf("[%s] %s · %s/%s · %s · Investigating", rec.Severity, rec.AlertName, rec.Namespace, rec.Workload, incID)
	if rec.AlertName == "BoutiqueStorefrontHTTP500" {
		alertText = strings.Join([]string{
			fmt.Sprintf("🚨 *Online Boutique Storefront HTTP 500* · `%s/%s`", rec.Namespace, nonEmpty(rec.Workload, "currencyservice")),
			"",
			"• *Impact:* `GET http://127.0.0.1:8081/` is returning `HTTP 500` (`could not retrieve currencies` / gRPC `Unavailable`).",
			fmt.Sprintf("• *Suspected dependency:* `%s` — verify replica readiness, pod restarts, and frontend gRPC lookup errors.", nonEmpty(rec.Workload, "currencyservice")),
			fmt.Sprintf("• *Incident:* `%s` · severity: `%s`", incID, strings.ToUpper(rec.Severity)),
			fmt.Sprintf("• *Grafana Dashboard:* %s/d/google-online-boutique/google-online-boutique-microservices", grafBase),
			"",
			"Open *Fulcrum → Incidents* for live charts & postmortem, or reply `@fulcrum open a pr and merge it` to remediate.",
		}, "\n")
	}
	if demoID(rec.ScenarioID) {
		alertText = fmt.Sprintf("Storefront probe reported HTTP 500. Checking %s/%s for %s. Reply in this thread with send pr to request a review.", rec.Namespace, rec.Workload, rec.ID)
	}
	alertBlocks := buildIncidentSlackBlocksWithGrafana(rec, grafBase)
	rec.SlackCard = &SlackCardState{
		AlertStatus:   status,
		AlertText:     alertText,
		ThreadReplies: []SlackThreadReply{},
		Payload:       map[string]any{"blocks": alertBlocks},
	}
	s.incidents[incID] = rec
	s.order = append([]string{incID}, s.order...)
	s.mu.Unlock()
	created, _ := s.GetIncident(incID)
	s.emit("incident_started", incID, created)
	go func() {
		if slack != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
			ts, err := slack.AlertWithBlocks(ctx, incID, created.SlackCard.AlertText, alertBlocks)
			cancel()
			s.mu.Lock()
			card := rec.SlackCard
			card.AlertStatus = "failed"
			if err == nil {
				card.AlertStatus = "sent"
				card.DeliveredLive = true
				card.MessageTS = ts
			}
			s.mu.Unlock()
			updated, _ := s.GetIncident(incID)
			s.emit("slack_updated", incID, updated)
		}
		s.runInvestigation(context.Background(), incID, fixture, liveMode, req.InjectMissingLog || fixture.Spec.HasMissingData, sim429)
	}()
	return created, nil
}

// Post once per investigation. Never retry an ambiguous alert as another channel post.
func (s *Service) postIncidentResult(ctx context.Context, id string, inv *providers.Investigation) string {
	s.mu.RLock()
	slack, other := notify.SplitSlack(s.liveNotifier)
	card := s.incidents[id].SlackCard
	sent, root := card.DeliveredLive, card.MessageTS
	s.mu.RUnlock()
	status := ""
	if slack != nil && sent {
		bounded, cancel := context.WithTimeout(ctx, 8*time.Second)
		var err error
		if inv == nil {
			err = slack.Failed(bounded, root, id)
		} else {
			err = slack.Result(bounded, root, *inv)
		}
		cancel()
		status = "sent"
		if err != nil {
			status = "failed"
		}
	}
	if inv != nil && other != nil {
		_ = other.Deliver(ctx, *inv)
	}
	return status
}

func (s *Service) runInvestigation(ctx context.Context, incID string, f scenarioFixture, liveMode, missingLogs, sim429 bool) {
	started := time.Now()
	model, retryWrap := s.buildScenarioModel(f, liveMode, sim429)
	tools := buildScenarioTools(f, missingLogs, s)
	tools = append(tools, s.enabledExternalMCPTools()...)

	var (
		preVerifyConf float64
		recallDec     *investigate.RecallDecision
		finalInv      *providers.Investigation
	)

	// Refresh recall reranker if live Gemini is active.
	recall := s.recallGate
	if liveMode && recall != nil && s.catalog.Len() > 0 {
		rcCopy := *recall
		rcCopy.Rerank = &investigate.Reranker{
			Model:     s.newLiveGeminiClient(),
			Threshold: 0.65,
			K:         5,
			MinScore:  0.02,
			Metrics:   nil,
			Log:       s.log,
		}
		recall = &rcCopy
	}

	li := &investigate.LoopInvestigator{
		Model:                     model,
		Tools:                     tools,
		Log:                       s.log,
		MaxSteps:                  10,
		MaxTokensPerInvestigation: 200_000,
		MaxCostPerInvestigation:   0.50,
		Pricing:                   &investigate.Pricing{InputUSDPerMTok: geminiInputCostMT, OutputUSDPerMTok: geminiOutputCostMT},
		Verify:                    true,
		Recall:                    recall,
		Actions:                   s.actionPolicy,
		ModelProvider:             "gemini",
		OnPreVerify: func(pre float64) {
			preVerifyConf = pre
		},
		OnRecall: func(d investigate.RecallDecision) {
			cp := d
			recallDec = &cp
		},
		OnToolResult: func(step int, call providers.ToolCall, output string, trimmed int, dur time.Duration) {
			ev := ToolEvent{
				Step:       step + 1,
				EvidenceID: fmt.Sprintf("EV-%03d", step+1),
				Tool:       call.Name,
				Args:       call.Args,
				Output:     redact.Secrets(output),
				DurationMs: dur.Milliseconds(),
				Truncated:  trimmed > 0,
				Timestamp:  time.Now().UTC(),
			}
			s.mu.Lock()
			if rec, ok := s.incidents[incID]; ok {
				rec.Steps = append(rec.Steps, ev)
			}
			s.mu.Unlock()
			s.emit("tool_step", incID, ev)
		},
		OnComplete: func(inv providers.Investigation) {
			cp := inv
			finalInv = &cp
		},
	}

	invReq := investigate.Request{
		Source:             investigate.SourceAlert,
		Title:              f.Spec.AlertName,
		Message:            f.Spec.Prompt,
		Severity:           f.Spec.Severity,
		Environment:        f.Spec.Environment,
		Workload:           providers.Workload{Namespace: f.Spec.Namespace, Name: f.Spec.Workload},
		TriggerKey:         fmt.Sprintf("%s/%s:%s", f.Spec.Namespace, f.Spec.Workload, f.Spec.AlertName),
		Fingerprint:        incID,
		CoalescedWorkloads: f.Spec.CoalescedAlerts,
		At:                 started,
	}

	var err error
	if demoID(f.Spec.ID) {
		result := s.investigateDemo(ctx, f.Spec.ID, li.OnToolResult)
		result.Resource = invReq.Workload
		result.Resource.Kind = "Deployment"
		result.AlertResource = result.Resource
		result.AlertName, result.Severity, result.Environment = invReq.Title, invReq.Severity, invReq.Environment
		finalInv = &result
	} else {
		err = li.Investigate(ctx, invReq)
	}
	elapsedMs := time.Since(started).Milliseconds()
	retries := 0
	if retryWrap != nil {
		retries = retryWrap.Retries()
	}

	if err != nil || finalInv == nil {
		delivery := s.postIncidentResult(ctx, incID, nil)
		errMsg := "investigation produced no findings"
		if err != nil {
			errMsg = redact.Secrets(err.Error())
		}
		s.mu.Lock()
		if rec, ok := s.incidents[incID]; ok {
			rec.SlackCard.ResultStatus = delivery
			rec.Status = "failed"
			rec.CompletedAt = time.Now().UTC().Format(time.RFC3339)
			rec.DurationMs = elapsedMs
			rec.Retries = retries
			rec.APIError = errMsg
			s.totalRetries += retries
		}
		s.mu.Unlock()
		updated, _ := s.GetIncident(incID)
		s.emit("incident_failed", incID, updated)
		return
	}

	inv := *finalInv
	if preVerifyConf == 0 {
		preVerifyConf = inv.Confidence
	}
	inv.TriggerKey = invReq.TriggerKey
	inv.Fingerprint = incID
	if n, last, url := s.ledger.Occurrences(inv.TriggerKey); n > 0 {
		inv.Occurrences = n + 1
		inv.LastOccurrence = last
		inv.PrevCuratedURL = url
	} else {
		inv.Occurrences = 1
	}

	// Register proposed actions for explicit human approval (fail-closed).
	actionViews := make([]ActionView, 0, len(inv.Actions))
	for i := range inv.Actions {
		if inv.Actions[i].Op == "revert_pr" && inv.Actions[i].Revert == nil {
			inv.Actions[i].Revert = &providers.RevertTarget{
				Repo:          "online-boutique/gitops",
				CommitSHA:     nonEmpty(inv.Actions[i].ChangeRef, "HEAD"),
				IncidentTitle: inv.Title,
			}
		}
		id := s.approvals.Register(inv.Actions[i])
		inv.Actions[i].ApprovalID = id
		targetStr := inv.Actions[i].Target.Ref()
		if inv.Actions[i].Target.Kind != "" && targetStr != "" {
			targetStr = inv.Actions[i].Target.Kind + " " + targetStr
		}
		av := ActionView{
			ID:            id,
			Op:            inv.Actions[i].Op,
			Description:   inv.Actions[i].Description,
			Target:        targetStr,
			Reversible:    inv.Actions[i].Reversible,
			BlastRadius:   inv.Actions[i].BlastRadius,
			Status:        "pending",
			DryRunPreview: DryRunPreview(inv.Actions[i]),
		}
		actionViews = append(actionViews, av)
		s.mu.Lock()
		s.actionToInc[id] = incID
		s.rawActions[id] = inv.Actions[i]
		s.mu.Unlock()
		s.audit.Record("fulcrum-agent", av.Op, av.Target, "proposed", "Queued for human approval (no mutation executed)")
	}

	// Curate OKF KB PR (if novel & passes quality bar).
	var prView *PullRequestView
	if !demoID(f.Spec.ID) {
		if ref, cerr := s.curator.Curate(ctx, inv); cerr != nil {
			inv.CurateError = redact.Secrets(cerr.Error())
		} else if ref.URL != "" {
			inv.CuratedURL = ref.URL
			if pr, ok := s.forge.GetByURL(ref.URL); ok {
				prView = pr
				s.mu.Lock()
				s.prToInc[pr.Number] = incID
				s.mu.Unlock()
			}
		}

	}
	// Record outcome open in ledger so feedback / silence / recurrence work identically to prod.
	resolvable := true
	_ = s.ledger.Open(outcome.Event{
		Fingerprint:    incID,
		DupFingerprint: curator.DupFingerprint(inv),
		Kind:           outcomeKind(inv.Recalled),
		Entry:          inv.RecalledEntry,
		Title:          inv.Title,
		Resource:       inv.Resource.Ref(),
		TriggerKey:     inv.TriggerKey,
		Tokens:         inv.Usage.InputTokens + inv.Usage.OutputTokens,
		CuratedURL:     inv.CuratedURL,
		Verdict:        string(inv.Verdict),
		Resolvable:     &resolvable,
		At:             time.Now(),
		StartedAt:      started,
	})

	// Build compact Fulcrum Slack Block Kit card payload so alerts fit cleanly in one viewport.
	slackInv := compactSlackInv(inv)
	slackInv.WorkbenchID = incID
	slackPayload := notify.SlackCardPayload(slackInv, true, s.silenceWindows)
	delivery := s.postIncidentResult(ctx, incID, &slackInv)
	costUSD := estimateCostUSD(inv.Usage.InputTokens, inv.Usage.OutputTokens)
	s.mu.Lock()
	s.totalRetries += retries
	rec := s.incidents[incID]
	rec.Status = "completed"
	rec.CompletedAt = time.Now().UTC().Format(time.RFC3339)
	rec.DurationMs = elapsedMs
	rec.Title = inv.Title
	rec.Recalled = inv.Recalled
	rec.RecalledEntry = inv.RecalledEntry
	if recallDec != nil {
		rec.RecallDecision = &RecallDecisionView{
			Fired:             recallDec.Fired,
			Entry:             recallDec.Entry,
			ShortCircuited:    recallDec.ShortCircuited,
			VerifyUnavailable: recallDec.VerifyUnavailable,
		}
	}
	rec.Verified = inv.Verified
	rec.PreVerifyConfidence = preVerifyConf
	rec.Confidence = inv.Confidence
	rec.Verdict = string(inv.Verdict)
	rec.RootCauses = mapHypotheses(inv.RootCauses)
	rec.RuledOut = nonNilSlice(inv.RuledOut)
	rec.DataGaps = nonNilSlice(inv.DataGaps)
	rec.Unresolved = nonNilSlice(inv.Unresolved)
	if inv.Grounding != nil {
		rec.Grounding = &EvidenceGrounding{
			Traced:            inv.Grounding.Traced,
			Total:             inv.Grounding.Total,
			UngroundedIndices: inv.Grounding.UngroundedIndices,
		}
	}
	rec.Usage = UsageTotals{
		ModelCalls:        inv.Usage.ModelCalls,
		InputTokens:       inv.Usage.InputTokens,
		OutputTokens:      inv.Usage.OutputTokens,
		CachedInputTokens: inv.Usage.CachedInputTokens,
		CostUSD:           costUSD,
		Priced:            !demoID(f.Spec.ID) || inv.Usage.InputTokens > 0,
	}
	rec.Retries = retries
	rec.Actions = actionViews
	rec.SlackCard.Payload = slackPayload
	rec.SlackCard.ResultStatus = delivery
	rec.PullRequest = prView
	s.mu.Unlock()

	updated, _ := s.GetIncident(incID)
	s.emit("incident_completed", incID, updated)
}

// ListIncidents returns all investigated incidents newest-first.
func (s *Service) ListIncidents() []*IncidentRecord {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]*IncidentRecord, 0, len(s.order))
	for _, id := range s.order {
		if rec, ok := s.incidents[id]; ok {
			out = append(out, cloneIncident(rec))
		}
	}
	return out
}

// GetIncident returns a deep-enough copy of an incident record.
func (s *Service) GetIncident(id string) (*IncidentRecord, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	rec, ok := s.incidents[id]
	if !ok {
		return nil, false
	}
	return cloneIncident(rec), true
}

// ReviewDiagnosis lets a human SRE confirm, correct, or reject fulcrum's hypothesis.
func (s *Service) ReviewDiagnosis(id string, rev DiagnosisReview) (*IncidentRecord, error) {
	switch rev.Status {
	case DiagnosisConfirmed, DiagnosisCorrected, DiagnosisRejected:
	default:
		return nil, fmt.Errorf("invalid diagnosis status %q", rev.Status)
	}
	s.mu.Lock()
	rec, ok := s.incidents[id]
	if !ok {
		s.mu.Unlock()
		return nil, fmt.Errorf("incident %q not found", id)
	}
	if rev.Reviewer == "" {
		rev.Reviewer = "oncall-sre"
	}
	rev.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	rec.DiagnosisReview = rev
	target := rec.Namespace + "/" + rec.Workload
	s.mu.Unlock()

	s.audit.Record(rev.Reviewer, "diagnosis_review", target, string(rev.Status), rev.CorrectedCause)
	updated, _ := s.GetIncident(id)
	s.emit("diagnosis_reviewed", id, updated)
	return updated, nil
}

// FollowUpIncident launches a fresh investigation round on an existing incident
// incorporating additional engineer context or hypotheses.
func (s *Service) FollowUpIncident(_ context.Context, id, message, reviewer string) (*IncidentRecord, error) {
	msg := strings.TrimSpace(redact.Secrets(message))
	if msg == "" {
		return nil, fmt.Errorf("follow-up message is required")
	}
	reviewer = nonEmpty(reviewer, "oncall-sre")

	s.mu.Lock()
	rec, ok := s.incidents[id]
	if !ok {
		s.mu.Unlock()
		return nil, fmt.Errorf("incident %q not found", id)
	}
	if rec.Status == "investigating" {
		s.mu.Unlock()
		return nil, fmt.Errorf("incident %q is already investigating", id)
	}
	prevCause := ""
	if len(rec.RootCauses) > 0 {
		prevCause = rec.RootCauses[0].Summary
	}
	f, ok := findScenario(rec.ScenarioID)
	if !ok {
		f = customScenarioFixture(TriggerRequest{
			AlertName: rec.AlertName,
			Namespace: rec.Namespace,
			Workload:  rec.Workload,
			Severity:  rec.Severity,
			Prompt:    rec.Title,
		})
	}
	f.Spec.Prompt = fmt.Sprintf(
		"%s\n\nPrevious hypothesis: %s\n\nEngineer follow-up context from %s: %s\nRe-check relevant tools and update root causes, open questions, and reversible actions.",
		f.Spec.Prompt, nonEmpty(prevCause, "none yet"), reviewer, msg,
	)
	rec.Status = "investigating"
	if rec.SlackCard != nil {
		rec.SlackCard.ResultStatus = ""
	}
	rec.APIError = ""
	liveMode := s.geminiAPIKey() != "" && rec.Mode == "live_gemini"
	if rec.SlackCard != nil {
		rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies, SlackThreadReply{
			ID:        newRandID("msg"),
			Author:    reviewer,
			Role:      "human",
			Text:      "Follow-up investigation requested: " + msg,
			Timestamp: time.Now().UTC().Format(time.RFC3339),
		})
	}
	target := rec.Namespace + "/" + rec.Workload
	s.mu.Unlock()

	s.audit.Record(reviewer, "followup_investigate", target, "started", msg)
	updated, _ := s.GetIncident(id)
	s.emit("incident_started", id, updated)
	go s.runInvestigation(context.Background(), id, f, liveMode, false, false)
	return updated, nil
}

// DryRunAction returns the dry-run preview of a queued action without mutating state.
func (s *Service) DryRunAction(actionID, actor string) (ActionView, error) {
	s.mu.RLock()
	raw, hasRaw := s.rawActions[actionID]
	incID := s.actionToInc[actionID]
	s.mu.RUnlock()
	if !hasRaw {
		return ActionView{}, fmt.Errorf("action %q not found", actionID)
	}
	preview := DryRunPreview(raw)
	s.audit.Record(nonEmpty(actor, "oncall-sre"), raw.Op, raw.Target.Ref(), "dry_run", "Inspected dry-run diff/command")
	s.mu.Lock()
	var out ActionView
	if rec, ok := s.incidents[incID]; ok {
		for i := range rec.Actions {
			if rec.Actions[i].ID == actionID {
				rec.Actions[i].DryRunPreview = preview
				out = rec.Actions[i]
				break
			}
		}
	}
	s.mu.Unlock()
	return out, nil
}

// ApproveAction executes a pending action only after explicit human approval.
func (s *Service) ApproveAction(ctx context.Context, actionID, actor string) (*IncidentRecord, error) {
	actor = nonEmpty(actor, "oncall-sre")
	executed, err := s.approvals.Approve(ctx, actionID, "approve:ui:"+actor)
	if err != nil {
		s.audit.Record(actor, "approve", actionID, "denied", err.Error())
		return nil, err
	}
	target := executed.Target.Ref()
	resultURL := ""
	if executed.Revert != nil && executed.Revert.ResultURL != "" {
		resultURL = executed.Revert.ResultURL
	}
	decisionNote := "Explicit human approval granted"
	if executed.Target.Namespace == dockerNamespace && (executed.Op == "reconcile" || executed.Op == "resume") {
		st := ProbeDockerEcommerce(ctx)
		decisionNote = fmt.Sprintf("Approved & verified against live telemetry (HTTP %d, healthy=%t)", st.HTTPStatus, st.Healthy)
	}
	s.audit.Record(actor, executed.Op, target, "executed", decisionNote)

	s.mu.Lock()
	incID := s.actionToInc[actionID]
	if rec, ok := s.incidents[incID]; ok {
		for i := range rec.Actions {
			if rec.Actions[i].ID == actionID {
				rec.Actions[i].Status = "executed"
				rec.Actions[i].ReviewedBy = actor
				rec.Actions[i].ReviewedAt = time.Now().UTC().Format(time.RFC3339)
				rec.Actions[i].ResultURL = resultURL
				if executed.Target.Namespace == dockerNamespace {
					rec.Actions[i].DecisionReason = decisionNote
				}
			}
		}
		if rec.SlackCard != nil {
			rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies, SlackThreadReply{
				ID:        newRandID("msg"),
				Author:    "Fulcrum",
				Role:      "fulcrum",
				Text:      fmt.Sprintf("✅ Action `%s` approved by @%s and executed.", executed.Op, actor),
				Timestamp: time.Now().UTC().Format(time.RFC3339),
			})
		}
	}
	s.mu.Unlock()

	updated, _ := s.GetIncident(incID)
	s.emit("action_updated", incID, updated)
	return updated, nil
}

// RejectAction blocks a pending action and logs the block in the audit chain.
func (s *Service) RejectAction(actionID, actor, reason string) (*IncidentRecord, error) {
	actor = nonEmpty(actor, "oncall-sre")
	if err := s.approvals.Reject(actionID); err != nil {
		return nil, err
	}
	s.audit.Record(actor, "reject", actionID, "blocked", nonEmpty(reason, "Blocked by human operator"))

	s.mu.Lock()
	incID := s.actionToInc[actionID]
	if rec, ok := s.incidents[incID]; ok {
		for i := range rec.Actions {
			if rec.Actions[i].ID == actionID {
				rec.Actions[i].Status = "blocked"
				rec.Actions[i].ReviewedBy = actor
				rec.Actions[i].ReviewedAt = time.Now().UTC().Format(time.RFC3339)
				rec.Actions[i].DecisionReason = nonEmpty(reason, "Blocked by human operator")
			}
		}
		if rec.SlackCard != nil {
			rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies, SlackThreadReply{
				ID:        newRandID("msg"),
				Author:    "Fulcrum",
				Role:      "fulcrum",
				Text:      fmt.Sprintf("🚫 Action `%s` blocked by @%s.", rec.Actions[0].Op, actor),
				Timestamp: time.Now().UTC().Format(time.RFC3339),
			})
		}
	}
	s.mu.Unlock()

	updated, _ := s.GetIncident(incID)
	s.emit("action_updated", incID, updated)
	return updated, nil
}

// SlackInteractRequest drives interactive Slack Block Kit mirror actions in the UI.
type SlackInteractRequest struct {
	ThreadTS   string `json:"thread_ts,omitempty"`
	IncidentID string `json:"incident_id"`
	Action     string `json:"action"` // approve | reject | feedback_up | feedback_down | silence | thread_reply
	ActionID   string `json:"action_id,omitempty"`
	User       string `json:"user,omitempty"`
	Window     string `json:"window,omitempty"`
	Text       string `json:"text,omitempty"`
}

// HandleSlackSimulate processes an interactive click or thread reply on the Slack card mirror.
func (s *Service) HandleSlackSimulate(ctx context.Context, req SlackInteractRequest) (*IncidentRecord, error) {
	user := nonEmpty(req.User, "oncall-sre")
	switch req.Action {
	case "approve":
		return s.ApproveAction(ctx, req.ActionID, user)
	case "reject":
		return s.RejectAction(req.ActionID, user, "Rejected from Slack card")
	case "feedback_up", "feedback_down":
		rating := "up"
		if req.Action == "feedback_down" {
			rating = "down"
		}
		s.mu.RLock()
		rec, ok := s.incidents[req.IncidentID]
		s.mu.RUnlock()
		if !ok {
			return nil, fmt.Errorf("incident %q not found", req.IncidentID)
		}
		if err := s.ledger.Feedback(rec.TriggerKey, rating, user, time.Now()); err != nil {
			return nil, err
		}
		s.mu.Lock()
		if r, ok := s.incidents[req.IncidentID]; ok && r.SlackCard != nil {
			r.SlackCard.FeedbackVote = rating
			r.SlackCard.FeedbackBy = user
			emoji := "👍"
			if rating == "down" {
				emoji = "👎"
			}
			r.SlackCard.ThreadReplies = append(r.SlackCard.ThreadReplies, SlackThreadReply{
				ID:        newRandID("msg"),
				Author:    "Fulcrum",
				Role:      "fulcrum",
				Text:      fmt.Sprintf("%s Feedback (%s) recorded in outcome ledger by @%s.", emoji, rating, user),
				Timestamp: time.Now().UTC().Format(time.RFC3339),
			})
		}
		s.mu.Unlock()
		s.audit.Record(user, "slack_feedback", rec.TriggerKey, rating, "Recorded in outcome ledger")
	case "silence":
		win, err := time.ParseDuration(nonEmpty(req.Window, "1h"))
		if err != nil {
			return nil, fmt.Errorf("invalid silence window: %w", err)
		}
		s.mu.RLock()
		rec, ok := s.incidents[req.IncidentID]
		s.mu.RUnlock()
		if !ok {
			return nil, fmt.Errorf("incident %q not found", req.IncidentID)
		}
		now := time.Now()
		if err := s.ledger.Silence(rec.TriggerKey, win, user, now); err != nil {
			return nil, err
		}
		until := now.Add(win).UTC().Format(time.RFC3339)
		marker := thread.SilenceMarker(slackcard.UserMention(user), slackcard.Date(now.Add(win)), win)
		s.mu.Lock()
		if r, ok := s.incidents[req.IncidentID]; ok && r.SlackCard != nil {
			r.SlackCard.SilencedUntil = until
			r.SlackCard.SilencedBy = user
			if rawBlocks, ok := r.SlackCard.Payload["blocks"].([]map[string]any); ok {
				if rebuilt, out := slackcard.Silenced(rawBlocks, slackcard.SilenceActionID, marker); out == slackcard.SilenceRewritten {
					r.SlackCard.Payload["blocks"] = rebuilt
				}
			}
			r.SlackCard.ThreadReplies = append(r.SlackCard.ThreadReplies, SlackThreadReply{
				ID:        newRandID("msg"),
				Author:    "Fulcrum",
				Role:      "fulcrum",
				Text:      fmt.Sprintf("🔕 Silenced for %s (until %s) by @%s.", win, until, user),
				Timestamp: now.UTC().Format(time.RFC3339),
			})
		}
		s.mu.Unlock()
		s.audit.Record(user, "slack_silence", rec.TriggerKey, "silenced", win.String())
	case "send_thread_reply":
		if err := s.sendThreadReply(ctx, req); err != nil {
			return nil, err
		}
	case "thread_reply":
		cleanText := redact.Secrets(strings.TrimSpace(req.Text))
		if cleanText == "" {
			return nil, fmt.Errorf("thread reply text is required")
		}
		captured := false
		var updatedPR *PullRequestView
		s.mu.RLock()
		rec, ok := s.incidents[req.IncidentID]
		var prNum int
		if ok && rec.PullRequest != nil {
			prNum = rec.PullRequest.Number
		}
		s.mu.RUnlock()
		if !ok {
			return nil, fmt.Errorf("incident %q not found", req.IncidentID)
		}
		if prNum > 0 && (strings.Contains(strings.ToLower(cleanText), "@fulcrum") || strings.Contains(strings.ToLower(cleanText), "note:")) {
			pr, perr := s.forge.AppendThreadNote(prNum, user, cleanText)
			if perr == nil {
				captured = true
				updatedPR = pr
			}
		}
		s.mu.Lock()
		if r, ok := s.incidents[req.IncidentID]; ok && r.SlackCard != nil {
			r.SlackCard.ThreadReplies = append(r.SlackCard.ThreadReplies, SlackThreadReply{
				ID:           newRandID("msg"),
				Author:       user,
				Role:         "engineer",
				Text:         cleanText,
				Timestamp:    time.Now().UTC().Format(time.RFC3339),
				CapturedToPR: captured,
			})
			if captured {
				r.PullRequest = updatedPR
				r.SlackCard.ThreadReplies = append(r.SlackCard.ThreadReplies, SlackThreadReply{
					ID:        newRandID("msg"),
					Author:    "Fulcrum",
					Role:      "fulcrum",
					Text:      fmt.Sprintf("📝 Captured thread note onto KB PR #%d (%s).", prNum, updatedPR.EntryPath),
					Timestamp: time.Now().UTC().Format(time.RFC3339),
				})
			}
		}
		s.mu.Unlock()
	default:
		return nil, fmt.Errorf("unknown slack action %q", req.Action)
	}
	updated, _ := s.GetIncident(req.IncidentID)
	s.emit("slack_updated", req.IncidentID, updated)
	return updated, nil
}

type prMergeForge interface {
	MergePullRequest(ctx context.Context, repo string, number int, commitTitle string) error
}

// MergePR merges an open PR (on live GitHub when LiveForge is set) + clears active Chaos Mesh faults.
func (s *Service) MergePR(ctx context.Context, prNumber int, reviewer string) (*IncidentRecord, error) {
	reviewer = nonEmpty(strings.TrimSpace(reviewer), "oncall-sre")

	s.mu.RLock()
	incID := s.prToInc[prNumber]
	var existingPR *PullRequestView
	cartPR := false
	if rec, ok := s.incidents[incID]; ok && rec.PullRequest != nil {
		cartPR = rec.ScenarioID == cartDemoID
		cp := *rec.PullRequest
		existingPR = &cp
	}
	forge := s.githubForge
	repo := s.githubRepo
	s.mu.RUnlock()

	if (existingPR != nil && existingPR.LiveForge) || (existingPR == nil && repo != "") {
		if mf, ok := forge.(prMergeForge); ok && repo != "" {
			if err := mf.MergePullRequest(ctx, repo, prNumber, fmt.Sprintf("Approve & merge fix PR #%d (%s)", prNumber, reviewer)); err != nil {
				return nil, fmt.Errorf("github merge PR #%d: %w", prNumber, err)
			}
		}
		if existingPR == nil {
			existingPR = &PullRequestView{
				ID:        fmt.Sprintf("pr-%d", prNumber),
				Number:    prNumber,
				URL:       fmt.Sprintf("https://github.com/%s/pull/%d", repo, prNumber),
				State:     "merged",
				LiveForge: true,
			}
		}
		existingPR.State = "merged"
		pr := existingPR
		s.audit.Record(reviewer, "merge_github_pr", pr.EntryPath, "merged", pr.URL)

		var threadRoot, threadChan string
		var incSnap *IncidentRecord
		mergeText := fmt.Sprintf("✅ Fix PR #%d approved & merged by %s! Restoring affected Online Boutique services & updating Learning Loop KB.", pr.Number, reviewer)
		if cartPR {
			mergeText = fmt.Sprintf("Cart PR #%d merged by %s. Deployment is separate. Run demo-cart recover to remove the lab fault.", pr.Number, reviewer)
		}
		s.mu.Lock()
		if rec, ok := s.incidents[incID]; ok {
			rec.PullRequest = pr
			cp := *rec
			incSnap = &cp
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
					Text:      mergeText,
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
		}
		s.mu.Unlock()

		s.recordMergedPRInCatalog(ctx, incSnap, pr, reviewer)
		if !cartPR {
			_, _ = RecoverDockerEcommerce(ctx)
		}
		if s.liveNotifier != nil {
			msg := fmt.Sprintf("✅ Fix PR #%d merged on `%s` (by %s) — restoring affected Online Boutique services.", pr.Number, repo, reviewer)
			if cartPR {
				msg = mergeText
			}
			if tn, ok := s.liveNotifier.(providers.ThreadNotifier); ok && threadRoot != "" && threadChan != "" {
				_ = tn.ReplyInThread(ctx, threadRoot, threadChan, msg)
			} else if ln, ok := s.liveNotifier.(providers.LineNotifier); ok {
				_ = ln.DeliverLine(ctx, msg)
			}
		}
		updated, _ := s.GetIncident(incID)
		s.emit("pr_merged", incID, updated)
		return updated, nil
	}

	pr, err := s.forge.Merge(ctx, prNumber)
	if err != nil {
		return nil, err
	}
	s.audit.Record(reviewer, "merge_kb_pr", pr.EntryPath, "merged", pr.URL)

	s.mu.Lock()
	if rec, ok := s.incidents[incID]; ok {
		rec.PullRequest = pr
		if rec.SlackCard != nil {
			rec.SlackCard.ThreadReplies = append(rec.SlackCard.ThreadReplies, SlackThreadReply{
				ID:        newRandID("msg"),
				Author:    "Fulcrum",
				Role:      "fulcrum",
				Text:      fmt.Sprintf("📚 KB PR #%d merged into catalog (`%s`). Matching future alerts will use Instant Recall!", pr.Number, pr.EntryPath),
				Timestamp: time.Now().UTC().Format(time.RFC3339),
			})
		}
	}
	s.mu.Unlock()

	_, _ = RecoverDockerEcommerce(ctx)
	updated, _ := s.GetIncident(incID)
	s.emit("pr_merged", incID, updated)
	return updated, nil
}

// ClosePR closes an open KB PR without merging it.
func (s *Service) ClosePR(prNumber int, reviewer string) (*IncidentRecord, error) {
	pr, err := s.forge.Close(prNumber)
	if err != nil {
		return nil, err
	}
	s.audit.Record(nonEmpty(reviewer, "oncall-sre"), "close_kb_pr", pr.EntryPath, "closed", pr.URL)
	s.mu.Lock()
	incID := s.prToInc[prNumber]
	if rec, ok := s.incidents[incID]; ok {
		rec.PullRequest = pr
	}
	s.mu.Unlock()
	updated, _ := s.GetIncident(incID)
	s.emit("pr_closed", incID, updated)
	return updated, nil
}

// ListCatalog returns all indexed OKF knowledge entries and their trust stats.
func (s *Service) ListCatalog() []CatalogEntryView {
	entries := s.catalog.Entries()
	counts, _ := s.ledger.OpenCounts()
	out := make([]CatalogEntryView, 0, len(entries))
	for _, e := range entries {
		agg := counts[e.Path]
		out = append(out, CatalogEntryView{
			Path:        filepath.ToSlash(e.Path),
			Title:       e.Title,
			Type:        e.Type,
			Resource:    e.Resource,
			Description: e.Description,
			Recalls:     agg.Recalls,
			Resolved:    agg.Resolved,
			TrustFactor: agg.Factor(2.0),
			Body:        e.Body,
		})
	}
	return out
}

// LastEvalReport returns the most recent fulcrum vs baseline evaluation report.
func (s *Service) LastEvalReport() *EvalCompareReport {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.lastReport
}

func findScenario(id string) (scenarioFixture, bool) {
	for _, f := range builtinScenarios() {
		if f.Spec.ID == id {
			return f, true
		}
	}
	return scenarioFixture{}, false
}

func customScenarioFixture(req TriggerRequest) scenarioFixture {
	ns := nonEmpty(req.Namespace, "boutique")
	wl := nonEmpty(req.Workload, "custom-service")
	sev := nonEmpty(req.Severity, "critical")
	alert := nonEmpty(req.AlertName, "CustomIncidentAlert")
	var acts []providers.Action
	if ns == dockerNamespace {
		acts = []providers.Action{{
			Name:        "recover-docker-ecommerce",
			Op:          "reconcile",
			Description: fmt.Sprintf("Recover Docker Compose %s/%s and reset runtime fault to healthy", ns, wl),
			Target:      providers.Workload{Kind: "Deployment", Namespace: ns, Name: wl},
			Reversible:  true,
			BlastRadius: 1,
		}}
	}
	return scenarioFixture{
		Spec: ScenarioSpec{
			ID:                "custom-incident",
			Name:              alert,
			Category:          "gitops-change",
			Severity:          sev,
			Environment:       "prod",
			Namespace:         ns,
			Workload:          wl,
			AlertName:         alert,
			Prompt:            req.Prompt,
			FaultInjectionCmd: "(custom alert payload submitted via UI)",
			KnownRootCause:    "User-submitted custom incident",
		},
		Tools: map[string]string{
			"what_changed":  fmt.Sprintf("flux Kustomization/%s  100a..200b (recent config update on %s)", ns, wl),
			"pod_status":    fmt.Sprintf("%s-0  0/1  CrashLoopBackOff", wl),
			"kube_events":   fmt.Sprintf("Warning  BackOff  1m  kubelet  Back-off restarting %s", wl),
			"query_metrics": fmt.Sprintf("up{app=%q} = 0", wl),
			"query_logs":    fmt.Sprintf("%s: ERROR unhandled startup failure", wl),
			"network_drops": "(no dropped flows)",
		},
		FallbackInv: providers.Investigation{
			Title:      fmt.Sprintf("%s affecting %s/%s", alert, ns, wl),
			Verdict:    providers.VerdictActionSuggested,
			Confidence: 0.78,
			Verified:   true,
			Resource:   providers.Workload{Kind: "Deployment", Namespace: ns, Name: wl},
			RootCauses: []providers.Hypothesis{{
				Summary:         fmt.Sprintf("Recent deployment/configuration change in %s/%s triggered startup failure (%s).", ns, wl, alert),
				Confidence:      0.78,
				ChangeRef:       fmt.Sprintf("flux/%s@100a..200b", ns),
				Evidence:        []string{fmt.Sprintf("pod_status: %s-0 CrashLoopBackOff", wl), fmt.Sprintf("query_logs: %s unhandled startup failure", wl)},
				SuggestedAction: fmt.Sprintf("Inspect and revert recent commit 100a..200b for %s/%s", ns, wl),
				Reversible:      true,
			}},
			Actions: acts,
		},
	}
}

func outcomeKind(recalled bool) string {
	if recalled {
		return "recall"
	}
	return "fresh"
}

func mapHypotheses(hs []providers.Hypothesis) []HypothesisView {
	out := make([]HypothesisView, 0, len(hs))
	for _, h := range hs {
		var g *EvidenceGrounding
		if h.Grounding != nil {
			g = &EvidenceGrounding{
				Traced:            h.Grounding.Traced,
				Total:             h.Grounding.Total,
				UngroundedIndices: append([]int(nil), h.Grounding.UngroundedIndices...),
			}
		}
		var prov []ProvenanceLink
		for _, p := range h.Provenance {
			prov = append(prov, ProvenanceLink{Label: p.Label, URL: p.URL, Kind: p.Kind})
		}
		out = append(out, HypothesisView{
			Summary:         h.Summary,
			Confidence:      h.Confidence,
			ChangeRef:       h.ChangeRef,
			ChangeURL:       h.ChangeURL,
			Provenance:      prov,
			Evidence:        nonNilSlice(h.Evidence),
			Grounding:       g,
			SuggestedAction: h.SuggestedAction,
			Reversible:      h.Reversible,
		})
	}
	return out
}

func nonNilSlice(s []string) []string {
	if s == nil {
		return []string{}
	}
	return append([]string(nil), s...)
}

func cloneIncident(in *IncidentRecord) *IncidentRecord {
	b, _ := json.Marshal(in)
	var out IncidentRecord
	_ = json.Unmarshal(b, &out)
	return &out
}

func newRandID(prefix string) string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return prefix + "-" + hex.EncodeToString(b[:])
}

func compactSlackInv(inv providers.Investigation) providers.Investigation {
	out := inv
	if len(inv.RootCauses) > 0 {
		top := inv.RootCauses[0]
		top.Summary = trimRunes(top.Summary, 165)
		top.SuggestedAction = trimRunes(top.SuggestedAction, 95)
		if len(top.Evidence) > 1 {
			top.Evidence = []string{trimRunes(top.Evidence[0], 110)}
		} else if len(top.Evidence) == 1 {
			top.Evidence = []string{trimRunes(top.Evidence[0], 110)}
		}
		out.RootCauses = []providers.Hypothesis{top}
	}
	if len(inv.Actions) > 1 {
		a := inv.Actions[0]
		a.Description = trimRunes(a.Description, 95)
		out.Actions = []providers.Action{a}
	} else if len(inv.Actions) == 1 {
		a := inv.Actions[0]
		a.Description = trimRunes(a.Description, 95)
		out.Actions = []providers.Action{a}
	}
	out.Unresolved = nil
	out.DataGaps = nil
	out.RuledOut = nil
	return out
}

func trimRunes(s string, max int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return strings.TrimSpace(string(r[:max-1])) + "…"
}
