# Krikbuzz Live — Architecture & Security Notes (M1)

## 1. Dual Authentication Architecture (`apps/api`)
- **Google OAuth 2.0 / OIDC (`services/googleAuth.service.ts`):**
  - Frontend renders Google Identity Services (`@react-oauth/google`) and sends the signed Google ID token to `POST /api/auth/google`.
  - Backend validates the token signature, issuer (`accounts.google.com` / `https://accounts.google.com`), audience (`GOOGLE_CLIENT_ID`), and `email_verified === true` via `google-auth-library`.
  - Verified Google accounts skip email re-verification and safely link to existing records with the same email. If an existing record was previously *unverified*, any unverified password hash and open tokens are cleared before linking to prevent pre-hijacking attacks.
- **Email & Password + Verification (`modules/auth/` & `services/email.service.ts`):**
  - Passwords are hashed with `argon2.argon2id` (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`).
  - Verification (24h TTL) and password reset (30m TTL) tokens are generated from 32 random bytes (`crypto.randomBytes(32)`) and stored solely as SHA-256 hashes in SQLite.
  - Token consumption runs inside `prisma.$transaction` with an atomic `updateMany` (`where: { id, usedAt: null, expiresAt: { gt: now } }`) to guarantee single-use semantics even under concurrent requests.
  - `POST /api/auth/signup` issues a restricted `scope: 'pre_verification'` JWT so unverified users cannot access protected routes (`authenticate` requires both `scope === 'full'` and `user.emailVerified === true` in DB).

## 2. Privacy & Privilege Escalation Defenses
1. `signupSchema` strips unknown fields and `createUnverifiedFanWithToken` / `findOrLinkGoogleUser` hardcode `role: 'fan'` on new registrations.
2. `POST /api/auth/login` runs dummy Argon2id verification on missing users and returns identical `401 Invalid email or password` responses on wrong passwords or unknown emails.
3. `POST /api/auth/resend-verification` and `POST /api/auth/forgot-password` return neutral `200` messages regardless of whether an email exists.
4. `authenticate` reads the authoritative `role` and `emailVerified` flags from the database on every request.
