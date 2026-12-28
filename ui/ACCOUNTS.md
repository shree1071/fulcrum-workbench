# Fulcrum accounts

## Presenting incident reports

Open [Reports](http://127.0.0.1:8080/?workspace=reports). **Archived postmortems** includes three public exercise reports from the 13 December 2026 Workbench evaluation in `eval/reports/workbench-compare.json`. Use **View PDF** for the in-app preview or **Download** for a local copy. Files under `ui/public/reports` ship with the app. Keep private incident data out of that directory.

In a Clerk account, **Download** beside an incident builds a PDF in your browser. **Save PDF** stores it in the active personal or organization library. A private storage connection failure leaves the archive and local downloads available.

If Supabase rejects a Clerk token with an algorithm error, check the hosted project's **Authentication → Sign In / Providers → Third-Party Auth** settings against the issuer of the Clerk instance used by the gateway. The local Supabase configuration and allowed redirect URLs alone do not register hosted trust. Confirm that the Clerk session includes the authenticated role, then renew the sign-in and select **Retry connection**. See the [Supabase Clerk integration guide](https://supabase.com/docs/guides/auth/third-party/clerk).

## Local setup

Use Node 22.14 or newer on the local workstation. This setup uses hosted Supabase and local SQLite. It does not start Docker.

From the ui directory, use these commands after a fresh checkout.

```powershell
npm ci
npm run accounts:build
npm run accounts:test
npm run accounts
```

For the integrated app, run the Go API in a second terminal from the repository root:

```powershell
go run ./cmd/fulcrum workbench -offline -addr 127.0.0.1:8083 -ui-dir ui/dist
```

The Node account gateway serves Clerk sign-in and the protected Workbench at http://127.0.0.1:8080/. Port 8083 is the loopback-only backend used by the gateway and local Grafana alert delivery. After the first build, rebuild only after source changes. The SQLite database is ui/prisma/fulcrum.db. Protect the workstation and its backups, since this file contains local investigation data.

## Configuration

The server loads ignored .env.local and .env.accounts.local files. The latter supplies VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY for the linked hosted project and FULCRUM_HOSTED_SYNC=enabled. Only public Supabase settings belong under the VITE_ prefix. Never add database passwords or service role keys to the frontend.

- The selected Clerk application is `app_3NxD1TO0m3hmvmYNk7XsAlLabG8`. Sign in with `npx -y clerk@latest auth login` from ui, then link this existing application and pull development keys. Allow `http://127.0.0.1:8080` as a development origin in Clerk. Never prefix a secret with VITE_. The gateway uses VITE_CLERK_PUBLISHABLE_KEY to identify the expected issuer and checks signature, expiry, session ID and origin.
- Configure [Clerk's Supabase integration](https://clerk.com/docs/guides/development/integrations/databases/supabase) and register the same Clerk domain under Supabase Third-Party Auth before enabling sync. Select email, Google and GitHub on the Clerk development instance. Restart the account server after configuring Clerk. Without the publishable key, the previous Supabase login remains active. No provider fallback occurs on failed Clerk verification.
- Workspace records are scoped to the verified token subject. Clerk user IDs and legacy Supabase UUIDs are distinct. Do not map accounts by email. Deleting an identity now requires separate workspace cleanup because the former Supabase-only foreign key no longer applies.
- Clerk Organizations are enabled with optional membership: a user can stay in a personal account or create/switch to an organization from the account control. The Clerk organization management page includes member invitations and role management. Existing personal workspace records remain user-scoped; organization reports use the active Clerk organization ID.
- The Reports page includes a private Supabase PDF library. Users can upload PDFs up to 20 MB and save generated incident postmortems. Metadata lives in `public.fulcrum_reports`; files are in the private `fulcrum-reports` bucket. RLS scopes reads and uploads to the active user or organization, and the UI opens reports through five-minute signed URLs. The migration is `supabase/migrations/20261228181439_report_library_org_access.sql`.
- Set FULCRUM_OPERATOR_IDS in .env.local to a comma-separated list of trusted user IDs from the active provider and restart the account server to allow live access. Operators share the same Go workbench and live infrastructure. All other users get sample infrastructure. Demo uses a separate local session, expires after a day, and discards history on logout.
- For the integrated local demo, run the Go Workbench API on loopback port 8083 and this Clerk gateway on loopback port 8080. The gateway requires verified Clerk sessions for all API and MCP calls and allows live infrastructure routes only for IDs in FULCRUM_OPERATOR_IDS. Never expose port 8083.
- Use Connectors & MCP for server-backed Kubernetes and Prometheus checks. Set FULCRUM_GRAPH_KUBE_CONTEXT, FULCRUM_GRAPH_NAMESPACE or FULCRUM_GRAPH_PROMETHEUS_URL on the Go process. Use Add Custom MCP Server with a trusted endpoint for tool discovery. External MCP registrations are held by that process.

## Persistence

History contains conversations, investigated incidents, evidence and edited reports saved through the accounts UI. Existing anonymous browser tabs are not imported. The latest imported service map and a periodic health snapshot are saved separately. SQLite stores each account separately. Private records use the Supabase user token and owner-only row policies. Realtime and periodic retries reconcile changes while the user is signed in. Simultaneous edits are version checked, without automatic text merging. A workspace record is limited to 8 MB per write.

A Supabase outage does not interrupt SQLite reads or saves during a valid local session. New logins and token refresh require Supabase. Signing out stops sync, so pending work resumes at the next sign-in. No expired session is silently converted to a demo account.

The hosted database migration is under supabase/migrations. Preview future database and config changes with `npx supabase db push --remote --dry-run` and `npx supabase config diff --remote` before seeking approval.
