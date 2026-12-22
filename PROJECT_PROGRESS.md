# Krikbuzz Live — Project Progress

| Milestone | Scope | Status | Commit Hash |
| :--- | :--- | :--- | :--- |
| **M1** | Authentication, Google OAuth, Email Verification, Password Reset & RBAC | Completed & Tested | `ead20fa`, `a570328` |
| **M2** | Live Feed, Cricket Data Model & Demo Ball Engine | In Progress | — |
| **M3** | Real-Time WebSocket Broadcast, Replay & Simulator Loop | Pending | — |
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

## Tested Features
- **M1 Backend (`apps/api/src/modules/auth/auth.test.ts`):** 16/16 passing
- **M1 Frontend (`apps/web/src/App.test.tsx`):** 6/6 passing

## Remaining Features
- M2–M6 backend milestones (currently executing)
- M7 frontend match centre UI integration & final polish (awaiting approval after backend phase)

## Known Issues / Notes
- `RESEND_API_KEY` is currently unset in local `.env` (dev mode logs verification/reset links to console; configure `RESEND_API_KEY` for live email delivery).
- `GEMINI_API_KEY` will be optional/configurable for M5/M6 AI features (see setup guide in `README.md`).
