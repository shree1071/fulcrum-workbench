# Fulcrum accounts

Use Node 22.14 or newer on the local workstation. This setup uses hosted Supabase and local SQLite. It does not start Docker.

From the ui directory, use these commands after a fresh checkout.

```powershell
npm ci
npm run accounts:build
npm run accounts:test
npm run accounts
```

Open http://127.0.0.1:8787/ for the account UI. After the first build only the last command is needed until the source changes. The SQLite database is ui/prisma/fulcrum.db. Protect the workstation and its backups, since this file contains local investigation data.

## Configuration

The server loads ignored .env.local and .env.accounts.local files. The latter supplies VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY for the linked hosted project and FULCRUM_HOSTED_SYNC=enabled. Only public Supabase settings belong under the VITE_ prefix. Never add database passwords or service role keys to the frontend.

- The selected Clerk application is `app_3NxD1TO0m3hmvmYNk7XsAlLabG8`. Sign in with `npx -y clerk@latest auth login` from ui, then link this existing application and pull development keys. Never prefix a secret with VITE_. The gateway uses VITE_CLERK_PUBLISHABLE_KEY to identify the expected issuer and checks signature, expiry, session ID and origin.
- Configure [Clerk's Supabase integration](https://clerk.com/docs/guides/development/integrations/databases/supabase) and register the same Clerk domain under Supabase Third-Party Auth before enabling sync. Select email, Google and GitHub on the Clerk development instance. Restart the account server after configuring Clerk. Without the publishable key, the previous Supabase login remains active. No provider fallback occurs on failed Clerk verification.
- Workspace records are scoped to the verified token subject. Clerk user IDs and legacy Supabase UUIDs are distinct. Do not map accounts by email. Deleting an identity now requires separate workspace cleanup because the former Supabase-only foreign key no longer applies.
- Set FULCRUM_OPERATOR_IDS in .env.local to a comma-separated list of trusted user IDs from the active provider and restart the account server to allow live access. Operators share the same Go workbench and live infrastructure. All other users get sample infrastructure. Demo uses a separate local session, expires after a day, and discards history on logout.
- Run the Go workbench on loopback port 8080 for live operators. Its standalone UI and API do not enforce account sessions. Do not publish port 8080. The account server listens only on loopback and is designed for a trusted workstation.
- Use Connectors & MCP for server-backed Kubernetes and Prometheus checks. Set FULCRUM_GRAPH_KUBE_CONTEXT, FULCRUM_GRAPH_NAMESPACE or FULCRUM_GRAPH_PROMETHEUS_URL on the Go process. Use Add Custom MCP Server with a trusted endpoint for tool discovery. External MCP registrations are held by that process.

## Persistence

History contains conversations, investigated incidents, evidence and edited reports saved through the accounts UI. Existing anonymous browser tabs are not imported. The latest imported service map and a periodic health snapshot are saved separately. SQLite stores each account separately. Private records use the Supabase user token and owner-only row policies. Realtime and periodic retries reconcile changes while the user is signed in. Simultaneous edits are version checked, without automatic text merging. A workspace record is limited to 8 MB per write.

A Supabase outage does not interrupt SQLite reads or saves during a valid local session. New logins and token refresh require Supabase. Signing out stops sync, so pending work resumes at the next sign-in. No expired session is silently converted to a demo account.

The hosted database migration is under supabase/migrations. Preview future database and config changes with `npx supabase db push --remote --dry-run` and `npx supabase config diff --remote` before seeking approval.
