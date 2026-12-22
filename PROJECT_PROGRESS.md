# Krikbuzz Live — Project Progress

| Milestone | Scope | Status | Commit Hash |
| :--- | :--- | :--- | :--- |
| **M1** | Authentication, Google OAuth, Email Verification, Password Reset & RBAC | Completed & Tested | `ead20fa`, `a570328`, `08328bc` |
| **M2** | Live Feed, Cricket Data Model & Demo Ball Engine | Completed & Tested | `8de27b1` |
| **M3** | Real-Time WebSocket Broadcast, Replay & Simulator Loop | Completed & Tested | `f24ff2f` |
| **M4** | Over Predictions & Leaderboard | Completed & Tested | `68fbbe2` |
| **M5** | Fan Chat & AI Moderation | Completed & Tested | `6a84660` |
| **M6** | AI Commentary & Ask the Match | Completed & Tested | `97e2ed1` |
| **M7** | Product Quality, Frontend Match Centre & Final Polish | Completed & Tested | `57b2989`, `be50593`, `81f3ff5`, `b1b49fd` |

---

## Implemented Features (M1)
- Email/password signup & login with Argon2id password hashing (`apps/api/src/utils/password.ts`)
- Google OAuth 2.0 / OIDC ID token verification (`apps/api/src/services/googleAuth.service.ts`)
- Single-use expiring SHA-256 email verification & password reset tokens (`apps/api/src/modules/auth/`)
- Restricted `pre_verification` JWT on unverified signup; full JWT only after verification or Google OAuth
- Server-enforced RBAC (`fan` vs `admin`) with local CLI admin bootstrap (`pnpm seed:admin`)
- Auth UI pages (Landing/Console, Login, Signup, Verify Pending, Verify Email, Forgot Password, Reset Password)

## Implemented Features (M2)
- Persistent `Match`, `Innings`, and `BallEvent` models with unique per-match `seq` (`@@unique([matchId, seq])`) and per-match write serialization (`apps/api/src/modules/matches/`)
- Derived scorecard engine (`apps/api/src/modules/matches/scorecard.ts`) computing runs, wickets, extras (wides, no-balls, byes, leg-byes), legal-ball overs, run rate, batting card, and bowling card directly from stored balls
- Automatic innings 1 → innings 2 transition with target calculation and match completion result text
- Auto-provisioned `demo` match (`GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`, admin `POST /api/matches/:id/balls`)

## Implemented Features (M3)
- WebSocket server on `/ws?matchId=<id>&since=<seq>` (`apps/api/src/modules/realtime/wsServer.ts`) with strict replay-then-live queue ordering and `seq` deduplication
- Scaling-ready `RealtimeBus` abstraction (`apps/api/src/modules/realtime/realtimeBus.ts`) prepared for Redis Pub/Sub horizontal scaling
- Slow-consumer backpressure protection (`maxBufferedBytes`) and 25s ping/pong heartbeat cleanup
- Continuous `demo` match ball simulator generating deliveries every 2.5s and looping across cycles cleanly (`apps/api/src/modules/realtime/demoSimulator.ts`)

## Implemented Features (M4)
- Persistent `Prediction` model (`@@unique([matchId, cycle, inningsNumber, overNumber, userId])`) in `apps/api/prisma/schema.prisma`
- `POST /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`, and `GET /api/matches/:id/predictions/me` (`apps/api/src/modules/predictions/`)
- Over locking when an over starts, bucket validation (`0-5`, `6-10`, `11+`), and automatic scoring (`10` exact, `3` adjacent, `0` otherwise) upon over completion

## Implemented Features (M5)
- Persistent `ChatMessage` model and match-room endpoints (`GET /api/matches/:id/chat`, `POST /api/matches/:id/chat`) in `apps/api/src/modules/chat/`
- Per-user sliding-window rate limiting (`5` messages per `10` seconds) with per-user concurrency serialization
- Real-time match-room chat broadcast over WebSocket (`type: "chat"`)
- Fail-closed content moderation (`apps/api/src/services/moderation.service.ts` + `gemini.service.ts`): returns `422 MODERATION_BLOCKED` for abusive content and `503 MODERATION_UNAVAILABLE` if the AI moderation provider fails

## Implemented Features (M6)
- Non-blocking asynchronous ball commentary (`apps/api/src/modules/ai/commentary.service.ts`) generating one concise line from actual ball data, persisting to `BallEvent.commentary`, broadcasting `type: "commentary"` over WS, and falling back deterministically on slow/failed AI calls without blocking the simulator
- Grounded Ask the Match endpoint (`POST /api/matches/:id/ask`, `apps/api/src/modules/ai/askMatch.service.ts`) computing exact stats from stored DB records, blocking prompt injections & arbitrary SQL, refusing unknown players & unsupported topics, and post-validating any LLM response against stored facts

## Implemented Features (M7 — Frontend Match Centre, Live Updates & Product Polish)
- Route protection (`apps/web/src/components/RequireAuth.tsx`): redirects unauthenticated users from `/`, `/matches`, `/matches/:matchId`, `/account`, and `/admin` to `/login`, restores intended destination after login, handles logout and expired JWT `401` redirects
- Role-aware navigation (`Navbar.tsx`) and admin match console (`/admin`, `AdminPage.tsx`) backed by server `authorizeRole('admin')` middleware
- Dynamic mobile-first Match Listing (`/matches`, `MatchesPage.tsx`) and Match Centre (`/matches/:matchId`, `MatchDetailPage.tsx`) with loading, empty, API error+retry, 404 match-not-found, and WebSocket connecting/live/reconnecting/disconnected states
- Instant zero-polling WebSocket updates: derives live scoreboards (`runs`, `wickets`, `overs`, `runRate`, `battingCard`, `bowlingCard`) via `@krikbuzz/shared` `deriveInningsScorecard`, supports switching between innings cards and expanding full ball history, updates AI commentary (`type: "commentary"`), live fan chat (`type: "chat"`), and prediction leaderboards (`type: "leaderboard_updated"`), and replays missed deliveries on `since=<lastSeq>` without duplicates
- Interactive M4–M6 panels: Over Predictions (`0-5`, `6-10`, `11+` tactile pills, innings selector, live lock indicator, exact/adjacent outcome badges, live Leaderboard), AI-moderated Fan Chat (live `0/500` character counter, clear `422` moderation and `429` rate-limit alerts), and grounded Ask the Match (quick-tap question chips, loading spinner, refusal/error states)
- Fault tolerance & bundle optimization: top-level `ErrorBoundary.tsx`, lazy route code-splitting for `MatchDetailPage` and `AdminPage`, and Vite `react-vendor` manual chunking

## Tested Features
- **Backend (`apps/api`):** 40/40 passing across 6 suites (`auth` 16, `matches` 4, `realtime` 5, `predictions` 5, `chat` 5, `ai` 5 — including `{ innings, over, bucket }`, `{ text }`, and admin-only `POST /api/matches/:id/simulate` contracts)
- **Frontend (`apps/web/src/App.test.tsx`):** 8/8 passing (Minimal Dark Slate UI, unauthenticated redirects & destination restore, fan vs admin role gating, instant WS scoreboard/commentary/chat updates & reconnect replay without duplicates, logout & expired JWT handling, signup validation/verification, over predictions + 409 lock + WS leaderboard refresh, fan chat validation + 422 moderation + 429 rate-limit, Ask the Match quick chips + grounded answers + refusal/error handling)
- **Workspace Checks:** `pnpm typecheck`, `pnpm lint`, and `pnpm build` passing cleanly with zero chunk warnings
- **M2 Backend (`apps/api/src/modules/matches/match.test.ts`):** 4/4 passing (including `POST /api/matches/:id/simulate` RBAC & sequencing)
- **M3 Backend (`apps/api/src/modules/realtime/realtime.test.ts`):** 5/5 passing (latest 50-client WS benchmark: avg `5.03ms`, P95 `8ms`, max `10ms`, `0` missing, `0` duplicates)
- **M4 Backend (`apps/api/src/modules/predictions/prediction.test.ts`):** 5/5 passing (including `{ innings, over, bucket }`)
- **M5 Backend (`apps/api/src/modules/chat/chat.test.ts`):** 5/5 passing (including `{ text }`)
- **M6 Backend (`apps/api/src/modules/ai/ai.test.ts`):** 5/5 passing (non-blocking slow AI commentary, resilient fallback, top scorer/runs/wickets/over/best bowling queries, unknown player, unsupported topic, empty question, prompt injection refusal, AI outage fallback, anti-hallucination rejection)

## Remaining Features
- Optional bonus features (G1 Multi-instance Redis Pub/Sub, G2 Cricket Live API feed, etc.) — **awaiting explicit user approval before starting**

## Known Issues / Scaling Notes
- `RESEND_API_KEY` is currently unset in local `.env` (dev mode logs verification/reset links to console; configure `RESEND_API_KEY` for live email delivery).
- `GEMINI_API_KEY` is unset in local `.env` (deterministic safety filter, commentary, and grounded DB Ask-the-Match fallbacks are active; configure `GEMINI_API_KEY` to enable Google Gemini calls).
- Single-node scaling limits documented honestly in `docs/ARCHITECTURE.md` (SQLite single-writer lock, in-memory `InMemoryRealtimeBus` and chat rate-limit windows; 50-client WS load verified, horizontal scaling requires Redis Pub/Sub + PostgreSQL).
