# SiteSentinel

> **Uptime, Endpoint, SSL & Status-Page Monitoring for Small Teams**

[![CI](https://github.com/shivang-jindal/SiteSentinel/actions/workflows/ci.yml/badge.svg)](https://github.com/shivang-jindal/SiteSentinel/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4-lightgrey)](https://expressjs.com/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle-ORM-brightgreen)](https://orm.drizzle.team/)

---

## Features

- **Multi-Protocol Probes**: HTTP/HTTPS, TCP, SSL/TLS, DNS
- **SSRF-Hardened**: IPv4/IPv6 allow/deny lists, NAT64/loopback protection
- **Incidents**: Auto-open/close, severity, escalation policies, persisted timeline with acknowledge, notes and resolution
- **Incident Correlation**: Unresolved incidents grouped by shared host, shared tag or simultaneous start, with evidence and confidence - a hint, never an automatic merge
- **Certificate Rotation**: Per-host expiry inventory with owner assignment and reminder windows derived from real TLS handshakes
- **Alert Channels**: Email, webhook, PagerDuty, Slack
- **Status Pages**: Public/private, custom domains, branding
- **Maintenance Windows**: Scheduled, suppressed alerts, timezone-aware recurrence
- **SSL/TLS**: Expiry tracking with a live countdown, chain validation, OCSP
- **Operations UI**: Dashboard, monitor detail, incident center, maintenance manager, status pages, alert rules, CSV exports and organization settings
- **CSV Exports**: Monitors, check history, incidents and alert deliveries, tenant-scoped, formula-escaped and audit-logged
- **Tests**: Engine, SSRF, probe, certificate, incident, maintenance, status-page and export suites (all passing)

---

## Quick Start

```bash
git clone https://github.com/shivang-jindal/SiteSentinel.git
cd SiteSentinel
npm install
npm run dev
```

Configure `.env` (copy `.env.example`):
```env
DATABASE_URL="postgresql://..."  # or omit for PGlite
ENCRYPTION_KEY="64-char-hex-key"
EMAIL_PROVIDER=disabled  # smtp | disabled | log
FIREBASE_PROJECT_ID=your-project  # enables Google sign-in (see below)
```

---

## Architecture

```
SiteSentinel/
├── client/          # React 18 + Vite 6 + Tailwind v4
├── server/          # Express 4 + Drizzle ORM + PGlite
├── shared/          # Shared types, Zod schemas, SSRF utils
└── scripts/         # Dev, migration, verification
```

**Stack**: React 18 · Vite 6 · TypeScript · Tailwind v4 · React Router · TanStack Query  
**Backend**: Express 4 · Zod · Drizzle ORM · PGlite (embedded PostgreSQL)  
**Auth**: Google sign-in · server-verified Firebase ID tokens · HTTP-only session cookies  
**Probes**: SSRF-hardened HTTP/TCP/SSL/DNS · IPv4/IPv6 allow/deny  
**Jobs**: DB-backed queue (`FOR UPDATE SKIP LOCKED`) · separate worker

**Operations guide**: [docs/MONITORING.md](docs/MONITORING.md) - uptime math, certificate countdown, incident timeline, maintenance recurrence and status-page redaction.

---

## Configuration

All settings via environment variables (see `.env.example`):

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | No | PostgreSQL URL (omit for embedded PGlite) |
| `ENCRYPTION_KEY` | For integrations | 64-char hex (32 bytes) used to encrypt stored credentials |
| `EMAIL_PROVIDER` | No | `smtp` \| `disabled` \| `log` (default `disabled`) |
| `FIREBASE_PROJECT_ID` | For Google sign-in | Firebase project id used to verify Google ID tokens |
| `VITE_FIREBASE_*` | For Google sign-in | Public Firebase web config read by the browser |

### Google sign-in

Google sign-in uses Firebase Authentication in the browser and verifies the
resulting ID token on the server against Google's published keys. No service
account or client secret is stored.

1. In the Firebase console, create a project and enable **Authentication -> Sign-in method -> Google**.
2. Add a web app, then put its public configuration in the repository `.env` (one root file, read by both the client and the server):

   ```bash
   VITE_FIREBASE_API_KEY=...
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project
   VITE_FIREBASE_APP_ID=...
   FIREBASE_PROJECT_ID=your-project
   ```

3. Add `http://localhost:5173` and your production origin to **Authentication -> Settings -> Authorized domains**.

Vite reads these values at build time: restart the dev server or rebuild the
client after changing them.

**Google is the only sign-in method in the web app.** There is no registration
form, password form, "forgot password" page or reset link. An account is created
the first time someone signs in with Google and is matched by the verified email
address, so signing in again always reaches the same account.

With no Firebase values the button is disabled with a clear note and the API
refuses Google sign-in. The app does not pretend to offer another way in.

The password endpoints (`/auth/register`, `/auth/login`, `/auth/password/*`) are
kept for local seeding, the smoke script and the automated tests. The server
returns `404 NOT_FOUND` for them when `NODE_ENV=production`, so a deployed
instance has exactly one way in. Seed and run the demo against a development
server (`npm run db:seed && npm run dev`).

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev servers (client + server) |
| `npm run build` | Production build |
| `npm run verify` | Typecheck + Lint + Test + Build |
| `npm test` | Unit/integration tests (171 passing) |
| `npm run db:generate` | Generate Drizzle migrations |
| `npm run db:migrate` | Run migrations |
| `npm run smoke` | Smoke test against running instance |

---

## Deployment

```bash
npm run build
# Deploy server/ + client/dist/ to your platform
```

Requires: Node 20+, PostgreSQL (or PGlite for embedded).

---

## License

MIT License - see [LICENSE](LICENSE)

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) • [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) • [SECURITY.md](SECURITY.md)

## Firebase

- **Project:** `nexhub-github` (all Nex sites share this project).
- **Hosting site:** https://sitesentinel-nex.web.app
- **Web app:** `SiteSentinel` (`1:558198861790:web:cb01594c5e5240f8c1b74f`).
- **Web config (public by design - the apiKey is not a secret):**
  ```js
  { apiKey: "AIzaSyARiystwHlevMcBQQRtmhn6ABlLz72Dzos", authDomain: "nexhub-github.firebaseapp.com",
    projectId: "nexhub-github", storageBucket: "nexhub-github.firebasestorage.app", messagingSenderId: "558198861790" }
  ```
- **Deploy:** `npm run build`, then `firebase deploy --only hosting:sitesentinel-nex --project nexhub-github`
  (requires `{ "hosting": { "site": "sitesentinel-nex", "public": "client/dist" } }` in `firebase.json`).
- **Authorized domains:** Firebase console -> Authentication -> Settings -> Authorized domains -> add `sitesentinel-nex.web.app`.
- **Project quota:** new Firebase projects cannot be created (the org is at its 9-project limit), so new products get another Hosting site inside an existing project.
