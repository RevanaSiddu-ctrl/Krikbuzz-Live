# Krikbuzz Live

A production-quality, mobile-first real-time cricket match centre built iteratively across structured engineering milestones.

## Current Status: Milestone 1 (M1) — Authentication & Role-Based Access Control

### Completed in M1
- Monorepo architecture (`apps/web`, `apps/api`, `packages/shared`) with shared Zod schemas and TypeScript contracts.
- Persistent SQLite database via Prisma ORM (`User` model, PostgreSQL-compatible schema).
- Argon2id password hashing (`argon2`) and timing-safe login verification.
- JWT authentication (`HS256`, issuer/audience validation, DB-backed active user & role verification).
- Server-enforced RBAC (`fan` vs `admin`); public signup always provisions `fan` and strips/ignores client-supplied roles.
- Safe local development admin bootstrap CLI (`pnpm seed:admin`).
- Security middleware: `helmet`, strict `cors`, `express-rate-limit` on auth endpoints, 16KB JSON payload cap, sanitized error responses.
- Mobile-first dark broadcast React UI (`LandingPage`, `LoginPage`, `SignupPage`, responsive `Navbar`, and authenticated RBAC verification console).
- Automated backend & frontend tests (`Vitest`, `Supertest`, `React Testing Library`).

### Roadmap (Upcoming Milestones)
- **M2:** Live feed & cricket match data model (`demo` match + 3-second looping ball simulator)
- **M3:** WebSocket real-time infrastructure
- **M4:** Predictions & leaderboard
- **M5:** Fan chat & AI moderation
- **M6:** AI commentary & Ask the Match
- **M7:** Final product quality & engineering polish

---

## Project Structure

```text
krikbuzz-live/
├── apps/
│   ├── api/                 # Express API, Prisma DB, Argon2id + JWT auth & RBAC
│   └── web/                 # Mobile-first React + Vite + Tailwind broadcast UI
├── packages/
│   └── shared/              # Shared Zod validation schemas & API TypeScript types
├── docs/
│   └── ARCHITECTURE.md      # Technical architecture & security design notes
├── .env.example             # Environment variable template (safe to commit)
└── package.json             # Workspace scripts
```

---

## Local Setup

### 1. Prerequisites
- Node.js 20+
- pnpm 10+

### 2. Install Dependencies
```bash
pnpm install
pnpm --filter @krikbuzz/shared build
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` at the repository root and set a strong `JWT_SECRET` (minimum 32 characters):
```bash
cp .env.example .env
```

Key variables:
- `PORT=4000`
- `CORS_ORIGIN=http://localhost:5173`
- `DATABASE_URL="file:./dev.db"`
- `JWT_SECRET=<at-least-32-char-random-secret>`
- `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` / `ADMIN_BOOTSTRAP_NAME` (used only by `pnpm seed:admin`)

### 4. Initialize Database & Bootstrap Local Admin
```bash
pnpm db:generate
pnpm --filter @krikbuzz/api db:push
pnpm seed:admin
```

### 5. Run Development Servers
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
| `POST` | `/api/auth/signup` | Public | Validates `email`, `password`, `name`; creates a `fan` user; returns `{ token, user }` |
| `POST` | `/api/auth/login` | Public | Verifies credentials; returns `{ token, user }` |
| `GET` | `/api/auth/me` | Bearer JWT | Returns `{ user }` for the authenticated account |
| `GET` | `/api/admin/status` | Bearer JWT (`admin`) | Admin-only RBAC verification endpoint (`403` for `fan`, `200` for `admin`) |

---

## Testing & Verification

```bash
pnpm --filter @krikbuzz/shared build
pnpm typecheck
pnpm lint
pnpm test
```
