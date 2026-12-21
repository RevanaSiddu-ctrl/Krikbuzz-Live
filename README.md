# Krikbuzz Live

A production-quality, mobile-first real-time cricket match centre built iteratively across structured engineering milestones.

## Current Status: Milestone 1 (M1) — Authentication, Google OAuth, Email Verification & RBAC

### Completed in M1
- Monorepo architecture (`apps/web`, `apps/api`, `packages/shared`) with shared Zod schemas and TypeScript contracts.
- Persistent SQLite database via Prisma ORM (`User`, `EmailVerificationToken`, `PasswordResetToken`, PostgreSQL-compatible schema).
- **Google Authentication (OAuth 2.0 / OIDC):**
  - Continue with Google for seamless sign-up and sign-in.
  - Backend ID token verification via `google-auth-library` (signature, issuer, audience, and `email_verified === true` claim).
  - Duplicate-account prevention & safe email linking with pre-hijacking protection (clears unverified passwords when Google claims an unverified email).
- **Email & Password Authentication:**
  - Argon2id password hashing (`argon2`) and timing-safe login verification.
  - Single-use, expiring (24h) SHA-256-hashed verification links delivered via **Resend**.
  - Restricted `pre_verification` JWT returned on signup so unverified accounts cannot access protected routes while preserving the challenge response contract.
  - Rate-limited resend verification flow (`POST /api/auth/resend-verification`).
  - Privacy-preserving forgot-password & single-use expiring (30m) password-reset flow.
- Server-enforced RBAC (`fan` vs `admin`) with safe local dev admin bootstrap (`pnpm seed:admin`).
- Security middleware: `helmet`, strict `cors`, `express-rate-limit`, 16KB JSON payload cap, sanitized error responses.
- Mobile-first dark broadcast React UI: Landing/Console, Login, Signup, Google Auth, Email Verification Pending, Verification Success, Forgot Password, and Reset Password pages.
- Automated backend & frontend security tests (`Vitest`, `Supertest`, `React Testing Library`).

### Roadmap (Upcoming Milestones)
- **M2:** Live feed & cricket match data model (`demo` match + 3-second looping ball simulator)
- **M3:** WebSocket real-time infrastructure
- **M4:** Predictions & leaderboard
- **M5:** Fan chat & AI moderation
- **M6:** AI commentary & Ask the Match
- **M7:** Final product quality & engineering polish

---

## Local Setup

### 1. Install Dependencies & Build Shared Contracts
```bash
pnpm install
pnpm --filter @krikbuzz/shared build
```

### 2. Configure Environment Variables (`.env`)
Copy `.env.example` to `.env` at the repository root and populate:
- `JWT_SECRET` — random 32+ character secret
- `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID` — Web OAuth Client ID from Google Cloud Console (`http://localhost:5173` authorized JavaScript origin)
- `RESEND_API_KEY` — API key from Resend (`https://resend.com/api-keys`)
- `EMAIL_FROM` — `"Krikbuzz Live <onboarding@resend.dev>"` (or your verified domain sender)
- `APP_BASE_URL` — `http://localhost:5173`
- `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` / `ADMIN_BOOTSTRAP_NAME`

### 3. Initialize Database & Bootstrap Local Admin
```bash
pnpm db:generate
pnpm db:migrate
pnpm seed:admin
```

### 4. Run Development Servers
```bash
pnpm dev
```
- **Frontend:** `http://localhost:5173`
- **Backend API:** `http://localhost:4000`
- **Health check:** `GET http://localhost:4000/api/health` → `{ "status": "ok" }`

---

## M1 API Contract

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Returns `{ "status": "ok" }` |
| `GET` | `/api/auth/config` | Public | Returns non-sensitive OAuth/email availability flags |
| `POST` | `/api/auth/signup` | Public | Validates input, creates unverified `fan`, sends verification email, returns `{ token (pre_verification), user }` |
| `POST` | `/api/auth/login` | Public | Verifies Argon2id credentials & email verification (`403` if unverified), returns `{ token, user }` |
| `POST` | `/api/auth/google` | Public | Validates Google ID token on backend, creates/links verified account, returns `{ token, user }` |
| `POST` | `/api/auth/verify-email` | Public | Atomically redeems single-use verification token & activates account |
| `POST` | `/api/auth/resend-verification` | Public (rate-limited) | Re-issues verification link with neutral privacy-preserving response |
| `POST` | `/api/auth/forgot-password` | Public (rate-limited) | Sends 30m password reset link with neutral response |
| `POST` | `/api/auth/reset-password` | Public | Redeems single-use reset token and updates Argon2id password |
| `GET` | `/api/auth/me` | Full verified JWT | Returns `{ user }` for the verified account |
| `GET` | `/api/admin/status` | Full verified JWT (`admin`) | Admin-only RBAC verification endpoint |

---

## Testing & Verification

```bash
pnpm --filter @krikbuzz/shared build
pnpm typecheck
pnpm lint
pnpm test
```
