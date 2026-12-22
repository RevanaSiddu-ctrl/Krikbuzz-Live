# Krikbuzz Live — Project Progress

| Milestone | Scope | Status | Commit Hash |
| :--- | :--- | :--- | :--- |
| **M1** | Authentication, Google OAuth, Email Verification, Password Reset & RBAC | Completed & Tested | `ead20fa`, `a570328`, `08328bc` |
| **M2** | Live Feed, Cricket Data Model & Demo Ball Engine | Completed & Tested | *(committed next)* |
| **M3** | Real-Time WebSocket Broadcast, Replay & Simulator Loop | In Progress | — |
| **M4** | Over Predictions & Leaderboard | Pending | — |
| **M5** | Fan Chat & AI Moderation | Pending | — |
| **M6** | AI Commentary & Ask the Match | Pending | — |
| **M7** | Product Quality, Frontend Match Centre & Final Polish | Pending | — |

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

## Tested Features
- **M1 Backend (`apps/api/src/modules/auth/auth.test.ts`):** 16/16 passing
- **M1 Frontend (`apps/web/src/App.test.tsx`):** 6/6 passing
- **M2 Backend (`apps/api/src/modules/matches/match.test.ts`):** 4/4 passing (normal, dot, 4/6 boundaries, wickets, wides, no-balls, byes, leg-byes, over & innings transitions, concurrent `seq` uniqueness, `since` replay, derived scorecard)

## Remaining Features
- M2–M6 backend milestones (currently executing)
- M7 frontend match centre UI integration & final polish (awaiting approval after backend phase)

## Known Issues / Notes
- `RESEND_API_KEY` is currently unset in local `.env` (dev mode logs verification/reset links to console; configure `RESEND_API_KEY` for live email delivery).
- `GEMINI_API_KEY` will be optional/configurable for M5/M6 AI features (see setup guide in `README.md`).
