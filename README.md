# Krikbuzz Live

A production-quality, real-time cricket match centre built iteratively across structured engineering milestones.

## Current Status
- **Mandatory Milestones M1–M7:** Implemented, tested, and verified (M1–M6 Backend + M7 Mobile-First Frontend Match Centre & Product Polish).
- **Horizontal Scaling (G1):** Implemented with Redis Pub/Sub (`ioredis`) + PostgreSQL (`schema.postgresql.prisma`) and graceful single-instance fallback when Redis is unset/unavailable.
- See [PROJECT_PROGRESS.md](./PROJECT_PROGRESS.md) for detailed milestone status and commit history, and [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for architecture and scaling boundaries.

---

## Architecture Overview & Project Structure
- **`apps/api`**: Node.js 20 + TypeScript + Express REST API + `ws` WebSocket server + Prisma ORM (SQLite local dev, Neon/PostgreSQL production schema) + Upstash/Redis Pub/Sub adapter + 2.5s looping `demo` ball simulator.
- **`apps/web`**: Mobile-first React 18 + Vite 6 + Tailwind CSS cricket broadcast interface (Auth/RBAC gating, dynamic `/matches`, live `/matches/:matchId` scoreboard, innings switcher, modular match panels, PWA offline IndexedDB scorecard, Web Push alerts, Voice Ask the Match, and `/admin` scoring console).
- **`packages/shared`**: Shared Zod validation schemas, REST DTOs, live scorecard derivation (`deriveInningsScorecard`), and WebSocket event contracts.
- **`docs/`**: Technical architecture notes ([ARCHITECTURE.md](./docs/ARCHITECTURE.md)) and Postman collection ([krikbuzz-live.postman_collection.json](./docs/krikbuzz-live.postman_collection.json)).

```text
krikbuzz-live/
├── apps/
│   ├── api/
│   │   ├── prisma/
│   │   │   ├── schema.prisma                # SQLite schema (local dev & fast automated tests)
│   │   │   ├── schema.postgresql.prisma     # PostgreSQL schema (Neon / Docker / Render prod)
│   │   │   └── migrations/                  # SQLite migration history
│   │   ├── scripts/
│   │   │   ├── run-prisma.mjs               # Auto-selects SQLite vs PostgreSQL schema by DATABASE_URL
│   │   │   ├── start-prod.mjs               # Production startup: syncs PG schema, seeds admin, boots API
│   │   │   └── load-test/                   # 50-client concurrent load & stress scripts
│   │   └── src/
│   │       ├── config/env.ts                # Zod-validated runtime env loader
│   │       ├── db/                          # Prisma singleton & idempotent admin bootstrap
│   │       ├── middleware/                  # JWT auth, RBAC authorizeRole, Zod body validator, error handler
│   │       ├── services/                    # AI client (Ollama/Gemini), moderation, Google OIDC, Resend email
│   │       ├── utils/                       # Argon2id password, HS256 JWT, CSPRNG tokens, AppError hierarchy
│   │       ├── modules/
│   │       │   ├── auth/                    # Signup, login, Google OAuth, email verify, password reset
│   │       │   ├── admin/                   # Admin status check route
│   │       │   ├── matches/                 # Match CRUD, ball engine, scorecard derivation, fixtures
│   │       │   ├── realtime/                # WS hub (/ws), Redis Pub/Sub (redisBus), 2.5s demo simulator
│   │       │   ├── predictions/             # Over bucket predictions (0-5/6-10/11+), auto-scoring, leaderboard
│   │       │   ├── chat/                    # Match chat rooms, 5/10s user rate limiter, AI moderation
│   │       │   ├── ai/                      # Async ball commentary worker + grounded Ask the Match
│   │       │   └── notifications/           # VAPID Web Push subscriptions, preferences, deduplicated alerts
│   │       ├── app.ts                       # Express app composition, CORS, Helmet, routers
│   │       └── index.ts                     # HTTP + WS server lifecycle, Redis bus init, simulator leader lock
│   └── web/
│       ├── public/                          # PWA manifest.webmanifest, Service Worker (sw.js), icons
│       └── src/
│           ├── components/
│           │   ├── match/                   # Modular Match Centre panels (Feed, Predictions, Ask AI, Chat, helpers)
│           │   ├── Navbar.tsx, MatchCard.tsx, RequireAuth.tsx, GoogleAuthButton.tsx, WicketAlertsControl.tsx
│           ├── context/AuthContext.tsx      # Persistent JWT session & role state
│           ├── lib/                         # api.ts, ws.ts, push.ts, pwa.ts, voice.ts, offlineScorecardDb.ts
│           └── pages/                       # Auth pages, MatchesPage, MatchDetailPage, AccountPage, AdminPage
├── packages/
│   └── shared/src/                          # cricket.ts (deriveInningsScorecard), index.ts (Zod schemas & DTOs)
├── docs/                                    # ARCHITECTURE.md & Postman collection
├── docker-compose.yml                       # Local Postgres 16 + Redis 7 for multi-instance verification
├── render.yaml                              # Render Free backend Blueprint configuration
├── vercel.json                              # Vercel Hobby SPA build, rewrites & COOP headers
├── neon.ts                                  # Neon branch configuration
├── .env.example                             # Safe non-secret environment template
└── .gitignore                               # Ignores .env, .env.* (except .env.example), .neon, .vercel, *.db
```

---

## Local Setup & Startup Instructions

### 1. Prerequisites
- Node.js 20+
- pnpm 10+

### 2. Install Dependencies & Build Shared Contracts
```bash
pnpm install
pnpm --filter @krikbuzz/shared build
```

### 3. Configure `.env`
Copy `.env.example` to `.env` at the repository root:
- `JWT_SECRET` — strong random 32+ character string
- `GOOGLE_CLIENT_ID` & `VITE_GOOGLE_CLIENT_ID` — Web OAuth Client ID from Google Cloud Console (`http://localhost:5173` Authorized JavaScript origin)
- `RESEND_API_KEY` — optional for dev (logs links in console when unset; required for real email delivery via Resend)
- `AI_PROVIDER` / `OLLAMA_BASE_URL` / `OLLAMA_MODEL` / `OLLAMA_MODERATION_MODEL` — defaults to local Ollama (`http://127.0.0.1:11434`, `qwen3:4b`); install Ollama and run `ollama pull qwen3:4b` for local AI inference (app stays operational offline via deterministic safety/commentary/DB fallbacks unless `MODERATION_REQUIRE_AI=true`)
- `GEMINI_API_KEY` — optional cloud fallback (only used when `AI_PROVIDER=gemini`)
- `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` / `ADMIN_BOOTSTRAP_NAME`
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` — Web Push VAPID key pair for M7 Wicket Push Notifications. Generate locally with `pnpm exec web-push generate-vapid-keys` and place them only in `.env` (never commit `VAPID_PRIVATE_KEY`!). Set `VAPID_SUBJECT=mailto:you@example.com`.

### 4. Database Setup & Migrations
```bash
pnpm db:generate
pnpm db:migrate
pnpm seed:admin
```

### 5. Start Servers
```bash
pnpm dev
```
- **API Base URL:** `http://localhost:4000`
- **WebSocket URL:** `ws://localhost:4000/ws?matchId=demo&since=0`
- **Frontend Auth UI URL:** `http://localhost:5173`

---

## Test Logins & Role Verification

Krikbuzz Live enforces role-based access (`fan` vs `admin`) on the server using a unified login screen (`/login` — no public admin registration):

- **Fan Account (Public Signup / Google OAuth):**
  - Open `/signup` to register any test fan account (or click **Continue with Google** on `/login` for instant verified fan access).
  - In local development with `RESEND_API_KEY` unset, the verification link is printed directly to the API terminal logs.
- **Admin Account (Safe Bootstrap Mechanism):**
  - Admins are provisioned only server-side via `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD`, and `ADMIN_BOOTSTRAP_NAME` (or `ADMIN_BOOTSTRAP_GOOGLE_EMAILS`) in `.env` / Render Environment settings.
  - Run `pnpm seed:admin` locally (in production, [start-prod.mjs](./apps/api/scripts/start-prod.mjs) runs `seedAdmin` automatically at startup) and sign in on `/login` to access `/admin` and `POST /api/matches/:id/simulate`.

---

## Feature Status

| Category | Feature | Status | Notes |
| :--- | :--- | :--- | :--- |
| **M1** | Auth & Roles (`fan` / `admin`, Google OAuth, Email Verify, Reset) | Completed & Verified | Argon2id + HS256 JWT + server RBAC |
| **M2** | Live Feed & Derived Cricket Data Model (`demo` + archives) | Completed & Verified | Sequenced `BallEvent`, legal-ball overs, RR |
| **M3** | Real-Time WebSocket Hub (`/ws`) + Looping Ball Simulator | Completed & Verified | `replay_complete` gapless catch-up, 2.5s simulator |
| **M4** | Over Predictions (`0-5`, `6-10`, `11+`) & Live Leaderboard | Completed & Verified | Over lock, 10/3/0 scoring, unique per over |
| **M5** | Fan Chat & AI Abuse Moderation | Completed & Verified | 5 msgs / 10s limit, `422` abuse block |
| **M6** | Async Ball Commentary & Grounded Ask the Match AI | Completed & Verified | Non-blocking worker + strict DB-only guardrails |
| **M7** | Responsive Mobile-First Match Centre & Product Polish | Completed & Verified | Dynamic `/matches`, error/empty/offline states |
| **G1** | Multi-Instance WebSocket Scaling (`RedisRealtimeBus`) | Completed & Verified | Redis Pub/Sub + simulator leader lease |
| **Bonus** | Wicket Push Alerts, PWA Offline Scorecard, Voice Ask AI | Completed & Verified | VAPID Web Push, IndexedDB cache, Web Speech |
| **Perf** | Stages 1–3 DB Batching, Index Tuning, Redis/L1 Cache & WS Room | Completed & Verified | k6 verified **100 VUs** (`p95=1.12s`, `0%` errors) |

---

## AI Usage Log

### 1. Product Runtime AI Integrations (Backend-Only)
- **Providers & Models:** Google Gemini (`gemini-3.5-flash-lite` in production) and local Ollama (`qwen3:4b` in local development), encapsulated in [aiClient.service.ts](./apps/api/src/services/aiClient.service.ts) and never exposed directly to `apps/web`.
- **Chat Moderation (`M5`):** Deterministic pre-screen + LLM safety classifier returning HTTP `422` on abusive content (`MODERATION_REQUIRE_AI` controls strict `503` vs deterministic offline fallback).
- **Ball Commentary (`M6(a)`):** Sequential per-match background queue (`scheduleBallCommentary`) generating one concise line strictly from single-ball facts, validated by `isCommentaryGroundedInBall` with deterministic fallback on timeout/rate-limit.
- **Ask the Match (`M6(b)`):** Deterministic database aggregation + prompt-injection stripping + strict refusal for non-match teams/unknown players + post-generation fact grounding (`isResponseGroundedInSnapshot`).

### 2. Development & Engineering AI Usage Log
- **Architecture & Implementation:** Used AI coding assistance (Antigravity) across M1–M7 feature scaffolding, Redis Pub/Sub horizontal scaling (`G1`), and bonus PWA/Push/Voice modules, paired with manual verification in Vitest, browser E2E, and Neon PostgreSQL.
- **Performance Optimization & Load Testing:** Used AI-guided `AsyncLocalStorage` query instrumentation, PostgreSQL `EXPLAIN ANALYZE` index verification (`@@index([matchId, cycle, seq])` + `DIRECT_URL`), L1 + Redis singleflight caching, and Grafana k6 (`10`–`100` VU live tests) to reduce `100`-VU `p95` latency on Render Free from `6.65s` down to `1.12s` (`0%` HTTP errors).

---

## Complete Backend API Reference (M1–M6)

| Milestone | Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| M1 | `GET` | `/api/health` | Public | Health check (`{ "status": "ok" }`) |
| M1 | `GET` | `/api/auth/config` | Public | Non-sensitive OAuth/email availability flags |
| M1 | `POST` | `/api/auth/signup` | Public | Register `fan`, email verification link, return restricted `pre_verification` token |
| M1 | `POST` | `/api/auth/login` | Public | Verify Argon2id password & verified email, return full JWT |
| M1 | `POST` | `/api/auth/google` | Public | Verify Google ID token, sign in / sign up / link account |
| M1 | `POST` | `/api/auth/verify-email` | Public | Redeem single-use 24h verification token |
| M1 | `POST` | `/api/auth/resend-verification` | Public (rate-limited) | Re-send verification email safely |
| M1 | `POST` | `/api/auth/forgot-password` | Public (rate-limited) | Request single-use 30m password reset link |
| M1 | `POST` | `/api/auth/reset-password` | Public | Update password with reset token |
| M1 | `GET` | `/api/auth/me` | Verified JWT | Fetch authenticated user profile |
| M1 | `GET` | `/api/admin/status` | Admin JWT | Admin-only RBAC verification |
| M2 | `GET` | `/api/matches` | Public | List matches with derived live scoreboards (auto-creates `demo`) |
| M2 | `GET` | `/api/matches/:id` | Public | Full match scoreboard, batting/bowling cards, and recent balls |
| M2 | `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Replay historical balls with `seq > since` |
| M2 | `POST` | `/api/matches/:id/balls` | Admin JWT | Record a manual delivery |
| M2 | `POST` | `/api/matches/:id/simulate` | Admin JWT | Simulate & broadcast next realistic delivery for a match |
| M3 | `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Replay missed balls then stream live `ball`, `commentary`, `chat` events |
| M4 | `POST` | `/api/matches/:id/predictions` | Verified JWT | Submit over prediction (`{ innings, over, bucket }` / `{ inningsNumber, overNumber, bucket }`) before over starts |
| M4 | `GET` | `/api/matches/:id/predictions/me` | Verified JWT | View your match predictions & points |
| M4 | `GET` | `/api/matches/:id/leaderboard` | Public | Match leaderboard ranked by points |
| M5 | `GET` | `/api/matches/:id/chat` | Public | Fetch recent match chat messages |
| M5 | `POST` | `/api/matches/:id/chat` | Verified JWT | Post moderated chat message (`{ text }` / `{ content }`, 5 msgs / 10s rate limit; `422` if abusive; `503` if AI moderation fails) |
| M6 | `POST` | `/api/matches/:id/ask` | Public | Grounded Ask the Match Q&A backed by DB statistics |
| M7 | `GET` | `/api/notifications/config` | Public | Non-sensitive VAPID public key & configuration flag |
| M7 | `GET` | `/api/notifications/status` | Verified JWT | Authenticated user's push subscription & preference state |
| M7 | `POST` | `/api/notifications/subscribe` | Verified JWT | Register/update browser Push API subscription |
| M7 | `PATCH` | `/api/notifications/preferences` | Verified JWT | Update wicket notification toggle / match scope |
| M7 | `DELETE` | `/api/notifications/subscribe` | Verified JWT | Unsubscribe browser endpoint from push alerts |

---

## PWA, Push Notifications & Voice AI Requirements (M7–M9)

- **HTTPS / `localhost` Requirement:** Browser Service Workers (`/sw.js`), Web Push (`PushManager`), Notifications, and `SpeechRecognition` require a **secure origin** (`https://...` in production, or `http://localhost` / `http://127.0.0.1` in local development).
- **Wicket Push Notifications (M7):**
  - Generate VAPID keys via `pnpm exec web-push generate-vapid-keys` and configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` in `.env`.
  - Notification permission is **only** requested after the user clicks **Enable Notifications** on `/account` or inside a match page.
  - Background `dispatchWicketPushNotifications` never blocks live ball writes/broadcasts, deduplicates via `@@unique([subscriptionId, ballId])`, and removes expired HTTP `410`/`404` endpoints.
- **PWA & Offline Scorecard (M8):**
  - Valid manifest at `/manifest.webmanifest` (`display: "standalone"`, `#10B981` theme, crisp icons) and Service Worker at `/sw.js`.
  - The Service Worker caches static UI shell/assets only and **explicitly skips `/api/*` and `/ws`** so authenticated sessions and dynamic API payloads are never served stale or exposed across accounts.
  - Latest match scorecards (`battingCard`, `bowlingCard`, match metadata, and balls) persist per match in IndexedDB (`krikbuzz-offline-v1`), display `OFFLINE SNAPSHOT` + `Last synced:` when offline, disable offline write actions, and auto-sync when connectivity returns.
- **Voice Ask the Match (M9):**
  - Uses browser `SpeechRecognition` / `webkitSpeechRecognition` (`en-IN`) for speech-to-text and `window.speechSynthesis` for read-aloud TTS with immediate **Stop Speaking** controls.
  - **Browser compatibility:** Native `SpeechRecognition` works in Chromium-based browsers (Chrome, Edge) over HTTPS/`localhost`; browsers without Web Speech support (e.g., Firefox) or users who deny microphone permission seamlessly fall back to the standard typed Ask input with zero disruption to DB-grounded Q&A or refusal guardrails.

---

## Horizontal Scaling with PostgreSQL + Redis Pub/Sub (G1)

When `REDIS_URL` is unset or Redis is unreachable in local dev, the API starts normally using `InMemoryRealtimeBus` and logs a warning that multi-instance horizontal scaling is unavailable.

To run **two backend instances locally** backed by PostgreSQL + Redis Pub/Sub:

### 1. Start PostgreSQL & Redis via Docker Compose
```bash
docker compose up -d
```

### 2. Configure PostgreSQL + Redis in `.env`
```dotenv
DATABASE_URL="postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz?schema=public"
REDIS_URL="redis://localhost:6379"
REDIS_CHANNEL_PREFIX="krikbuzz"
ENABLE_DEMO_SIMULATOR="auto"
```
> Note: `apps/api/scripts/run-prisma.mjs` automatically selects `apps/api/prisma/schema.postgresql.prisma` whenever `DATABASE_URL` uses `postgres://` or `postgresql://`.

### 3. Push Schema & Seed Admin
```bash
pnpm db:generate
pnpm --filter @krikbuzz/api exec prisma db push --schema prisma/schema.postgresql.prisma
pnpm seed:admin
```

### 4. Start Two API Instances on Separate Ports
Terminal 1 (Instance 1 — port `4000`):
```bash
PORT=4000 INSTANCE_ID=api-1 pnpm --filter @krikbuzz/api dev
```
Terminal 2 (Instance 2 — port `4001`):
```bash
PORT=4001 INSTANCE_ID=api-2 pnpm --filter @krikbuzz/api dev
```
- Only one instance acquires the Redis demo-simulator leader lease (`krikbuzz:leader:demo-simulator`), so the simulator continues generating deliveries without duplicating balls across instances.
- Both instances `psubscribe` to `krikbuzz:match:*`. When a delivery persists in PostgreSQL, it publishes once to Redis and broadcasts once to every client on both `:4000` and `:4001`.

### 5. Verify Cross-Instance Broadcast & Reconnect Replay
1. Connect WebSocket Client A to `ws://localhost:4000/ws?matchId=demo&since=0` and Client B to `ws://localhost:4001/ws?matchId=demo&since=0` (using `wscat`, Postman, or browser DevTools).
2. Confirm both clients receive every new `ball` event once with matching strictly increasing `seq` values (`[krikbuzz-realtime] Redis Pub/Sub active` appears in both API logs).
3. Disconnect Client B, wait 10 seconds while deliveries accumulate in PostgreSQL, then reconnect Client B to `ws://localhost:4001/ws?matchId=demo&since=<lastSeq>` — missed balls replay from PostgreSQL before `replay_complete` switches cleanly to live Redis frames.

---

## Production Deployment & Security Architecture

- **Frontend (Vercel Hobby):** Built via [vercel.json](file:///C:/Users/ADMIN/OneDrive/Desktop/krikbuzz-live/vercel.json) (`pnpm --filter @krikbuzz/shared build && pnpm --filter @krikbuzz/web build`, output `apps/web/dist`), configured with `VITE_API_BASE_URL`, `VITE_WS_BASE_URL`, and `VITE_GOOGLE_CLIENT_ID`, SPA rewrites, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, and `no-cache` headers on `/sw.js`.
- **Backend (Render Free):** Built via [render.yaml](file:///C:/Users/ADMIN/OneDrive/Desktop/krikbuzz-live/render.yaml) (`npm install -g pnpm@10.33.4`, `@krikbuzz/shared` build, `db:generate:pg`, `@krikbuzz/api` build) and started via [start-prod.mjs](file:///C:/Users/ADMIN/OneDrive/Desktop/krikbuzz-live/apps/api/scripts/start-prod.mjs) which syncs PostgreSQL schema and runs idempotent admin seeding before launching `dist/index.js`.
- **Database & Redis:** Neon PostgreSQL (`DATABASE_URL` pointing to Neon's `-pooler` endpoint for runtime queries, plus `DIRECT_URL` pointing to Neon's direct non-pooler endpoint for Prisma schema sync in [start-prod.mjs](./apps/api/scripts/start-prod.mjs)) + Upstash TLS Redis (`REDIS_URL` with `rediss://...`).
- **AI & Secrets Hygiene:** All secrets (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `VAPID_PRIVATE_KEY`, `RESEND_API_KEY`, `ADMIN_BOOTSTRAP_PASSWORD`) stay strictly in `.env` / `.env.production` (ignored by [.gitignore](file:///C:/Users/ADMIN/OneDrive/Desktop/krikbuzz-live/.gitignore)) and cloud environment dashboards; Gemini, Resend, and VAPID private keys are never sent to `apps/web`.

---

## AI Walkthrough Key Engineering Notes

1. **Zero-Gap / Zero-Duplicate Reconnect Replay (`wsServer.ts`):** When a client connects with `/ws?matchId=<id>&since=<seq>`, the server subscribes to `RealtimeBus` *before* querying `getMatchBallsSince(matchId, sinceSeq)`, buffers incoming live deliveries in `pendingLiveQueue`, replays DB balls in ascending `seq`, drains & stably sorts `pendingLiveQueue` while deduplicating `seq <= lastSentSeq`, and emits `replay_complete` before entering live mode.
2. **Grounded AI Guardrails (`askMatch.service.ts` & `commentary.service.ts`):** `askMatch.service.ts` strips prompt injections/SQL attempts, computes all team/player statistics deterministically from Prisma + `deriveInningsScorecard`, refuses unknown players or off-match topics before LLM invocation, and runs `isResponseGroundedInSnapshot` to reject hallucinated names or numbers. Background commentary uses only single-ball JSON, validates via `isCommentaryGroundedInBall`, never blocks WS broadcast, and enters a 60s deterministic fallback cooldown if Gemini returns `429`.
3. **What Breaks First at 100,000 Fans (`docs/ARCHITECTURE.md`):** WebSocket socket memory/file descriptors & single-process event loop CPU (solved by horizontal WebSocket pods fanned out via `RedisRealtimeBus` + sticky load balancers), PostgreSQL write/read saturation on burst deliveries & reconnect storms (solved by connection poolers, read replicas for `since=<seq>` replays, and Redis-cached recent ball windows), and in-memory chat rate-limit windows / commentary queues (which should move to Redis sliding windows and distributed job queues).

---

## Testing & Verification Commands
```bash
pnpm --filter @krikbuzz/shared build
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

---

## Troubleshooting Guide
- **`EPERM` during `prisma generate` on Windows:** Stop the running `pnpm dev` process first so `query_engine-windows.dll.node` is unlocked, then re-run `pnpm db:generate`.
- **`GOOGLE_ENABLED=false` in `/api/auth/config`:** Ensure `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID` are set in root `.env` and restart `pnpm dev`.
- **Resend sandbox error when signing up:** Without a verified domain, Resend's `onboarding@resend.dev` only sends to the email address registered on your Resend account.
- **Chat returns `503 MODERATION_UNAVAILABLE`:** This is the intentional fail-closed safety policy when `MODERATION_REQUIRE_AI=true` or `GEMINI_API_KEY` fails/times out. Verify `GEMINI_API_KEY` or set `MODERATION_REQUIRE_AI=false` for local deterministic safety checks.
