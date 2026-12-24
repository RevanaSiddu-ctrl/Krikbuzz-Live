# Krikbuzz Live — Project Progress

| Milestone | Scope | Status | Commit Hash |
| :--- | :--- | :--- | :--- |
| **M1** | Authentication, Google OAuth, Email Verification, Password Reset & RBAC | Completed & Tested | `ead20fa`, `a570328`, `08328bc` |
| **M2** | Live Feed, Cricket Data Model & Demo Ball Engine | Completed & Tested | `8de27b1` |
| **M3** | Real-Time WebSocket Broadcast, Replay & Simulator Loop | Completed & Tested | `f24ff2f` |
| **M4** | Over Predictions & Leaderboard | Completed & Tested | `68fbbe2` |
| **M5** | Fan Chat & AI Moderation | Completed & Tested | `6a84660` |
| **M6** | AI Commentary & Ask the Match | Completed & Tested | `97e2ed1` |
| **M7 (Core)** | Product Quality, Frontend Match Centre & Final Polish | Completed & Tested | `57b2989`, `be50593`, `81f3ff5`, `b1b49fd` |
| **M7 (Bonus)** | Wicket Push Notifications (VAPID, Dedup, Preferences) | Completed & Tested | `15704f9` |
| **M8 (Bonus)** | PWA Installable App & Offline IndexedDB Scorecard | Completed & Tested | `47a024e` |
| **M9 (Bonus)** | Voice Ask the Match (SpeechRecognition & TTS) | Completed & Tested | `c4d0535` |
| **G1 (Scaling)** | Horizontal Scaling with PostgreSQL & Redis Pub/Sub | Completed & Tested | Pending commit |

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
- Backend-only Ollama (`qwen3:4b`) / safety-classifier moderation (`apps/api/src/services/moderation.service.ts` + `aiClient.service.ts`): returns `422 MODERATION_BLOCKED` for abusive content, `503 MODERATION_UNAVAILABLE` when `MODERATION_REQUIRE_AI=true` on provider failure, and resilient deterministic safety fallback offline when `MODERATION_REQUIRE_AI=false`

## Implemented Features (M6)
- Non-blocking sequential background worker for ball commentary (`apps/api/src/modules/ai/commentary.service.ts`) powered by local Ollama (`qwen3:4b`) using only that delivery's stored ball facts, checked by `isCommentaryGroundedInBall` to prevent invented stats/actions, persisting to `BallEvent.commentary`, broadcasting `type: "commentary"` over WS, and falling back deterministically offline
- Grounded Ask the Match endpoint (`POST /api/matches/:id/ask`, `apps/api/src/modules/ai/askMatch.service.ts`) computing exact stats from stored DB records, blocking prompt injections & arbitrary SQL, refusing unknown players & unsupported topics, phrasing answers via backend-only Ollama (`qwen3:4b`), and post-validating any LLM response against stored facts

## Implemented Features (M7 — Frontend Match Centre, Live Updates & Product Polish)
- Route protection (`apps/web/src/components/RequireAuth.tsx`): redirects unauthenticated users from `/`, `/matches`, `/matches/:matchId`, `/account`, and `/admin` to `/login`, restores intended destination after login, handles logout and expired JWT `401` redirects
- Role-aware navigation (`Navbar.tsx`) and admin match console (`/admin`, `AdminPage.tsx`) backed by server `authorizeRole('admin')` middleware
- Dynamic mobile-first Match Listing (`/matches`, `MatchesPage.tsx`) and Match Centre (`/matches/:matchId`, `MatchDetailPage.tsx`) with loading, empty, API error+retry, 404 match-not-found, and WebSocket connecting/live/reconnecting/disconnected states
- Instant zero-polling WebSocket updates: derives live scoreboards (`runs`, `wickets`, `overs`, `runRate`, `battingCard`, `bowlingCard`) via `@krikbuzz/shared` `deriveInningsScorecard`, supports switching between innings cards and expanding full ball history, updates AI commentary (`type: "commentary"`), live fan chat (`type: "chat"`), and prediction leaderboards (`type: "leaderboard_updated"`), and replays missed deliveries on `since=<lastSeq>` without duplicates
- Interactive M4–M6 panels: Over Predictions (`0-5`, `6-10`, `11+` tactile pills, innings selector, live lock indicator, exact/adjacent outcome badges, live Leaderboard), AI-moderated Fan Chat (live `0/500` character counter, clear `422` moderation and `429` rate-limit alerts), and grounded Ask the Match (quick-tap question chips, loading spinner, refusal/error states)
- Fault tolerance & bundle optimization: top-level `ErrorBoundary.tsx`, lazy route code-splitting for `MatchDetailPage` and `AdminPage`, and Vite `react-vendor` manual chunking

## Implemented Features (M7–M9 Bonus — Push Notifications, PWA Offline & Voice AI)
- **M7 Wicket Push Notifications:**
  - `PushSubscription` & `WicketNotificationDispatch` (`@@unique([subscriptionId, ballId])`) Prisma models
  - `/api/notifications/config`, `/status`, `/subscribe`, `/preferences`, and `DELETE /subscribe` endpoints (`apps/api/src/modules/notifications/`)
  - Non-blocking `scheduleWicketPushNotifications` hook on `isWicket` events delivering batsman dismissed, score, overs, and match URL via `web-push` VAPID, with automatic cleanup of expired `410`/`404` endpoints
  - Explicit user-initiated `WicketAlertsControl` on `/account` and `/matches/:matchId` (never requests `Notification.requestPermission()` on page load)
- **M8 Progressive Web App & Offline Scorecard:**
  - `apps/web/public/manifest.webmanifest` (`display: "standalone"`, SVG/PNG icons, `#10B981` theme) + `apps/web/public/sw.js` caching static UI assets only (strictly skipping `/api/*` and `/ws` to protect auth/session data)
  - IndexedDB scorecard store (`apps/web/src/lib/offlineScorecardDb.ts`) persisting batting/bowling cards, match metadata, balls, and `lastSyncedAt`
  - Clear `OFFLINE` banner, `OFFLINE SNAPSHOT` pill, disabled offline forms, automatic resynchronization on `online`, and PWA Install prompt (`Navbar.tsx` / `/account`)
- **M9 Voice Ask the Match:**
  - Microphone button (`SpeechRecognition` / `webkitSpeechRecognition`) displaying live transcript and submitting cleanly to grounded `POST /api/matches/:id/ask`
  - Text-to-speech (`SpeechSynthesis`) playback with immediate Stop controls (`Voice On/Off`, `Stop Speaking`, per-answer `Read answer aloud` / `Stop reading answer`), and safe fallback to text input when mic access is denied or unsupported

## Tested Features
- **Backend (`apps/api`):** 58/58 passing across 9 suites (`auth` 16, `matches` 6, `realtime` 5, `redisScaling` 5, `predictions` 6, `chat` 5, `ai` 7, `ollama` 5, `notifications/push` 3)
- **Frontend (`apps/web`):** 16/16 passing across 2 suites (`App.test.tsx` 10, `BonusFeatures.test.tsx` 6)
- **Workspace Checks:** `pnpm typecheck`, `pnpm lint`, and `pnpm build` passing cleanly
- **G1 Multi-Instance Verification (`redisScaling.test.ts`):** Simulated two HTTP + WebSocket backend instances communicating via Redis Pub/Sub (`psubscribe` + `publish`), verifying single-delivery fan-out, DB `since=<seq>` reconnect replay + seamless Redis live stream resume, cross-instance chat & commentary delivery, simulator Redis leader lease + failover, and graceful single-instance fallback when `REDIS_URL` is unset or unreachable. Live multi-container Docker (`postgres:16-alpine` + `redis:7-alpine`) execution can be run via `docker compose up -d` using `docker-compose.yml` and `apps/api/prisma/schema.postgresql.prisma`.
- **Local 50-User Concurrent Stress Regression (`apps/api/scripts/load-test/runner.ts` with live Ollama `qwen3:4b`):** 17/17 PASS, 0 FAIL, 0 BLOCKED (Phase B 50-client p95=56ms, max=200ms, 0 missing/duplicates; Phase C storm p95=32ms, max=59ms, 0 leaked abuse)
- **Live Browser Verification (`http://localhost:5173`):** Verified `/manifest.webmanifest`, `/sw.js`, `/account` Wicket Push settings, live WebSocket `/matches/demo`, mobile `390x844` layout (`scrollWidth <= innerWidth`), and Ask the Match voice/TTS UI controls. Note: programmatic offline reload/context `setOffline` and `navigator.serviceWorker.getRegistration()` evaluation inside the automated browser sandbox are blocked by Playwright sandbox limits (verified in JSDOM automated test `M8` in `BonusFeatures.test.tsx`).

## Remaining Features
- Automated live browser offline-reload test (blocked in `webview_browser` sandbox where `setOffline` / `page.evaluate` are restricted; manually testable in Chrome DevTools -> Network -> Offline)
- Production VAPID keys (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`) configuration in `.env` for live browser Web Push delivery

## Known Issues / Scaling Notes
- Local Ollama (`qwen3:4b`) is running on `http://127.0.0.1:11434` (`MODERATION_REQUIRE_AI=true` verified end-to-end).
- `RESEND_API_KEY` is currently unset in local `.env` (dev mode logs verification/reset links to console; configure `RESEND_API_KEY` for live email delivery).
- Single-node scaling limits documented honestly in `docs/ARCHITECTURE.md` (SQLite single-writer lock, in-memory `InMemoryRealtimeBus` and chat rate-limit windows; 50-client WS load verified, horizontal scaling requires Redis Pub/Sub + PostgreSQL).
