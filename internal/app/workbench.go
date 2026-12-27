// SPDX-License-Identifier: Apache-2.0

package app

import (
	"context"
	"flag"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	ghforge "github.com/shree1071/fulcrum/internal/forge/github"
	"github.com/shree1071/fulcrum/internal/logging"
	"github.com/shree1071/fulcrum/internal/notify"
	"github.com/shree1071/fulcrum/internal/providers"
	"github.com/shree1071/fulcrum/internal/uiapi"
)

// RunWorkbench starts the Fulcrum SRE Workbench HTTP server (JSON + SSE API,
// interactive Slack/PR simulator, baseline evaluation, and optional static UI
// from ui/dist). When GEMINI_API_KEY is set, investigations run against the live
// Gemini API; otherwise they run via deterministic offline replay.
func RunWorkbench(args []string) error {
	fs := flag.NewFlagSet("workbench", flag.ContinueOnError)
	addr := fs.String("addr", "127.0.0.1:8080", "listen address")
	workDir := fs.String("workdir", ".fulcrum-workbench", "state directory for KB entries and outcome ledger")
	uiDist := fs.String("ui-dir", "ui/dist", "optional path to built React UI static assets")
	model := fs.String("model", "", "Gemini model override (defaults to FULCRUM_GEMINI_MODEL or gemini-2.5-flash)")
	offline := fs.Bool("offline", false, "force offline deterministic replay even if GEMINI_API_KEY is set")
	if err := fs.Parse(args); err != nil {
		return err
	}

	log := logging.FromConfig(os.Stdout, "text", "info")
	loadDotEnvIfUnset(".env")

	absWork, err := filepath.Abs(*workDir)
	if err != nil {
		return fmt.Errorf("resolve workdir: %w", err)
	}
	svc, err := uiapi.NewService(uiapi.Options{
		WorkDir:      absWork,
		GeminiModel:  *model,
		ForceOffline: *offline,
		Log:          log,
	})
	if err != nil {
		return fmt.Errorf("init workbench service: %w", err)
	}

	// Optional live Slack (Bot Token + Socket Mode or Incoming Webhook) + Microsoft Teams delivery.
	var notifiers []providers.Notifier
	botTok := strings.TrimSpace(os.Getenv("SLACK_BOT_TOKEN"))
	appTok := strings.TrimSpace(os.Getenv("SLACK_APP_TOKEN"))
	slackChannel := strings.TrimSpace(os.Getenv("SLACK_CHANNEL"))
	if botTok != "" && slackChannel != "" {
		bot := notify.NewSlackBot(botTok, slackChannel)
		bot.FeedbackButtons = true
		bot.SilenceWindows = []time.Duration{1 * time.Hour, 4 * time.Hour, 24 * time.Hour}
		bot.Threads = svc.ThreadSink()
		notifiers = append(notifiers, bot)
		log.Info("live Slack bot delivery enabled", "channel", slackChannel)
	} else if hook := strings.TrimSpace(os.Getenv("SLACK_WEBHOOK_URL")); hook != "" {
		sl := notify.NewSlack(hook)
		sl.FeedbackButtons = true
		sl.SilenceWindows = []time.Duration{1 * time.Hour, 4 * time.Hour, 24 * time.Hour}
		notifiers = append(notifiers, sl)
		log.Info("live Slack webhook delivery enabled (SLACK_WEBHOOK_URL present)")
	}
	if thook := strings.TrimSpace(os.Getenv("TEAMS_WEBHOOK_URL")); thook != "" {
		dashURL := os.Getenv("FULCRUM_DASHBOARD_URL")
		if dashURL == "" {
			dashURL = "http://" + *addr
		}
		notifiers = append(notifiers, uiapi.NewTeamsWebhookNotifier(thook, dashURL))
		log.Info("live Microsoft Teams webhook delivery enabled (TEAMS_WEBHOOK_URL present)")
	}
	if len(notifiers) == 1 {
		svc.SetLiveNotifier(notifiers[0])
	} else if len(notifiers) > 1 {
		svc.SetLiveNotifier(notify.NewMulti(log, notifiers...))
	}

	// Optional on-demand GitHub KB PR forge (internal/forge/github).
	if ghClient, ghRepo := initGitHubForge(log); ghClient != nil {
		svc.SetGitHubForge(ghClient, ghRepo)
	}

	apiHandler := uiapi.NewHandler(svc)
	mux := http.NewServeMux()
	mux.Handle("/api/", apiHandler)
	mux.Handle("/mcp", svc.MCPHandler())
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	if info, err := os.Stat(*uiDist); err == nil && info.IsDir() {
		fsHandler := http.FileServer(http.Dir(*uiDist))
		mux.Handle("/", spaFallbackHandler(*uiDist, fsHandler))
		log.Info("serving built UI assets", "dir", *uiDist)
	} else {
		mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = fmt.Fprintln(w, "Fulcrum Workbench API is running. Start the Vite UI with `cd ui && npm run dev` (http://127.0.0.1:5173) or build it with `npm run build`.")
		})
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if botTok != "" && appTok != "" {
		svc.StartSlackSocketMode(ctx, botTok, appTok, slackChannel)
	}
	svc.StartDockerWatchdog(ctx)
	svc.StartChecksLoop(ctx)
	svc.StartPRMergeWatcher(ctx)
	go func() {
		_, _ = svc.SyncMergedPRsFromGitHub(ctx)
	}()

	srv := NewHTTPServer(*addr, mux)
	srv.WriteTimeout = 20 * time.Minute // allow paced 12-scenario live Gemini eval & SSE streams to complete cleanly
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
	}()

	st := svc.State()
	log.Info("fulcrum workbench listening",
		"addr", *addr,
		"mode", st.Mode,
		"gemini_model", st.GeminiModel,
		"slack_live", st.SlackLive,
		"kb_entries", st.CatalogEntries,
	)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		return err
	}
	return nil
}

func spaFallbackHandler(distDir string, static http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		clean := filepath.Clean(r.URL.Path)
		target := filepath.Join(distDir, clean)
		if info, err := os.Stat(target); err == nil && !info.IsDir() {
			static.ServeHTTP(w, r)
			return
		}
		http.ServeFile(w, r, filepath.Join(distDir, "index.html"))
	})
}

func loadDotEnvIfUnset(path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, raw := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.Trim(strings.TrimSpace(v), `"'`)
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}

func initGitHubForge(log interface{ Info(string, ...any) }) (*ghforge.Client, string) {
	repo := strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	if repo == "" {
		repo = "shree1071/fulcrum-sre"
	}
	parts := strings.SplitN(repo, "/", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return nil, ""
	}
	baseBranch := strings.TrimSpace(os.Getenv("GITHUB_BASE_BRANCH"))
	if baseBranch == "" {
		baseBranch = "feat/fulcrum-workbench-ui"
	}

	// 1) Prefer a GitHub App installation token source (Fulcrum's native auth)
	// when GITHUB_APP_ID + private key are configured (auto-discovering installation ID if needed).
	if appIDStr := strings.TrimSpace(os.Getenv("GITHUB_APP_ID")); appIDStr != "" {
		appID, err1 := strconv.ParseInt(appIDStr, 10, 64)
		pemData := strings.ReplaceAll(strings.TrimSpace(os.Getenv("GITHUB_PRIVATE_KEY")), `\n`, "\n")
		if pemData == "" {
			if p := strings.TrimSpace(os.Getenv("GITHUB_PRIVATE_KEY_PATH")); p != "" {
				if b, rerr := os.ReadFile(p); rerr == nil {
					pemData = string(b)
				}
			}
		}
		if err1 == nil && appID > 0 && pemData != "" {
			if key, perr := ghforge.ParsePrivateKey(pemData); perr == nil {
				instID, _ := strconv.ParseInt(strings.TrimSpace(os.Getenv("GITHUB_INSTALLATION_ID")), 10, 64)
				if instID <= 0 {
					if discovered, derr := ghforge.FindInstallationID(context.Background(), "", appID, key, parts[0]); derr == nil && discovered > 0 {
						instID = discovered
					} else if derr != nil {
						log.Info("GitHub App key loaded but installation lookup failed", "app_id", appID, "err", derr.Error())
					}
				}
				if instID > 0 {
					src := ghforge.NewAppTokenSource("", appID, instID, key)
					log.Info("live GitHub App forge enabled (on-demand PR push)", "repo", repo, "base_branch", baseBranch, "app_id", appID, "installation_id", instID)
					return ghforge.New("", parts[0], parts[1], baseBranch, src.Token), repo
				}
			}
		}
	}

	// 2) Fallback: GITHUB_TOKEN / GH_TOKEN env var or authenticated `gh` CLI
	// (prefer the repo owner's gh account when logged into multiple accounts).
	tokenFn := func(ctx context.Context) (string, error) {
		for _, k := range []string{"GITHUB_TOKEN", "GH_TOKEN"} {
			if tok := strings.TrimSpace(os.Getenv(k)); tok != "" {
				return tok, nil
			}
		}
		if out, err := exec.CommandContext(ctx, "gh", "auth", "token", "--user", parts[0]).Output(); err == nil {
			if tok := strings.TrimSpace(string(out)); tok != "" {
				return tok, nil
			}
		}
		out, err := exec.CommandContext(ctx, "gh", "auth", "token").Output()
		if err != nil {
			return "", fmt.Errorf("missing GITHUB_TOKEN and gh auth token unavailable: %w", err)
		}
		tok := strings.TrimSpace(string(out))
		if tok == "" {
			return "", fmt.Errorf("empty GitHub token")
		}
		return tok, nil
	}
	if tok, err := tokenFn(context.Background()); err != nil || tok == "" {
		return nil, ""
	}
	log.Info("live GitHub forge enabled (on-demand PR push)", "repo", repo, "base_branch", baseBranch)
	return ghforge.New("", parts[0], parts[1], baseBranch, tokenFn), repo
}
