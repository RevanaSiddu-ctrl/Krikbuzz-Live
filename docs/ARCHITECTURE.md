# Krikbuzz Live — Backend Architecture & Engineering Reference (M1–M6)

## 1. Authentication & Security (M1)
- **Argon2id + HS256 JWT:** Passwords hashed via `argon2id` (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`). JWTs enforce `HS256`, `iss`, `aud`, and `scope` (`full` vs `pre_verification`).
- **Google OIDC Verification:** `googleAuth.service.ts` validates ID token signature, issuer, audience, and `email_verified === true` on the backend. On linking an unverified email account, unverified password hashes and tokens are cleared to block pre-hijacking.
- **Token Hygiene:** Email verification (24h) and password reset (30m) tokens are 32-byte CSPRNG tokens stored only as SHA-256 hashes and consumed atomically via `prisma.$transaction`.

## 2. Cricket Data Model & Derived Scoreboard (M2)
- `BallEvent` enforces `@@unique([matchId, seq])` serialized per match via `withMatchWriteLock`.
- `scorecard.ts` derives runs, wickets, legal-ball overs (`completed.balls`), run rate, extras, batting cards, and bowling cards directly from stored `BallEvent` rows—never from manually synced counters.
- Innings transitions trigger automatically on `oversLimit * 6` legal balls, 10 wickets, or target chase.

## 3. Real-Time WebSockets & Scaling Readiness (M3)
- `wsServer.ts` attaches to the HTTP server on `/ws?matchId=<id>&since=<seq>`.
- **Zero-Gap / Zero-Duplicate Replay:** Sockets subscribe to `RealtimeBus` *before* querying `getMatchBallsSince`, buffer incoming live frames in `pendingLiveQueue` during DB replay, drain buffered frames while deduplicating against `lastSentSeq`, then switch to `live` mode.
- **Horizontal Scaling Hook:** `RealtimeBus` (`realtimeBus.ts`) abstracts match-room pub/sub so a Redis Pub/Sub adapter can swap in for multi-instance deployment.
- **Demo Simulator:** `demoSimulator.ts` records a realistic delivery every `2.5s` (`< 3s`) with `loopOnComplete: true`, advancing `currentCycle` while preserving strictly increasing `seq`.

## 4. Predictions & Leaderboard (M4)
- `Prediction` enforces `@@unique([matchId, cycle, inningsNumber, overNumber, userId])`.
- Predictions lock as soon as any delivery exists in `overNumber` or later.
- Over completion triggers `scoreCompletedOverPredictions` (`10` exact bucket, `3` adjacent, `0` otherwise).

## 5. Chat & AI Moderation (M5)
- Per-user sliding-window rate limiter (`5` messages / `10s`) guarded by `withUserChatLock`.
- `aiClient.service.ts` wraps backend-only Ollama (`OLLAMA_BASE_URL`, `OLLAMA_MODEL=qwen3:4b`, `OLLAMA_THINK=false`, `<think>` tag stripping) and optional Gemini fallback; never exposed to `apps/web`.
- `moderation.service.ts` runs deterministic safety rules (`422`) + dedicated safety classifier (`OLLAMA_MODERATION_MODEL` or `OLLAMA_MODEL`, supporting JSON and Llama-Guard formats). Fails closed (`503 MODERATION_UNAVAILABLE`) when `MODERATION_REQUIRE_AI=true`, and falls back to deterministic safety filtering when `MODERATION_REQUIRE_AI=false` and local Ollama is offline.

## 6. AI Commentary & Grounded Ask the Match (M6)
- `commentary.service.ts` enqueues deliveries onto a sequential background worker (`scheduleBallCommentary`) after `recordBall` broadcasts the ball so slow/offline Ollama inference never delays live streams. Generated lines are checked by `isCommentaryGroundedInBall` to prevent invented scores or wickets.
- `askMatch.service.ts` blocks prompt injections & SQL attempts, computes all stats via Prisma + `deriveInningsScorecard`, refuses unknown players/unsupported topics, routes phrasing through `getAiClient()` (Ollama Qwen3 4B by default), and runs `isResponseGroundedInSnapshot` to reject hallucinated LLM numbers or player names.

## 7. Frontend Match Centre & Product Quality
- **Authentication-Gated Shell:** `RequireAuth` protects `/`, `/matches`, `/matches/:matchId`, `/account`, and `/admin`; expired/invalid JWTs redirect to `/login` with intended destination recovery; admin actions require server-side `authorizeRole('admin')` enforcement.
- **Zero-Polling Live Match Centre:** `MatchDetailPage.tsx` loads initial match & ball history (`since=0`), opens `/ws?matchId=<id>&since=<lastSeq>`, deduplicates incoming `seq` events, computes scorecard state live via `@krikbuzz/shared` `deriveInningsScorecard`, switches between innings scorecards, and updates AI commentary, Fan Chat, Predictions, and Leaderboard automatically.
- **Bundle & Fault Isolation:** Top-level `<ErrorBoundary>` catches unexpected render errors cleanly; `MatchDetailPage` and `AdminPage` are code-split via `React.lazy` alongside a `react-vendor` Vite chunk so initial payloads stay lightweight.

## 8. Bonus Capabilities: Wicket Push, PWA Offline Scorecard & Voice Ask AI (M7–M9)
- **M7 Wicket Push (`apps/api/src/modules/notifications/` & `WicketAlertsControl.tsx`):** `scheduleWicketPushNotifications` fires asynchronously (`void` promise) only on `outcome.ball.isWicket`, writes idempotent dispatch records (`@@unique([subscriptionId, ballId])`) inside `WicketNotificationDispatch`, delivers Web Push payloads via VAPID containing batsman dismissed, team score, overs, and match title/URL, and automatically prunes expired `410`/`404` endpoints.
- **M8 PWA Offline Scorecard (`public/manifest.webmanifest`, `public/sw.js`, `lib/offlineScorecardDb.ts`):** `sw.js` uses network-first navigation + cache-first static asset caching while strictly bypassing `/api/*`, `/ws`, and cross-origin requests. Live matches continuously snapshot the derived scorecard and ball list to IndexedDB (`krikbuzz-offline-v1`); offline mode renders an `OFFLINE` banner + `Last synced:` timestamp, marks the badge `OFFLINE SNAPSHOT`, locks offline mutations, and auto-resyncs on the `online` event.
- **M9 Voice Ask the Match (`lib/voice.ts`, `MatchDetailPage.tsx`):** Wraps `SpeechRecognition`/`webkitSpeechRecognition` to transcribe spoken questions into the existing grounded `POST /api/matches/:id/ask` pipeline and reads exact server-returned answers aloud via `SpeechSynthesis` with explicit stop controls, degrading safely to text input if mic access is denied or unsupported.

## 9. Scaling & Single-Node Limitations (Honest Assessment)
This codebase is engineered and benchmarked for reliable single-instance operation and does **not** claim 100,000-concurrent-user scale as currently configured:
- **Verified Load Evidence:** The automated M3 benchmark in `realtime.test.ts` verified **50 simultaneous WebSocket clients** receiving 10 deliveries each with `3.65ms` average latency, `6ms` P95 latency, `7ms` max latency, `0` missing messages, and `0` duplicates.
- **Database Write Contention:** Local development uses SQLite (`Prisma`), which allows one writer at a time; `withMatchWriteLock` serializes match writes cleanly in one process, while production multi-node deployments should migrate Prisma's datasource to PostgreSQL.
- **In-Memory Realtime & Rate Limiting:** `InMemoryRealtimeBus` and `userRateWindows` (`chat.service.ts`) live in Node.js process memory. Horizontal scaling across multiple API instances requires implementing a Redis adapter behind `RealtimeBus` (`setRealtimeBusForScaling`) and moving sliding-window rate limits to Redis.
- **External / Local AI Throughput & Latency:** Local AI inference uses Ollama (`qwen3:4b`) via backend-only `aiClient.service.ts`; `commentary.service.ts` runs asynchronously on a sequential background worker queue so slow/offline models never block live score broadcasts, while `moderation.service.ts` enforces strict fail-closed `503` when `MODERATION_REQUIRE_AI=true`.
