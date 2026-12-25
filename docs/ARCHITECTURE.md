# Krikbuzz Live — Backend Architecture & Engineering Reference (M1–M6)

## 1. Authentication & Security (M1)
- **Argon2id + HS256 JWT:** Passwords hashed via `argon2id` (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`). JWTs enforce `HS256`, `iss`, `aud`, and `scope` (`full` vs `pre_verification`).
- **Google OIDC Verification:** `googleAuth.service.ts` validates ID token signature, issuer, audience, and `email_verified === true` on the backend. On linking an unverified email account, unverified password hashes and tokens are cleared to block pre-hijacking.
- **Token Hygiene:** Email verification (24h) and password reset (30m) tokens are 32-byte CSPRNG tokens stored only as SHA-256 hashes and consumed atomically via `prisma.$transaction`.

## 2. Cricket Data Model & Derived Scoreboard (M2)
- `BallEvent` enforces `@@unique([matchId, seq])` serialized per match via in-process `withMatchWriteLock` plus PostgreSQL row locking (`SELECT id FROM "matches" WHERE id = $1 FOR UPDATE`) inside `recordDeliveryTransaction`.
- `apps/api/prisma/schema.postgresql.prisma` mirrors `schema.prisma` for PostgreSQL; `run-prisma.mjs` auto-selects it when `DATABASE_URL` begins with `postgres://` or `postgresql://`.
- `scorecard.ts` derives runs, wickets, legal-ball overs (`completed.balls`), run rate, extras, batting cards, and bowling cards directly from stored `BallEvent` rows—never from manually synced counters.
- Innings transitions trigger automatically on `oversLimit * 6` legal balls, 10 wickets, or target chase.

## 3. Real-Time WebSockets & Redis Pub/Sub Horizontal Scaling (M3 & G1)
- `wsServer.ts` attaches to the HTTP server on `/ws?matchId=<id>&since=<seq>`.
- **Zero-Gap / Zero-Duplicate Replay:** Sockets subscribe to `RealtimeBus` *before* querying `getMatchBallsSince`, buffer incoming live frames in `pendingLiveQueue` during DB replay, sort/drain buffered frames while deduplicating against `lastSentSeq`, then emit `replay_complete` and switch to `live` mode.
- **Redis Pub/Sub Adapter (`redisBus.ts` & `realtimeBus.ts`):** When `REDIS_URL` is configured and reachable, `initializeRealtimeBus()` activates `RedisRealtimeBus`, subscribing every API instance via `psubscribe` on `${REDIS_CHANNEL_PREFIX}:match:*`. Persisted balls publish solely to Redis so every instance (including the publisher) delivers each ball exactly once to its local WebSocket clients. When `REDIS_URL` is unset or unreachable, the server logs a clear warning and falls back to `InMemoryRealtimeBus` for single-instance local development.
- **Demo Simulator Leader Lease:** `demoSimulator.ts` records a realistic delivery every `2.5s` (`< 3s`) with `loopOnComplete: true`. When `ENABLE_DEMO_SIMULATOR=auto` and Redis is active, instances coordinate via a Redis atomic TTL lease (`tryAcquireLeaderLease`) so only one backend instance drives the simulator while supporting automatic failover.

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
- **Zero-Polling Modular Match Centre:** `MatchDetailPage.tsx` orchestrates initial match & ball history loading (`since=0`), `/ws?matchId=<id>&since=<lastSeq>` lifecycle + `lastSeqRef` replay, in-memory scorecard derivation via `@krikbuzz/shared` `deriveInningsScorecard`, and IndexedDB offline snapshots, delegating UI panels to `apps/web/src/components/match/` (`BallFeedSection.tsx`, `PredictionsSection.tsx`, `AskMatchSection.tsx`, `FanChatSidebar.tsx`, and `matchHelpers.ts`).
- **Bundle & Fault Isolation:** Top-level `<ErrorBoundary>` catches unexpected render errors cleanly; `MatchDetailPage` and `AdminPage` are code-split via `React.lazy` alongside a `react-vendor` Vite chunk so initial payloads stay lightweight.

## 8. Bonus Capabilities: Wicket Push, PWA Offline Scorecard & Voice Ask AI (M7–M9)
- **M7 Wicket Push (`apps/api/src/modules/notifications/` & `WicketAlertsControl.tsx`):** `scheduleWicketPushNotifications` fires asynchronously (`void` promise) only on `outcome.ball.isWicket`, writes idempotent dispatch records (`@@unique([subscriptionId, ballId])`) inside `WicketNotificationDispatch`, delivers Web Push payloads via VAPID containing batsman dismissed, team score, overs, and match title/URL, and automatically prunes expired `410`/`404` endpoints.
- **M8 PWA Offline Scorecard (`public/manifest.webmanifest`, `public/sw.js`, `lib/offlineScorecardDb.ts`):** `sw.js` uses network-first navigation + cache-first static asset caching while strictly bypassing `/api/*`, `/ws`, and cross-origin requests. Live matches continuously snapshot the derived scorecard and ball list to IndexedDB (`krikbuzz-offline-v1`); offline mode renders an `OFFLINE` banner + `Last synced:` timestamp, marks the badge `OFFLINE SNAPSHOT`, locks offline mutations, and auto-resyncs on the `online` event.
- **M9 Voice Ask the Match (`lib/voice.ts`, `MatchDetailPage.tsx`):** Wraps `SpeechRecognition`/`webkitSpeechRecognition` to transcribe spoken questions into the existing grounded `POST /api/matches/:id/ask` pipeline and reads exact server-returned answers aloud via `SpeechSynthesis` with explicit stop controls, degrading safely to text input if mic access is denied or unsupported.

## 9. Scaling & Multi-Instance Architecture Notes
This codebase supports two-instance horizontal WebSocket fan-out via PostgreSQL + Redis Pub/Sub (`G1`), while remaining transparent about remaining limits at extreme scale (`100,000+` concurrent fans):
- **Verified Load Evidence:** The automated M3 benchmark in `realtime.test.ts` verified **50 simultaneous WebSocket clients** receiving 10 deliveries each with `0` missing messages and `0` duplicates, and `redisScaling.test.ts` verifies two HTTP+WS backend instances fanning out balls, chat, commentary, reconnect replay, and leader failover across Pub/Sub.
- **Multi-Instance Database Contention:** Zero-config local dev defaults to SQLite, whereas multi-instance scaling uses PostgreSQL (`schema.postgresql.prisma`) with per-match `SELECT ... FOR UPDATE` row locking in `recordDeliveryTransaction` to guarantee strictly increasing `seq` values across instances.
- **Cross-Instance Pub/Sub & Remaining Single-Node State:** `RedisRealtimeBus` handles multi-instance WebSocket fan-out and simulator leader election. However, per-user chat rate-limit windows (`userRateWindows` in `chat.service.ts`) and commentary worker queues still live in Node.js process memory unless backed by Redis rate-limit counters / job queues.
- **External / Local AI Throughput & Latency:** Local AI inference uses Ollama (`qwen3:4b`) via backend-only `aiClient.service.ts`; `commentary.service.ts` runs asynchronously on a sequential background worker queue so slow/offline models never block live score broadcasts, while `moderation.service.ts` enforces strict fail-closed `503` when `MODERATION_REQUIRE_AI=true`.
