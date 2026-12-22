# Krikbuzz Live — Project Progress

| Milestone | Scope | Status | Commit Hash |
| :--- | :--- | :--- | :--- |
| **M1** | Authentication, Google OAuth, Email Verification, Password Reset & RBAC | Completed & Tested | `ead20fa`, `a570328`, `08328bc` |
| **M2** | Live Feed, Cricket Data Model & Demo Ball Engine | Completed & Tested | `8de27b1` |
| **M3** | Real-Time WebSocket Broadcast, Replay & Simulator Loop | Completed & Tested | `f24ff2f` |
| **M4** | Over Predictions & Leaderboard | Completed & Tested | `68fbbe2` |
| **M5** | Fan Chat & AI Moderation | Completed & Tested | `6a84660` |
| **M6** | AI Commentary & Ask the Match | Completed & Tested | `97e2ed1` |
| **M7** | Product Quality, Frontend Match Centre & Final Polish | In Progress (Match Listing & Live Feed Complete) | *(committed next)* |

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

## Implemented Features (Frontend Match Listing, Auth Gating & Live Updates)
- Route protection (`apps/web/src/components/RequireAuth.tsx`): redirects unauthenticated users from `/`, `/matches`, `/matches/:matchId`, `/account`, and `/admin` to `/login`, restores intended destination after login, handles logout and expired JWT `401` redirects
- Role-aware navigation (`Navbar.tsx`) and admin match console (`/admin`, `AdminPage.tsx`) backed by server `authorizeRole('admin')` middleware
- Instant zero-polling WebSocket updates on `/matches` and `/matches/:matchId`: derives live scoreboards (`runs`, `wickets`, `overs`, `runRate`, `battingCard`, `bowlingCard`) synchronously in memory via `@krikbuzz/shared` `deriveInningsScorecard`, updates AI commentary (`type: "commentary"`), live fan chat (`type: "chat"`), and prediction leaderboards (`type: "leaderboard_updated"`), and displays `Live` / `Reconnecting` / `Disconnected` states with `since=<lastSeq>` reconnect replay

## Tested Features
- **Backend (`apps/api`):** 39/39 passing across 6 suites (`auth`, `matches`, `realtime`, `predictions`, `chat`, `ai`)
- **Frontend (`apps/web/src/App.test.tsx`):** 5/5 passing (unauthenticated redirects & destination restore, fan vs admin role gating, instant WS scoreboard/commentary/chat updates & reconnect replay without duplicates, logout & expired JWT handling, signup validation/verification)
- **M2 Backend (`apps/api/src/modules/matches/match.test.ts`):** 4/4 passing
- **M3 Backend (`apps/api/src/modules/realtime/realtime.test.ts`):** 5/5 passing (50-client WS benchmark: avg `2.60–5.16ms`, P95 `4–10ms`, max `5–12ms`, `0` missing, `0` duplicates)
- **M4 Backend (`apps/api/src/modules/predictions/prediction.test.ts`):** 4/4 passing
- **M5 Backend (`apps/api/src/modules/chat/chat.test.ts`):** 5/5 passing
- **M6 Backend (`apps/api/src/modules/ai/ai.test.ts`):** 5/5 passing (non-blocking slow AI commentary, resilient fallback, top scorer/runs/wickets/over/best bowling queries, unknown player, unsupported topic, empty question, prompt injection refusal, AI outage fallback, anti-hallucination rejection)

## Remaining Features
- M2–M6 backend milestones (currently executing)
- M7 frontend match centre UI integration & final polish (awaiting approval after backend phase)

## Known Issues / Notes
- `RESEND_API_KEY` is currently unset in local `.env` (dev mode logs verification/reset links to console; configure `RESEND_API_KEY` for live email delivery).
- `GEMINI_API_KEY` will be optional/configurable for M5/M6 AI features (see setup guide in `README.md`).
