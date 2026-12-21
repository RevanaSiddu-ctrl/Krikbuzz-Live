# Krikbuzz Live — Architecture & Security Notes (M1)

## 1. Layered Backend Architecture (`apps/api`)
- **`config/env.ts`**: Loads `.env` and validates all environment variables via Zod on startup, failing fast if `JWT_SECRET` is missing, shorter than 32 characters, or left as the example placeholder in production.
- **`middleware/validate.ts`**: Validates request bodies with shared Zod schemas from `@krikbuzz/shared`, returning deterministic `400 VALIDATION_ERROR` responses with field-level details.
- **`middleware/auth.ts`**:
  - `authenticate`: Extracts the `Bearer` token, verifies HS256 signature + `iss`/`aud` claims, and fetches the user's current public record from SQLite via Prisma (`id`, `email`, `name`, `role`) so deleted users or updated roles take effect immediately.
  - `authorizeRole(...roles)`: Enforces server-side RBAC, returning `403 FORBIDDEN` when a `fan` accesses an `admin` route.
- **`modules/auth/`**:
  - `auth.repository.ts`: Isolates Prisma queries and strictly uses `PUBLIC_USER_SELECT` so `passwordHash` is never selected for API responses. `createFanUser` hardcodes `role: 'fan'`.
  - `auth.service.ts`: Uses `argon2.argon2id` (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`) and executes a dummy Argon2id verification when an email is not found to equalize login response timing.

## 2. Privilege Escalation Defenses
1. `signupSchema` uses `.strip()` and does not define a `role` field.
2. `createFanUser` hardcodes `role: 'fan'` at the repository layer.
3. `authenticate` loads the user's authoritative `role` from the database on every protected request rather than trusting JWT role claims blindly.
4. Admin accounts can only be provisioned via the local CLI script `apps/api/src/db/seedAdmin.ts` (`pnpm seed:admin`), which reads credentials from environment variables.
