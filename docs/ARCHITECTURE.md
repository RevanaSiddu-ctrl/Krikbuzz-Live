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

## 5. Chat & Fail-Closed Moderation (M5)
- Per-user sliding-window rate limiter (`5` messages / `10s`) guarded by `withUserChatLock`.
- `moderation.service.ts` runs deterministic safety rules + Gemini AI moderation (when enabled) and **fails closed** (`503 MODERATION_UNAVAILABLE`) on AI failure/timeout.

## 6. AI Commentary & Grounded Ask the Match (M6)
- `commentary.service.ts` runs asynchronously after `recordBall` broadcasts the ball so slow/failed AI calls never delay live streams or stop the simulator.
- `askMatch.service.ts` blocks prompt injections & SQL attempts, computes all stats via Prisma + `deriveInningsScorecard`, refuses unknown players/unsupported topics, and runs `isResponseGroundedInSnapshot` to reject hallucinated LLM numbers or player names.
