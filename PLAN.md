# UGFF MVP — Implementation Plan

Source of truth: `UGFF - Functional Requirements Document (FRD) for MVP.md`, amended by `SPEC.md` (rules and group decisions win over the FRD where they differ). `USER_STORIES.md` has the flow for each role. This plan sequences the FRD into build work and applies the guidance from the full-stack-feature, Next.js, API-design, backend, frontend-taste, Playwright and PostgreSQL skills. Where a skill and the FRD disagree, the FRD wins and the decision is recorded in section 2.

---

## 1. Stack (fixed by the FRD)

| Layer | Choice |
| --- | --- |
| App | Next.js App Router, TypeScript, one project (UI + `app/api` Route Handlers) |
| DB | Neon Postgres (Free), Drizzle ORM + SQL migrations |
| Validation | Zod, shared by API and forms |
| Auth | Invite-only, **phone-only login** (email is optional contact info) + password (argon2id), server-side hashed sessions, httpOnly cookie |
| Hosting | Vercel Hobby |
| Notifications | In-app + Web Push (`web-push`, VAPID); daily Vercel cron for reminders |
| i18n | Module-wise JSON message files per language (`messages/<lang>/<module>.json`, see section 8a), language saved on member |
| Tests | Vitest (services, integration against a Neon branch / local Postgres), Playwright (E2E + 360 px checks) |

## 2. Skill-vs-FRD decisions

| Topic | Skill says | FRD says | Decision |
| --- | --- | --- | --- |
| Backend layering | routes → controllers → services → repositories, Express, Sentry, `unifiedConfig`, BaseController | Thin Route Handlers → services, Drizzle, Vercel logs | **Keep the principle, drop the machinery.** Route handler = `requireSession → requireRole → Zod → service`. Services take a `tx` and are the only code that touches Drizzle (they act as repositories). No Express, no Sentry (free-tier, private group). One `lib/config.ts` that parses env with Zod is the only reader of `process.env`. Errors go through one `handleError()` wrapper that logs with request id and returns the FRD error shape. |
| IDs | Prefer `BIGINT IDENTITY` | UUID `id` on every table | **UUID (FRD).** Use `uuid_generate_v7`-style ordering if available, else `gen_random_uuid()`. Receipt numbers are a separate per-year counter, not the id. |
| Enums | Use TEXT + CHECK for evolving values | Enums | **TEXT + CHECK** for statuses (loan/expense/payment statuses will evolve); native enum only for `role`, `direction`, `account`. Same DB-level enforcement. |
| Money | `NUMERIC` | Integer paise | **BIGINT paise (FRD)** with `CHECK (amount_paise > 0)`. Never floats. |
| Timestamps | `TIMESTAMPTZ`, no precision | UTC stored, IST shown | `TIMESTAMPTZ`; `DATE` for `paid_on`, `due_date`, `effective_from`; period as `CHAR`-free `TEXT CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$')`. |
| FK indexes | Postgres does not auto-index FKs | `ON DELETE RESTRICT` | Add an index on every FK column and on `(member_id, period)`, `(status)` partials for pending queues. |
| Contact identity | expression index on `LOWER(email)` | email required and unique | **Group decision:** phone mandatory and unique (normalised to E.164 `+91…` in Zod), email optional and unique when present: `UNIQUE (phone)`, `UNIQUE INDEX ON members (LOWER(email)) WHERE email IS NOT NULL`. Login is by phone only; email is never a login. |
| Design skill (taste) | Marketing-site rules (heroes, effects, photos) | Mobile-first finance app | **Use only the transferable parts:** one system of tokens, one button pair, one card style, one radius scale, real states (loading/empty/error), 44 px tap targets, 4.5:1 contrast, no decorative effects, no captions-under-visuals, equal content edges. No hero, shaders, moments, photographs or dealt layouts. Run `start.mjs css`-style palette choice manually: calm neutral ground, one accent, **never violet**. |
| API design | REST resource modelling, consistent errors, pagination | Verb-style action endpoints (`/confirm`, `/verify`) | Keep action sub-resources (they are state transitions with side effects; the FRD is explicit). Add what the FRD omits: pagination, idempotency, a stable error-code list (section 5). |
| Record book | FRD describes verify/disburse/pay as if money moved | Same | **SPEC 1A:** no money moves through the app. These actions *record* an in-person event. Recorder enters the real date (not in the future); `recorded_at` is separate and immutable. Any of Owner/President/Cashier may record a disbursement or expense payment, including for the Cashier's own loan; ROLE-03/04 stay as audit protection. |
| Due date | DUE-02: from the 5th overdue | Same | **Group decision:** on time through the 5th, overdue from the 6th (IST), computed not stored. |
| Loans | No limits (GAP-01) | Optional limits | **Group decision:** one active loan per member (`requested`/`approved`/`disbursed` counts as active); balance (cash + bank) checked at approval and again at disbursement; the President may approve a lower amount or leave it pending; the President has final authority on amount. |

## 3. Risks and gaps to settle before/while building

1. **Neon + transactions.** FRD requires every money write plus its audit row in one transaction. The `neon-http` Drizzle driver does **not** support interactive transactions. **Decided in T1.3: `node-postgres` (`pg`) with the pooled connection string**, one driver for local, test and production; proven by integration tests (commit, rollback, failure) and by `/api/health` running a transaction.
2. **Triggers vs allowed updates.** `payments` and `loan_repayments` must reject UPDATE/DELETE *except* status, verified_by, member_response, dispute_note. Implement as a `BEFORE UPDATE` trigger that raises if any other column changed (compare `OLD`/`NEW` per column), not column-level GRANTs. `cash_entries`, `audit_log`: `BEFORE UPDATE OR DELETE` raise unconditionally; also `BEFORE TRUNCATE` statement trigger.
3. **Single owner invariant.** Partial unique index `ON members (role) WHERE role = 'owner' AND status = 'active'`.
4. **Allocation invariants** (sum = payment amount; due not over-allocated): deferred constraint trigger on `payment_allocations`, checked at commit; service also checks, DB is the backstop.
5. **Receipt numbers** `UGFF-YYYY-NNNN`: a `receipt_counters(year, last)` row updated with `UPDATE … RETURNING` inside the verify transaction (gaps from rollbacks are impossible this way; unique index on `receipt_no`). Loan repayments share the same counter.
6. **Concurrency** (AT-07): verify = `UPDATE … WHERE id=$1 AND status='pending_verification' RETURNING`; zero rows → 409. Cash entry insert happens only in the winning transaction. Add a unique index on `cash_entries (source_type, source_id) WHERE reverses_entry_id IS NULL` as a second guard.
7. **Reversal semantics** ("negative effect"): `amount_paise > 0` and `direction` are fixed, so a reversal is an entry with the **opposite direction** and `reverses_entry_id` set. Define this explicitly in the corrections service; same for repayments/payments (`reverses_*_id`).
8. **Fund balance definition** used by loan/expense approval and `/api/fund`: opening + Σin − Σout over `cash_entries`. One SQL function/service method, reused everywhere (AT-13).
9. **`corrections` table has no name in the FRD table** — name it `corrections` (17 tables total with `push_subscriptions`).
10. **Group decisions now fixed** (SPEC section 9): due date 5th/6th, loan rules, cashier-verify kept, phone mandatory. Build `due_day` and any optional loan caps as settings; the one-active-loan rule is a database constraint plus a service check.
11. **One daily cron + on-demand fallback.** Vercel Hobby allows cron once a day, any time within the scheduled hour, UTC, best effort, no retries (Vercel cron docs). `vercel.json` schedules `GET /api/cron/daily` at `0 3 * * *` (about 08:30–09:29 IST). The route checks `Authorization: Bearer ${CRON_SECRET}` (401 otherwise), then runs `ensureDues`, `ensureReminders` and reminder pushes. All of it stays idempotent via unique keys (`dues (member_id, period)`; notification dedupe key; `INSERT … ON CONFLICT DO NOTHING`), and the same functions still run on page reads, so a missed or doubled run is harmless. Cron runs only on the production deployment, does not follow redirects, and `CRON_SECRET` needs a redeploy to change.
12. **Vercel/Neon cold start.** First request after idle is slow; make `loading.tsx` states solid and keep queries per page to ≤ 3.
13. **Password hashing on Vercel.** argon2 native bindings can be awkward on serverless; if the build fails, use `bcryptjs` (cost 12) — FRD allows either.
14. **Backups.** `scripts/export.ts` is the only backup; add it in step 2, not step 10, and run it before the trial month.
15. **One active loan** enforced by a partial unique index `ON loans (member_id) WHERE status IN ('requested','approved','disbursed')`, with the service returning `loan_active_exists` first for a friendly message. Race: two simultaneous requests, the index wins.
16. **Balance re-check at disbursement** runs in the same transaction as the cash entry insert, after taking a transaction-level advisory lock (`pg_advisory_xact_lock` on one fixed key) so two disbursements or expense payments cannot both spend the same balance.
17. **Bulk actions** (SPEC 1A): one `batch_id UUID` column (no new table, keeps 16 tables) on `payments`, `loan_repayments`, `members` (import) and `notifications` (reminders). Each item runs in its own savepoint inside one request transaction so one failure does not roll back the others; the response lists per-item results. Cap a batch at 50 items.
22. **Confirmation setting and ROLE-04.** `settings.require_member_confirmation` (boolean, default true). Evaluated at record time; `payments.verified_via` (`'member' | 'staff' | 'auto'`) records how it became verified. Bulk collection obeys the same switch. The self-verify block (ROLE-04) only matters when true. Tests: on and off paths, setting change does not touch existing rows, dispute on verified stays verified, double submit does not double-post.
23. **Receipt JPG.** Render an off-screen slip, wait for `document.fonts.ready` (Noto Sans/Serif and Devanagari), then `toJpeg` at 2× pixel ratio; iOS Safari needs a user gesture and may ignore the `download` attribute, so prefer `navigator.share({ files })` and fall back to opening the image for long-press save. Test on a real iPhone and Android.
18. **Phone normalisation**: store E.164; accept 10-digit Indian numbers and `+91` forms; reject duplicates after normalisation. Phone is the only login.
19. **Web Push (`web-push`, VAPID).** New table `push_subscriptions(member_id, endpoint UNIQUE, p256dh, auth, user_agent, created_at, last_success_at)`. Env: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (a `mailto:` or https URL, not personal data in the repo). Flow: member taps "Turn on phone alerts" (permission must be asked from a tap) → service worker subscribes → `POST /api/me/push` stores it. Sending: after the transaction commits (use Next.js `after()` or `waitUntil`, confirm availability on the pinned version), best effort with a short timeout; HTTP 404/410 deletes the subscription; payloads are generic and localised, never names or amounts; clicking opens the relevant screen.
20. **iPhone.** Web push works on iOS/iPadOS 16.4+ only for a web app added to the Home Screen. Ship `manifest.webmanifest` (`display: standalone`, icons from the logo), register `sw.js`, and show an "Install on iPhone" hint (Share → Add to Home Screen) before offering the alerts toggle on iOS. Test on a real iPhone; emulators do not prove it.
21. **Push is never the record.** In-app notification rows are created in the same transaction as the event; push is a best-effort nudge on top.

## 4. Repository layout

```
app/
  (auth)/login, invite/[token]
  (app)/layout.tsx            # session guard + role-aware bottom nav
  (app)/dashboard, members, dues, payments, loans, expenses,
        corrections, cashbook, reports, notifications, profile,
        settings, audit            # each with loading.tsx / error.tsx
  api/**/route.ts             # thin handlers
lib/
  config.ts                   # Zod-parsed env, single reader of process.env
  db/ schema.ts client.ts migrations/ triggers/*.sql
  auth/ session.ts password.ts guards.ts csrf.ts
  http/ handler.ts errors.ts   # withHandler(): request id, Origin check, error mapping
  services/ dues payments loans expenses corrections cashbook
            notifications audit members settings
  validation/ *.schema.ts
  i18n/ index.ts (loader, t(), namespace types) 
  money.ts dates.ts brand.ts   # brand.ts: name, colours, logo path (single place to change)
messages/
  en/ common.json auth.json members.json dues.json payments.json loans.json
      expenses.json corrections.json cashbook.json reports.json
      notifications.json settings.json audit.json errors.json
  hi/ (same file names, same keys)
components/ui/                 # one button pair, card, field, table, sheet, badge
public/brand/ugff-logo.jpeg    # the group's logo (derived icons generated from it)
tests/ unit/ integration/ e2e/
scripts/ setup-owner.ts export.ts seed.ts check-fund.ts
```

Conventions (from backend-dev-guidelines, adapted): no business logic in route files; services receive `tx` as their first argument and never open their own connection; every service write calls `audit.log(tx, …)`; Server Components fetch via services directly (no HTTP hop), Client Components only for forms/buttons and call `/api` — the FRD's "pages never touch the DB" is satisfied by pages calling **services**, but if you want it literal, pages fetch the API. **Decision: pages call services directly on the server** (faster, one less cold function); the API remains the contract for client-side mutations and for tests.

## 5. API contract conventions (api-design-principles)

- Envelope: `{ data }` / `{ error: { code, message, field?, requestId } }`.
- Status codes per FRD: 400, 401, 403, 404, 409, 422.
- Error codes (stable, machine-readable): `invalid_input`, `unauthenticated`, `forbidden`, `not_found`, `duplicate_payment`, `wrong_state`, `insufficient_funds`, `account_locked`, `limit_exceeded`, `self_approval`, `last_owner`, `loan_active_exists`, `phone_taken`, `email_taken`, `batch_too_large`.
- Field errors return `field` so forms show them next to the input (FRD UI rule 4).
- Lists: `?limit=` (default 50, max 200) and `?cursor=` (created_at,id keyset); FRD's 200-row target stays satisfied.
- Idempotency: state-transition endpoints are naturally idempotent via status guards; record endpoints accept an optional `Idempotency-Key` header stored on the row to survive double-taps on a flaky 4G connection.
- Bulk endpoints (`POST /api/payments/bulk`, `/payments/bulk-verify`, `/loan-repayments/bulk`, `/notifications/bulk-remind`, `/members/bulk`, `/members/bulk-contribution-rules`): body is a list of items plus `dryRun?: boolean` (the review step); response is `{ data: { batchId, results: [{ index, ok, id?, error? }], okCount, failCount } }` with HTTP 200 even when some items fail (422 only if the whole request is invalid). Same role checks as the single action; max 50 items.
- Generate an OpenAPI 3.1 file from the Zod schemas (`zod-to-openapi`) into `docs/openapi.json`; it is the artifact contract tests check against.
- Every handler: `withHandler(async ({req, params}) => { const s = await requireSession(); requireRole(s,[...]); const input = Schema.parse(...); return service(tx, s, input) })`.

## 6. Data layer (postgresql skill)

- Migrations are plain SQL generated by Drizzle plus hand-written `triggers/*.sql`, applied in one ordered folder.
- Checks: `amount_paise > 0`, status/role/method `CHECK IN (...)`, `paid_on <= CURRENT_DATE` enforced in the service (IST date), not the DB (time zone).
- Indexes (beyond PK/unique/FK): `payments (member_id, status)`, `payments (status) WHERE status='pending_verification'`, `dues (period)`, `cash_entries (account, entry_date, created_at)`, `notifications (member_id, read_at) WHERE read_at IS NULL`, `audit_log (entity_type, entity_id)`, `audit_log (actor_id, at DESC)`, `sessions (token_hash)`, `invites (token_hash)`.
- Unique `payments (method, reference) WHERE reference IS NOT NULL`; same for repayments and expenses.
- Unique `members (phone)`; unique `LOWER(email)` where not null; partial unique `loans (member_id)` for active statuses (risk 15); `batch_id` indexes on `payments` and `loan_repayments`.
- Every recorded entry stores `recorded_at timestamptz default now()` (immutable via the existing triggers) separate from the user-entered date.
- Run `EXPLAIN` on dues list, cashbook running balance (window function `SUM() OVER (PARTITION BY account ORDER BY …)`), and member statement before step 9 closes.
- No RLS (single app role, app-level checks) — note it in docs; revisit if the DB is ever exposed to anything but the app.

## 7. Build order

Matches FRD section 8. Each step has: **deliverable → tests that must pass → Playwright check**. Don't start step 7 before step 5's tests pass.

### Step 1 — Setup
- `create-next-app` (TS, App Router, ESLint), Tailwind (tokens defined once), Drizzle, Vitest, Playwright.
- `lib/config.ts`, `lib/db/client.ts` with a working transaction, `/api/health` that does `SELECT 1` inside a tx.
- GitHub private repo `ugff-management-system`, Vercel project, Neon project, env vars, first deploy. Add `lib/brand.ts` and `public/brand/ugff-logo.jpeg`.
- **Done when:** `/api/health` on the live URL reads the DB.

### Step 2 — Schema
- All 17 tables (the FRD's 16 plus `push_subscriptions`), checks, indexes, insert-only triggers, single-owner index, allocation constraint trigger, receipt counter.
- `scripts/seed.ts` (structure only: contribution rule ₹500 → ₹1,000 from Oct 2024), `scripts/export.ts`, `scripts/check-fund.ts`. Add `batch_id`, `recorded_at`, unique phone and the one-active-loan index.
- **Tests:** migrate empty DB; AT-12 (UPDATE/DELETE/TRUNCATE on `cash_entries`/`audit_log` fail); allowed-column update on `payments` works, disallowed fails; second active owner rejected.

### Step 3 — Auth
- `setup-owner.ts`, invites, `/invite/[token]`, login (phone only; lockout counted per phone), `setup-owner` reads `OWNER_PHONE`/`OWNER_PASSWORD`, sessions, `requireSession/requireRole/requireOwnRecord`, Origin check, audit helper, logout, password change, deactivate-kills-sessions.
- **Tests:** AT-15, AT-01 (auth part), AT-02. Constant-time compare on tokens; login failure returns the same message for unknown user and wrong password; hash tokens with SHA-256 before storing.
- **Playwright:** login, lockout after 5 tries, invite single-use, session cookie flags.

### Step 4 — Members and settings
- Members list/detail/new/edit (phone required, email optional), role + status rules (ROLE-06), contribution rules, opening balance (once), settings screen, profile, language switch (persisted).
- Bulk: add many members (OWN-21) and change contribution rules for many (OWN-22).
- **Tests:** AT-02, AT-03 (rules), cashier sees limited member detail.

### Step 5 — Dues and payments
- `ensureDues`, due status computation in `lib/dates.ts` (IST; on time through the 5th, overdue from the 6th), record → confirm/dispute/verify/reject, allocation (oldest first, explicit, advance ≤ 3 months), cash entry on verify; the **`require_member_confirmation` setting** (default true): when false, record inserts the payment already `verified` and runs the same posting code (receipt number, allocations, cash entry) in the same transaction, storing `verified_via = 'auto'`; when true, the existing pending → confirm/verify flow. Dispute is allowed on pending and verified payments (sets `member_response = 'disputed'` and the note; the allowed-update trigger already permits those columns). Receipt = payment detail card plus a client-side JPG download (`html-to-image`); no receipts route.
- Bulk: **collection sheet** (CAS-20; posts immediately when confirmation is OFF), bulk verify/reject (PRE-20/OWN-20), member confirm-all (MEM-60, only when ON), all via the shared bulk helper.
- **Tests:** AT-04, AT-05, AT-06, AT-07 (two parallel verifies via `Promise.all` against real DB), duplicate reference 409.
- **Playwright:** cashier records → member confirms → receipt JPG downloads (setting ON); cashier records → payment is verified at once (setting OFF); member disputes a verified payment; 360 px viewport.

### Step 6 — Dashboards and notifications
- Four role homes, summary endpoints (numbers only for members), notification list/badge, `ensureReminders`.
- Bulk in-app reminders to overdue members (CAS-22).
- Web Push: manifest, service worker, `push_subscriptions`, opt-in toggle in Profile, `lib/push` sender, generic localised payloads, dead-subscription pruning; daily cron route and `vercel.json`. **Tests:** opt-in stores a subscription; a 410 removes it; a push failure does not fail the request; cron rejects a missing/wrong secret; running the cron twice creates no duplicates. **Manual:** real Android and real iPhone (installed) device.
- **Tests:** AT-14 (member sees own rows only; `/api/fund` total only), reminder dedupe.

### Step 7 — Loans
- Request (refused if the member has an active loan), decision with installment builder (equal split default; must sum exactly; President may approve less than requested, or leave pending, and sees a "funds now available" badge), disburse (recorded by Owner, President or Cashier; balance re-checked), repayments through the same verify flow as payments (**extract the shared verify/confirm logic from step 5 into one `postedMoney` helper** rather than copy it), closure.
- **Tests:** AT-08, AT-09; one-active-loan (second request and race), balance re-check at disbursement, lower approved amount; self-approval 403; chain ROLE-03 (member/cashier→president, president→owner, owner→president).

### Step 8 — Expenses and corrections
- Expense request/decision/pay/cancel; corrections with reversing rows and allocation undo.
- **Tests:** AT-10, AT-11; reversal never edits original amounts; fund total recomputes.

### Step 9 — Cash book, reports, audit
- Cashbook with running balance, fund endpoint, statement/collection/fund-position reports (print stylesheet), printable month collection list (CAS-23), audit screen with role scoping, batch view in the audit log ("9 payments recorded in one go").
- **Tests:** AT-13 (fund invariant across a randomised sequence of operations — property-style test), AT-01 full sweep.

### Step 10 — Polish
- Hindi translations (every key present in every module file of both languages — the parity test in section 8a fails on a missing key), accessibility pass, error/empty/loading states on every list, export script run, trial month with test money.
- **Tests:** AT-16, Lighthouse/axe on 5 key pages, full Playwright suite on a Pixel-class 360 px profile and desktop.

### Step 12 — Release 2, group A: small gaps (decided 2026-12-07)
- Payment allocations are kept instead of deleted, other income and cash/bank transfers (cash book). Schema: allocation reversal columns, new cash categories.
- **Tests:** AT-17, AT-18; the AT-13 random sequence extended with income and transfers.

### Step 13 — Release 2, group B: closing and report APIs
- Monthly closing and reconciliation (`period_closings`, lock, adjustments), dues aging / loan register / expense register / annual report APIs.
- **Tests:** AT-19, AT-20 (API figures).

### Step 14 — Release 2, group C: new modules
- Announcements, voting (snapshot of eligible voters, quorum and approval %), fines (paid through the posted-money helper, waiver with a second approver), investments (approved by the other of Owner and President, fund-lock balance check).
- **Tests:** AT-22 to AT-25; the AT-13 random sequence covers every money feature.

### Step 15 — Deferred to last (decided 2026-12-08)
- Report screens and Excel export (new `.xlsx` dependency asked at the task), attachments stored in Postgres and their screens. Built after Step 14.
- **Tests:** AT-20 (Excel totals), AT-21.

**Order:** steps 12, 13 and 14 are built before Step 10, so the Hindi review, accessibility, security pass, CI and restore drill cover the new screens; Step 11 (phone alerts, daily job) stays last, after the deploy. The first deploy for client testing can happen now. Rules and defaults: `SPEC.md` section 10; tasks: `TASKS.md` steps 12 to 14.

## 8. UI/UX plan — mobile first (design-taste, adapted)

**Principle:** design the 360 px phone screen first (Android Chrome, iPhone Safari), then enlarge. Every screen is specified as a phone layout before any wider layout exists; wider layouts only add columns, never new features. CSS is written mobile-default with `min-width` breakpoints (`sm 480`, `md 768`, `lg 1024`); no `max-width` overrides to undo desktop styles.

### 8.1 Design tokens (defined once, CSS variables + Tailwind theme)
- Colour: **white and light grey** surfaces, dark ink, one accent (copper from the logo, about `#B87A56`, darkened where needed for 4.5:1; never violet), success / warn / danger / info. Tokens and the logo path live in `lib/brand.ts` and CSS variables only. Text contrast ≥ 4.5:1, status never conveyed by colour alone (icon + label). No dark mode in the MVP.
- Type: body 16 px minimum, scale 14 / 16 / 18 / 22 / 28; a font stack with a Devanagari-capable face (Noto Sans + Noto Sans Devanagari via `next/font`, subset) so Hindi never falls back to a mismatched font; line-height 1.5 for Hindi.
- Spacing 4-pt scale, one radius scale, one elevation level, 16 px page gutter, equal left/right edges.
- Tap targets ≥ 44 × 44 px; ≥ 8 px between adjacent targets; input font 16 px (prevents iOS zoom).
- Motion: ≤ 150 ms state transitions only; respect `prefers-reduced-motion`.

### 8.2 App shell
- Single column. Sticky top bar (screen title, notification bell with badge, back arrow on detail screens). Fixed bottom nav, max 5 items per role, safe-area padding (`env(safe-area-inset-bottom)`); content never hidden under it.
  - Member: Home, Dues, Loans, Alerts, Me
  - Cashier: Home, Collect (collection sheet and single record), Payments, Dues, Me
  - President / Owner: Home, Approvals, Members, Cashbook, More (More = Expenses, Corrections, Reports, Audit, Settings, Profile)
- Primary action per screen as a full-width button pinned above the bottom nav on forms and detail screens (e.g. Record payment, Confirm, Approve).
- From `md` up: bottom nav becomes a left rail; content max-width 960 px centred; tables replace card lists.

### 8.3 Component set (build once, reuse everywhere)
`Button` (primary / secondary / danger, one style system), `Field` (visible label, hint, error under field), `AmountInput` (₹ prefix, numeric keypad via `inputmode="decimal"`, Indian grouping, paise out), `PhoneInput`, `DatePicker` (native `<input type=date>` on mobile), `Select` (native), `StatusBadge`, `MoneyText`, `DataList` (stacked cards on phone, table from `md`), `Stat` tile, `BottomSheet` (confirm / filters), `ConfirmSheet` (always shows amount + member name — FRD rule 5), `Timeline` (loan status), `Stepper` (installment builder), `EmptyState`, `Skeleton`, `Toast`, `Banner` (warnings, e.g. member without a contribution rule).
- Filters live in a bottom sheet on phones, inline from `md`.
- Long lists: keyset "Load more" button (not infinite scroll) to keep it accessible and cheap on Neon.

### 8.4 Per-screen phone layouts (specified before desktop)
| Screen | Phone layout |
| --- | --- |
| Login / invite | Logo, two fields, one full-width button, language toggle top-right |
| Member home | Stat tile "This month: ₹1,000 due · status"; card list: last 3 payments; loan balance tile; group balance tile |
| Cashier home | "Record payment" sticky button; counts (awaiting verification, overdue); today's collections list |
| President / Owner home | Approval queue first (loans, expenses, corrections, verifications), then fund tiles, then alerts |
| Dues | Month switcher (prev/next arrows), summary tile, member cards with amount / paid / balance / badge |
| Collection sheet (Cashier) | Month header with total; checklist of active members (name, due, balance, tick); tap a row to edit amount/method/reference; Select all; sticky bar with count and total; Review → ConfirmSheet → per-item result list |
| Record payment | Single-column form: member picker (searchable sheet), amount, method (segmented), reference (shown only for UPI/bank), date, review → ConfirmSheet |
| Payment detail and receipt | Amount hero, status badge, receipt details, timeline, allocation list; pinned actions: Confirm (setting ON) / Dispute / Download receipt (JPG) for the member, Verify / Reject / Clear dispute / Start correction for O, P |
| Loan request / detail | Short form; detail has status timeline, installment list, repayments, outstanding tile; approver sees the installment stepper with equal-split default |
| Cashbook | Account tabs (Cash / Bank), date filter sheet, entries as cards with running balance |
| Reports | Pick report → on-screen view; "Print / Save PDF" uses a separate print stylesheet |
| Settings / Members admin | Grouped list rows that open sub-screens; no wide tables on phone |

### 8.5 States, errors, feedback
- Every list/detail has `loading.tsx` (skeletons shaped like the content), an empty state with one clear next step, and `error.tsx` showing the request id.
- Forms: server field errors appear under the field and scroll/focus to the first error; typed values are never lost; submit button shows pending and is disabled to stop double-taps (plus idempotency key).
- Success feedback: toast + updated list; destructive/money actions always go through `ConfirmSheet`.
- Cold-start tolerance: skeleton within 100 ms; no layout shift when data arrives (reserved heights).
- Offline/slow: if a mutation fails on network error, keep the form and show retry; no silent queueing in the MVP.

### 8.6 Accessibility and input details
- Visible labels on every field, `aria-live` regions for toasts and errors, focus moves to the sheet on open and returns on close, full keyboard operation, heading order, `lang` attribute follows the member language, `inputmode`/`autocomplete` set (`tel`, `email`, `current-password`, `new-password`, `one-time-code` not used).
- Numbers and dates only via `money.ts` / `dates.ts` (Indian grouping, DD-MM-YYYY IST); lint rule forbids `toFixed`/`toLocale*` elsewhere. Hindi numerals not used (Latin digits in both languages, for clarity with money).

### 8.7 Server vs client components (nextjs-best-practices)
Pages and layouts are Server Components. Only forms, sheets, language switch, notification badge and the month switcher are `'use client'`. Report print views are server-rendered. Bundle budget: ≤ 150 kB gzipped JS on the heaviest route; check with the bundle analyzer at step 10.

### 8.8 Mobile-first verification
Playwright projects: Pixel 5-class 360 × 740 (default), iPhone SE 375 × 667, then 768 and 1280. Every E2E spec runs on the phone project first. Per-screen checks: no horizontal scroll, bottom nav never covers content, all targets ≥ 44 px, text ≥ 16 px, Hindi strings don't truncate or overflow (Hindi runs ~20–30% longer than English), screenshots saved per role for review.

## 8a. i18n — module-wise message files

**Layout:** `messages/<lang>/<module>.json`, one file per product module, identical file names and keys in `en` and `hi`:

```
messages/en/common.json        # buttons, nav, statuses, units, generic empty/loading text
messages/en/auth.json  members.json  dues.json  payments.json  loans.json
messages/en/expenses.json  corrections.json  cashbook.json  reports.json
messages/en/notifications.json  settings.json  audit.json
messages/en/errors.json        # one entry per API error code (invalid_input, forbidden, duplicate_payment, insufficient_funds, ...)
messages/hi/…                  # same set
```

**Rules**
- Keys are nested and namespaced by screen/feature: `payments.record.title`, `payments.status.pending_verification`, `loans.decision.rejectNoteRequired`. Never reuse a module's string from another module; shared words go in `common.json`.
- ICU message format for plurals and values (`{count, plural, one {# payment} other {# payments}}`, `{amount}`), so no string concatenation in code. Money and dates are formatted by `money.ts` / `dates.ts` and passed in as ready strings.
- API errors return a stable `code`; the UI maps `errors.<code>` to text in the member's language. The API's `message` stays English for logs.
- Notifications store `type` + params (JSON), not translated text, so each member reads them in their own language at render time (adds a `params` JSONB column to `notifications`; `title`/`body` columns become optional fallbacks).
- Loading: `lib/i18n/index.ts` loads only the modules a route needs (a route declares its namespaces, e.g. `['common','payments','errors']`); layout loads `common`. Server Components read messages on the server; only the namespaces used by client components are passed down, keeping the client bundle small.
- Library: `next-intl` (App Router, ICU, per-namespace loading), with the locale read from the member's saved language (cookie mirrors it for the login page). No locale in the URL.
- Types: generate TS types from the `en` files so `t('payments.record.title')` is checked at compile time.
- **Parity test (Vitest):** for every module, `en` and `hi` have exactly the same key set and the same ICU placeholders; fails CI on a missing/extra key or mismatched `{placeholder}`. A second test fails if a key in code is not in `en`, and a script lists unused keys.
- Adding a module = add `<module>.json` in both languages + register the namespace; no central file to edit, so merges stay conflict-free.
- Hindi review: strings drafted in step 10 but keys exist from step 1 (Hindi value may equal English until translated; a `TODO_TRANSLATE` list report prevents shipping untranslated keys).

## 9. Testing strategy

| Level | Tooling | Covers |
| --- | --- | --- |
| Unit | Vitest | money, dates (IST edge: 5th on time, 6th overdue, month rollover, UTC midnight), due status, allocation, installment sum, role matrix, receipt format |
| Service/integration | Vitest + real Postgres (Neon branch or Docker) | every service inside a tx; triggers; concurrency (AT-07); fund invariant (AT-13) |
| API | Vitest + `fetch` against the running app | status codes, envelopes, role matrix table-driven (every endpoint × every role = expected 200/403) |
| Contract | OpenAPI file vs live responses | shape drift |
| E2E | **playwright-cli** for exploratory/debug runs and screenshots during development; `@playwright/test` specs for the CI-style suite | login, record→confirm→receipt, loan lifecycle, expense, correction, language switch, 360 px layouts |
| Security | manual checklist + `security-auditor` pass | IDOR on every `:id`, CSRF Origin, cookie flags, rate/lockout, SQL via Drizzle only, no secrets in logs |

The FRD's acceptance tests AT-01…AT-16 each map to one named test file; CI (GitHub Actions) runs unit + integration on a Postgres service container, E2E on preview deploys.

Playwright usage notes: mobile projects first (section 8.8), then 768 and 1280; use the `--mobile`/360 px emulation for every flow; save auth with `state-save` per role (owner, president, cashier, member A, member B) to make cross-member access tests cheap; use `tracing` on failures.

## 10. Security checklist (applied at steps 3, 9, 10)

- Origin check on all mutating requests; SameSite=Lax cookie; no CORS headers.
- Every `:id` route verifies ownership/role in the service, not only the handler.
- Tokens: random 32 bytes, stored as SHA-256; invite 7 days, single-use.
- Security headers via `next.config` (CSP without inline scripts where possible, `frame-ancestors 'none'`, `Referrer-Policy`, `X-Content-Type-Options`).
- Logs: request id, route, status, actor id only; never bodies, passwords, tokens, references.
- `npm audit` and dependency pinning before first real-money entry.

## 11. Deployment

Follow FRD section 7 steps 1–5. Environment variables also include `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET` (random, at least 16 characters, header-safe). Add: preview deployments pointing at a **separate Neon branch**, `drizzle-kit migrate` run manually from the laptop for production (no auto-migrate on deploy), monthly `export.ts` reminder as a notification to the Owner, and a short `docs/RUNBOOK.md` (reset owner password, rotate `SESSION_SECRET`, restore from export).

## 12. Definition of done (before real money)

- AT-01…AT-16 pass in CI and once manually on the production URL.
- Fund invariant check script returns zero drift on seeded + trial data.
- Trial month completed with test money by at least 3 members and all 4 roles.
- One export taken and a test restore performed into a scratch Neon branch.
- Hosting facts in the FRD (Vercel limits, Neon backup window) rechecked on first deploy.
- The temporary `app/dev/tokens` page is deleted.
- Release 2 (steps 12 to 14, AT-17 to AT-25) is built and passes before the trial month.

## 13. First actions (next session)

The task-by-task breakdown for steps 1–5 is in `TASKS.md` and for steps 6–10, written after the first slice; its "Changes from PLAN.md" list overrides the step order above.


1. `git init` is done; `.gitignore` exists; add `.env.example`. Create the private GitHub repo `ugff-management-system` and repoint `origin` (currently `Rujaxx/ugff`); no push until asked.
2. Scaffold Next.js app in repo root; commit.
3. Create Neon project + Vercel project; decide the transaction-capable driver (Risk 1).
4. Write `lib/db/schema.ts` + trigger SQL for step 2 and the AT-12 test first (test-first for the invariants).

## Release 3: client feedback of 2026-12-08 (step 16)

Fifteen change requests arrived after Release 2 began; decisions in `SPEC.md` section 11, behaviour in FRD 5.15, tasks in `TASKS.md` step 16.
- **Order (proposed, confirm before starting):** finish T14.1, then do **step 16 role work first (T16.1 to T16.4)** because every later screen, route and test names Owner or President; then the money changes (T16.5 to T16.8); then T14.2 to T14.8 are built with the new role names, and T14.6/T14.7 take the extended investment module (T16.9). Building T14.2 onward on the old roles would mean rewriting them.
- **Biggest risks:** (1) the role rename touches the database constraint, about 40 screens, every role-matrix row and the audit texts, so it is done as one migration plus a mechanical rename with the full suite as the safety net; (2) "hold every Vice Chairman change for approval" needs one generic mechanism, not a check in each service, or a path will be missed; (3) several roles per person changes what `session.role` means everywhere, so guards move to a role set.
- Late fee and file charge are money rules: each gets an integration test that reconciles with the fund position, as the reports do.

