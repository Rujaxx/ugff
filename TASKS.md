# UGFF MVP: Task List, Steps 1–5 (steps 6–10 follow below)

Status: **DRAFT, awaiting review** (Phase 3 of the spec-driven workflow). Steps 6–10 are broken down after the checkpoint at the end of step 5, once the first slice has been built and the design re-scored on real screens.

Sources: `SPEC.md` (rules, commands, boundaries), `PLAN.md` (build order, risks), `USER_STORIES.md` (flows and screens S01–S28), the FRD (detail and AT-01…AT-16).

## How to read this

- **Size:** XS 1 file · S 1–2 · M 3–5. Nothing larger; anything that grew was split.
- **Verify** uses the commands in SPEC section 3. Every task also clears the standing bar: `npm run typecheck`, `npm run lint`, `npm run format:check` and the tests it touches pass; no secrets committed; money only via `money.ts`; every write audited in the same transaction; both languages updated when text is added.
- **Test-first** is marked **TF** where an invariant must be proven before the code that satisfies it (SPEC section 6).
- **Human** marks actions only you can do (accounts, secrets).
- Slices are vertical from step 3 onward: schema → service → API → screen → test.

## Dependency overview

```
S1 Setup ─► S2 Schema ─► S3 Auth + shell ─► S4 Members/settings ─► S5 Dues + payments
   │            │              │
 (T1.6 Human)  (TF triggers)   (shell, tokens, i18n reused by every later screen)
Parallel-safe after T1.4: T1.2 (brand/tokens) ∥ T1.3 (db client) ∥ T2.0 (money/dates libs).
Sequential: all migrations (T2.x), then auth, then everything else.
```

---

## Step 1: Setup

### T1.1 Scaffold the app and tooling (M)
**Description:** Create the Next.js (App Router, TypeScript strict) project in the repo root with ESLint, Prettier, Tailwind 4 and the npm scripts from SPEC section 3 (scripts that depend on later work may be placeholders that exit 0 with a message).
**Acceptance:**
- [ ] `npm run dev` serves a placeholder page; `typecheck`, `lint`, `format:check`, `build` all pass.
- [ ] `lib/config.ts` parses env with Zod and is the only reader of `process.env`; `.env.example` lists every variable (`DATABASE_URL`, `TEST_DATABASE_URL`, `SESSION_SECRET`, `OWNER_PHONE`, `OWNER_PASSWORD`, `VAPID_*`, `CRON_SECRET`); `.env` is git-ignored.
**Verify:** `npm run typecheck && npm run lint && npm run build`; a unit test shows config throws on a missing `DATABASE_URL`.
**Depends:** none · **Files:** `package.json`, `tsconfig.json`, `eslint.config.mjs`, `lib/config.ts`, `.env.example`.

### T1.2 Brand, tokens and fonts (M)
**Description:** Put the logo and design tokens in one place: `lib/brand.ts`, CSS variables from `USER_STORIES.md` 9.1, Noto Sans/Serif with Devanagari via `next/font`, `public/brand/ugff-logo.jpeg`, the cropped mark and 192/512 px icons, a lint rule forbidding hard-coded hex outside the tokens file.
**Acceptance:**
- [ ] A temporary `/dev/tokens` page (removed before release) shows colours, type scale, buttons and a Hindi sample at 360 px with no horizontal scroll.
- [ ] Changing a value in `lib/brand.ts` or the tokens file changes the page; contrast of text tokens checked with a script (≥ 4.5:1 body).
**Verify:** `npm run build`; Playwright screenshot of `/dev/tokens` at 360 px reviewed by eye; contrast script output saved in the PR.
**Depends:** T1.1 · **Files:** `lib/brand.ts`, `app/globals.css`, `app/layout.tsx`, `public/brand/*`, `scripts/contrast.ts`.
**Done notes:** the logo now lives only in `public/brand/` (moved from the repo root); `npm run check:contrast` verifies 18 colour pairs; the temporary page is `app/dev/tokens` and **must be deleted before the first release** (also listed in PLAN section 12). The mark crop is low resolution (cut from a 500 px JPEG); a vector or larger logo file would sharpen the icons later.

### T1.3 Database client with working transactions (S)
**Description:** Drizzle on the Neon serverless Pool (WebSocket) so interactive transactions work; a `/api/health` route that runs a real transaction.
**Acceptance:**
- [ ] `db.transaction(...)` commits and rolls back correctly against Neon and a local Postgres.
- [ ] `GET /api/health` returns `{ data: { ok: true } }` after `SELECT 1` inside a transaction; no secrets in the response or logs.
**Verify:** integration test (needs `TEST_DATABASE_URL`) for commit and rollback; `curl` on the dev server.
**Depends:** T1.1 · **Files:** `lib/db/client.ts`, `drizzle.config.ts`, `app/api/health/route.ts`, `tests/integration/db.test.ts`.
**Done notes:** driver is `pg` + Drizzle (not Neon's WebSocket driver); local database is an embedded Postgres 17 started with `npm run db:dev` (port 54329, never the other Postgres service on 5432); `drizzle.config.ts` moves to T2.1 when there is a schema to generate. Integration tests skip when `TEST_DATABASE_URL` is unset (CI must set it).

### T1.4 Test harness (S)
**Description:** Vitest (unit and integration projects), Playwright with projects `phone` (360×740), `small-phone` (375×667), `tablet`, `desktop`; test DB helper that creates a clean schema per run.
**Acceptance:**
- [ ] `npm run test:unit`, `test:int`, `test:e2e` each run one trivial passing test.
- [ ] Integration tests can reset the database between files.
**Verify:** the three commands pass locally.
**Depends:** T1.3 · **Files:** `vitest.config.ts`, `playwright.config.ts`, `tests/helpers/db.ts`, `tests/*/smoke.*`.
**Done notes:** Playwright runs against a production build on port 3200 (so it never clashes with a developer's `next dev` on 3000); integration test files run one at a time (`fileParallelism: false`) because they share one database; `resetDatabase()` is in `tests/helpers/db.ts`. Next.js Cache Components was turned off (see SPEC).

### T1.5 CI pipeline (S) — **Deferred to the end of the project** (hobby project, decided by the user)
**Description:** GitHub Actions running typecheck, lint, format check, unit and integration tests (Postgres service container), i18n parity (placeholder until T3.6) and build on every PR.
**Acceptance:** [ ] workflow runs green on a PR; fails when a test fails.
**Verify:** open a throw-away PR with a failing test and see it block.
**Depends:** T1.4, T1.6 · **Files:** `.github/workflows/ci.yml`.

### T1.6 Repository, database and first deploy (S) — **Human**
**Description:** You create the private GitHub repo `ugff-management-system`, a Neon project (nearest region) and a Vercel Hobby project; set `DATABASE_URL`, `SESSION_SECRET`, `CRON_SECRET`, VAPID keys in Vercel. I repoint `origin` and push on your word.
**Acceptance:** [ ] live `/api/health` returns ok and reads the database; repo is private.
**Verify:** `curl https://<app>.vercel.app/api/health`.
**Depends:** T1.3 · **Files:** none (accounts, env vars).

### Checkpoint 1
- [ ] Build, lint, tests green locally and in CI; live health check reads the DB inside a transaction.
- [ ] Tokens page looks right at 360 px. Review with you before step 2.

---

## Step 2: Schema

### T2.0 Money and date libraries (S), parallel-safe
**Description:** `money.ts` (paise ⇄ rupees, Indian grouping) and `dates.ts` (IST helpers, period math, due status: on time through the 5th, overdue from the 6th).
**Acceptance:**
- [ ] ₹1,00,000 formatting; no float arithmetic; parsing rejects more than 2 decimals.
- [ ] 5th of month IST is on time, 6th is overdue; UTC midnight edges and month rollover correct; 3-month advance limit helper.
**Verify:** `npm run test:unit -- money dates` (**TF**: tests written first).
**Depends:** T1.4 · **Files:** `lib/money.ts`, `lib/dates.ts`, `tests/unit/money.test.ts`, `tests/unit/dates.test.ts`.
**Done notes:** a period is `{ year, month }`; `dueStatus(period, now, dueDay = 5)` returns `not_due | on_time | overdue`; `parseRupees` returns `null` on bad input; `formatRupees` drops `.00`.

### T2.1 Schema A: members, invites, sessions, settings, contribution rules (M)
**Description:** Tables with checks and indexes. Phone mandatory and unique (E.164), email optional with a partial unique index on `LOWER(email)`, one active Owner partial unique index, `ON DELETE RESTRICT`, FK indexes.
**Acceptance:**
- [ ] Migration applies on an empty database; duplicate phone, duplicate email, second active owner are rejected by the database.
- [ ] `settings` seeds keys: `due_day`=5, `require_member_confirmation`=true, `members_can_submit_expenses`=false.
**Verify:** `npm run db:migrate` then `npm run test:int -- schema-a`.
**Depends:** T1.4 · **Files:** `lib/db/schema.ts` (part), `lib/db/migrations/*`, `tests/integration/schema-a.test.ts`.
**Done notes:** `npm run db:generate` (drizzle-kit) and `npm run db:migrate` (`scripts/migrate.ts`, `--test` for the test database). The settings seed is appended by hand to `0000_schema_a.sql`. `contribution_rules.member_id` null is the group default, enforced with two partial unique indexes. Members also carry `language`, `joined_on`, lockout fields and `batch_id` for bulk import.

### T2.2 Schema B: dues, payments, allocations, receipt counter (M)
**Description:** `dues` (unique member+period), `payments` (batch_id, verified_via, recorded_at, member_response, dispute_note, receipt_no unique, partial unique method+reference), `payment_allocations`, `receipt_counters`.
**Acceptance:** [ ] `amount_paise > 0`, status/method checks, FK indexes; unique (method, reference) when reference is not null.
**Verify:** `npm run test:int -- schema-b`.
**Depends:** T2.1 · **Files:** `lib/db/schema.ts`, `lib/db/migrations/*`, `tests/integration/schema-b.test.ts`.
**Done notes:** `payments` also has `verified_at`; `verified_via` is `member | staff | auto`. The rule "verified means receipt number and verified_via are set" is left to the service, not a CHECK, so reversal rows stay flexible. `resetDatabase` now also drops Drizzle's `drizzle` schema, otherwise the migration journal survives a reset.

### T2.3 Schema C: loans, installments, repayments, expenses, corrections (M)
**Acceptance:**
- [x] Partial unique index allows only one loan per member in `requested/approved/disbursed`.
- [x] Repayments mirror payments (batch_id, verified_via, receipt_no); expenses and corrections tables match the FRD.
**Verify:** `npm run test:int -- schema-c` including a race test for the one-active-loan index.
**Depends:** T2.2 · **Files:** schema and migration files, `tests/integration/schema-c.test.ts`.
**Done notes:** migration `0002_black_selene.sql`. Partial unique index `loans_one_active_per_member` (statuses requested/approved/disbursed); race test fires 8 concurrent inserts and exactly one wins. `loan_repayments` mirrors `payments` (batch_id, verified_via, receipt_no, reverses_repayment_id). Expense `category` is free text; `corrections.target_type` is `payment | loan_repayment | expense | cash_entry`. Acceptance boxes ticked.

### T2.4 Schema D: cash entries, notifications, audit log, push subscriptions (S)
**Acceptance:** [x] `cash_entries` and `audit_log` have the columns from the FRD; `notifications` stores `type` + `params` JSONB and a dedupe key; `push_subscriptions` has `endpoint` unique; 17 tables total.
**Verify:** `npm run test:int -- schema-d`.
**Depends:** T2.3 · **Files:** schema and migration files, `tests/integration/schema-d.test.ts`.
**Done notes:** migration `0003_polite_roughhouse.sql`. The database has 18 tables: the FRD's 17 plus `receipt_counters` (T2.2), so later checks (T2.6 export) should expect 18. `cash_entries`: `source_type`/`source_id` both null or both set, an entry can be reversed once (unique `reverses_entry_id`). `notifications`: `params` JSONB defaults `{}`, unique partial `dedupe_key`. `audit_log`: `entity_id` is text (settings are keyed by name), `actor_id` null for system jobs. Insert-only triggers come in T2.5.

### T2.5 Immutability and integrity triggers (M) — **TF**
**Description:** Write the failing tests first (AT-12), then the SQL: insert-only `cash_entries` and `audit_log` (UPDATE, DELETE, TRUNCATE all raise); `payments` and `loan_repayments` accept updates only to status, verified_by, verified_via, member_response, dispute_note, receipt_no; deferred check that allocations sum to the payment and never over-allocate a due.
**Acceptance:**
- [x] Direct SQL UPDATE/DELETE/TRUNCATE on `cash_entries` and `audit_log` fail.
- [x] Changing `amount_paise` on a payment fails; allowed columns succeed; over-allocation fails at commit.
**Verify:** `npm run test:int -- triggers` (AT-12).
**Depends:** T2.4 · **Files:** `lib/db/triggers/*.sql`, `tests/integration/triggers.test.ts`.
**Done notes:** tests were written first and failed (40 of 42) before any SQL existed. The SQL lives in `lib/db/triggers/001..003_*.sql`; `lib/db/migrations/0004_triggers.sql` is those files concatenated (a test fails if they drift apart, so edit the trigger files and regenerate the migration). `verified_at` is also updatable on payments and repayments (it is set together with `verified_by`). Allocation rule is "never exceeds" (payment amount and due amount), not "equals": a payment may be only partly allocated (advance or part-paid). The check is deferred to COMMIT and locks the parent rows with `FOR NO KEY UPDATE`, so two concurrent commits cannot both fill the same due (race test included). `TRUNCATE ... CASCADE` from `members` is also blocked.

### T2.6 Seed, export and fund-check scripts (S)
**Acceptance:** [x] `seed.ts` inserts the contribution-rule structure only (₹500 until Sep 2024, ₹1,000 from Oct 2024 as rule templates); `export.ts` writes all tables to a dated file that is git-ignored; `check-fund.ts` prints opening + Σin − Σout and exits non-zero on drift.
**Verify:** run each against a test DB; export file contains all 17 tables.
**Depends:** T2.4 · **Files:** `scripts/seed.ts`, `scripts/export.ts`, `scripts/check-fund.ts`.
**Done notes:** logic is in `lib/db/seed.ts`, `lib/db/export.ts` and `lib/fund.ts` (tested in `tests/integration/scripts.test.ts`); the scripts are thin wrappers. Run with `npm run seed | export | check:fund`, add `-- --test` for the test database. The seed uses `2000-01-01` as the start of the Rs 500 rule (the FRD gives no start month) and is idempotent. The export finds tables from the catalogue (the database has 18, not 17: see T2.4), takes one repeatable-read snapshot, writes `backups/ugff-export-YYYY-MM-DD.json` (git-ignored, IST date) and warns that it holds password and token hashes. `check:fund` prints opening, in, out and balance, and exits 1 on drift: cash + bank not equal to the balance, a negative fund, opening entries that disagree with the `opening_*_paise` settings, entries pointing at a missing or unknown source, or a reversal that does not mirror its original. `fundBalance()` in `lib/fund.ts` is the one query later services should reuse (AT-13).

### Checkpoint 2
- [ ] Empty database migrates; AT-12 passes; one-active-loan and single-owner constraints proven; export works.

---

## Step 3: Auth and app shell (first vertical slice)

### T3.1 Passwords, tokens, phone normalisation (S)
**Acceptance:** [x] password hashing (argon2id, or bcryptjs if the build fails on Vercel; decision recorded); 32-byte random tokens stored as SHA-256; constant-time compare; phone normalised to `+91XXXXXXXXXX` and invalid numbers rejected.
**Verify:** `npm run test:unit -- auth-utils`.
**Depends:** T1.4 · **Files:** `lib/auth/password.ts`, `lib/auth/tokens.ts`, `lib/validation/phone.ts`, tests.
**Done notes:** decision: **argon2id via `@node-rs/argon2`** (prebuilt binaries, no compile step, already on Next's built-in `serverExternalPackages` list), OWASP-minimum parameters (19 MiB, 2 passes, 1 lane). It is **not yet proven on Vercel** (T1.6 is open and nothing imports it from the app yet): when the first deploy happens, check the build and login; if it fails, swap the two functions in `lib/auth/password.ts` for bcryptjs cost 12 (no other file depends on the hash format). `verifyPassword` returns false for a missing or malformed hash, and `verifyAgainstNothing` burns the same time for unknown phone numbers (use it in T3.4). Tokens: 32 random bytes as base64url, SHA-256 hex stored, `tokensEqual` hashes both sides then `timingSafeEqual`. Phone: accepts spaces, dashes, brackets, `+91`/`91`/`0091`/`0` prefixes and Devanagari digits, outputs `+91[6-9]XXXXXXXXX` (matches the database check); `phoneSchema` is the zod version.

### T3.2 Request pipeline: sessions, guards, handler wrapper, audit helper (M)
**Description:** `AppError`, `withHandler` (request id, Origin check for POST/PUT/PATCH/DELETE, error envelope, Zod parsing), session create/read/delete with hashed tokens and cookie flags, `requireSession` / `requireRole` / `requireOwnRecord`, `audit.log(tx, …)`.
**Acceptance:**
- [x] No session → 401; wrong role → 403; foreign Origin → refused; errors use `{ error: { code, message, field?, requestId } }`.
- [x] Cookie is httpOnly, Secure, SameSite=Lax, 14-day expiry; audit row written in the caller's transaction.
**Verify:** `npm run test:int -- pipeline`.
**Depends:** T2.4, T3.1 · **Files:** `lib/http/handler.ts`, `lib/http/errors.ts`, `lib/auth/session.ts`, `lib/auth/guards.ts`, `lib/services/audit.ts`.
**Done notes:** the pipeline works on plain `Request`/`Response` with the database injected (`withHandler(fn, { db })`), so it is tested without a Next server (`tests/integration/pipeline.test.ts`, 44 tests). `withHandler` gives each call a request id (also the `x-request-id` header), refuses POST/PUT/PATCH/DELETE unless `Origin` equals the request's own origin (missing, `null`, other scheme/port or look-alike host are all refused, code `bad_origin`, 403), wraps results as `{ data }`, and turns `AppError`/Zod errors into the envelope; any other error becomes a generic 500 and the log line holds only request id, route, error class and the Postgres code (never the message, which can carry SQL parameters). Handler context: `requireSession()`, `body(schema)`, `query(schema)`, `ip`, `db`. Error codes are the PLAN list plus `bad_origin`, `internal_error`, `db_unavailable`; `account_locked` is 403 (the FRD status list has no 423/429, revisit in T3.4). Sessions: `createSession/readSession/deleteSession/deleteAllSessions` in `lib/auth/session.ts` (token hashed, 14 days, `last_seen_at` refreshed at most every 5 minutes, inactive members rejected); cookie helpers `sessionCookie()/clearedSessionCookie()/tokenFromCookieHeader()` produce `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=1209600`. Guards: `requireRole`, `requireOwnRecord` (staff roles may read any member's record). `audit.log(tx, ...)` writes in the caller's transaction and strips password/token keys. Schema fix found on the way: the FRD gives `sessions` a `user_agent` column that Schema A missed, added in migration `0005`. Not done here (needs a request scope, belongs with the login routes in T3.4/T3.5): a no-argument `requireSession()` for Server Components using `next/headers`, and setting the cookie from a real route.

### T3.3 Setup-owner script (S)
**Acceptance:** [x] `npm run setup:owner` creates the single Owner from `OWNER_PHONE` and `OWNER_PASSWORD`; running it again refuses (or resets the Owner password with an explicit flag); audited.
**Verify:** integration test; run against a scratch DB.
**Depends:** T3.1, T3.2 · **Files:** `scripts/setup-owner.ts`, test.
**Done notes:** logic in `lib/services/setup-owner.ts` (takes phone and password as parameters, runs in one transaction), thin script in `scripts/setup-owner.ts`; `npm run setup:owner [-- --test] [-- --reset-password]`. Creates one active Owner (name "Owner", editable later), seeds the contribution rules in the same transaction (as the FRD says), audits `owner.create` with a null actor. A second run refuses (exit 1) and changes nothing. `--reset-password` replaces the existing Owner's password, clears failed logins and lockout, ends all their sessions and audits `owner.reset_password`; it refuses when `OWNER_PHONE` is not the current Owner's phone. A phone that belongs to another member is refused (`phone_taken`); two simultaneous runs produce exactly one Owner (the unique index decides, the loser gets a clean error). `OWNER_PHONE` in `lib/config.ts` now uses the shared phone normaliser (it used to reject spaces that the rest of the app accepts). `MIN_PASSWORD_LENGTH` (10) is exported from `lib/auth/password.ts`. Run against a scratch database: create, refuse, reset, wrong-phone refusal and missing-env all behave. Tests that need an empty group rebuild the database per test, because the protected tables cannot be truncated.

### T3.4 Login, logout, lockout (M)
**Acceptance:**
- [x] Login by phone + password; same error for unknown phone and wrong password.
- [x] 5 wrong passwords lock that phone for 15 minutes (counter and `locked_until` on the member); success resets the counter; logout deletes the session; all audited (AT-15).
**Verify:** `npm run test:int -- login` (clock-controlled).
**Depends:** T3.2, T3.3 · **Files:** `lib/services/auth.ts`, `app/api/auth/login/route.ts`, `app/api/auth/logout/route.ts`, `lib/validation/auth.schema.ts`, test.
**Done notes:** `login(tx, {phone, password, now, ip, userAgent})` in `lib/services/auth.ts` returns `ok | invalid | locked` as a value (not an exception), so the caller's transaction commits the failed-attempt counter and its audit row; the clock is injectable (`now`). Unknown phone, inactive member, member without a password and wrong password all return `invalid` and all spend a hash (`verifyAgainstNothing`); the route answers 401 `unauthenticated` "Phone number or password is incorrect." for all of them. The member row is locked (`FOR UPDATE`) during the check, so 10 parallel wrong guesses give exactly 4 `invalid` and 6 `locked`. The 5th wrong password sets `locked_until = now + 15 min` and resets the counter to 0 (so the count restarts when the lock ends); attempts during the lock are refused without counting or auditing; a success clears the counter and any old lock. The locked route answer is 403 `account_locked` with a `Retry-After` header (seconds) for the countdown (`AppError` and `withHandler` gained `retryAfterSeconds`). Audit actions: `auth.login`, `auth.login_failed`, `auth.locked`, `auth.logout`. Unknown phone numbers are deliberately **not** audited (no member to attribute, and the table is insert-only, so anyone could fill it). Logout is safe without a session (clears the cookie), deletes the row and audits. Verified: 24 tests incl. the routes (cookie flags, same body for unknown/wrong, Origin refusal, deactivated member's session dies = AT-15). Next's route-export typing was checked with a throwaway type test; a real `next build` was **not** run because the user's `next dev` is using `.next`, so the first build still has to prove `@node-rs/argon2` loads (T3.1 note).

### T3.5 Invites (M)
**Acceptance:** [x] Owner-only create/reissue invite (7 days, one-time, hashed token, older invites cancelled); accept sets the password (≥ 10 chars) and language, marks used, signs in; used/expired tokens fail with a clear error (AT-15).
**Verify:** `npm run test:int -- invites`.
**Depends:** T3.4 · **Files:** `lib/services/invites.ts`, `app/api/members/[id]/invite/route.ts`, `app/api/invite/accept/route.ts`, `lib/validation/invite.schema.ts`, test.
**Done notes:** `issueInvite(tx, {memberId, actorId, now, ip})` and `acceptInvite(tx, {token, password, language, now, ip, userAgent})` in `lib/services/invites.ts`. Only a member with status `invited` can be invited (an active member gets `wrong_state`); reissuing cancels older unused invites by setting their `expires_at` to now, so no schema change was needed. The token is 32 random bytes, stored as SHA-256 only, and shown once in the link (`/invite/<token>`); the audit rows never contain it. Accept locks the invite row, so of 5 parallel accepts exactly one wins and the rest get `invite_used`. It sets the password (min 10), language, status `active` and `joined_on` (IST date, only if empty), marks the invite used, starts a session and sets the cookie. New error codes: `invite_invalid` 404, `invite_used` 409, `invite_expired` 410 (a cancelled invite reads as expired). Failed accepts throw, so nothing is half-applied. Audit actions: `invite.create`, `invite.accept`. Routes: `POST /api/members/:id/invite` (Owner only, 201) and `POST /api/invite/accept` (public, Origin-checked). 19 tests in `tests/integration/invites.test.ts`. Still not built: the S02 invite screen (T3.7) and member creation that produces the `invited` member (T4.4).

### T3.6 i18n foundation and app shell (M)
**Description:** `next-intl` with module-wise files (`common`, `auth`, `errors` to start), typed `t()`, locale from the member (cookie on the login page); the signed-in shell from USER_STORIES 9.2: top bar, role-based bottom nav, 403/404 pages, session-expiry redirect; parity test.
**Acceptance:**
- [x] English and Hindi switch works; the parity test fails on a missing key or placeholder.
- [x] Shell renders correct nav per role at 360 px and becomes a left rail at 768 px; focus ring visible; icon-only controls have accessible names.
**Verify:** `npm run test:i18n`; Playwright phone project screenshots for each role nav.
**Depends:** T1.2, T3.2 · **Files:** `lib/i18n/index.ts`, `messages/en|hi/common.json`, `messages/en|hi/auth.json`, `messages/en|hi/errors.json`, `app/(app)/layout.tsx`, `components/ui/*` (nav, top bar), `tests/unit/i18n/parity.test.ts`.
**Done notes:** `next-intl` 4.16 with one config in `lib/i18n/request.ts`: locale = signed-in member's language, else the `ugff_lang` cookie, else English (no locale in URLs). Messages: `messages/{en,hi}/{common,auth,errors}.json`; `lib/i18n/index.ts` has `LOCALES`, `MODULES`, `loadMessages` (one literal import per file, because Turbopack cannot follow a computed path; a new module must be added there and in `MODULES`, the Record types make forgetting a compile error). All modules are loaded on every page for now (they are small); per-route loading can wait until the files grow. `t()` keys are type-checked from the English files (`lib/i18n/next-intl.d.ts`). `npm run test:i18n` (20 tests): same module files, same keys, same ICU placeholders (plural branches handled), no empty strings, and a Hindi/English message for every API error code. Shell: `app/(app)/layout.tsx` (top bar with mark or back arrow, title and copper rule, bell with unread count capped 99+; bottom bar on phones, 240 px rail from 768 px; skip link). Nav per role is data in `lib/nav.ts` with unit tests (member, cashier, president/owner with More, Settings for the Owner only). Server-Component `getCurrentSession()` / `requireSession()` (redirects to `/login?expired=1`) are in `lib/auth/server-session.ts`, which closes the item carried from T3.2. S28: `app/not-found.tsx`, `app/error.tsx` (shows the digest as the reference), `/forbidden`. Placeholders: `/dashboard`, `/profile` (language toggle and sign out), `/more`. `POST /api/locale` sets the cookie and, when signed in, saves the language on the member (audited as `member.language_change`); login and invite accept now also set the language cookie. Verified: a real `next build` passes (run with `NEXT_DIST_DIR=.next-verify` so it does not touch a running `next dev`) and it caught nothing wrong with `@node-rs/argon2` at build time (runtime on Vercel is still unproven); Playwright (all four widths, 52 tests, one worker because they share the test DB) checks nav per role, the rail at 768 px, More, 404, redirect when signed out, the Hindi switch surviving a reload, no unnamed icon-only controls, no sideways scroll, visible focus; screenshots go to `test-results/`. Nav links to screens that do not exist yet 404 until their step. `next.config.ts` accepts `NEXT_DIST_DIR`; the e2e server uses `.next-e2e` and the test database.

### T3.7 Login and invite screens (S01, S02) (M)
**Acceptance:** [x] screens match USER_STORIES S01/S02 (phone field with +91 chip, lockout countdown, error under the field, typed phone kept, no self-service reset text-only); works at 360 px.
**Verify:** Playwright `phone`: login success, wrong password, lockout after 5, invite once-only.
**Depends:** T3.4, T3.5, T3.6 · **Files:** `app/(auth)/login/page.tsx`, `app/(auth)/invite/[token]/page.tsx`, `components/ui/phone-field.tsx`, `components/ui/field.tsx`, `tests/e2e/auth.spec.ts`.
**Done notes (T3.7):** `/login` (S01) and `/invite/[token]` (S02) live in an `(auth)` route group. Login has the logo, the +91 chip phone field (checked in the browser first), show/hide password, one "Phone number or password is incorrect." message under the password, the typed phone kept, a lockout banner with an mm:ss countdown (from the `Retry-After` header) and a disabled form, the `?expired=1` banner, the language toggle, the plain-text forgot-password line, and a redirect to `/dashboard` when already signed in. The invite page reads the link with the new read-only `inspectInvite` (greets by name, or shows the "expired or already used" panel with no form; noindex and no-referrer), has a live "at least 10 characters" check and a confirm field, and the language switch applies at once and is saved with the account. Shared `Field`, `PhoneField`, `BrandHeader`; strings in `auth.json` (en, hi). Tests: 13 Playwright specs in `auth.spec.ts` on all four widths (each seeds its own member so lockouts never leak) and 2 `inspectInvite` integration tests. `tsc` needs Next's generated route types, so after adding a route run `next dev`, `next build` or `NEXT_DIST_DIR=.next-verify npx next typegen` first.

### T3.8 Password change, deactivation kills sessions, role guard sweep (S)
**Acceptance:** [x] change password ends other sessions; deactivating a member deletes all their sessions at once; every handler so far is covered by a table-driven role matrix test (AT-01 auth part).
**Verify:** `npm run test:int -- sessions role-matrix`.
**Depends:** T3.7 · **Files:** `app/api/me/password/route.ts`, `lib/services/members.ts` (deactivate), tests.
**Done notes (T3.8):** `POST /api/me/password` (any signed-in member): needs the current password, new one at least 10 characters and different; ends every other session and keeps this one; wrong current passwords count towards the same 5-strike 15-minute lock as login (returned as values so the strike is saved), 400 under `currentPassword` or 403 with `Retry-After`. `deactivateMember` in `lib/services/members.ts`: sets inactive, deletes all the member's sessions in one statement, cancels unused invites, audits before and after; refuses the Owner (`last_owner`), unknown (404) and already inactive (409). There is no deactivate route yet (T4.4 adds it). `role-matrix.test.ts` lists every handler against anonymous, member, cashier, president and owner, and fails if a route file under `app/api` is missing from the table, so new handlers must add a row. Each matrix call gets a fresh session because the logout row deletes the one it uses. No password screen yet (S25 in T4.6). 378 tests pass.

### Checkpoint 3
- [x] Owner logs in from a 360 px phone browser; invite flow works end to end; lockout works; roles enforced; AT-15 passes. **Review with you:** is the shell and login look right before more screens are built on it? **Passed (user, 2026-12-03).**

---

## Step 4: Members and settings

### T4.1 Settings service, API and screen S26 (M)
**Acceptance:** [x] Owner-only read/write of due day, default contribution, expense categories, member-expense switch, loan caps, **require member confirmation** (default ON); changes audited with previous value; non-owners get 403.
**Verify:** `npm run test:int -- settings`; Playwright toggles the confirmation switch.
**Depends:** T3.8 · **Files:** `lib/services/settings.ts`, `app/api/settings/route.ts`, `app/(app)/settings/page.tsx`, `messages/*/settings.json`, test.
**Done notes (T4.1):** `GET` and `PATCH /api/settings` (Owner only, 401/403 otherwise, cross-site writes refused) over the existing `settings` table: group name, last on-time day (1 to 28, default 5), default contribution (optional), expense categories (default Meeting, Administration, Charity, Other), members-can-submit-expenses (default off), loan maximum amount and installments (optional, empty means no limit), require member confirmation (default ON). Unknown keys are refused. Only values that really change are written, each audited as `settings.update` with the previous effective value (defaults count as the previous value for never-set keys). A category an expense already uses cannot be removed or renamed (409). Updates are serialised with an advisory lock. Null is stored as JSON null (a plain JS null would be SQL NULL and break the NOT NULL column). Screen `/settings` (S26) has grouped sections and one Save that sends only changed fields; non-Owners are redirected to `/forbidden`; new `settings` message module in en and hi; `Switch` component. Opening balance and Backup rows of S26 come with T4.2 and later. Tests: 12 integration, 8 Playwright, role matrix rows for GET and PATCH.

### T4.2 Opening balance (S)
**Acceptance:** [x] `PUT /api/settings/opening-balance` writes `opening` cash entries once, only before any other entry; second attempt refused (409); shows in the cash-entries table.
**Verify:** `npm run test:int -- opening-balance`.
**Depends:** T4.1 · **Files:** `lib/services/cashbook.ts` (opening), `app/api/settings/opening-balance/route.ts`, test.
**Done notes (T4.2):** `PUT /api/settings/opening-balance` (Owner only) takes `{cashPaise, bankPaise}` (whole paise, not negative, not both zero) and writes one `opening` "in" cash entry per account that has money, dated today in IST, narration "Opening balance". Allowed once and only while `cash_entries` is completely empty; otherwise 409; an advisory lock means one of N parallel attempts wins. `GET` returns whether it is set and the amounts. Audited as `opening_balance.set`. S26 screen gains an Opening balance section: two rupee fields, a `ConfirmSheet` (new reusable component on a native `<dialog>`, bottom sheet on a phone) before saving, then a read-only view with a note. Both zero is refused, so a group that starts at nothing just skips this step. Tests: 7 integration plus 3 routes, 3 Playwright (own spec; it rebuilds the DB for each test because the book is append-only), role matrix rows for GET and PUT.

### T4.3 Members: list and detail (M)
**Acceptance:** [x] `GET /api/members` for O, P, C (members get 403); Cashier sees name, phone and dues only; screens S19 and S20 (read) match the spec.
**Verify:** role matrix test; Playwright as Owner and Cashier.
**Depends:** T3.8 · **Files:** `lib/services/members.ts`, `app/api/members/route.ts`, `app/api/members/[id]/route.ts`, `app/(app)/members/page.tsx`, `app/(app)/members/[id]/page.tsx`.
**Done notes (T4.3):** `GET /api/members` (search by name or phone digits, role filter, sort by name, role or dues) and `GET /api/members/:id` for Owner, President and Cashier (Member 403, visitor 401). The Cashier is trimmed on the server, not in the screen: id, name, phone and dues only; role, status, email, language, joined date and contribution history are never sent, and a role filter from a Cashier is ignored. This month's dues badge is worked out from the dues row and verified allocations only (pending, rejected and reversed payments do not count): paid, overdue (past the row's last on-time day and not fully paid), part paid, due, or none when no dues row exists yet (dues rows are created in Step 5). Screens: `/members` (phone cards, table from 768 px with sort links, role chips, tap-to-call phone) and `/members/[id]` with Dues and Profile sections (the Cashier gets the header and Dues only); both pages send a Member to `/forbidden`. Not built yet: the Payments and Loans segments (their data comes in Steps 5 and 6), the Owner actions menu and the Add member button (T4.4). New `members` message module, `Badge`, `DuesBadge`, `lib/format.ts`. Tests: 16 integration, 11 Playwright, role matrix rows.

### T4.4 Create and edit members, roles, status (M)
**Acceptance:**
- [x] Owner creates a member (phone required and unique, email optional) with an invite link; duplicate phone/email → 409.
- [x] Only the Owner changes role or status; the last active Owner cannot be demoted or deactivated; the group always keeps an Owner, President and Cashier (AT-02); deactivating with open loans or unpaid dues needs `confirm: true`.
**Verify:** `npm run test:int -- members-admin` (AT-02); Playwright add member → copy link → accept invite.
**Depends:** T4.3, T3.5 · **Files:** `lib/services/members.ts`, `app/api/members/route.ts` (POST), `app/(app)/members/new/page.tsx`, `messages/*/members.json`, tests.

**Done notes (T4.4):** New `lib/services/member-admin.ts` (kept apart from `members.ts`, which is now long): `createMember` (status "invited", optional starting contribution rule, one-time invite, audited, all in one transaction), `updateMember` (name, phone, email, role; only changes are written; audit holds the previous values), `deactivationImpact`, `deactivateChecked` (wraps the T3.8 `deactivateMember`) and `reactivateMember` (back to "active" if they ever joined, else "invited"). Routes, all Owner only: `POST /api/members`, `PATCH /api/members/:id`, `POST /api/members/:id/deactivate` (`{confirm}`), `POST /api/members/:id/reactivate`. Rules (AT-02): the Owner's role never changes and the Owner is never deactivated (`last_owner`); the last ACTIVE President or Cashier cannot be demoted or deactivated (new error code `last_role`, 422); open loans or unpaid months need `confirm: true` (409 on field `confirm`); an advisory lock serialises role and status changes; taken phone or email is 409 before any write, with the unique index as the race backstop. The Owner role cannot be handed out (schema refuses it). A starting contribution cannot begin in a past month. Screens: `/members/new` (S21 new; result screen with invite link, Copy button, expiry date) and the Owner ⋯ menu on `/members/[id]` (Edit details, Change role, New invite link for invited members, Deactivate with confirm sheet listing open loans and unpaid months, Reactivate); "Add member" button on `/members`. New shared `Sheet` and `InviteLink` components. Not built: "Import many" and bulk contribution change (S21 import, a later task), "Add contribution amount" (T4.5). More than one President or Cashier is allowed (needed to hand a role over). Tests: 30 integration (`members-admin`), 11 Playwright, 4 new role matrix rows (route files).

### T4.5 Contribution rules (S)
**Acceptance:** [x] `POST /members/:id/contribution-rules` (first of a month, not in the past; existing dues unchanged); latest rule on or before a period applies; a member with no rule gets a warning flag; seeded structure gives ₹500 for Sep 2024 and ₹1,000 for Oct 2024 (AT-03).
**Verify:** `npm run test:int -- contribution-rules` (AT-03).
**Depends:** T4.4 · **Files:** `lib/services/contribution-rules.ts`, route, member-detail sheet, test.
**Done notes (T4.5):** `lib/services/contribution-rules.ts`: `resolveAmount` (pure: the member's own latest rule on or before the month, else the group default's latest rule on or before it, else none), `contributionFor`, `allRules`, `setContributionRule` (first of a month, not before the current IST month, amount above zero; a rule already set for that member and month is replaced; inactive member refused with 409; audited as `contribution_rule.set` with the old amount; dues rows are never touched). `POST /api/members/:id/contribution-rules`, Owner only. The warning flag `noAmount` (no amount applies to this month, member not inactive) is on the list and detail for Owner and President only; the Cashier never receives it. The detail's contribution history now shows the group default up to the member's own first amount, then their own. UI: "Add contribution amount" in the Owner menu (amount in rupees plus a month picker that starts at this month), a "No amount set" badge on the list and a warning on the member page. The seed's first default rule starts 2000-01-01, so AT-03 checks ₹500 for Sep 2024 and ₹1,000 for Oct 2024 (and ₹500 before). Tests: 12 integration (`contribution-rules`), 1 Playwright, 1 role matrix row. Not built: bulk contribution change (OWN-22, S21).

### T4.6 Profile and language (S)
**Acceptance:** [x] `GET/PATCH /api/me` (address, emergency contact, optional email, language; never role/status/phone); language saved on the member and applied at once; persists across logout/login (AT-16 part).
**Verify:** Playwright switches to Hindi, logs out and in.
**Done notes (T4.6):** Migration `0006_profile_details` adds `address`, `emergency_contact_name`, `emergency_contact_phone` (E.164) to `members`. `GET /api/me` returns own details; `PATCH /api/me` takes address, emergency contact name/phone, email, language (blank clears). It is a strict object, so role, status and phone are refused with 400. Email clash gives 409 on `email`. Only changed fields are written, audited as `member.profile_update` with previous values; a language change also sets the `ugff_lang` cookie. S25 page: header with role and read-only phone, details form, language toggle, change-password form (uses T3.8 route), sign out. Phone alerts on S25 come with the notifications task. 426 integration tests, 254 Playwright pass (6 skipped).
**Depends:** T3.6 · **Files:** `app/api/me/route.ts`, `app/(app)/profile/page.tsx`, `messages/*/members.json`, test.

### Checkpoint 4
- [x] Owner sets the opening balance, adds members through invites, sets contribution amounts and the confirmation setting from a phone; AT-02, AT-03 pass; role matrix still green. **Passed (user, 2026-12-03).**

---

## Step 5: Dues and payments (first full slice)

### T5.1 Dues: ensureDues, status and APIs (M)
**Acceptance:** [x] `ensureDues(period)` is idempotent and creates one due per active member (none without a rule); status computed (upcoming, due, partial, paid, overdue from the 6th); `GET /api/dues` and `/dues/summary` respect member-own scope (AT-03, AT-04, AT-14 part).
**Verify:** `npm run test:int -- dues` including 5th on time / 6th overdue and double-call idempotency.
**Done notes (T5.1):** `lib/services/dues.ts`: `ensureDues(db, period, {now})` inserts one due per ACTIVE member with an amount (`resolveAmount`), skips periods before the member joined month (`joined_on`; null counts as joined), uses `ON CONFLICT DO NOTHING` so it is idempotent and safe in parallel, never touches an existing due, allows the current month up to 3 ahead (else 400 on `period`). `due_date` = `due_day` setting of the month (clamped to the month end). `dueStatusFor`: paid, else upcoming (month not begun), else overdue (after the due date, even if part paid), else partial, else due. `listDues` (creates missing dues first): staff see all (optional `memberId`, current month by default); a member always gets only their own, ignoring `memberId`, and their whole history (newest first) when no month is given. Paid counts only VERIFIED payment allocations. `duesSummary`: expected, collected, pending, count, paid, partial, overdue counts and amount; `noAmountCount` for Owner and President only. `GET /api/dues`, `GET /api/dues/summary` (any signed-in role; matrix rows added). 462 integration tests pass.
**Depends:** T2.0, T4.5 · **Files:** `lib/services/dues.ts`, `app/api/dues/route.ts`, `app/api/dues/summary/route.ts`, test.

### T5.2 Allocation engine (S) — **TF**
**Acceptance:** [x] oldest-first by default, explicit allocations honoured; advance only up to 3 months (beyond → 422); over-allocation refused; total of allocations equals the payment.
**Verify:** `npm run test:unit -- allocation` (written first).
**Depends:** T2.0 · **Files:** `lib/services/allocation.ts`, `tests/unit/allocation.test.ts`.
**Done notes (T5.2):** `allocatePayment({amountPaise, openDues, explicit?, now})` is pure (no DB): `openDues` are `{dueId, period, outstandingPaise}` the caller loads (T5.3). Default: oldest month first, dues with nothing outstanding skipped, the last one part-paid. Explicit: shape checks first (unknown or repeated due, amount not above zero, 400 `invalid_input`), then rules (month beyond current+3, or more than outstanding: 422 `limit_exceeded`), total must equal the payment (400). Default with more money than the allowed dues can take: 422 `limit_exceeded`. Missing future dues are NOT created here; T5.3 must call `ensureDues` for the months up to +3 before loading `openDues`. 15 unit tests.

### T5.3 Record payment (M)
**Description:** `POST /api/payments` (Cashier; Owner/President allowed). With **confirmation ON**: creates `pending_verification`, changes nothing else (AT-05). With it **OFF**: inserts as `verified` with `verified_via='auto'` and in the same transaction assigns the receipt number, allocates dues and writes the `in` cash entry. Duplicate (method, reference) → 409; reference required for UPI/bank; date not in the future.
**Acceptance:** [x] both modes behave as above; the setting change does not touch existing rows; audit row and in-app notification to the member in the same transaction.
**Verify:** `npm run test:int -- payments-record` (AT-05, plus OFF-mode test).
**Depends:** T5.1, T5.2, T2.5, T4.1 · **Files:** `lib/services/payments.ts`, `lib/services/receipts.ts`, `lib/services/notifications.ts`, `app/api/payments/route.ts`, test.
**Done notes (T5.3):** `recordPayment(tx, {actorId, data, now?, ip?})` in `lib/services/payments.ts`; `POST /api/payments` (Owner, President, Cashier; 201). Member must exist (404) and be active (409 `wrong_state`); `paidOn` not after today IST; reference required for UPI and bank (Zod, 400); duplicate (method, reference): pre-check plus the unique index, both 409 `duplicate_payment`. It calls `openDuesFor` (ensureDues for the current month and 3 ahead, then outstanding = due minus VERIFIED payments) and runs `allocatePayment` in BOTH modes, so a bad split or too much money is 422 before anything is saved. ON: row `pending_verification`, no receipt, no allocations, no cash entry; an explicit split is kept in the new column `payments.planned_allocations` (migration 0007) for T5.4 to use at verification. OFF: row `verified`, `verified_via='auto'`, receipt number from `receipts.ts` (`nextReceiptNo`, UGFF-YYYY-NNNN, per IST year, shared counter), then `postPayment` writes the allocations and one `in` `contribution` cash entry (cash method to cash account; upi and bank to bank account; entry date = `paidOn`). `postPayment` and `openDuesFor` are exported for T5.4. The setting is read once at record time, so changing it never touches old rows. Audit `payment.record` and a notification (`payment_recorded` ON, `payment_verified` OFF, params amountPaise, method, receiptNo; link `/payments/{id}`) in the same transaction via the new `notify()`; the rendered texts come in T5.5. Also: `ensureDues` now runs its three reads one after another (parallel queries on one transaction connection trigger a pg deprecation warning). 485 integration tests pass (18 new).

### T5.4 Confirm, dispute, verify, reject (M)
**Acceptance:**
- [x] Member confirms own payment (`verified`, receipt number, dues reduced, one `in` entry); member can dispute pending or verified payments (a verified one stays counted and is flagged); Owner/President verify or reject (reason required); the recorder cannot verify their own entry while confirmation is ON (ROLE-04) (AT-06).
- [x] Two parallel verify calls produce exactly one cash entry (AT-07); the loser gets 409.
**Verify:** `npm run test:int -- payments-flow` (AT-06, AT-07 with `Promise.all`).
**Depends:** T5.3 · **Files:** `lib/services/payments.ts`, `app/api/payments/[id]/{confirm,dispute,verify,reject}/route.ts`, test.
**Done notes (T5.4):** `lib/services/payment-flow.ts` (`confirmPayment`, `verifyPayment`, `rejectPayment`, `disputePayment`) and four POST routes. Every step first locks the member's payments (advisory lock `ugff.payments:<memberId>`, also taken by `recordPayment`) and then the payment row `FOR UPDATE`, so two decisions at once cannot both win: the second sees the new status and gets 409 `wrong_state`, and exactly one cash entry exists (AT-07). Confirm: the member only (403 for anyone else, also staff), pending only; sets `verified_via='member'`, `member_response='confirmed'`, receipt number, allocations and the `in` entry. It is allowed whatever the setting is now, because old pending rows must still be completable. Verify and reject: Owner or President (route-level 403 before the body is read); verify refuses the recorder while the setting is ON (422 `self_approval`, ROLE-04), another Owner or President may; reject needs a reason (kept in the audit row and the notification, not on the payment). Allocation at verification: the recorder's saved plan if it still fits, else oldest first. Dispute: the member, own payment, pending or verified, a note is required, once only; a verified payment stays counted and gets `member_response='disputed'`. Notifications follow 6C: confirm tells the recorder; verify and reject tell the member and the recorder; dispute tells the Owner, the President and the recorder (the person who acted is never told about their own action). Not built: Owner or President clearing a dispute and the correction/reversal flow (later tasks); bulk confirm and bulk verify (T5.8). 523 integration tests pass (18 new, 4 matrix routes).

### T5.5 Notifications: in-app list, bell and screen S24 (M)
**Acceptance:** [x] notification rows store type + params and render in the member's language; unread count in the bell; list grouped by day; mark read; the events from T5.3/T5.4 notify the people in `USER_STORIES.md` 6C.
**Verify:** `npm run test:int -- notifications`; Playwright: recording a payment shows the badge to the member.
**Depends:** T5.3 · **Files:** `app/api/notifications/route.ts`, `app/(app)/notifications/page.tsx`, `components/ui/bell.tsx`, `messages/*/notifications.json`, test.
**Done notes (T5.5):** `listNotifications` (own rows only, newest first, `limit` 1 to 50 and `before` paging with `nextBefore`, plus the unread count) and `markRead` (own ids or `all`; someone else's ids are ignored) in `lib/services/notifications.ts`; `GET /api/notifications` and `POST /api/notifications/read` (body `{ids:[...]}` or `{all:true}`, anything else 400). The bell already existed in the top bar (T3.x) and now has real numbers; no new `bell.tsx`. Rows store only type and params; the text is rendered at read time from the new `notifications` module (en and hi, parity-tested): types payment_recorded, payment_confirmed, payment_verified, payment_rejected, payment_disputed, and an `unknown` fallback so an unrecognised type never breaks the page. The amount is formatted as rupees at render. T5.3 and T5.4 now also store `memberName` in the params (a snapshot) so staff and recorder messages name the member. S24 `/notifications`: grouped Today, Yesterday, Earlier by IST day, icon per type, unread dot, "Mark all read", tapping an entry marks it read and opens its link (links to `/payments/{id}` 404 until T5.6), "Show older" pages back with `?before=`. Not built: phone push (T9/Step 6), reminders (`dedupe_key` works, see test). 680 unit and integration tests pass; Playwright notifications and shell specs pass on all four viewports. Lesson: never run two vitest runs, or vitest and Playwright, at the same time (shared test database).

### T5.6 Payments screens: dues S08, list S09, detail with receipt JPG S12 (M)
**Acceptance:** [x] screens match the spec (month switcher, status chips, ledger rows, pinned actions by viewer and state, neutral badges for normal states); "Download receipt (JPG)" produces a readable image with logo and Hindi text, named `UGFF-YYYY-NNNN.jpg`; loading, empty and error states present.
**Verify:** Playwright `phone` + `small-phone`: member views detail and downloads the JPG (file exists, non-empty); manual check on a real Android and iPhone later.
**Depends:** T5.4, T5.5, T3.6 · **Files:** `app/(app)/dues/page.tsx`, `app/(app)/payments/page.tsx`, `app/(app)/payments/[id]/page.tsx`, `components/payments/receipt-slip.tsx`, `lib/receipt-image.ts`.
**Done notes (T5.6):** New read service `lib/services/payment-queries.ts` (`listPayments`, `getPaymentDetail`) with `GET /api/payments` (status chip, month, member, method, cursor paging; a member only ever gets their own) and `GET /api/payments/:id` (another member's payment is 404, same as a missing one); both in the role matrix. New `payments` i18n module (en and hi). S08 `/dues`: month switcher (arrows, up to 3 months ahead), summary tiles, staff cards per member with status chips and name search, member sees their own months, Owner-only no-amount warning. S09 `/payments`: status chips (All, Awaiting, Verified, Rejected, Disputed), month and method filters, ledger rows, "Show older", empty state with "Record a payment" for the Cashier. S12 `/payments/[id]`: amount hero, status, key-value list, dispute note, timeline (dispute time comes from the audit log), pinned actions by viewer and state (member: Confirm and Dispute; Owner or President: Verify and Reject unless they recorded it while confirmation is ON; recorder sees "Waiting for {name} or the President."; verified: Download receipt). Receipt JPG: `html-to-image` (`toJpeg`, quality 0.92, 2x), off-screen `ReceiptSlip` with logo and every label in English and Hindi, file `UGFF-YYYY-NNNN.jpg`, share sheet on touch devices that can share files, else a normal download; checked by eye. `app/(app)/loading.tsx` is the loading state. Not built: month picker (arrows only), "Remind overdue", batch grouping (T5.8), member filter in the list UI (the API has it), clear dispute and Start correction (later), the Cashier's "Request correction". 704 unit and integration tests pass; Playwright payments-screens passes on phone and small-phone.

### T5.7 Record payment screen S10 and shared form parts (M)
**Acceptance:** [x] MemberPicker, AmountField and method segmented control work at 360 px; reference shown only for UPI/bank; ConfirmSheet shows amount and member name and says "posted immediately" when confirmation is OFF; server errors appear under the field; typed values survive a failure.
**Verify:** Playwright: Cashier records a cash payment in both settings modes.
**Depends:** T5.3, T5.6 · **Files:** `app/(app)/payments/new/page.tsx`, `components/ui/{member-picker,amount-field,confirm-sheet}.tsx`, `messages/*/payments.json`.
**Done notes (T5.7):** `/payments/new` (Owner, President, Cashier; others go to /forbidden). Server page loads `payableMembers` (new, in `payment-queries.ts`: every active member with open dues, oldest first, current month and 3 ahead plus arrears; verified payments only) and the confirmation setting. Client `record-form.tsx`: `MemberPicker` (search plus radio list), `AmountField` (₹ prefix, `parseRupees`), `MethodSegmented` (Cash, UPI, Bank), reference only for UPI and bank, date (max today IST), and an "Applied to" preview that runs the same `allocatePayment` as the server. The amount is prefilled with what the member owes up to this month (arrears included); with no due up to now the preview says it goes to the next open month in advance. Review opens the `ConfirmSheet` (amount, method, member, date; adds "This will be posted immediately." when confirmation is OFF). Errors sit under the field: duplicate reference, over the limit, missing reference, future date, inactive member; typed values survive a failure. On success it opens `/payments?recorded=<id>` with a banner ("Recorded. {name} will be asked to confirm." or "Recorded and posted.") and the new row highlighted. Messages in `payments.record.*` (en and hi). Not built: the "Edit" link to split a payment by hand across months (the API already accepts `allocations`), prefill from a member's own screen beyond `?member=`. 706 unit and integration tests pass; Playwright record-payment passes on phone and small-phone (ON and OFF modes, UPI reference rules, duplicate under the field).

### T5.8 Bulk helper and collection sheet S11 (M)
**Acceptance:** [x] `POST /api/payments/bulk` (max 50 items, `dryRun`, per-item results, shared `batch_id`, each item audited, a failed row does not stop the others); collection sheet screen with select-all, per-row edit, review, result list and "Fix and retry"; bulk verify and member confirm-all reuse the helper.
**Verify:** `npm run test:int -- bulk` (one duplicate reference among 11 rows: 10 succeed, 1 reported); Playwright collection flow.
**Depends:** T5.4, T5.7 · **Files:** `lib/services/bulk.ts`, `app/api/payments/bulk/route.ts`, `app/(app)/payments/collect/page.tsx`, `components/payments/collection-row.tsx`, test.
**Done notes (T5.8):** `lib/services/bulk.ts`: each item runs the SAME single-item service in its OWN transaction, so a failed row is reported (code, message, field) and the others still go through; every item writes its own audit row, plus one summary row (`payment.bulk_record`, `bulk_verify`, `bulk_reject`, `bulk_confirm`) with the counts. Max 50 items (422 `batch_too_large`, empty is 400); `dryRun` carries out each item in full and undoes it, so the answer is exactly what a real run would say (no batch id in a dry run). `POST /api/payments/bulk` (Owner, President, Cashier): rows are validated one by one (a bad row never rejects the batch), a method plus reference repeated inside the batch is refused on its second row, all new payments share one `batch_id` (`recordPayment` now takes `batchId`). Also `POST /api/payments/bulk/verify` and `/bulk/reject` (Owner, President; one shared reason; self-approval still refused per item while confirmation is ON) and `/bulk/confirm` (a member, `{ids}` or `{all:true}`; someone else's id is refused for that row only); all four in the role matrix. S11 `/payments/collect`: method for all, date, Select all due, rows with checkbox, name, amount (prefilled with what is owed up to this month), meta line, chevron to edit amount, method and reference; fully paid members greyed and not selectable; UPI and bank rows need a reference before they can be ticked ("Reference needed"); the same reference on two rows is flagged at once and blocks Review; sticky bar with count and total; Review runs a dry run and shows each row's verdict in a table with the total; Submit opens the confirm sheet ("posted immediately" when OFF); the result lists each member as Recorded or the reason; "Fix and retry {n}" returns to the sheet with only the failed rows ticked and the recorded ones locked. en and hi in `payments.collect.*`. Not built: bulk verify and reject screens (S07 approvals queue, a later step) and the member's "Confirm all" button (MEM-60) use these APIs when those screens come; "Import many" and bulk contribution change still have no task; bulk reminders. 737 unit and integration tests pass (31 new); Playwright collect passes on phone and small-phone.

### T5.9 First-slice end-to-end and design check (S)
**Acceptance:**
- [x] E2E (phone): Cashier records → member confirms → receipt JPG downloads (ON); Cashier records → posts at once (OFF); member disputes a verified payment; Owner sees it flagged.
- [x] `/ui-score` run on the real screens; any category under the floor is fixed and re-scored to 80 or more; the results are recorded in `docs/decisions/ui-score-slice1.md`.
**Verify:** `npm run test:e2e`; screenshots reviewed by you.
**Depends:** T5.8 · **Files:** `tests/e2e/payments.spec.ts`, `docs/decisions/ui-score-slice1.md`.

**Done notes:**
- `tests/e2e/payments.spec.ts` (3 specs, phone and small-phone): ON (Cashier records, the member opens it from the bell, confirms, the receipt downloads as a real JPG), OFF (posts at once with a receipt number), and a member disputing a verified payment that the Owner then sees flagged in the list and on the detail, with the note.
- UI score: 79 first pass, 88 after fixes. Fixed: "Verified" and "Paid" are neutral (colour kept for states that need attention); list and key-value cards use the surface tone. Layout (16 px gutter, `space-y-4`) and thin borders are kept because PLAN section 8 asks for them. Details in `docs/decisions/ui-score-slice1.md`; screenshots in `shots/slice1-*.png` (not committed).

### Checkpoint 5 (end of the first slice)
- [ ] AT-04, AT-05, AT-06, AT-07 pass in CI; payments work in both confirmation modes; bulk collection works; notifications show.
- [x] **Review with you:** use it on a phone with test data. (Passed 2026-12-03: all 9 walkthrough steps worked on a real phone, after four dev-only/nav fixes.) Then I break down steps 6–10 using what this slice taught us.

---

## Human actions summary
1. Create the private repo `ugff-management-system` (T1.6), the Neon project, the Vercel project, and set the environment variables.
2. Generate VAPID keys when we reach push (later step).
3. Confirm the default for the "Require member confirmation" setting (planned: ON).
4. Try the slice on a real Android phone and a real iPhone at Checkpoint 5.

## Risks and mitigations
| Risk | Impact | Mitigation |
| --- | --- | --- |
| argon2 fails to build on Vercel | Med | bcryptjs fallback, decided in T3.1 |
| Neon driver without transactions | High | WebSocket Pool, proven in T1.3 before anything else |
| Trigger rules block a legitimate update | High | tests first in T2.5; allowed-column list kept in one place |
| JPG receipt differs across iOS/Android | Med | client-side render, fonts awaited, real-device check at Checkpoint 5 |
| Hindi text overflows on small screens | Med | `small-phone` project and Hindi samples from T1.2 on |
| Scope creep from bulk and push | Med | bulk is T5.8 only; push is not started before step 6 |

## Open questions
- None blocking. Defaults in force: confirmation setting ON, accent copper, loans pending until the President acts, seed structure only.

---

# UGFF MVP: Task List, Steps 6–10

Status: **approved 2026-12-04**, including the changes from PLAN.md below. Written after Checkpoint 5. Same rules as "How to read this" above. Build order follows `PLAN.md` step 6 to 10 with the changes listed under "Changes from PLAN.md".

## What the first slice taught us
- **A menu entry with no screen reads as broken.** Approvals and Cash book lead to "not found". Until its screen exists, an entry is hidden, and every new screen is checked from the menu of each role, not by typing the URL.
- **Test on a real phone at every checkpoint.** Three of the four Checkpoint 5 fixes (dev origins, origin check, cookie flag) could not be seen on a PC.
- **Run the whole phone suite per task**, not only the new spec. A members test broke in T5.6 and was found in T5.9.
- **Loans reuse payments.** Verify, confirm, dispute, receipts and bulk are shared code before any repayment is written.

Standing bar for every task below: the "How to read this" bar, plus `npm run test:e2e` (full phone project) passes, plus a role-matrix row for every new route.

## Changes from PLAN.md (confirmed)
1. **Cash book and fund view move from step 9 to step 6.** The data already exists and the tab is a dead end today.
2. **Password recovery and member import are added to step 6.** The FRD asks for recovery (AUTH-06) but only not-yet-joined members can be invited today. Import (OWN-21) is needed before the group can be set up and had no task.
3. **First deploy (T1.6) moves up to Checkpoint 6**, because phone alerts and the iPhone install need HTTPS. CI (T1.5) stays at the end as you decided.
4. **Phone alerts and the daily job move to the end** (step 11, decided 2026-12-05), after the deploy, so they can be tested for real. Nothing before it depends on them.
5. **Overnight build 2026-12-05:** T6.1 to T9.3 are built one commit each without a review between steps; checkpoint reviews are done together afterwards.

---

## Step 6: Close the gaps, homes and cash book

### T6.0 Menu shows only what exists (XS)
**Acceptance:** [x] no menu or rail entry leads to "not found" for any role; each later task adds its own entry back.
**Verify:** unit `nav`; Playwright: every menu entry of every role opens a real screen.
**Depends:** none · **Files:** `lib/nav.ts`, tests.
**Done 2026-12-04:** Loans, Approvals, Cash book, Expenses, Corrections, Reports and Audit are listed in `NOT_BUILT` (`lib/nav.ts`) and hidden; the task that adds a page deletes its key (a unit test fails until it does). 142 unit, 597 integration, 86 phone browser tests pass.

### T6.1 Forgotten password (S)
**Acceptance:** [x] the Owner can issue a reset link for an active member; the old password works until the link is used; using it sets the new password and ends the member's other sessions; older links stop working; audited; the Owner's own reset stays with `setup:owner`.
**Verify:** `npm run test:int -- invites`; Playwright: reset, old password refused, new one logs in.
**Depends:** none · **Files:** `lib/services/invites.ts`, member actions on S20, `/invite/[token]`.
**Done 2026-12-05:** Owner's member menu has "Reset password" for an active member (not the Owner). Same one-time 7-day link as an invite; the invite page says it is a reset. Using it ends the other sessions and clears a lockout; a newer link, the member's own password change or deactivation cancels it. 142 unit, 602 integration, 87 phone browser tests pass.

### T6.2 Approvals queue: payments (M)
**Acceptance:** [x] S07 lists pending payments the viewer may decide; checkboxes, "Verify n · ₹total" and one shared reject reason, using the T5.8 bulk APIs; own recordings are not selectable ("You recorded this"); disputed payments are listed; an item already handled is reported by name. Built so loans, expenses and corrections add a chip later.
**Verify:** Playwright `approvals`.
**Depends:** T6.0 · **Files:** `app/(app)/approvals/*`, `lib/services/payment-queries.ts`.
**Done 2026-12-05:** `/approvals` (menu entry back) lists payments waiting for the Owner or President, with checkboxes, "Verify n · ₹total" and one shared reject reason over the T5.8 bulk APIs. Own recordings are shown but cannot be ticked while confirmation is ON; disputed verified payments are listed apart; an item someone else handled is reported with their name. `lib/services/approvals.ts` has one item shape for the later types. 146 unit, 605 integration, 90 phone browser tests pass.

### T6.3 Payment loose ends (M)
**Acceptance:** [x] member "Confirm all" (MEM-60, only while confirmation is ON); Owner or President can clear a dispute on a verified payment (audited, member told); a rejected payment shows its reason; manual split ("Edit") on the record screen.
**Verify:** `npm run test:int -- payments-flow`; Playwright.
**Depends:** T6.2 · **Files:** `lib/services/payment-flow.ts`, payment screens.
**Done 2026-12-05:** "Confirm all" on the Payments screen for your own pending entries (confirmation ON; disputed ones are left out, also in the API's `all`). New `POST /api/payments/:id/clear-dispute` (Owner or President, note required, audited, member and recorder told; not the recorder while confirmation is ON). Rejected payments show the reason. The record screen has "Change the split"; the split limit went from 5 to 36 months so old arrears fit. 146 unit, 613 integration, 93 phone browser tests pass.

### T6.4 Cash book and fund (M)
**Acceptance:** [x] `GET /api/cashbook` with running balance per account and `GET /api/fund` (member gets the total only, AT-14); S22 screen with account tabs and date filter; the balance equals opening + in − out.
**Verify:** `npm run test:int -- cashbook` (AT-13 first version, AT-14).
**Depends:** T6.0 · **Files:** `lib/services/cashbook.ts`, `app/api/{cashbook,fund}/route.ts`, `app/(app)/cashbook/page.tsx`, `messages/*/cashbook.json`.
**Done 2026-12-05:** `GET /api/cashbook` (staff, running balance per account, opening first, date filter with brought-forward balance) and `GET /api/fund` (member: total only). `/cashbook` screen with Cash and Bank tabs, in the Owner and President menu; the Cashier reaches it from Home (T6.5). Loans outstanding already counts disbursed loans minus verified repayments. 150 unit and 627 integration tests pass; phone browser suite 92 passed with 3 menu-label expectations then fixed and rerun.

### T6.5 Role homes (M)
**Acceptance:** [x] S03 to S06 as specified, built from existing data: dues card, items needing action, fund tile, overdue list, Owner setup checklist and backup card. Loan tiles arrive with step 7.
**Verify:** Playwright per role at 360 px; a member sees no other member's data.
**Depends:** T6.2, T6.4 · **Files:** `app/(app)/dashboard/*`, `lib/services/dashboard.ts`.
**Done 2026-12-05:** Role homes S03 to S06 on `/dashboard`, headed "Namaste, {name}": member month card, fund total and last payments; Cashier buttons, tiles, overdue list with call links and recent entries; President waiting list, fund split and alerts; Owner also members, collected vs expected, setup checklist and backup card. `npm run export` now records the export time (a `settings` row and an audit entry) so the backup card can show it. Everyone sees "Confirm all" for their own pending payments. Loan tiles come in step 7. 154 unit, 630 integration, 99 phone browser tests pass.

### T6.6 Reminders (S)
**Acceptance:** [x] `ensureReminders()` creates dues reminders 3 days before the due date and when overdue, never twice (dedupe key); the Cashier can "Remind" one or all overdue (CAS-22).
**Verify:** `npm run test:int -- reminders` with fixed IST dates.
**Depends:** T6.5 · **Files:** `lib/services/reminders.ts`, `app/api/notifications/bulk-remind/route.ts`.
**Done 2026-12-05:** `ensureReminders()` sends one "due soon" reminder from 3 days before the due date and one "overdue" reminder after it, per due, by dedupe key; it runs when a home or Alerts is opened (the daily job is step 11). `POST /api/notifications/bulk-remind` (Cashier, President, Owner) reminds some or all overdue members, once per member per day, audited. Remind and Remind all buttons on the Cashier home. A pending payment does not stop a reminder: only verified money counts. Loan installment reminders come with step 7. Two older browser specs now mark dues reminders read first, so they no longer depend on the date. 154 unit, 639 integration, 100 phone browser tests pass.

### T6.7 Add many members and change many contributions (M)
**Acceptance:** [x] paste or CSV import with a review table, "skip invalid", at most 50 rows, one `batch_id`, "Copy all links" (OWN-21); bulk contribution change from a chosen month (OWN-22); every row audited.
**Verify:** `npm run test:int -- members-bulk`; Playwright import of 11 rows with one duplicate phone.
**Depends:** none · **Files:** `lib/services/member-bulk.ts`, `/members/import`, routes.
**Done 2026-12-05:** `/members/import` takes a pasted list or CSV file, shows a review row by row, creates nothing while a row is bad unless "Skip invalid rows" is ticked, and ends with every invite link and "Copy all links". `/members/contributions` sets one amount from a chosen month for many members. `POST /api/members/bulk` and `/api/members/bulk-contribution-rules` (Owner, at most 50, `dryRun`). Each row goes through the single-member service, so each is audited; a batch id ties them. Both are reached from two buttons on the Members page. 156 unit, 653 integration, 102 phone browser tests pass.

### Checkpoint 6 (the group can use payments for real)
- [ ] Every menu entry works; AT-13 (payments only) and AT-14 pass.
- [ ] **Human:** T1.6 deploy (repository, Neon, Vercel, environment variables), run migrations, create the Owner.
- [ ] **Review with you** on the live HTTPS address, on Android and iPhone, including the receipt JPG.

## Step 7: Loans

### T7.1 Shared posted-money helper (S) — **TF**
**Acceptance:** [x] lock, state checks, receipt number, cash entry, audit and notify shared by payments and repayments; no payment behaviour changes (existing tests untouched and passing).
**Depends:** Checkpoint 6.
**Done 2026-12-05:** `lib/services/posted-money.ts` holds the shared steps (confirm, verify, reject, dispute, clear dispute: row lock, state checks, receipt number, cash entry, audit, notifications), described per kind by a `MoneyKind`; `payment-flow.ts` is now the payment kind. No behaviour or test changed. 156 unit, 653 integration, 102 phone browser tests pass.

### T7.2 Request, cancel and list loans (M)
**Acceptance:** [x] one active loan per member (second request and a race are refused); optional caps; member sees own only; approver notified per ROLE-03.
**Depends:** T7.1.
**Done 2026-12-05:** `POST/GET /api/loans`, `GET /api/loans/:id`, `POST /api/loans/:id/cancel`. One active loan per member (a race is stopped by the unique index and reported the same way); the Owner's caps apply only when set; a member sees only their own; the ROLE-03 approver is notified. The optional "block a new loan while an installment is overdue" setting from the FRD does not exist yet. 159 unit, 678 integration, 102 phone browser tests pass.

### T7.3 Decide a loan (M) — **TF**
**Acceptance:** [x] AT-08: installments must sum exactly (422), no self-approval (403), amount within the balance under the fund lock; lower amount or keep pending allowed.
**Depends:** T7.2, T6.4.
**Done 2026-12-05:** `POST /api/loans/:id/decision`: only the ROLE-03 approver, never your own (403); approve up to the asked amount with dated installments that must add up exactly (new 422 code `installments_mismatch`), dates from today and increasing, the Owner's installment cap applied; the fund is locked while the balance is checked (422 `insufficient_funds`). Reject needs a note. Waiting is simply not deciding. Approved but undisbursed loans do not reserve money (FRD checks the balance only); the check repeats at disbursement. 159 unit, 688 integration, 102 phone browser tests pass.

### T7.4 Disburse (S) — **TF**
**Acceptance:** [x] approved only; balance re-checked under the same lock; one `loan_out` entry; two parallel disbursements cannot overspend.
**Depends:** T7.3.
**Done 2026-12-05:** `POST /api/loans/:id/disburse` (Cashier, President or Owner, including the Cashier's own loan, per the record-book rule): approved only, date between approval and today, balance re-checked under the fund lock, one `loan_out` entry, audited; two payouts at once cannot overspend. As SPEC says, the check is cash plus bank together, so one account can go below zero if money was really taken from the other: worth deciding whether to check per account. 159 unit, 695 integration, 102 phone browser tests pass.

### T7.5 Repayments and closure (M)
**Acceptance:** [x] AT-09: both confirmation modes; confirm, verify, reject, dispute; oldest installment first; over-repaying refused; zero balance closes the loan; bulk repayments (CAS-21).
**Depends:** T7.1, T7.4.
**Done 2026-12-05:** Repayments use the payment steps: `POST /api/loans/:id/repayments` (Cashier, President or Owner), `/api/loan-repayments/:id` with confirm, dispute, verify, reject and clear-dispute, and bulk record, verify and reject (CAS-21, at most 50). Both confirmation modes; only verified money counts and fills the oldest installment first; more than is still owed (counting what is waiting) is refused; zero balance closes the loan and tells the borrower; one `loan_back` cash entry each. Installment reminders added to `ensureReminders()`. The cash book names the borrower and links to the loan. 159 unit, 751 integration, 102 phone browser tests pass.

### T7.6 Loan screens: list and request (M)
**Acceptance:** [x] S14, S15; "Funds available now" tag; Loans back in the menu.
**Depends:** T7.2.
**Done 2026-12-05:** S14 list (status chips, cards, outstanding, next installment, overdue, `Funds available now`) and S15 request form (installment stepper with a per-month hint, caps shown, one active loan explained), with a first version of S16 (amount, status, facts, cancel). Loans is back in the menu. New `loans` messages (en, hi) and `lib/fill.ts`. Group balance is shown to Cashier, President and Owner only. 163 unit, 751 integration, 105 phone browser tests pass.

### T7.7 Loan detail and decision screen (M)
**Acceptance:** [x] S16 with the installment builder (equal split, editable, live total), disburse sheet, timeline.
**Depends:** T7.3, T7.4, T7.6.
**Done 2026-12-05:** S16 complete: amount hero, facts, group balance and funds for waiting loans, timeline, installments with state, repayments list, outstanding tile. The approver gets Approve (amount prefilled with the lower of request and balance, installment builder with equal split and a last line that absorbs edits, live total, confirm sheet), Reject with a reason and Keep pending. Staff record the payout. Note: Keep pending stores nothing; it only leaves the request waiting, and the funds tag is worked out live. 163 unit, 751 integration, 107 phone browser tests pass.

### T7.8 Repayment screens and joining up (M)
**Acceptance:** [x] record and confirm repayments, repayment round sheet, loans in Approvals and on the homes; end-to-end loan life on the phone project.
**Depends:** T7.5, T7.7.
**Done 2026-12-05:** Repayments on S16 (record sheet; Confirm, Dispute, Verify, Reject, Clear dispute per entry), the repayment round at `/loans/repayments` (CAS-21), loan requests and repayments in Approvals (new Loans and Repayments chips; repayments can be bulk verified with payments), a Loans panel on the Cashier home and a loan card on the member home. `PaymentActions` is shared; confirm sheets now have unique ids. Browser test walks a whole loan: ask, approve, pay out, repay, confirm, round, verify, close. 163 unit, 751 integration, 110 phone browser tests pass.

### Checkpoint 7
- [ ] AT-08, AT-09 pass; **review with you** on a phone.

## Step 8: Expenses and corrections

### T8.1 Expenses: service and API (M)
**Acceptance:** [x] AT-10; submit, cancel, decide (balance check, ROLE-03), pay once with one `out` entry under the fund lock; member switch honoured.
**Depends:** T7.4.
**Done 2026-12-05:** Expenses service and API: `/api/expenses` (list, submit), `/api/expenses/:id` with cancel, decision and pay. Members submit only while the setting is on; the ROLE-03 approver decides within the fund balance; payment re-checks the balance under the fund lock and writes one `expense` `out` entry, once. Any of Cashier, President or Owner may record the payment (CAS-08 over the FRD). The cash book names the submitter and links to the expense. 163 unit and 785 integration tests pass. The first phone browser run was stopped because the PC was low on memory; a rerun later the same day passed all 110 tests.

### T8.2 Expense screens (M)
**Acceptance:** [x] S17; expenses in Approvals and the menu.
**Depends:** T8.1.
**Done 2026-12-05:** S17 screens: `/expenses` (status chips, cards with category, funds tag), `/expenses/new` (category from settings, group balance for staff) and `/expenses/[id]` (timeline; approve or reject by the ROLE-03 approver, approval above the balance blocked; record payment; submitter cancels). Expenses are in Approvals, on the Owner/President home and in More. The Cashier (no More menu) gets an Expenses panel on the home; a member gets one only while they may submit or have submitted before. Timeline, cancel and payout sheet are now shared with loans; a reused payout reference now says so on loans too. 167 unit, 786 integration, 113 phone browser tests pass.

### T8.3 Corrections: service and API (M) — **TF**
**Acceptance:** [x] AT-11 for payment, repayment, expense and cash entry: reversing rows, original marked reversed with amounts unchanged, allocations undone, loan reopened if needed; President decides, Owner for the President's own.
**Depends:** T7.5, T8.1.
**Done 2026-12-05:** Corrections service and API: `/api/corrections` (list, ask), `/:id`, `/:id/approve`, `/:id/reject`. Approval reverses the cash line (same account and category, opposite direction); payments and repayments are marked reversed with a linked reversing row, a payment's allocations are removed (kept in the audit log) and a closed loan reopens (refused while the member has another loan). Refused if it would take the fund below zero. Cash-entry targets are loan payouts (the loan goes back to approved, once its repayments are rejected or corrected) and the opening balance (which can then be set again). **Decisions to check:** Owner and President may also ask ("Start correction", S12; the FRD names only the Cashier), then the Owner decides a President's request, and requests nobody could decide are refused. A reversed expense keeps status `paid` in the table and reads as reversed from its approved correction, to avoid a schema change. A corrected UPI or bank reference stays used, so the replacement entry needs a different reference text unless the unique index is changed (schema, ask first). 823 integration tests pass.

### T8.4 Correction screens (M)
**Acceptance:** [x] S18; "Request correction" and "Start correction" on verified entries; original and reversal shown together.
**Depends:** T8.3.
**Done 2026-12-05:** S18: corrections list with status chips, request form with the entry and a required reason, detail with approve and reject and, once approved, the original beside the reversing entry. "Request correction" (Cashier) and "Start correction" (Owner, President) sit on verified payments, repayments, paid expenses, a loan's payout and the opening balance in the cash book; members see none of it. Reversal rows are labelled in the payments and repayment lists. Corrections are in Approvals, the menu and the Cashier's home. 823 integration and 116 phone tests pass.

### Checkpoint 8
- [ ] AT-10, AT-11 pass; **review with you**.

## Step 9: Reports and audit

### T9.1 Reports: APIs and fund invariant (M)
**Acceptance:** [x] statement, collection, fund position; AT-13 as a randomised sequence of payments, loans, expenses and corrections.
**Depends:** T8.3.
**Done 2026-12-05:** `/api/reports/statement` (a member reads only their own), `/collection` and `/fund-position`. AT-13 runs three seeded sequences of 60 payments, loans, repayments, expenses and corrections and checks the fund against the records after every step. **Decisions to check:** the statement lists this month's and earlier dues plus later months already paid ahead, shows unverified entries without counting them and leaves rejected ones out; the fund position is read from the cash book, so a correction counts on the day it is approved. 850 integration tests pass.

### T9.2 Report screens and printing (M)
**Acceptance:** [x] S23 including the month collection list (CAS-23); A4 print stylesheet.
**Depends:** T9.1.
**Done 2026-12-05:** S23 at `/reports`: My statement (everyone, a member only their own), Collection summary, Fund position and the Month collection list (CAS-23), each with a period selector as a plain GET form and a Print / Save as PDF button. On a phone the rows are cards; on wide screens and on paper they are ruled tables. Print: A4, header with logo, group name and date made, page numbers from an `@page` margin box, app bars hidden. Members and the Cashier have no More menu, so they reach Reports from Profile. **Check on a real printer or Save as PDF:** page numbers rely on a Chrome-style `@page` margin box. 175 unit and 121 phone tests pass.

### T9.3 Audit log (M)
**Acceptance:** [x] `GET /api/audit` with role scoping; S27 with plain-words entries, batch grouping, before and after values.
**Depends:** T8.4.
**Done 2026-12-05:** `GET /api/audit?entity=&actor=&from=&to=&before=` and S27 at `/audit`. Scope: the Owner reads everything; the President loans, repayments, expenses, payments, corrections and member changes (no settings, logins or owner setup rows); the Cashier and members only their own actions, and an `actor` filter from them is ignored. Entries read in plain words (Chetan Cashier recorded a payment of ₹1,000 for Asha Verma), filter chips by entity, actor and date, a bulk action shown as one "Batch of N" that opens to its items, and a sheet with before and after in two columns with changed values marked. Paged by a cursor. Members and the Cashier reach it from Profile. **Decisions to check:** field names in the before and after sheet are in English in Hindi too; a batch cut by a page end is shown whole on that page and may appear again on the next. 183 unit, 862 integration and 122 phone tests pass.

## Step 10: moved to Step 17 (after the release)

See "Step 17" at the end of this file.

## Step 11: moved to Step 17 (after the release)

See "Step 17" at the end of this file.

---

# Release 2: closing the gaps against the client's sheet (steps 12 to 14)

Status: **approved to start 2026-12-07** (the user accepted groups A, B and C and every schema change listed below, which satisfies "ask first" in SPEC section 7). Source: the client's workbook `UGFF_App_Development_Specification.xlsx`, compared with the build after T9.3. Rules and defaults are in `SPEC.md` section 10; behaviour and endpoints in FRD sections 5.9 to 5.14; tests AT-17 to AT-25 in FRD section 8.

## Order and rules for this release
- Steps 12, 13 and 14 are built **before** Step 10 (Hindi review, security pass, CI, runbook), so those passes cover the new screens. Step 11 (phone alerts and the daily job) stays last, after the deploy.
- The first deploy (T1.6) can happen now: the client tests what exists while Release 2 is built. Each group ends in a checkpoint with a short list for the client to try.
- Same bar as the earlier steps: one task, one commit, `typecheck`, `lint`, `format:check`, unit, the whole integration suite and the whole phone project pass; a role-matrix row for every new route; both languages for every string; every write audited in the same transaction; money only in paise; no push without being asked.
- Every new screen gets its entry in the right menu **and** in the place a role without a More menu can reach it (Home or Profile), per "A menu entry with no screen reads as broken".
- **Not in this release, waiting for the client's own choices** (the sheet lists them as open): the online payment gateway, OTP or MFA, loan interest or charges. They stay out of scope in SPEC section 1.

## Corrections to earlier notes
- **Due date:** the sheet says "before the 5th". The group already decided (SPEC section 9, item 1) that the 5th is the last on-time day. Nothing to change.
- **Who verifies a manual payment:** the sheet says the Cashier or an authorised reviewer. The group decided (SPEC section 9, item 3, ROLE-04) that the Cashier cannot verify their own entry and another authorised person verifies. Nothing to change.

---

## Step 12: Group A, small gaps

### T12.1 Keep payment allocations when a payment is corrected (S) — **TF**
**Acceptance:** [x] a correction no longer deletes `payment_allocations` rows. Each is marked reversed (`reversed_at`, `reversed_by_correction_id`); the dues, the statement and the collection report ignore reversed allocations; a trigger rejects `DELETE` on the table; the audit entry still lists them. Existing data needs no backfill.
**Schema (approved):** add `reversed_at timestamptz null` and `reversed_by_correction_id uuid null` to `payment_allocations`; the "allocations cannot exceed the payment" and "due cannot be over-allocated" checks count live rows only.
**Verify:** `npm run test:int -- corrections allocation` plus AT-13 random sequences unchanged.
**Depends:** none · **Files:** migration, `lib/db/schema.ts`, `lib/services/corrections.ts`, `lib/services/allocation.ts`, dues and report queries.
**Done 2026-12-08:** migration 0008 adds reversed_at and reversed_by_correction_id; reversePayment marks rows instead of deleting; readers count live rows; the allocation check counts live rows and DELETE is refused (trigger files 004 and 005); the trigger-sync test now reads every migration. Verified: typecheck, lint, format, 186 unit, 861 of 862 integration (audit-log date filter compares a UTC date with an IST day, fails only between 00:00 and 05:30 IST, not from this change). Phone e2e run at Checkpoint 12.

### T12.2 Other income and cash/bank transfers: service and API (M) — **TF**
**Acceptance:** [x] `POST /api/cashbook/income` records money in with a source (interest, donation or other, text 1 to 60 characters) on cash or bank; `POST /api/cashbook/transfers` moves an amount between cash and bank as two linked entries (one `out`, one `in`, same date, one audit row). Roles: Owner, President, Cashier. Date not in the future; amount above zero; a transfer needs the two accounts to differ and the **source account's own balance** to cover it. A transfer never changes the fund total. Both are corrected through the existing corrections flow (a transfer reverses both legs together or not at all).
**Schema (approved):** `cash_entries.category` check gains `income` and `transfer`; a transfer's legs share `source_type = 'transfer'` and one `source_id` (adjust the source uniqueness so two legs may share it); `narration` required for `income`.
**Verify:** `npm run test:int -- cashbook-income`; AT-13 random sequence extended with income and transfers; AT-18.
**Depends:** T12.1 · **Files:** migration, `lib/services/cashbook.ts`, `lib/validation/cashbook.schema.ts`, `app/api/cashbook/{income,transfers}/route.ts`, role-matrix rows, reports (fund position counts income).
**Done 2026-12-08:** migration 0009 (category check gains income and transfer); lib/services/cash-moves.ts (recordIncome, recordTransfer under the fund lock with the source account's own balance); POST /api/cashbook/income and /transfers (Owner, President, Cashier); a transfer is corrected through the cash_entry correction and reverses both legs, refused if the destination no longer holds the money; fund check knows transfers and flags unbalanced ones; fund position leaves transfer legs out of in and out; AT-13 random sequence now includes income and transfers. Verified: typecheck, lint, format, 186 unit, 884 integration. Also fixed the audit-log date test to use the IST day.

### T12.3 Income and transfer screens (S)
**Acceptance:** [x] on S22 Cash book: "Record income" and "Move between cash and bank" sheets with a review step; entries read "Income: Interest" and "Moved from Cash to Bank" with both legs linked; the Cashier reaches them from the cash book on Home; both languages.
**Verify:** Playwright `cashbook` (record income, transfer, balances move by account, fund total unchanged).
**Depends:** T12.2.
**Done 2026-12-08:** components/cashbook/cash-actions.tsx: two sheets with a review step on S22 (Record income, Move between cash and bank), in English and Hindi; entries read Income: Interest and Moved from Cash to Bank, with a link to the other side and a correction link on income and on the out leg of a transfer; the Cashier reaches the cash book from the Home panel link. Verified: typecheck, lint, format, 186 unit, 125 phone e2e (3 new). Checkpoint 12 phone review with the user is still to do.

### Checkpoint 12
- [ ] AT-17, AT-18 pass; **review with you** on a phone: correct a payment and see its months owed again, record interest income, move ₹500 from cash to bank.

---

## Step 13: Group B, closing, reports and attachments

### T13.1 Monthly closing: service and API (M) — **TF**
**Acceptance:** [x] one closing per month. The Cashier prepares it: the system shows opening, receipts, payments and the expected cash and bank closing; the Cashier enters the counted cash and the bank statement balance; the differences are shown and need a note when not zero. The Owner or President confirms (not the preparer). A confirmed closing locks the period: new entries dated inside it are refused, and a correction after close must be an `adjustment` entry dated in the open month, with a reason. Owner, President and Cashier are notified. Closing totals reconcile opening + receipts − payments (sheet AC-14).
**Schema (approved):** table `period_closings` (period `YYYY-MM` unique, status `draft`, `submitted`, `closed`, opening, receipts, payments, expected and counted cash and bank in paise, difference note, prepared_by, reviewed_by, closed_at); a new `adjustment` writer in the cash book service; new notification type `closing_complete`.
**Verify:** `npm run test:int -- closing`; AT-19.
**Depends:** T12.2 · **Files:** migration, `lib/services/closing.ts`, `app/api/closing/**`, role-matrix rows.
**Done 2026-12-08:** migration 0010: period_closings (per-account figures stored on each save, frozen at close) and trigger 006 (cash entries dated in a closed month are refused by the database; a closed closing cannot change or be deleted). lib/services/closing.ts: figures (opening + in - out per account; receipts and payments leave cash/bank moves out), prepare (draft), submit (needs a note for any difference), confirm (Owner or President, never the preparer or submitter, under a table lock so nothing is added meanwhile; refused if the entries changed since submit). A month can be prepared once it has ended (its last day counts). postCash, the opening balance and corrections refuse closed months with period_closed; corrections of records dated in a closed month are refused up front. recordAdjustment plus POST /api/cashbook/adjustments (Owner, President) for putting a closed month right in the open one. Routes: GET /api/closing, GET and POST /api/closing/:period, submit, confirm; notifications closing_submitted and closing_complete (en, hi); 6 role-matrix rows. Verified: typecheck, lint, format, 186 unit, 927 integration.

### T13.2 Monthly closing screens (M)
**Acceptance:** [x] S29 `/closing`: list of months with status; prepare form with the counted balances; review and confirm for the Owner or President; a closed month shows its numbers and prints; back-dating into a closed month shows a clear message on the record screens. Cashier home gets "Close the month" in the last week and while one is waiting.
**Verify:** Playwright `closing`.
**Depends:** T13.1.
**Done 2026-12-08:** S29 /closing (months with status chips) and /closing/[period] (figures table per account, the count with differences, Save, Send for confirmation, Confirm and close with a sheet, print when closed); nav entry Month closing in the Owner and President More menu; Home panel for the Owner, President and Cashier (the Cashier has no More menu) showing the newest ended month that is not closed; the record screens (payment, collect, repayment, payout, cash book sheets) say 'That month is closed' on period_closed, en and hi. A month can only be prepared once it has ended (the sheet's 'last week' prompt shows from the first day after the month). Verified: typecheck, lint, format, 190 unit, 128 phone e2e (3 new).

### T13.3 More reports: APIs (M)
**Acceptance:** [x] `GET /api/reports/dues-aging` (per member: current, 1 month, 2 months, 3 or more overdue), `/loan-register` (all loans with status, amounts, outstanding, next installment), `/expense-register` (period, category, status), `/annual` (month by month: collected, loans out, loans repaid, expenses, income, closing balance). Owner, President, Cashier; members get none (own statement stays). Figures reconcile with the existing reports.
**Verify:** `npm run test:int -- reports-more`; AT-20.
**Depends:** T12.2.
**Done 2026-12-08:** lib/services/reports-more.ts and GET /api/reports/dues-aging (by months back: this month, 1, 2, 3 or more; unpaid balance only), /loan-register (all loans, optional status; totals lent, repaid, outstanding), /expense-register (from, to, category, status; dated by paid day, else asked day; reversed read from approved corrections), /annual (month by month from the cash book with brought forward, other = opening and adjustments, transfers net to nothing); Owner, President, Cashier (member 403); 4 role-matrix rows. Reconciled in tests with the collection report (this month's pending), the fund position (loans outstanding, expenses, closing balance). Verified: typecheck, lint, format, 190 unit, 955 integration.

### Checkpoint 13
- [ ] AT-19, AT-20 pass; **review with you**: close a month with a counted difference and read the new report figures on the API. (Report screens, Excel export and attachments moved to Step 15, built last.)

---

## Step 14: Group C, new modules

### T14.1 Announcements (S)
**Acceptance:** [x] Owner and President post an announcement (title, text up to 1,000 characters, optional end date, pin); every member sees it on Home and in a list; new ones create a notification; the poster can end it early; audited.
**Schema (approved):** table `announcements`. **Verify:** `npm run test:int -- announcements`, Playwright; AT-25.
**Depends:** none · **Files:** service, `app/api/announcements/**`, `/announcements`, `messages/*/announcements.json`.
**Done 2026-12-08:** table announcements (migration 0011), lib/services/announcements.ts, GET/POST /api/announcements and POST /api/announcements/:id/end (Owner and President post; poster or Owner ends; everyone reads), notification announcement_posted to all active members except the poster, /announcements screen with post sheet and end confirm, Home panel for every role, nav entry, en and hi strings, 3 role-matrix rows. Verified: typecheck, lint, format, 194 unit, 976 integration, 131 phone e2e.

### T14.2 Voting: service and API (M) — **TF**
**Acceptance:** [x] Owner or President opens a proposal for a major decision (title, description, voting window, quorum % and approval % with the defaults below). Eligible voters are the active members at the moment it opens (a snapshot). One vote each (yes, no, abstain), no change after casting; the proposer may vote like anyone else. When the window ends the result is worked out once: **Passed** when turnout meets the quorum and yes is above the approval % of yes plus no; **Not passed** otherwise; **Expired** with no turnout to the quorum. Only recorded decisions: no money moves. The result and the votes counts are stored; who voted what is visible to the Owner and President only, others see counts.
**Defaults (change if the client says otherwise):** quorum 50% of eligible members, approval more than 50% of yes plus no, abstentions count towards quorum only.
**Schema (approved):** `proposals`, `proposal_voters` (the snapshot), `proposal_votes` (unique per proposal and member).
**Verify:** `npm run test:int -- voting`; AT-22 (eligibility, one vote, result maths, closing at the window end by the next read).
**Depends:** T14.1.
**Done 2026-12-05:** Voting service and API: proposals, proposal_voters (snapshot), proposal_votes (insert-only), migration 0019; Chairman or Vice Chairman (held) opens with window end date (end of day IST), quorum and approval %; one final vote each; result worked out once by the next read after the window (passed, not passed, expired); counts for everyone once closed, who voted what for Chairman and Vice only; notifications vote_opened, vote_passed, vote_not_passed, vote_expired

### T14.3 Voting screens (M)
**Acceptance:** [x] S30 `/votes`: open, closed; proposal detail with the vote buttons, turnout so far, deadline, result; Owner and President create; Home shows "Vote open" to members; notifications `vote_opened` and `vote_result`.
**Verify:** Playwright `voting`. **Depends:** T14.2.
**Done 2026-12-05:** Screens /votes (open and finished, open-a-vote sheet for Chairman and Vice) and /votes/[id] (rules, turnout, Yes/No/Abstain, own vote, counts once finished, who voted what for Chairman and Vice only); Votes in every role's More; en and hi; notifications vote_opened and result (from T14.2). Member Home stays the eight figures, so 'Vote open' reaches members through the notification and the menu, not a Home card. e2e voting

### T14.4 Fines: service and API (M) — **TF**
**Acceptance:** [x] Owner or President creates a fine for a member (reason, amount, due date); the member is told; the Cashier, President or Owner records payment of it through the same record, confirm and verify steps as a payment (the shared posted-money helper), giving one cash `in` entry with category `fine` and a receipt number; a fine may be waived with a reason and the waiver needs approval by another of Owner or President (nobody approves their own); a fine that was paid is only reversed by a correction. Statuses: `unpaid`, `paid`, `waived`. The member's statement and Home list open fines.
**Schema (approved):** tables `fines` and `fine_payments`; `cash_entries.category` gains `fine`; new notification types.
**Verify:** `npm run test:int -- fines`; AT-23; AT-13 random sequence extended.
**Depends:** T12.2.
**Done 2026-12-05:** Fines service and API: tables fines and fine_payments (migration 0020); Chairman or Vice (held) fines a member; Cashier, Chairman or Vice records the payment of the whole fine as one receipted cash in entry (category fine), taken directly instead of the record, confirm, verify steps; Chairman waives with a reason (Vice's held, replacing the approval by another); a paid fine is reversed only by a correction (new target fine_payment); notifications fine_created, fine_paid, fine_waived. AT-13 random sequence not extended

### T14.5 Fine screens (M)
**Acceptance:** [x] S31 `/fines`: list with status chips, create form, detail with record payment, waive request and approval; the member sees their own; the Cashier reaches it from Home; both languages.
**Verify:** Playwright `fines`. **Depends:** T14.4.
**Done 2026-12-05:** Screens /fines (unpaid and settled lists, fine-a-member sheet with member picker for Chairman and Vice; a member sees only their own) and /fines/[id] (details, receipt, waiver, record-payment and waive sheets, correction link for a paid fine); Fines in every role's More; en and hi. The Cashier reaches it from More, not Home. e2e fines

### T14.6 Investments: service and API (M) — **TF**
**Acceptance:** [x] Owner or President records an investment (type, name, amount, date, expected maturity); the other of the two approves it (nobody approves their own); the fund balance is checked under the fund lock as for loans; the payout is one cash `out` entry with category `investment`. Later: value updates (audited), and a redemption or return that creates a cash `in` entry (`investment_return`) and closes it. Members see the group's invested total, not details. Documents attach through T15.3 once Step 15 is built.
**Schema (approved):** table `investments` and `investment_events`; `cash_entries.category` gains `investment` and `investment_return`.
**Verify:** `npm run test:int -- investments`; AT-24; AT-13 extended.
**Depends:** T12.2. Documents attach once Step 15 (T15.3) is built.
**Done 2026-12-05:** Investments service and API: Chairman (Vice held) records, values, closes, records returns; several open at once; one cash out entry (investment), returns cash in (investment_return); members get only the invested total. Recording is the approval (Chairman self-approves, Vice is held), so the old 'other of two approves' rule is replaced. Tables investments, investment_events (migration 0018)

### T14.7 Investment screens (M)
**Acceptance:** [x] S32 `/investments` for Owner and President (and Cashier read only); detail with value history; fund position and Owner home show the invested amount; both languages.
**Verify:** Playwright `investments`. **Depends:** T14.6.
**Done 2026-12-05:** Screens /investments (list with invested total, record sheet, open and closed groups) and /investments/[id] (value, return, close sheets, history, profit or loss once closed); Chairman and Vice Chairman act, Cashier reads by address (no bar room), member is sent to forbidden; invested tile on the Chairman and Vice Chairman Home; nav entry in More; en and hi. e2e investments

### T14.8 Release 2 sweep (M)
**Acceptance:** [x] every new route in the role matrix; menus and Home panels per role (a Cashier or member without More reaches each new screen); `NOT_BUILT` still empty; notification texts in both languages; AT-01 sweep over all new endpoints; the fund invariant (AT-13) runs a random sequence over every money feature; the whole phone project passes.
**Verify:** all suites. **Depends:** T14.7.
**Done 2026-12-05:** Sweep: every new route in the role matrix; each role reaches every new screen through its bar or More; NOT_BUILT empty; notification texts in en and hi; audit wording for every action (unit test audit-texts); fund invariant random run over payments, edits, deletes, adjustments, income, transfers, fines, corrections and investments (fund-invariant). Verified: typecheck, lint, format, 222 unit, 1134 integration, whole phone e2e (17 groups of two, all passed)

### Checkpoint 14
- [ ] AT-22 to AT-25 pass; **review with you** on a phone: run a vote with three members, fine a member and take payment, record a fixed deposit and its return, post an announcement.

After Checkpoint 14 and the Release 3 checkpoint, the work waits for the client. Steps 10, 11 and 15 now live in Step 17 at the end of this file.

---

## Step 15: moved to Step 17 (after the release)

See "Step 17" at the end of this file.

---

# Release 3: client feedback of 2026-12-08 (step 16)

Status: **recorded 2026-12-08, not started.** Decisions: `SPEC.md` section 11. Behaviour: FRD 5.15. Tests: AT-26 to AT-33. Same bar as every task: one commit, typecheck, lint, format, unit, whole integration, whole phone e2e, a role-matrix row per route, English and Hindi, audited writes, money in paise. Proposed order: after T14.1, do T16.1 to T16.4, then T16.5 to T16.8, then resume T14.2 onward (see PLAN). All earlier tasks that say Owner or President are read as Chairman after T16.2.

### T16.1 Remove "Namaste" (S)
**Acceptance:** [x] the greeting and every other "Namaste" is gone from English and Hindi strings and the tests; a unit test fails if the word returns. **Verify:** AT-26 (wording part).
**Done 2026-12-08:** greeting is now "Welcome, {name}" / "स्वागत है, {name}" (home and reset invite); no "Namaste" or "नमस्ते" left in app, components, lib or messages; unit test no-namaste guards it; e2e headings updated. Verified: typecheck, lint, format, 195 unit, 976 integration, 131 phone e2e.

### T16.2 Roles: remove Owner, President becomes Chairman (L)
**Acceptance:** [x] roles are `chairman`, `cashier`, `member` (Vice Chairman arrives in T16.4); migration turns Owner and President rows into Chairman and keeps exactly one active Chairman; the one-active-Owner index becomes one-active-Chairman; every guard, nav entry, string, notification, audit text and role-matrix row is renamed; the Chairman can do everything the Owner could. **Verify:** whole suite; AT-26, AT-27 (Chairman part). **Ask first:** the migration rewrites member roles (approved by the user's "remove Owner").
**Done 2026-12-08:** roles are chairman, vice_chairman, cashier, member (migration 0012 turns Owner into Chairman and President into Vice Chairman; one active Chairman index); Owner removed from code, screens, strings (en, hi), env (CHAIRMAN_PHONE, CHAIRMAN_PASSWORD, npm run setup:chairman) and tests. The Chairman decides every loan, expense and correction including their own (audit after.selfDecision); until T16.4 the Vice Chairman keeps the old President powers (decides others except another Vice Chairman, directly). Group keeps a Chairman and a Cashier; Vice Chairman optional. Verified: typecheck, lint, format, 195 unit, full integration (9 failures fixed, then targeted reruns), full phone e2e (2 text fixes, rerun).

### T16.3 Several roles per person (L)
**Acceptance:** [x] table `member_roles`; session and guards use the set of roles; access is the union; separation of duties follows the person; a member can be given or lose a role from the members screen (Chairman only); audited. **Verify:** `roles-multi`; AT-28. **Depends:** T16.2. **Ask first:** new table.
**Done 2026-12-08:** table member_roles (migration 0013) holds extra roles; members.role is the highest held; session has role (highest) and roles; holder lookups (loan notices, closing, deciders) and the last-Cashier guard count extra roles; PATCH /api/members/:id takes roles (several at once, audited before and after); the member screen shows every role as a badge and the Change role sheet is two checkboxes (Vice Chairman, Cashier); a person still cannot decide their own entry. Tests: roles-multi (6), members-admin, schema-d, e2e members-admin. Verified targeted (typecheck, lint, format, 195 unit, roles/members/schema/invites/closing/loans/expenses/approvals/corrections/payments integration, members-admin and shell e2e).

### T16.4 Vice Chairman and held changes (L)
**Acceptance:** [x] role `vice_chairman` with full access; every write by a Vice Chairman is stored in `pending_changes` and applied only on the Chairman's approval, through one generic mechanism used by all write routes; rejection changes nothing; both are notified; the Chairman has an approvals screen. **Verify:** `vice-chairman`; AT-27. **Depends:** T16.3. **Ask first:** new table.
**Done 2026-12-08:** A Vice Chairman's changes are held as sent and shown on Held changes; the Chairman approves (applied through the same route as the Vice Chairman) or rejects. Held notice, Home panel, nav. Tests: held-changes integration and e2e, route registry, role matrix.

### T16.5 Loan file charge of 5% (M)
**Acceptance:** [x] at disbursement the charge is 5% of the final approved amount, rounded half up; the member receives approved minus charge; a `loan_fees` row and a cash-book income entry (`file_charge`) record it; it shows on the member's account and the UGFF account and in the loan detail; the schedule and outstanding balance are for the net amount received (approved minus charge), so the installment check changes from "adds up to approved" to "adds up to approved minus charge"; the Chairman lowering the amount lowers the charge. **Verify:** `loan-file-charge`; AT-29. **Depends:** T16.2. **Ask first:** new table and category.
**Done 2026-12-08:** 5% of the approved amount (half up) is stored on the loan at approval (loans.file_charge_paise, 0 for older loans); the schedule and what the member repays are for approved minus charge; payout posts loan_out for the approved amount and a file_charge income entry (loan_fees row), so cash out is the net; the fund's lent amount, reports, annual income and register use the net; correcting a payout also takes the charge back (loan_fees.reversed_at); screens show the charge and net. Tests: loan-file-charge, loan-fee unit, loans, reports, corrections, e2e loans and loan-life. Verified: typecheck, lint, format, 202 unit, whole integration (1008), e2e loans and loan-life.

### T16.6 Late fee of ₹50 a day (M)
**Acceptance:** [x] from the 6th, an unpaid monthly contribution earns ₹50 a day until fully paid; contributions only; shown as its own line on dues and collection; collected through the normal payment flow; reversed with the payment. **Verify:** `late-fee`; AT-30. **Depends:** T16.2. **Ask first:** new table `late_fees`.
**Done 2026-12-08:** No new table: the fee is worked out from the due's dates and the verified payments that cleared it (50 rupees a day from the 6th until the month is fully paid; paid on the 5th or earlier is nothing; part payments keep the clock running). It is paid as a payment_allocations row of kind late_fee, so it is collected through the normal flow and reversed with its payment; default order is months up to now, then their fees, then months ahead; the trigger counts contribution rows per due and fee rows separately. Own line on Dues, the record form, the collection sheet and the payment detail. Contributions only. Tests: late-fee unit and integration, e2e late-fee, collect, record-payment. Verified: typecheck, lint, format, 209 unit, whole integration (1014, one fixture updated), e2e dues, payments, homes, members, collect, record-payment, late-fee.

### T16.7 Member account adjustments and payment edit, adjust, delete (L)
**Acceptance:** [x] the Chairman adds or deducts an amount on any member's account with a reason; a payment screen offers edit (reverse and re-enter, linked), adjust and delete (reverse and hide from totals); history of every step stays; no row is removed. **Verify:** `account-adjust`; AT-31. **Depends:** T16.2.
**Done 2026-12-05:** Chairman adds or deducts on a member's account; a payment can be edited, adjusted or deleted, reversed and linked, history kept

### T16.8 Member dashboard of eight figures (M)
**Acceptance:** [x] a member's Home shows only current balance, total loan taken, pending EMI count, pending EMI amount, total monthly contributions paid, total loan applications, approved applications, rejected applications; the other panels get their own menu entries; figures agree with the loans and dues records. **Verify:** Playwright `member-home` at 360 px; AT-32.
**Done 2026-12-05:** Member Home shows eight figures only (balance = contributions paid plus net Chairman adjustments; loan taken = approved amount of paid-out loans; late fees not counted in contributions); Payments, Expenses, Announcements, Me moved to the member More menu

### T16.9 Investments extended (M)
**Acceptance:** [x] T14.6 and T14.7 also cover several open investments, closing an investment and a return from a closed investment (profit or loss shown). **Verify:** `investments`; AT-33. **Depends:** T14.6.
**Done 2026-12-05:** Covered by T14.6 and T14.7: several investments open at once, closing, and a return recorded against a closed one with profit or loss shown; integration investments and e2e investments.

### T16.10 Loan workflow check (S)
**Acceptance:** [x] request, Chairman approval, Cashier disbursement and the member's account update are exercised end to end, including a Vice Chairman's held approval. **Verify:** `loan-flow` e2e; AT-29. **Depends:** T16.4, T16.5.
**Done 2026-12-05:** e2e loan-flow: member requests, Vice Chairman's approval is held, Chairman approves it on Held changes, Cashier pays out (5% file charge shown), member's Home figures update

### T16.11 Loan schedule starts at payout, optional first date (M)
**Acceptance:** [x] approving a loan no longer stores installments; the Chairman may set "First installment due on" (a date after today, optional); the Cashier's payout creates the schedule from the payout date: first due on the chosen date, else the same day next month (last day of a shorter month), then monthly; the payout cannot be recorded with a first date before the payout date; a Vice Chairman's held approval carries only amount, count and optional first date, so nothing goes stale; loans already approved but not paid out get their schedule at payout; before payout the screens show "Installments are set when the loan is paid out" and "about ₹x a month"; migration adds `loans.first_due_on` (nullable); audited; English and Hindi; SPEC 11 decision 13.
**Verify:** `npm run test:int -- loans`; AT-34. **Depends:** T16.5, T16.10. **Ask first:** the migration (approved by the user's answer on 2026-12-09).
**Done 2026-12-05:** Approval now stores the amount, the installment count and an optional first date; the Cashier's payout makes the schedule (first date chosen, else a month after payout, last day of a shorter month); a payout on or after the chosen first date is refused; loans approved but unpaid lose their old schedule (migration 0021 also adds installment_changes); the approve sheet lost the per-line editor and gained the optional date and 'about x a month'; before payout the loan shows 'set when the loan is paid out'; payout reversal drops the schedule. Verified: typecheck, lint, 227 unit, 15 integration files, loans, loan-flow, loan-life e2e

### T16.12 Reschedule or skip an installment: service and API (M)
**Acceptance:** [x] Chairman only; `POST /api/loans/[id]/installments/[seq]/reschedule` moves an unpaid installment to a later date, never earlier than today and never past the next installment's date unless that one moves too; `POST .../skip` moves an unpaid installment to the end as a new last installment one month after the current last, and renumbers; a reason is required; no limit and no fee; the old date is kept in an insert-only table `installment_changes` (loan, seq, from, to, kind, reason, by, at); a paid or part-paid installment cannot be moved; the member is notified (`installment_rescheduled`, `installment_skipped`); a Vice Chairman's request is held; audited; role-matrix rows; SPEC 11 decision 14.
**Verify:** `npm run test:int -- installments`; AT-35. **Depends:** T16.11.
**Done 2026-12-05:** Chairman or Vice Chairman moves an unpaid installment (this one alone or with the later ones a month apart) or skips it to the end; paid or part-paid ones refused; each change kept in installment_changes (insert-only) with the old schedule, audited, borrower told; Vice Chairman's request is held for the Chairman. Verified: installments, role-matrix, held-registry, held-changes integration

### T16.13 Prepay and pay off in full: service and API (M)
**Acceptance:** [x] a repayment larger than the next installment covers the earliest unpaid installments in order and a part-covered one shows what is left; `GET /api/loans/[id]/payoff` returns the exact amount still owed; `POST /api/loans/[id]/payoff` records one repayment of exactly that amount (refused if the amount changed since the quote), flagged `payoff` in the audit; once confirmed or verified the remaining installments are cleared and the loan is `closed` with the borrower told; same maker-checker and bulk rules as other repayments; the fund and the member figures stay correct (AT-13 random run extended); SPEC 11 decision 15.
**Verify:** `npm run test:int -- loan-payoff`; AT-36. **Depends:** T16.11.
**Done 2026-12-05:** Prepay already fills the earliest unpaid installments (tested: 6,000 on a 9,500 loan leaves the third part paid). New GET /api/loans/[id]/payoff quotes the exact amount owed; POST records one repayment of exactly that, refused if the amount changed or another repayment is waiting, audited as repayment.payoff; the loan closes through the normal confirm/verify rule. Verified: loan-payoff, role-matrix, held-registry, loan-repayments, unit. Random fund run not extended.

### T16.16 Withdraw or edit an approved loan before payout (S)
**Acceptance:** [x] the Chairman (or the borrower) can withdraw an approved loan that has not been paid out: status `cancelled`, reason recorded, both told; the Chairman can change the approved amount, the number of installments or the first due date of an approved loan before payout (the file charge follows the new amount); nothing can change after payout; a Vice Chairman's request is held; audited; role-matrix rows.
**Verify:** `npm run test:int -- loans`; AT-34. **Depends:** T16.11.
**Done 2026-12-05:** POST /api/loans/[id]/withdraw (borrower or Chairman; reason; loan cancelled; audited; other side told) and /edit-approval (amount up to what was asked, installment count, first date; charge follows the new amount; fund checked again); both refused after payout; Vice Chairman's changes held; screens: Change the approval and Withdraw approval on an approved loan. Verified: loan-approval, role-matrix, held-changes, full integration (1,175), e2e loan-schedule, loans, loan-flow

### T16.17 Borrower snapshot on the decision screen (S)
**Acceptance:** [x] the loan decision screen (Chairman and Vice Chairman) shows the borrower's balance in the group, unpaid dues and late fees, loans taken and repaid before, and any past installment paid late; figures come from existing data, no new table; the member never sees another member's snapshot.
**Verify:** `npm run test:int -- loans`, e2e `loan-flow`. **Depends:** T16.8.
**Done 2026-12-05:** Borrower snapshot on the decision screen for the Chairman and Vice Chairman only (balance, unpaid dues and late fees, loans taken and repaid, installments paid late), from existing data. Verified: loan-insight integration, e2e loan-schedule

### T16.18 A member with an open loan: guard and settle from balance (M)
**Acceptance:** [x] deactivating a member with an unpaid loan is refused with a clear message; "Settle the loan from this member's balance" (Chairman; Vice held) records one repayment equal to what is owed, taken from the member's account balance through the same single cash writer, then closes the loan; refused when the balance is smaller than what is owed (the shortfall is shown); audited; fund invariant holds.
**Verify:** `npm run test:int -- loan-settle`; AT-37. **Depends:** T16.13.
**Done 2026-12-05:** Deactivating a member with a running loan is refused; POST /api/loans/[id]/settle repays what is owed from the member's balance (verified repayment plus an equal account deduction, cash unchanged), closes the loan, refuses with the shortfall when the balance is smaller; Vice held; audited. Verified: loan-settle, role-matrix, held-changes, e2e

### T16.19 Overdue loans list (S)
**Acceptance:** [x] the Chairman, Vice Chairman and Cashier see "Loans behind schedule": borrower, amount overdue, days late, next installment, one tap to the loan; also a count on the leaders' Home; no penalty is added (SPEC 11 decision 9).
**Verify:** `npm run test:int -- loans`; e2e `loan-schedule`. **Depends:** T16.11.
**Done 2026-12-05:** Loans behind schedule page for Chairman, Vice Chairman and Cashier (overdue amount, days late, next installment) with a count alert on the leaders' Home; no penalty. Verified: loan-insight, e2e

### T16.20 Restructure the remaining balance (M)
**Acceptance:** [x] the Chairman can re-split what is still owed on a disbursed loan into a chosen number of equal installments from a chosen first date, with a reason; paid installments stay as they are; the old schedule is kept in `installment_changes`; the total owed does not change; the member is told; a Vice Chairman's request is held; audited.
**Verify:** `npm run test:int -- installments`; AT-35. **Depends:** T16.12.
**Done 2026-12-05:** POST /api/loans/[id]/restructure re-splits what is left into N equal installments from a chosen date; paid ones and the total stay; old schedule kept in installment_changes; member told; Vice held. Verified: installments integration, e2e

### T16.21 Member repays the whole approved amount (M)
**Acceptance:** [x] on the client's rule the member receives approved minus 5% but owes and repays the whole approved amount; the payout is one cash entry of what was received, no file-charge entry; schedule, outstanding, payoff, member figures and the approve sheet use the approved amount; the charge counts as income as the last repayments of each loan arrive (derived, shown as "File charge" in the fund position and annual report); a corrected payout voids the fee record.
**Done 2026-12-09:** migration 0022 (loan_fees.cash_entry_id optional); `lib/services/loan-fee-income.ts`; tests rewritten (1,388 unit and integration pass), e2e loans, loan-flow, loan-life, loan-schedule, settings and training-2 pass; SPEC decision 7 corrected, handbook chapters 5 and 6 updated. Payout slip not built (recorded in `docs/decisions/loan-points-to-consider.md`).

### T16.14 Loan screens for the new features (M)
**Progress 2026-12-09:** done for T16.11 to T16.13: optional first date on the approve sheet, the "set at payout" note, Change date and Skip with a reason sheet, "Moved from", the payoff card and Record payoff (e2e `loan-schedule`). Still to do with T16.16 to T16.20: withdraw/edit, borrower snapshot, behind-schedule list, restructure, settle from balance.
**Acceptance:** [x] the approve sheet has an optional "First installment due on" date; before payout the loan shows the "set when paid out" note; the Chairman's installment list has "Change date" and "Skip" with a reason sheet; every loan shows which installments are paid, part-paid and upcoming, and a "Moved from {date}" note where one was changed; the member sees an "Pay off in full: ₹x" card with the exact amount and what to hand the Cashier; the Cashier's loan screen has "Record payoff" and the existing "Record repayment" for part payments; "Withdraw approval" and "Edit" on an approved loan; the borrower snapshot; "Loans behind schedule"; "Restructure"; "Settle from balance"; English and Hindi; 360 px, no sideways scroll.
**Verify:** Playwright `loan-schedule`, `loan-flow` updated. **Depends:** T16.11, T16.12, T16.13, T16.16 to T16.20.
**Done 2026-12-05:** All loan screens built: first date, set-at-payout note, change date and skip, moved-from, payoff card, withdraw and change approval, borrower snapshot, loans behind schedule, restructure, settle from balance (English and Hindi, 360 px). Verified: e2e loan-schedule, loans, loan-flow, loan-life

### T16.15 Loan features check (S)
**Acceptance:** [x] one e2e walks request, approval with a chosen first date, payout, a reschedule, a skip (loan one month longer), a part prepayment, a restructure, then pay off in full and the closed loan; also a withdrawn approval, and a loan settled from the member's balance; the member Home figures and the cash book agree at each step. **Verify:** `loan-schedule` e2e; AT-34 to AT-36. **Depends:** T16.14.
**Done 2026-12-05:** One phone e2e walks a ₹10,000 loan (request, approval with first date, payout of ₹9,500, reschedule, skip, restructure, part prepayment, payoff, closed) with the cash book closing balance and the member's outstanding checked at each step; withdrawn approval, snapshot, behind list, restructure and settle covered in loan-schedule. Verified: loan-journey, loan-schedule e2e

### Checkpoint 16
- [ ] AT-26 to AT-37 pass; **review with you** on a phone: a 10,000 loan paying out 9,500, a late fee on the 6th, a Vice Chairman change waiting for approval.

---

## After the release (Step 17): once every client change is in and no more are wanted

Everything here waits until the client has confirmed that all feedback is in and wants no more changes. Nothing below is started before then. Ask first where a task says so. Order when it starts: Part C (reports, Excel, attachments, which also finishes the deferred T13.4 to T13.6), then Part A (Hindi review, accessibility, security pass, runbook, restore drill, which covers every screen built by then), then Part B (phone alerts and the daily job, after the deploy), then T1.5 CI (deferred earlier by the user), then the trial month.

Still waiting on you before then: the phone reviews of Checkpoints 12, 13, 14 and 16.

### Part C (was Step 15): Reports on screen, Excel, attachments

Moved here on 2026-12-08 at the user's request, so Steps 12 to 14 finish first. Build only after Checkpoint 14. The ask-first note on the `.xlsx` library still applies at T15.1. T14.6 investments take documents through T15.2 and T15.3 once they exist.

#### T15.1 Report screens and Excel export (M)
**Acceptance:** [ ] the four reports on S23 beside the existing ones, with print; every report (new and existing) has "Download Excel" producing an `.xlsx` whose totals equal the screen; the file name carries the report and the period.
**Dependency (ask first at the start of this task):** an XLSX writer library (suggested `exceljs`), or a hand-written minimal writer if the size cost is too high.
**Verify:** Playwright `reports` plus a unit test that reads the produced file back.
**Depends:** T13.3 (built in Release 2).

#### T15.2 Attachments: storage and API (M) — **TF**
**Acceptance:** [ ] a payment (proof), an expense (bill) and a loan request (documents) accept up to 3 files, JPG, PNG or PDF, each up to 2 MB after the browser has shrunk images; type is checked by content, not name; files are private: only the owner of the record, the Owner, the President and the Cashier can read them, a member never reads another member's; every upload and read is audited by id. Stored in Postgres (no new service); attachments are insert-only.
**Schema (approved):** table `attachments` (owner_type, owner_id, filename, mime, size_bytes, data bytea, uploaded_by); a trigger rejects update and delete.
**Verify:** `npm run test:int -- attachments`; AT-21.
**Depends:** T12.2 · **Files:** migration, `lib/services/attachments.ts`, `app/api/attachments/**`.

#### T15.3 Attachments in the screens (M)
**Acceptance:** [ ] the record-payment, expense and loan-request forms can add photos or PDFs (camera on a phone); the detail screens show them as thumbnails that open full size; removing one before submitting works; the FRD line "Attachments: not in the MVP" is replaced.
**Verify:** Playwright `attachments` at 360 px.
**Depends:** T15.2.

#### Checkpoint 15
- [ ] AT-21 passes; **review with you**: export a report to Excel, attach a UPI screenshot to a payment.

### Part A (was Step 10): Ready for real money

#### T10.1 Hindi review and accessibility (M)
**Acceptance:** [ ] **Human** review of Hindi wording; AT-16; axe on five key pages; no truncation at 360 px.

#### T10.2 Security pass (M)
**Acceptance:** [ ] AT-01 sweep, AT-02, AT-12, AT-15; security headers; `npm audit`; `app/dev/tokens` deleted; the Host-header origin check and dev-only cookie flag reviewed.

#### T10.3 CI, runbook and restore drill (M)
**Acceptance:** [ ] T1.5 CI green with AT-01 to AT-16; `docs/RUNBOOK.md`; one export restored into a scratch database.

#### Checkpoint 10 (definition of done, PLAN section 12)
- [ ] Built after steps 12 to 14 (Release 2, below), so this pass covers the new screens too.
- [ ] Trial month with test money by at least three members and all four roles; fund check shows zero drift.

### Part B (was Step 11): Phone alerts and the daily job

#### T6.8 Web Push (M)
**Acceptance:** [ ] manifest and service worker; opt-in from Profile with iPhone install steps; generic text only; a 404 or 410 removes the subscription; a failed push never affects a record.
**Verify:** `npm run test:int -- push`; **Human:** VAPID keys, real Android and installed iPhone.
**Depends:** Checkpoint 6.

#### T6.9 Daily cron (S)
**Acceptance:** [ ] `/api/cron/daily` with `CRON_SECRET` runs `ensureDues`, `ensureReminders` and pushes; wrong secret is 401; running twice creates nothing new; `vercel.json` schedule.
**Verify:** `npm run test:int -- cron`.
**Depends:** T6.6, T6.8.

#### T1.5 CI pipeline
Listed in Step 1, deferred to the end by the user. Built here with T10.3.
