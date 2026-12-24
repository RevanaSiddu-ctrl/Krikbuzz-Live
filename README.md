# Krikbuzz Live

A production-quality, real-time cricket match centre built iteratively across structured engineering milestones.

## Current Status
- **Mandatory Milestones M1–M7:** Implemented, tested, and verified (M1–M6 Backend + M7 Mobile-First Frontend Match Centre & Product Polish).
- **Horizontal Scaling (G1):** Implemented with Redis Pub/Sub (`ioredis`) + PostgreSQL (`schema.postgresql.prisma`) and graceful single-instance fallback when Redis is unset/unavailable.
- See [PROJECT_PROGRESS.md](./PROJECT_PROGRESS.md) for detailed milestone status and commit history, and [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for architecture and scaling boundaries.

---

## Architecture Overview
- **`apps/api`**: Node.js 20 + TypeScript + Express REST API + `ws` WebSocket server + Prisma ORM (SQLite local dev, PostgreSQL-compatible schema) + 2.5s looping `demo` ball simulator.
- **`apps/web`**: Mobile-first React + Vite + Tailwind CSS cricket broadcast interface (Auth/RBAC gating, dynamic `/matches`, live `/matches/:matchId` scoreboard, innings switcher, ball-by-ball feed, Predictions + Leaderboard, AI-moderated Fan Chat, grounded Ask the Match, and `/admin` scoring console).
- **`packages/shared`**: Shared Zod validation schemas, REST DTOs, live scorecard derivation (`deriveInningsScorecard`), and WebSocket event contracts.
- **`docs/krikbuzz-live.postman_collection.json`**: Ready-to-import Postman collection for all M1–M6 endpoints.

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
