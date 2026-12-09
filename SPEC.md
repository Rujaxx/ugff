# Spec: UGFF MVP

Status: **DRAFT v2: group decisions and product principles applied (sections 1A and 9); awaiting final approval.** No code until approved.
Companion files: `PLAN.md` (build order, design), `USER_STORIES.md` (flows per role). If they disagree, this spec wins on rules and the FRD wins on detail it does not override.
Detail lives in `UGFF - Functional Requirements Document (FRD) for MVP.md` (behaviour, endpoints, data model, AT-01…AT-16). Build sequencing lives in `PLAN.md`. This spec is the gate that fixes scope, commands, style, tests and boundaries; where it is silent, the FRD decides.

## Assumptions I'm making (correct me now)

1. Package manager is **npm** and Node is **22 LTS**; Windows dev machine, so scripts must work in PowerShell and Git Bash (no bash-only scripts in `package.json`).
2. Next.js **16 App Router** (installed 16.4), React 19, TypeScript `strict`, Tailwind CSS 4 for styling. **Cache Components is turned off** (`cacheComponents: false`): all screens are per-user and dynamic, and the mode keeps hidden routes mounted and forces Suspense around every session read; revisit when Next makes it the default.
2. **argon2id** for passwords if it builds on Vercel; otherwise `bcryptjs` (cost 12).
4. DB driver is **node-postgres (`pg`) with Drizzle** over Neon's pooled connection string, the same driver locally, in tests and in production, because the MVP needs real interactive transactions. (Decided in T1.3; replaces the earlier Neon WebSocket-driver assumption.) Local development uses an embedded Postgres 17 on port 54329 (`npm run db:dev`); CI uses a Postgres service container.
5. Tests use a **real Postgres** (a separate Neon branch for CI, a local Docker/Postgres for dev), never mocks of the DB.
6. The group is ~11 people, one deployment, one group; no multi-tenancy.
7. Deviations from the FRD are limited to: (a) technical: services called directly from Server Components, TEXT+CHECK statuses, notifications store `type + params`, `next-intl` module-wise messages, keyset pagination, optional `Idempotency-Key`, a `batch_id` column for bulk actions; (b) group decisions in section 9 (due date, loans, phone/email, brand); (c) product principles in section 1A (record book, transparency, bulk actions).
8. Latin digits in both English and Hindi; no locale in URL; no dark mode.
9. Repository `ugff-management-system` is private on GitHub; CI is GitHub Actions.

## 1. Objective

Give a private group of ~11 friends a trustworthy, mobile-first web app to run its monthly savings fund: dues, contributions (with optional member confirmation or Owner/President verification), interest-free loans, expenses, corrections, a cash book, receipts and an audit trail, in English and Hindi, on free hosting.

**Users:** Owner, President, Cashier, Member (one role each; everyone contributes).

**Success looks like:** the group runs one trial month with test money, every acceptance test AT-01…AT-16 passes, and the fund balance equals opening balance + Σin − Σout at all times.

**Out of scope for MVP:** moving or collecting money of any kind, SMS/email/OTP, public sign-up, online payment gateways, more than one daily scheduled job, multi-group, dark mode, native mobile apps, SMS or email notifications. (Release 2, decided 2026-12-07, brings file attachments, Excel export, voting, fines, investments, announcements, monthly closing, other income and cash/bank transfers into scope: section 10.)

## 1A. Product principles (from the group)

1. **Record book, not a payment platform.** No money moves through the app. Decisions are made in person; members record the outcome afterwards so the group has one auditable history. "Approve", "disburse", "pay" and "verify" mean *record that it happened*. The recorder enters the real date (not in the future); the recording time is stored separately and cannot be edited.
1. **Transparency with members.** A member sees their own rows plus group totals only (FRD ROLE-05 stands). Every entry shows who recorded it and when, and who verified, decided or confirmed it. Owner and President see the audit log.
2. **Make the Cashier's job easy: bulk actions.** Collection sheet (record many payments at once), bulk verify/reject, bulk loan repayments, bulk in-app reminders, bulk member import, bulk contribution-rule change. A bulk action creates the same individual rows and audit rows as the single action, tags them with one `batch_id`, shows a review step first, and returns per-item results (failed items listed with a reason; the rest succeed).
3. **Maker-checker as audit protection.** ROLE-03 stays (nobody approves their own request). ROLE-04 (the Cashier cannot verify their own payment entry; another authorised person, preferably the President, verifies) applies while **member confirmation is ON**; the Owner can turn that setting OFF, in which case a recorded payment posts immediately and the member can still dispute it. Because no money moves, any of Owner, President or Cashier may *record* a disbursement or expense payment, including for the Cashier's own loan or expense; the audit log shows who.

## 2. Tech stack

| Area | Choice |
| --- | --- |
| Framework | Next.js (App Router) + TypeScript strict |
| Styling | Tailwind CSS with CSS-variable tokens |
| DB | Neon Postgres (Free) + Drizzle ORM + SQL migrations (incl. hand-written trigger SQL) |
| Validation | Zod (one schema per endpoint, shared with forms) |
| Auth | Own implementation: hashed server-side sessions, httpOnly cookie |
| i18n | `next-intl`, files at `messages/<lang>/<module>.json` |
| Unit/integration | Vitest |
| E2E | Playwright (`@playwright/test` for the suite, `playwright-cli` for interactive checks) |
| Hosting/CI | Vercel Hobby, GitHub Actions |
| Receipt image | `html-to-image` (`toJpeg`) in the browser; no server rendering, no PDF |
| Notifications | In-app list is the source of truth; optional phone alerts via **Web Push** (`web-push` library, VAPID keys, free, no Firebase). One **daily Vercel cron** (Hobby: once a day, runs any time within the hour, UTC, best effort) for reminders |
| Brand | White and light grey surfaces, copper accent taken from the logo, logo file `ugff-logo.jpeg`; all in `lib/brand.ts`, CSS variables and `public/brand/` so it is easy to change |

Exact dependency versions are pinned in `package.json` at scaffold time and not changed without asking.

## 3. Commands

These do not exist yet; step 1 creates them. Treat this block as the contract.

```
Install:        npm ci
Dev:            npm run dev
Build:          npm run build
Typecheck:      npm run typecheck           # tsc --noEmit
Lint:           npm run lint                # eslint . --max-warnings 0
Format check:   npm run format:check        # prettier --check .
Unit tests:     npm run test:unit           # vitest run tests/unit
Integration:    npm run test:int            # vitest run tests/integration  (needs TEST_DATABASE_URL)
All tests:      npm test                    # unit + integration
E2E (phone):    npm run test:e2e            # playwright test --project=phone
E2E (all):      npm run test:e2e:all        # phone, small-phone, tablet, desktop
i18n parity:    npm run test:i18n           # vitest run tests/unit/i18n
DB generate:    npm run db:generate         # drizzle-kit generate
DB migrate:     npm run db:migrate          # drizzle-kit migrate (uses DATABASE_URL)
Local DB:       npm run db:dev              # embedded Postgres 17 on :54329 (ugff_dev, ugff_test); keep running
Setup owner:    npm run setup:owner         # tsx scripts/setup-owner.ts (OWNER_PHONE, OWNER_PASSWORD)
VAPID keys:     npm run vapid:generate      # tsx scripts/vapid.ts (prints public/private key once)
Export backup:  npm run export              # tsx scripts/export.ts
Fund check:     npm run check:fund          # tsx scripts/check-fund.ts
```

CI gate on every PR: `typecheck`, `lint`, `format:check`, `test`, `test:i18n`, `build`; E2E on preview deploys.

## 4. Project structure

```
app/                      Routes: (auth), (app)/<module>, api/**/route.ts (no receipt page: receipt = payment detail + JPG download)
components/ui/            Shared primitives (Button, Field, AmountInput, BottomSheet, ...)
components/<module>/      Module-specific components
lib/config.ts             Only reader of process.env (Zod-parsed)
lib/db/                   schema.ts, client.ts, migrations/, triggers/*.sql
lib/auth/                 session, password, guards, csrf
lib/http/                 withHandler(), error mapping, request id
lib/services/<module>.ts  All business rules; first arg is the tx
lib/validation/           *.schema.ts (Zod)
lib/i18n/                 loader + typed t()
lib/money.ts, dates.ts    Only places that format money/dates
lib/brand.ts              Brand name, colours, logo path (single place to change)
messages/en|hi/<module>.json
public/brand/             ugff-logo.jpeg and derived icons
public/sw.js, manifest.webmanifest   Service worker (push) and install manifest (needed for iPhone)
lib/push/                 subscribe, send (web-push), payload text, prune dead subscriptions
app/api/cron/daily/route.ts   Daily job (CRON_SECRET-protected); vercel.json holds the schedule
scripts/                  setup-owner, export, seed, check-fund
tests/unit | integration | e2e
docs/                     openapi.json (generated), RUNBOOK.md, decisions/ (ADRs)
```

## 5. Code style

- TypeScript `strict`, no `any` (use `unknown` + Zod), named exports, files `kebab-case.ts`, React components `PascalCase`, DB columns `snake_case`, TS fields `camelCase` mapped by Drizzle.
- Money is `bigint`/integer **paise** end to end; only `money.ts` converts to display strings. Dates: `DATE` as `YYYY-MM-DD` strings, instants as UTC; only `dates.ts` does IST math.
- Route handlers contain no business logic; services never read `req`/cookies.
- Errors are thrown as `AppError(code, status, field?)`; never return raw DB errors.
- No `console.log` in committed code; use the request-scoped logger (id, route, status, actor id only).

Reference shape (route handler + service):

```ts
// app/api/payments/[id]/verify/route.ts
export const POST = withHandler(async ({ params }) => {
  const session = await requireSession();
  requireRole(session, ['owner', 'president']);
  const { id } = IdParam.parse(params);
  return db.transaction((tx) => paymentsService.verify(tx, session, id));
});

// lib/services/payments.ts
export async function verify(tx: Tx, actor: Session, id: string) {
  const row = await tx
    .update(payments)
    .set({ status: 'verified', verifiedBy: actor.memberId })
    .where(and(eq(payments.id, id), eq(payments.status, 'pending_verification')))
    .returning();
  if (row.length === 0) throw new AppError('wrong_state', 409);
  if (row[0].recordedBy === actor.memberId) throw new AppError('self_approval', 403);
  await postVerifiedPayment(tx, row[0]);       // receipt no, allocations, cash entry
  await audit.log(tx, actor, 'payment.verify', 'payment', id, null, row[0]);
  return { id, status: 'verified' as const };
}
```

## 6. Testing strategy

| Level | Tool | Scope | Rule |
| --- | --- | --- | --- |
| Unit | Vitest | money, dates (IST 5th on time / 6th overdue, month rollover), due status, allocation, installment sum, role matrix, receipt format | pure, fast |
| Integration | Vitest + real Postgres | each service inside a tx, triggers, concurrency (AT-07), fund invariant (AT-13) | each test in its own schema/tx, rolled back or truncated |
| API | Vitest + fetch | every endpoint × every role = expected 200/403/401; envelope shape | table-driven |
| E2E | Playwright | login, record→confirm→receipt, loan life, expense, correction, language switch | phone project first |
| i18n | Vitest | `en`/`hi` key and placeholder parity per module | blocks CI |

- Test-first for invariants: write the failing test (AT-12 trigger test, AT-07 concurrency) before the migration/service.
- Every FRD acceptance test AT-01…AT-16 maps to a named test file; a PR may not close a step until its ATs pass.
- Coverage target: ≥ 90% lines on `lib/services` and `lib/money|dates`; no global % gate.
- Never remove or skip a failing test without approval.

## 7. Boundaries

**Always**
- Run `typecheck`, `lint`, `test` before every commit; commit per completed task.
- Validate every input with Zod; check session → role → ownership on the server.
- Write money changes and their `audit_log` row in one transaction.
- Keep `en` and `hi` message files in parity; add keys to both.
- Mobile-first: build and check the 360 px layout before wider ones.

**Ask first**
- Any schema/migration change after step 2, any new trigger or constraint.
- Adding or upgrading a dependency; changing CI, `next.config`, or security headers.
- Deviating from the FRD or this spec, including any change to roles or the approval chain.
- Running anything against the production database or Vercel project.
- Changing any rule fixed in section 9 (due date, one active loan, balance checks, phone/email, cashier verify) or the principles in section 1A.

**Never**
- Update or delete rows in `cash_entries`, `audit_log`, `payments`, `loan_repayments` outside the allowed columns; no "fix it in SQL" shortcuts.
- Use floats for money; format money/dates outside `money.ts`/`dates.ts`.
- Commit secrets, `.env`, or export files; log passwords, tokens, bodies or payment references.
- Rely on hidden UI buttons as authorization.
- Put names, amounts or references in a push notification; pushes are generic text only. Let a failed push block or roll back a money record.
- Auto-run migrations on deploy; edit generated migrations after they are applied.
- Skip hooks or force-push `main`.

## 8. Success criteria (testable)

1. `/api/health` on the live site returns OK after running a real DB transaction.
2. Migrating an empty DB works; `UPDATE`/`DELETE`/`TRUNCATE` on `cash_entries` and `audit_log` fail at the DB (AT-12).
3. All of AT-01…AT-16 pass in CI; AT-07 uses two truly parallel verify calls and yields exactly one cash entry.
4. A randomised sequence of payments, loans, expenses and corrections leaves `/api/fund` equal to opening + Σin − Σout (AT-13).
5. A member can never read another member's row; `/api/fund` returns only the total to members (AT-01, AT-14).
6. Every screen works at 360 px with no horizontal scroll, ≥ 44 px targets, ≥ 16 px body text; Hindi strings don't overflow (AT-16).
7. List of 200 rows renders < 2 s on throttled 4G with a warm DB; JS ≤ 150 kB gzipped on the heaviest route.
8. One export taken and restored into a scratch Neon branch; one trial month completed by all 4 roles with test money.
9. Due date: an unpaid due is on time through the 5th and overdue from the 6th (IST), with no manual step.
10. Loans: a member with an active loan cannot request or receive another; approval and disbursement above the available balance are refused; the President can approve a lower amount; the balance is re-checked at disbursement.
11. Phone numbers are mandatory and unique and are the **only login identifier**; email is optional contact information (unique when present) and is never used to log in.
12. Bulk actions: a collection sheet of 11 members creates 11 pending payments, each audited and sharing one `batch_id`; a failed row (duplicate reference) is reported and the others still succeed.
13a. Confirmation setting: with it ON a Cashier-recorded payment changes no due, balance or cash entry until confirmed or verified; with it OFF it posts at once; switching it never alters entries already recorded; a verified payment can be disputed and stays counted until a correction reverses it.
13b. Receipt: a verified payment's detail screen has a working Download receipt (JPG) button that produces a readable image including the logo and Hindi text.
13. Brand: logo and colours change by editing `lib/brand.ts`, CSS variables and `public/brand/` only.
14. Push: a member who enabled phone alerts gets a generic push when something needs them (table in `USER_STORIES.md` section 6C); a dead subscription (HTTP 404/410) is removed; sending runs after the database commit and a push failure never affects the record.
15. Daily cron: running the daily job twice creates no duplicate dues, reminders or pushes; it rejects requests without the correct `Authorization: Bearer CRON_SECRET` header (401); if a run is missed, the same work happens on the next page read (on-demand fallback).

## 9. Decisions from the group (resolved)

These override the FRD where they differ. Each is a setting or rule, not a hard-coded constant, unless noted.

1. **Due date (overrides DUE-02):** paid **up to and including the 5th** is on time; **from the 6th** it is overdue. `due_day` = 5 is the last on-time day. Status updates automatically from the IST date (computed, not stored). Tests: 5th is on time, 6th is overdue (replaces the 4th/5th tests).
1. **Loans (settles GAP-01):**
   - One active loan per member; no new request or disbursement until it is fully repaid (hard rule, `loan_active_exists` error). Other members may still apply while someone else has an active loan.
   - Approval and disbursement depend on the available balance (cash + bank) at the time. The system checks it automatically and blocks any approval or disbursement above it (`insufficient_funds`).
   - If the request exceeds the balance, the **President may approve a lower amount**, or leave the request pending until funds exist. The President has final authority over the approved and disbursed amount.
   - The balance is re-checked at disbursement as well as approval (balance can change between the two).
2. **Cashier verify (settles GAP-04):** keep ROLE-04. The Cashier cannot verify or approve their own payment entry; another authorised person, preferably the President, verifies. Full audit log kept.
3. **Contact details:** phone is **mandatory and unique**; email is **optional** (unique when given). **Login is by phone number only** (10-digit Indian mobile, stored as E.164 `+91…`) plus password; lockout is counted per phone. Email is optional contact info, never a login. The first Owner is created by `setup-owner` from `OWNER_PHONE` and `OWNER_PASSWORD`. Owner, President and Cashier are also members: one `members` row each with one role, they pay dues, appear on the collection sheet and may request loans and expenses. This changes the FRD members table and AUTH-01/02/04.
4. **Repository:** name `ugff-management-system`, private, under the user's GitHub account. Not created yet: `gh` is not installed here; existing `origin` points to `Rujaxx/ugff` and stays unchanged until the new repo exists.
5. **Brand:** colours **white and light grey**; the logo is `ugff-logo.jpeg` (replaces the temporary text logo). Logo and colours live in one place (`lib/brand.ts` + CSS variables + `public/brand/`) so they are easy to change later.

6. **Notifications (new):** in-app notifications stay the source of truth. Phone alerts use **Web Push with the `web-push` library and VAPID keys** (free; no Firebase project). Members opt in once from Profile; payloads are generic. On iPhone (iOS/iPadOS 16.4 or later) web push works only after the member adds the app to the Home Screen, so the app ships a web manifest and an "Install on iPhone" hint; Android Chrome works without installing.
7. **Scheduled job (revises the FRD's "no scheduled job"):** one daily Vercel cron (`vercel.json`), because Hobby allows once a day, with timing precision of about an hour (runs any time within the scheduled hour), UTC, best effort and no retries. Schedule `0 3 * * *` UTC (runs about 08:30–09:29 IST). It runs `ensureDues`, `ensureReminders`, and sends reminder pushes. It is an optimisation: all of it is idempotent and still runs on demand when pages load, so a missed run costs nothing. Source: Vercel cron docs (Hobby limits as read on 29 Nov 2026; recheck when deploying).

8. **Member confirmation is a setting (new, Owner-controlled):** `require_member_confirmation`, default **ON**. ON: payments and loan repayments wait for the member's confirmation or an Owner/President verification (ROLE-04 applies). OFF: they post as `verified` in the recording transaction (receipt number, allocations, cash entry), with `verified_via = 'auto'` in the audit log. Members can **dispute any entry at any time, including after verification**; a dispute flags it for the Owner/President and never reverses it by itself (a correction does). The setting changes only entries recorded afterwards.
9. **Receipts:** no receipt page and no PDF. The payment detail screen shows the receipt details and a "Download receipt (JPG)" button (generated in the browser). Receipt numbers `UGFF-YYYY-NNNN` are still assigned when a payment becomes verified. Reports keep browser Print / Save as PDF.

### Defaults applied to the remaining questions (change if wrong)
- **Accent colour:** copper from the logo (about `#B87A56`; darkened as needed to reach 4.5:1 text contrast) is the single accent; surfaces are white and light grey.
- **Pending loan:** stays `requested` until the President acts. The President sees a "funds now available" badge when the balance covers the request; no automatic approval. Balance is checked at approval and again at disbursement.
- **Seed data:** structure only (₹500 rule up to Sep 2024, ₹1,000 from Oct 2024); real members are added by the Owner (bulk import available).
- **Vercel Hobby:** proceed on Hobby; the non-commercial terms are the group's call and the app can move to Pro without code changes.
- **Dispute handling, rejected payments, one role per person, backdated entries:** defaults in `USER_STORIES.md` section 7.

### Action needed
- **Repository:** create `ugff-management-system` (private) under your GitHub account. `gh` is not installed here and `origin` still points to `Rujaxx/ugff`; I will repoint `origin` once the new repo exists and will not push until asked.


## 10. Release 2: closing the gaps against the client's sheet (decided 2026-12-07)

The client's workbook `UGFF_App_Development_Specification.xlsx` is the requirement list. After T9.3 it was compared with the build. Where the sheet is clear we build it; the client is asked only about what the sheet itself lists as open. Task breakdown: `TASKS.md` steps 12 to 14. Behaviour: FRD 5.9 to 5.14. Tests: AT-17 to AT-25.

These deliberately change SPEC section 1 (out of scope) and the FRD: **file attachments, Excel export, voting, fines, investments, announcements, monthly closing, other income and cash/bank transfers move into scope.** Still out of scope: online payment gateways, SMS/email/OTP/MFA, loan interest and charges, native apps, multi-group, dark mode.

### Decisions
1. **Due date and Cashier verify stay as decided in section 9** (5th is on time; ROLE-04). The sheet's wording ("before the 5th", "Cashier verifies") is read through those group decisions.
2. **Other income** is a cash-book category `income` with a required source text; **transfers** are two linked entries. A transfer checks the source account's own balance; the fund total never moves on a transfer.
3. **Corrections never delete rows.** Payment allocations are marked reversed instead of deleted (the only physical deletes left are sessions).
4. **Monthly closing:** the Cashier prepares with counted cash and bank balances; the Owner or President confirms; a closed month refuses new entries dated in it; later fixes are `adjustment` entries in the open month.
5. **Reports:** dues aging, loan register, expense register and annual report are added; every report exports to `.xlsx` and prints to PDF from the browser. A new dependency for the XLSX file is asked at that task.
6. **Attachments** are stored in Postgres (no new service), JPG, PNG or PDF, 3 per record, 2 MB each, checked by content, private to the record's owner and staff.
7. **Voting** (defaults, per proposal and changeable by the proposer): quorum 50% of eligible, approval above 50% of yes plus no, abstentions count for quorum only; eligible voters are the active members at opening; one vote each, final; the result is worked out once at the end of the window; no money moves.
8. **Fines** are created by the Owner or President, paid through the same record, confirm and verify steps as a payment, and waived only with a reason and another person's approval.
9. **Investments** are recorded by the Owner or President and approved by the other; the balance is checked under the fund lock as for loans; returns come back as cash `in` entries.
10. **Announcements** are posted by the Owner or President and read by everyone.
12. Everything is in English and Hindi, every route has a role-matrix row, every write is audited in the same transaction, and money is only integer paise.

### Client sheet traceability
| Sheet item | Status after Release 2 |
| --- | --- |
| Authentication, invite, reset, session expiry | built; OTP/MFA out of scope (client choice) |
| Member management | built |
| Contribution rules ₹500 → ₹1,000, due date, dues | built (section 9) |
| Manual payments, receipts, duplicates, reversal | built; proof attachments T15.2 |
| Online payment gateway | out of scope (client choice of provider) |
| Loans, repayments, disbursement | built; documents T15.2; interest out of scope |
| Expenses | built; bill attachment T15.2 |
| Voting | T14.2, T14.3 |
| Fines | T14.4, T14.5 |
| Investments | T14.6, T14.7 |
| Income and expenses; transfers; cash and bank book | built; income and transfers T12.2, T12.3 |
| Monthly closing and reconciliation | T13.1, T13.2 |
| Reports (statement, collection, fund) | built; dues aging, loan and expense registers, annual: T13.3; screens and Excel: T15.1 |
| Notifications (due, payment, loans, expenses) | built; vote, closing, fines, announcements added; phone alerts in step 11 |
| Announcements | T14.1 |
| Audit log | built |
| Role matrix | built |
| No hard delete | built; allocations fixed in T12.1 |

## 11. Release 3: client feedback of 2026-12-08 (decided 2026-12-08)

The client sent 15 change requests after Release 2 was under way. The user confirmed three readings: **Owner is removed and the Chairman does everything the Owner did**; the **late fee applies to monthly contributions only**; the **member repays only the net amount received** (the file charge is already deducted; corrected by the user on 2026-12-08). Task breakdown: `TASKS.md` step 16. Behaviour: FRD 5.15. Tests: AT-26 to AT-33. These change SPEC sections 1, 9 and 10 where they say "Owner", "President" or "no loan charges".

### Decisions
1. **Namaste** is removed from every screen and string (English and Hindi).
2. **Roles become Chairman, Vice Chairman, Cashier, Member.** Owner is removed completely (column, constraints, screens, API guards, audit texts). President is renamed Chairman. Existing Owner and President accounts are migrated to Chairman; the group must name one Chairman first because the system keeps exactly one active Chairman where it kept one Owner.
3. **Chairman** has full access to every module (members, payments, loans, expenses, investments, fines, voting, announcements, closing, reports, audit, settings) and approves what the Vice Chairman does.
4. **Vice Chairman** has full access to every module, but every change the Vice Chairman makes is held as a pending change and takes effect only when the Chairman approves it. Rejected changes never touch the books. Reading is not held.
5. **One person can hold several roles** (for example Cashier and Vice Chairman). Access is the union of the roles. Separation of duties still follows the person, not the role: a person cannot approve or verify their own entry whichever role they act in.
6. **Investments** get their own module: many investments at once, closing an investment, and recording a return from a closed investment (returns come back as cash `in` entries, with profit or loss shown against the amount invested). This extends T14.6 and T14.7.
7. **Loan file charge:** 5% of the **final approved amount** (not the requested amount), taken at disbursement. The member receives approved minus charge; the charge is recorded on a fee record. **The member repays the whole approved amount** (10,000 in the example, while receiving 9,500): the charge is paid through the installments, and repaying only what was received would not pay it. **Corrected 2026-12-09 on the client's instruction; the earlier reading, repay the net, was wrong.** The schedule and the outstanding balance are for the approved amount. The cash book has one payout entry for what was received; the charge is income as the last repayments of each loan come in (worked out from verified repayments, not stored), and reports show it as "File charge" in the month it arrives. The fee is not refunded on early payoff. Worked example: request 10,000, approved 10,000, member receives 9,500, file charge 500. If the Chairman approves 8,000, the charge is 400 and the member receives 7,600. Rounded to the paisa, half up.
8. **Loan workflow:** a request goes to the Chairman; once approved it goes to the Cashier to disburse, which updates the member's account. (The Vice Chairman's approval is itself held for the Chairman under decision 4.)
9. **Late fee:** ₹50 for every day after the 5th (so from the 6th) that a monthly contribution stays unpaid, counted until the day it is fully paid, for contributions only (not loan repayments or fines). Stored as a charge row per member per month, not as a change to the due; paid and reversed like a payment line. No cap unless the group asks for one.
10. **Member account adjustments:** the Chairman can add or deduct an amount on any member's account, with a reason, audited. It posts through the same single cash-entry writer as every other money change.
11. **Payments can be edited, adjusted or deleted from the screen, but the history stays.** "Delete" means a reversal that hides the line from totals and keeps it in the history; "edit" means reverse and re-enter linked to the first; nothing is physically removed (SPEC section 10, item 3 still holds).
12. **Member dashboard** shows only: current balance, total loan taken, pending EMI count, pending EMI amount, total monthly contributions paid, total loan applications, approved applications, rejected applications. Announcements and other panels move to their own menu entries.

13. **Loan schedule starts at payout (added 2026-12-09).** Approval fixes the amount and the number of installments only. The installment dates are made when the Cashier records the payout. The first one falls on the date the Chairman chose at approval (optional), otherwise one month after the payout date (same day of the month, or the last day if that month is shorter); later ones follow monthly. Before payout the loan shows "Installments are set when the loan is paid out" and an "about ₹x a month" figure. Loans approved but not yet paid out when this ships get their schedule at payout too.
14. **Reschedule and skip are the Chairman's call (added 2026-12-09).** The app is a ledger; the talking happens offline. The Chairman alone can (a) move an unpaid installment to a later date, and (b) skip an unpaid installment, which moves it to the end as a new last installment, so the loan runs one month longer. No limit on how many times, no fee, no interest. A reason is required, the old date is kept in the history, the member is told, and a Vice Chairman's request is held like any other change. The late fee never applies to loans, so moving a date costs nothing.
15. **Prepay and pay off in full (added 2026-12-09).** A member may repay more than the next installment whenever they like. Money fills the earliest unpaid installments first, so the loan finishes sooner; installment amounts do not shrink. A part-covered installment shows what is left of it. **Pay off in full** (foreclosure) shows the exact amount still owed (no interest, no fee, no penalty), is recorded as one repayment of exactly that amount, and once confirmed or verified the remaining installments are cleared and the loan is closed. Like any repayment it counts only after the member confirms or a leader verifies it.

