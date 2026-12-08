# UGFF - Functional Requirements Document (FRD) for MVP

Nov 29, 2026 · @ru jan

> **Amendments after review (read first).** This FRD is the base document. Later decisions in `SPEC.md` (sections 1A and 9) override it where they differ, and `PLAN.md` / `USER_STORIES.md` follow them. Summary:
> - **DUE-02:** on time through the 5th; overdue from the 6th (not from the 5th).
> - **Loans (GAP-01):** one active loan per member; balance checked at approval and at disbursement; the President may approve a lower amount or leave the request pending and has final authority.
> - **Cashier verify (GAP-04):** ROLE-04 kept; another authorised person, preferably the President, verifies.
> - **Members table:** phone is mandatory and unique; email is optional (unique when present); **login by phone number only** (AUTH-01, AUTH-02, AUTH-04); the Owner, President and Cashier are also members.
> - **Record book:** no money moves through the app; verify/disburse/pay mean *record that it happened*; any of Owner, President or Cashier may record a disbursement or expense payment, including the Cashier's own (ROLE-03/04 stay as audit protection).
> - **Notifications:** in-app stays the record; optional phone alerts via Web Push (`web-push`, VAPID, free) with generic text; one daily Vercel cron for reminders (Hobby: once a day, about an hour of drift). This revises "no scheduled job" in section 5.2 and "in-app only" in section 1. A 17th table, `push_subscriptions`, is added.
> - **Member confirmation (5.3, 5.4, ROLE-04):** now an Owner setting, default ON. When OFF, a payment or loan repayment recorded by the Cashier posts as verified immediately. Members can dispute any entry at any time, including after verification; a dispute flags it and only a correction reverses it.
> - **Receipts (5.3, `/receipts/:id`):** no separate receipt page and no PDF; receipt details show on the payment detail screen with a Download receipt (JPG) button.
> - **Bulk actions (new):** collection sheet, bulk verify, bulk repayments, bulk reminders, bulk member import, bulk contribution rules, with a shared `batch_id`.
> - **Brand:** white and light grey, logo `ugff-logo.jpeg`, changeable in one place.
> - **Repository:** `ugff-management-system` (private).
> - **Release 2 (2026-12-07), from the client's workbook:** attachments, Excel export, voting, fines, investments, announcements, monthly closing, other income and cash/bank transfers are now in scope (sections 5.9 to 5.14, AT-17 to AT-25); payment allocations are kept, not deleted. Section 1 "Attachments: not in the MVP" and "Excel export comes later" are superseded. The online gateway, OTP/MFA and loan interest stay out until the client chooses.

## 1. Scope & Technical Decisions

This FRD turns the MVP in PRD Section 9 into build-ready requirements: one Next.js project (UI and API together) on free hosting, for a private group of about 11 members. I recommend **Vercel Hobby plus a free Neon Postgres database**; Cloudflare is a workable alternative with more risk, explained below.

| Area | Decision | Reason |
| --- | --- | --- |
| Framework | Next.js (App Router, TypeScript). Screens are React pages; the API is Route Handlers under `app/api`. No separate backend. | Your requirement |
| Hosting | Vercel Hobby | Native home of Next.js. Hobby is free but [limited to non-commercial, personal use](https://vercel.com/docs/limits/fair-use-guidelines); a private group of friends tracking its own savings fits that, but you should judge it. |
| Database | Neon Postgres, Free plan | [1 GB per project, 100 CU-hours a month, compute scales to zero after 5 minutes idle](https://neon.com/faqs/free-plan-limits-and-quotas). Eleven members produce far less than 1 GB; the first request after idle may be slower. |
| Data access | Drizzle ORM with SQL migrations | Typed queries, small, works in serverless |
| Auth | Invite-only accounts; email or mobile number plus password (argon2id or bcrypt); signed httpOnly session cookie | SMS OTP costs money, so OTP is dropped from the MVP (this changes PRD Section 6) |
| Validation | Zod schema on every endpoint | One place for input rules |
| Money | Integer paise (₹1 = 100). Never floats. | Avoids rounding errors |
| Time | Stored in UTC, shown and calculated in IST (Asia/Kolkata). "Due before the 5th" uses the IST calendar. | Group is in India |
| Language | Message files `en.json` and `hi.json`; user picks a language in the profile | Hindi and English |
| Notifications | In-app only | Email and SMS are not free at any real volume |
| Attachments | Not in the MVP; payments keep a reference number only | Free file storage needs another service; add later |

**If you choose Cloudflare instead:** Workers Free allows [100,000 requests a day, 10 ms of CPU per request and 50 subrequests per request](https://developers.cloudflare.com/workers/platform/limits). The D1 database is [500 MB per database on Free, with 50 queries per invocation](https://developers.cloudflare.com/d1/platform/limits), and since 1 September 2026 [queries fail once the daily read or write limit is hit](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/). An OpenNext deployment can also hit the [3 MiB Worker size limit on the Free plan](https://github.com/opennextjs/docs/pull/36/files). Eleven users stay far below the request limits, but the CPU and size limits can only be tested by deploying. D1 is SQLite, so the schema would be ported from Postgres.

## 2. Architecture & Project Structure

The whole product is one Next.js project; the browser talks only to it, and it talks only to the database.

&#91;embedded content: architecture · 1 app, 1 database\]

Pages never touch the database. They call the API, and every API handler does the same three things in order: check the session and role, validate the input with Zod, then call a service that runs inside one database transaction and writes the audit row.

```text
app/
  (auth)/login, invite/[token]
  (app)/dashboard, members, dues, payments, loans,
        expenses, cashbook, reports, notifications, settings, audit
  api/**/route.ts          thin handlers: session, role, Zod, call a service
  receipts/[id]/page.tsx   printable receipt
lib/
  db/        schema.ts, migrations/, client.ts
  auth/      session.ts, password.ts, guards.ts
  services/  dues, payments, loans, expenses, corrections, cashbook,
             notifications, audit
  validation/ Zod schemas shared by API and forms
  i18n/      en.json, hi.json
  money.ts   paise <-> rupees formatting
  dates.ts   IST helpers, period math
scripts/
  setup-owner.ts           creates the first Owner and the seed contribution rules
```

## 3. Data Model

The database has 16 tables. Every money column is an integer number of paise, every table has `id` (UUID) and `created_at`, and nothing that holds money is ever updated in place or deleted: a correction is a new row that points at the old one.

| Table | Key columns | Notes |
| --- | --- | --- |
| `members` | name, email (unique), phone, password\_hash, role (`owner`, `president`, `cashier`, `member`), status (`active`, `inactive`, `exited`), language (`en`, `hi`), joined\_on, failed\_logins, locked\_until | One row per person and also the login. One role each; everyone contributes. |
| `invites` | member\_id, token\_hash, expires\_at, used\_at | One-time link for a new member to set a password |
| `sessions` | member\_id, token\_hash, expires\_at, user\_agent | Server-side sessions so a login can be revoked |
| `settings` | key (primary), value (JSON), updated\_by | `due_day` = 5, `default_contribution_paise`, `group_name`, `opening_cash_paise`, `opening_bank_paise` |
| `contribution_rules` | member\_id, amount\_paise, effective\_from (first of a month), created\_by | Per-member and versioned: the latest rule with `effective_from` on or before the period applies. Seed: ₹500 up to Sep 2024, ₹1,000 from Oct 2024. |
| `dues` | member\_id, period (`YYYY-MM`), amount\_due\_paise, due\_date | Unique on (member\_id, period). Generated by a monthly job and on demand. |
| `payments` | member\_id, amount\_paise, method (`cash`, `upi`, `bank`), reference, paid\_on, status (`pending_verification`, `verified`, `rejected`, `reversed`), recorded\_by, verified\_by, member\_response (`none`, `confirmed`, `disputed`), dispute\_note, receipt\_no (unique), reverses\_payment\_id | Unique on (method, reference) when a reference is given |
| `payment_allocations` | payment\_id, due\_id, amount\_paise | Splits one payment across dues; sum equals the payment |
| `loans` | member\_id, requested\_paise, purpose, installments\_requested, status (`requested`, `approved`, `rejected`, `disbursed`, `closed`, `cancelled`), approved\_paise, decided\_by, decided\_at, decision\_note, disbursed\_on, disbursed\_by, disbursement\_method, disbursement\_ref | Interest-free: total to repay equals the amount disbursed |
| `loan_installments` | loan\_id, seq, due\_date, amount\_paise | Schedule set by the President at approval |
| `loan_repayments` | loan\_id, amount\_paise, method, reference, paid\_on, status, recorded\_by, receipt\_no, reverses\_repayment\_id | Same verify and confirm flow as payments |
| `expenses` | submitted\_by, category, amount\_paise, purpose, status (`requested`, `approved`, `rejected`, `paid`, `cancelled`), decided\_by, decided\_at, decision\_note, paid\_by, paid\_on, method, reference |  |
| `cash_entries` | account (`cash`, `bank`), direction (`in`, `out`), amount\_paise, category (`opening`, `contribution`, `loan_out`, `loan_back`, `expense`, `adjustment`), source\_type, source\_id, entry\_date, narration, created\_by, reverses\_entry\_id | The cash and bank book. Group balance = sum of `in` minus sum of `out`. Insert-only. |
| `notifications` | member\_id, type, title, body, link, read\_at | In-app list and unread badge |
| `audit_log` | at, actor\_id, action, entity\_type, entity\_id, before (JSON), after (JSON), ip | Insert-only |
| corrections | target\_type, target\_id, reason, requested\_by, status (requested, approved, rejected), decided\_by, decided\_at, decision\_note | Request to reverse a posted payment, repayment, expense or cash entry |

**Rules the database itself enforces** (not only the API):

1. Amounts are `CHECK (amount_paise > 0)`; direction and status are enums.
2. `cash_entries`, `audit_log`, `payments` and `loan_repayments` reject `UPDATE` and `DELETE` except the allowed status and member-response columns on `payments` and `loan_repayments`. Use triggers.
3. Foreign keys are `ON DELETE RESTRICT`; a member is deactivated, never deleted.
4. A payment's allocations cannot exceed its amount, and a due cannot be over-allocated.
5. Exactly one `owner` is active at any time.

## 4. Authentication & Authorization

Every request is checked on the server: a valid session first, then the role, then ownership of the record. Hiding a button is never the control.

**Account flows**

| ID | Requirement |
| --- | --- |
| AUTH-01 | There is no public sign-up. The first `owner` is created by a one-time setup command that reads email and password from environment variables. |
| AUTH-02 | The Owner adds a member (name, email, phone, role, starting contribution). The system creates an invite link valid for 7 days; the Owner shares it by hand (WhatsApp, for example). |
| AUTH-03 | Opening the invite link lets the member set a password (at least 10 characters) and a language; the invite is then marked used. |
| AUTH-04 | Login by email or phone plus password. Five wrong passwords lock the account for 15 minutes; the counter and lock time are stored on `members`. |
| AUTH-05 | Sessions last 14 days, are stored hashed, and are sent as an httpOnly, Secure, SameSite=Lax cookie. Logout deletes the session row. |
| AUTH-06 | Forgotten password: the Owner issues a new invite link for that member. There is no email reset in the MVP. If the Owner forgets theirs, the setup command can reset it. |
| AUTH-07 | Every state-changing request (POST, PUT, PATCH, DELETE) must carry an Origin that matches the site, or it is refused. |
| AUTH-08 | Deactivating a member ends all their sessions at once. |

**Authorization rules**

| ID | Rule |
| --- | --- |
| ROLE-01 | Each route handler starts with `requireSession()` and then `requireRole(...)` or `requireOwnRecord()`. A missing session gives 401; a wrong role or someone else's record gives 403. |
| ROLE-02 | The role matrix in PRD Section 2 is the source of truth. Section 5 lists the allowed roles per endpoint. |
| ROLE-03 | Nobody approves their own request. A request from a member or the Cashier is approved by the President; the President's own request is approved by the Owner; the Owner's own request is approved by the President. |
| ROLE-04 | The Cashier cannot verify a payment they recorded. A payment becomes `verified` when the member confirms it, or when the Owner or President verifies it. |
| ROLE-05 | A member reading a list gets only rows where `member_id` is theirs. Group totals come from separate summary endpoints that return numbers only. |
| ROLE-06 | Only an `owner` can change a member's role or status. The system refuses to leave the group without an active owner, president or cashier. |

ROLE-04 refines the spreadsheet, which lets the Cashier verify; it keeps the maker-checker principle while GAP-04 is open.

## 5. Functional Requirements by Module

All endpoints live under `/api`, take and return JSON, and answer `{ "data": ... }` on success or `{ "error": { "code": "...", "message": "..." } }` on failure. Status codes: 400 invalid input, 401 no session, 403 not allowed, 404 not found, 409 conflict (duplicate or wrong state), 422 rule broken. Every write also adds an `audit_log` row in the same database transaction. Roles: O = owner, P = president, C = cashier, M = member.

### 5.1 Members and profile

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `GET /api/me` | All | Own profile, role, language, unread notification count |
| `PATCH /api/me` | All | Own phone, address, emergency contact, language, photo URL. Never role or status. |
| `POST /api/me/password` | All | Needs current password; new one at least 10 characters; ends other sessions |
| `GET /api/members` | O, P, C | List with role, status and this month's dues status. Members get 403. |
| `POST /api/members` | O | Creates the member, the invite link and the first contribution rule. Email must be unique (409). |
| `GET /api/members/:id` | O, P; C limited | Profile, dues summary, loan summary. The Cashier sees name, phone and dues only. |
| `PATCH /api/members/:id` | O | Name, phone, email, role, status. Role and status follow ROLE-06. Setting `inactive` with open loans or unpaid dues needs `confirm: true`. Inactive members get no new dues from the next month. |
| `POST /api/members/:id/invite` | O | Issues a new invite link and cancels older ones |
| `POST /api/members/:id/contribution-rules` | O | `amount_paise`, `effective_from` (first of a month, not in the past). Existing dues are not changed. |

### 5.2 Contribution dues

There is no scheduled job, because free hosting may not offer a reliable one. Dues are created on demand by `ensureDues(period)`, which runs whenever a dues list is read or a payment is recorded. It inserts one due per active member for the period and does nothing if they exist, so it is safe to call repeatedly.

| ID | Requirement |
| --- | --- |
| DUE-01 | Amount for a period = the latest `contribution_rules` row with `effective_from` on or before the first day of that period. A member with no rule gets no due and the Owner sees a warning. |
| DUE-02 | `due_date` is the `due_day` of the period (5 by default). "Due before the 5th" means paid on the 4th or earlier is on time; from the 5th it is overdue. Confirm this reading with the group. |
| DUE-03 | Status is computed, not stored: `upcoming` (before the 1st), `due` (1st to the 4th), `overdue` (from the 5th with a balance), `partial` (some paid) and `paid`. |
| DUE-04 | `GET /api/dues?period=YYYY-MM&memberId=` returns dues with paid amount and balance. O, P and C see all; M sees own only (a different `memberId` is ignored). |
| DUE-05 | `GET /api/dues/summary?period=` returns expected, collected, pending and overdue counts and totals. M gets own numbers only. |
| DUE-06 | Dues can be created up to 3 months ahead so a member can pay in advance. Beyond that a payment is refused with 422. |

### 5.3 Payments (contributions)

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `POST /api/payments` | C (O, P optional) | Body: `memberId`, `amount_paise`, `method`, `reference`, `paid_on`, optional `allocations`. Creates a `pending_verification` payment and notifies the member. |
| `GET /api/payments` | O, P, C all; M own | Filters: member, period, status |
| `POST /api/payments/:id/confirm` | M (own payment) | Sets `member_response = confirmed` and status `verified`. Creates the receipt number and the `cash_entries` row. |
| `POST /api/payments/:id/dispute` | M (own payment) | Note required. Stays pending; notifies the Owner and the President. |
| `POST /api/payments/:id/verify` | O, P | Verifies without the member. Refused (403) if the person recorded it (ROLE-04). |
| `POST /api/payments/:id/reject` | O, P | Reason required. No cash entry, no allocation. |
| `GET /receipts/:id` | O, P, C; M own | Printable receipt page for a verified payment, saved as PDF with the browser's print |

Rules for recording: `amount_paise` is greater than 0; `paid_on` is not in the future; `reference` is required for `upi` and `bank` and optional for `cash`; the pair (`method`, `reference`) must be unique (409 `duplicate_payment`). Without `allocations` the amount goes to the oldest unpaid dues first. A payment larger than all outstanding dues plus the 3 advance months is refused. A payment counts toward dues, balances and the cash book only once it is `verified`. Each receipt shows receipt number (`UGFF-YYYY-NNNN`), member, amount, method, reference, periods covered, date and who recorded it.

### 5.4 Loans (interest-free)

A loan moves through `requested`, then `approved` or `rejected`, then `disbursed`, then `closed`. The requester can `cancel` while it is still `requested`. Limits (maximum amount, maximum installments, one open loan at a time) are optional settings, empty by default, because the group has not decided them (GAP-01).

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `POST /api/loans` | All roles | `requested_paise`, `purpose`, `installments_requested`. Refused if a set limit is exceeded. Notifies the approver (ROLE-03). |
| `GET /api/loans`, `GET /api/loans/:id` | O, P, C all; M own | Detail includes installments, repayments, outstanding balance |
| `POST /api/loans/:id/cancel` | Requester | Only while `requested` |
| `POST /api/loans/:id/decision` | Approver per ROLE-03 | `decision` (`approve` or `reject`), `note` (required on reject), and for approve: `approved_paise` (at most the requested amount) and `installments` as a list of `due_date` and `amount_paise` that add up exactly to `approved_paise`. Refused (422 `insufficient_funds`) if the amount is more than the group's current cash plus bank balance. |
| `POST /api/loans/:id/disburse` | C | Needs status `approved`. Body: `method`, `reference`, `disbursed_on`. Creates a `loan_out` cash entry and sets `disbursed`. If the loan is the Cashier's own, the Owner records it instead. |
| `POST /api/loans/:id/repayments` | C (O) | `amount_paise`, `method`, `reference`, `paid_on`. Same pending, confirm and verify flow as payments through `/api/loan-repayments/:id/confirm`, `/dispute`, `/verify`, `/reject`. |

Only `verified` repayments count. They are applied to the oldest unpaid installment first. Outstanding = disbursed amount minus verified repayments; a repayment above the outstanding amount is refused. At zero the loan becomes `closed` and the member gets a closure notice. An installment is `overdue` when its date has passed with a balance, and an optional setting can block a new loan for a member who has an overdue installment (off by default).

### 5.5 Expenses

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `POST /api/expenses` | O, P, C (M if the setting `members_can_submit_expenses` is on) | `category`, `amount_paise`, `purpose` |
| `GET /api/expenses` | O, P, C all; M own | Filters: status, category, period |
| `POST /api/expenses/:id/decision` | Approver per ROLE-03 | `approve` or `reject`; `note` required on reject. Refused if the amount is above the fund balance. |
| `POST /api/expenses/:id/pay` | C | Needs `approved`. `method`, `reference`, `paid_on`. Creates an `expense` cash entry and sets `paid`. The Cashier's own expense is paid by the Owner. |
| `POST /api/expenses/:id/cancel` | Submitter | Only while `requested` |

Expense categories come from `settings` and start as Meeting, Administration, Charity and Other; the Owner can edit the list.

### 5.6 Corrections

No one deletes or edits a posted payment, repayment, expense or cash entry. The Cashier asks for a correction and the President approves it. The Owner approves only when the entry is the President's own.

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `POST /api/corrections` | C | `targetType`, `targetId`, `reason` (required) |
| `POST /api/corrections/:id/approve`, `/reject` | P (O for the President's own entries) | Approve creates a reversing row (negative effect, linked by `reverses_*_id`), marks the original `reversed`, undoes its allocations, and notifies the member. The Cashier then records the right entry as a normal new one. |
| `GET /api/corrections` | O, P, C |  |

### 5.7 Cash book, fund and reports

| Endpoint or screen | Who | What it does |
| --- | --- | --- |
| `PUT /api/settings/opening-balance` | O | Sets opening cash and bank once, before any other entry, as `opening` cash entries |
| `GET /api/cashbook?account=&from=&to=` | O, P, C | Entries with a running balance per account |
| `GET /api/fund` | All | Group balance. M gets the total only; O, P, C also get cash, bank and loans outstanding. |
| `GET /api/reports/statement?memberId=&from=&to=` | O, P, C; M own | Dues, payments, loans and repayments in date order |
| `GET /api/reports/collection?period=` | O, P, C | Expected, collected, pending per member |
| `GET /api/reports/fund-position` | O, P, C | Cash, bank, loans outstanding, expenses by category for a period |

Reports are shown on screen and printed to PDF from the browser; Excel export comes later. The check that must always hold: opening balance plus all `in` entries minus all `out` entries equals the fund balance.

### 5.8 Notifications and audit log

| ID | Requirement |
| --- | --- |
| NOTE-01 | In-app only. `GET /api/notifications` and `POST /api/notifications/read`. A badge shows the unread count. |
| NOTE-02 | Created for: payment recorded, verified, rejected or disputed; loan requested, decided, disbursed, repayment recorded, closed; expense requested, decided, paid; correction approved; role or status change. |
| NOTE-03 | Reminders for dues (3 days before the due date and when overdue) and installments are created on demand by `ensureReminders()`, keyed on member, type, item and date so they are never duplicated. |
| AUD-01 | Logged: login (success and failure), logout, password change, member create and change, rule change, every create, decision, verification and correction, and settings changes. Each row holds who, what, when, before and after. |
| AUD-02 | `GET /api/audit?entity=&actor=&from=`: O sees all; P sees loans, expenses, payments, corrections and member changes; C and M see only their own actions. |

### 5.9 Other income and transfers (Release 2)

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `POST /api/cashbook/income` | O, P, C | `account` (`cash`, `bank`), `amountPaise`, `source` (1 to 60 characters, required), `entryDate` (not in the future). One `in` entry, category `income`. |
| `POST /api/cashbook/transfers` | O, P, C | `from`, `to` (different), `amountPaise`, `entryDate`. Two entries sharing one source id: `out` on `from`, `in` on `to`, category `transfer`. The `from` account's own balance must cover it (`insufficient_funds`). The fund total does not change. |

Corrections (5.6) reverse an income entry as one entry and a transfer as both legs together.

### 5.10 Monthly closing (Release 2)

Table `period_closings`: period (unique), status (`draft`, `submitted`, `closed`), opening, receipts, payments, expected and counted cash and bank, difference note, prepared_by, reviewed_by, closed_at.

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `GET /api/closing`, `GET /api/closing/:period` | O, P, C | List and detail with the computed figures |
| `POST /api/closing/:period` | C (O, P) | Prepare or update a draft: counted cash and bank balance, note for any difference |
| `POST /api/closing/:period/submit` | C (O, P) | Moves to `submitted` |
| `POST /api/closing/:period/confirm` | O, P, never the preparer | Closes and locks the period; notifies O, P, C (`closing_complete`) |

Opening plus receipts minus payments must equal the expected closing for each account. After closing, any entry dated in the period is refused (`period_closed`); a fix is an `adjustment` cash entry in the open month with a reason.

### 5.11 Reports and export (Release 2)

New: `GET /api/reports/dues-aging`, `/loan-register`, `/expense-register`, `/annual` (O, P, C). Each report, new and existing, is also available as `.xlsx` (`?format=xlsx`) with the same totals as the screen. Browser Print / Save as PDF stays.

### 5.12 Attachments (Release 2)

Table `attachments` (owner_type: `payment`, `expense`, `loan`; owner_id; filename; mime; size_bytes; data; uploaded_by), insert-only. `POST /api/attachments` (multipart, up to 3 per record, JPG/PNG/PDF, 2 MB each, type checked by content), `GET /api/attachments/:id` (the record's owner, O, P, C only; audited). Replaces "Attachments: not in the MVP" in section 1.

### 5.13 Announcements and voting (Release 2)

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `GET/POST /api/announcements`, `POST /api/announcements/:id/end` | all read; O, P write | Title, text up to 1,000 characters, optional end date, pin; a notification to all members |
| `GET/POST /api/proposals`, `GET /api/proposals/:id` | all read; O, P create | Title, description, window, quorum % (default 50), approval % (default 50). Eligible voters snapshotted at opening. |
| `POST /api/proposals/:id/vote` | eligible members | `choice` (`yes`, `no`, `abstain`); one per member, final. 409 if already voted, 403 if not eligible, 409 outside the window. |

Result, once at the end of the window: **Passed** (turnout at or above quorum and yes above the approval % of yes plus no), **Not passed**, or **Expired** (turnout below quorum). Who voted what is visible to O and P; others see counts. No money moves.

### 5.14 Fines and investments (Release 2)

| Endpoint | Who | What it does and the rules |
| --- | --- | --- |
| `GET/POST /api/fines`, `GET /api/fines/:id` | O, P create and read all; C read all; M own | Member, reason, amount, due date |
| `POST /api/fines/:id/payments` and the confirm, verify, reject, dispute steps | C, P, O record; same rules as payments (ROLE-04) | One cash `in` entry, category `fine`, receipt number |
| `POST /api/fines/:id/waive`, `/waive/approve`, `/waive/reject` | O or P asks; the other of O, P decides | Reason required; nobody approves their own |
| `GET/POST /api/investments`, `GET /api/investments/:id` | O, P write; C read; M group total only | Type, name, amount, date, expected maturity |
| `POST /api/investments/:id/decision` | the other of O, P | Approve (balance checked under the fund lock, one `out` entry, category `investment`) or reject |
| `POST /api/investments/:id/value`, `/return` | O, P | Update the value (audited); record a return or redemption (one `in` entry, category `investment_return`) |

### 5.15 Release 3: client feedback of 2026-12-08

Source: the client's 15 change requests; decisions in SPEC section 11 (confirmed with the user on 2026-12-08). Where this section and an earlier one differ, this section wins.

**Roles and access.** Roles: `chairman`, `vice_chairman`, `cashier`, `member`; a person may hold several (table `member_roles`). `owner` and `president` no longer exist. The Chairman can use every module. The Vice Chairman can use every module, but each write is stored as a `pending_changes` row (what, who, payload, reason) and applied by the Chairman's approval; rejecting it leaves the books unchanged; the Vice Chairman and the Chairman are told. A person never approves their own entry.

**Loans.** Request, then Chairman approves (may lower the amount), then Cashier disburses. At disbursement: file charge = round-half-up(5% of the approved amount); member receives approved minus charge; the charge is a separate `loan_fees` row and a cash-book income entry (category `file_charge`) so it shows on the member's account and the UGFF account. The member repays only the net amount (approved minus charge); the schedule and the outstanding balance are for that net amount.

**Late fee.** From the 6th of the month, a contribution still unpaid earns ₹50 per day until fully paid. Shown on the member's dues and the Cashier's collection screen as a separate line; collected through the normal payment flow.

**Account adjustments and payment edits.** The Chairman adds or deducts an amount on a member's account with a reason. Any payment may be corrected from its own screen: adjust (signed correction line), edit (reverse and re-enter, linked) or delete (reverse and hide from totals). The history of every step stays visible.

**Investments.** Several can be open at once; each can be closed; a return from a closed investment is recorded against it. Chairman records and approves (a Vice Chairman's entry is held for the Chairman).

**Member dashboard.** Eight figures only (SPEC section 11, item 12).

**Acceptance tests (Release 3).**
- AT-26: no screen or string says "Namaste", and no screen or API accepts the role `owner` or `president`.
- AT-27: the Chairman can do everything the Owner could; the Vice Chairman's write changes nothing until the Chairman approves, and a rejection changes nothing.
- AT-28: one person with Cashier and Vice Chairman can do both, and still cannot approve their own entry.
- AT-29: approve 10,000 gives the member 9,500 and 500 as a file charge on the member and UGFF accounts; a Chairman cut to 8,000 gives charge 400 and receipt 7,600; the member repays 9,500 (not 10,000): the schedule and outstanding balance total the net amount.
- AT-30: a contribution unpaid on the 5th has no fee; on the 6th it is ₹50, on the 10th it is ₹250, and it stops growing the day it is paid; loan repayments earn no fee.
- AT-31: a Chairman adjustment moves exactly one member's balance and the fund once; edit, adjust and delete keep the full history and never remove a row.
- AT-32: the member dashboard shows exactly the eight figures, matching the loans and dues records.
- AT-33: two investments open at once, one closed, and a return recorded against it; the fund moves only by the cash entries.

### Data model additions (Release 2)

| Table | Key columns | Notes |
| --- | --- | --- |
| `payment_allocations` (changed) | + reversed_at, reversed_by_correction_id | Corrections mark rows reversed; `DELETE` rejected by trigger |
| `cash_entries` (changed) | category also `income`, `transfer`, `fine`, `investment`, `investment_return`, `adjustment` now writable | Transfer legs share source type `transfer` and one source id |
| `period_closings` | see 5.10 | Unique on period |
| `attachments` | see 5.12 | Insert-only |
| `announcements` | title, body, pinned, ends_on, created_by | |
| `proposals`, `proposal_voters`, `proposal_votes` | proposal: title, description, opens_at, closes_at, quorum_percent, approval_percent, result; votes unique on (proposal, member) | Voter snapshot kept |
| `fines`, `fine_payments` | fine: member_id, reason, amount_paise, due_date, status (`unpaid`, `paid`, `waived`), waiver fields; payments mirror `loan_repayments` | |
| `investments`, `investment_events` | investment: type, name, amount_paise, invested_on, matures_on, status, created_by, decided_by; events: value updates and returns | |

The database now has 28 tables or so; the exact count is whatever the migrations create.

### Release 2 acceptance tests (every one must pass before real money)

| ID | Test | Pass when |
| --- | --- | --- |
| AT-17 | Allocations kept | Correcting a payment leaves its allocation rows, marked reversed; dues owe the money again; `DELETE` on `payment_allocations` is rejected |
| AT-18 | Income and transfers | Income raises the fund by its amount; a transfer leaves the fund total unchanged and moves the two accounts; a transfer above the source account's balance gives 422; the AT-13 random sequence holds with both |
| AT-19 | Monthly closing | Opening + receipts − payments equals the expected closing; the preparer cannot confirm; an entry dated in a closed month is refused; an adjustment in the open month works |
| AT-20 | Reports and Excel | The four new reports reconcile with the existing ones; an `.xlsx` has the same totals as the screen; a member gets 403 |
| AT-21 | Attachments | A file with a wrong type or over 2 MB is refused; a member cannot read another member's file; every read is audited |
| AT-22 | Voting | Only voters in the snapshot vote; one vote each; the result follows the quorum and approval %; a vote after the window is refused; a late joiner is not eligible |
| AT-23 | Fines | A paid fine has one `in` entry and a receipt; a waiver needs a second person; a member sees only their own fines |
| AT-24 | Investments | Nobody approves their own; approval above the balance gives 422; a return creates one `in` entry; the fund invariant holds |
| AT-25 | Announcements | O and P post; every member sees it; an ended one disappears from Home |

## 6. Screens & Navigation

The app has 24 routes. Each role lands on its own home (`/dashboard`) and sees only the menu items it may use; a URL a role may not open shows a "not allowed" page and the API refuses it anyway.

| Route | Roles | Content and actions |
| --- | --- | --- |
| `/login`, `/invite/[token]` | Public | Login; set password and language from an invite |
| `/dashboard` | All | **Owner:** members, collected vs expected this month, fund balance, loans outstanding, own pending approvals, alerts. **President:** approval queue (loans, expenses, corrections, verifications), fund overview. **Cashier:** today's collections, payments awaiting verification, overdue list, "Record payment" button. **Member:** this month's due and status, pending total, last payments, loan balance, group balance. |
| `/members`, `/members/[id]` | O, P, C | List with dues status; detail with dues, payments, loans. Owner can edit, change role, deactivate, create invite and add contribution rules. |
| `/members/new` | O | Form: name, email, phone, role, starting contribution, effective month |
| `/dues` | All (M own) | Month selector; per-member amount, paid, balance, status |
| `/payments`, `/payments/new`, `/payments/[id]` | O, P, C; M own | List, record form, detail. On a member's own pending payment: **Confirm** and **Dispute**. O and P see **Verify** and **Reject**. |
| `/receipts/[id]` | O, P, C; M own | Printable receipt |
| `/loans`, `/loans/new`, `/loans/[id]` | All (M own) | Request form; detail with status timeline, installments and repayments. Approver sees the decision form with an installment builder (equal split by default, editable). Cashier sees **Disburse** and **Record repayment**. |
| `/expenses`, `/expenses/new`, `/expenses/[id]` | O, P, C; M if enabled | Request form, approval, payment record |
| `/corrections` | O, P, C | Cashier raises a request; President approves or rejects |
| `/cashbook` | O, P, C | Entries by account and date with running balance |
| `/reports` | All (M own) | Member statement, collection summary, fund position; print to PDF |
| `/notifications` | All | List, mark read |
| `/profile` | All | Phone, address, emergency contact, language, change password |
| `/settings` | O | Due day, default contribution, expense categories, optional loan limits, opening balance, member-expense switch |
| `/audit` | O, P, C, M (scoped) | Filterable log with before and after values |

**Interface rules**

1. Mobile first: one column, bottom navigation with at most 5 items per role, tap targets at least 44 px.
2. Amounts show as ₹ with Indian grouping (₹1,00,000). Dates show as DD-MM-YYYY in IST.
3. A language switch (English or Hindi) is in the profile and applies at once; it is saved on the member.
4. Server errors appear next to the field they belong to; a failed action never loses what was typed.
5. Approve, verify, reject, disburse and reverse each ask for confirmation and show the amount and the member's name.
6. Every list has a loading state and an empty state; a member with no loan sees a short line, not a blank page.

## 7. Non-Functional Requirements & Free Deployment

The app must be safe with real money and cheap to keep alive; it does not need to be fast at scale. Free plans have no uptime promise, which this group accepts.

| Area | Requirement |
| --- | --- |
| Secrets | `DATABASE_URL` and `SESSION_SECRET` live only in Vercel environment variables and a local `.env` that is git-ignored. The repository is private. |
| Passwords | argon2id or bcrypt with a per-password salt; never logged; never returned by any endpoint |
| Injection and input | All queries go through Drizzle with parameters. Every request body, query and path parameter is parsed by Zod before use. |
| Transport | HTTPS only; cookies are Secure and httpOnly |
| Data minimised | Only name, email, phone, address and emergency contact are stored. No card numbers, UPI PINs or bank logins. No analytics trackers. |
| Transactions | Every money write and its audit row commit together or not at all |
| Concurrency | Two people verifying the same payment must not double-post: update with a status check (`WHERE status = 'pending_verification'`) and treat zero rows as 409 |
| Performance | A list of up to 200 rows renders in under 2 seconds on a 4G phone once the database is awake. The first request after idle may take longer. |
| Compatibility | Current Chrome on Android and Safari on iPhone; works at 360 px width |
| Accessibility | Body text at least 16 px; contrast at least 4.5 to 1; every field has a label |
| Backup | The database has no cheap backup on Free that I verified. A script `scripts/export.ts` dumps all tables to a dated file; the Owner runs it monthly and keeps the file. |
| Errors and logs | Each request gets an id shown in error messages; Vercel's log viewer is the log. Secrets and passwords never appear in logs. |

**Deployment steps (all on free plans)**

1. Create a private GitHub repository for the project.
2. Create a Neon project on the Free plan, in the region closest to India that it offers, and copy its pooled connection string.
3. Import the repository into Vercel (Hobby), set the two environment variables, and choose the function region nearest the database.
4. Run the Drizzle migrations against Neon from your computer, then run `scripts/setup-owner.ts` once to create the Owner and the seed contribution rules.
5. Open the `vercel.app` address, log in as the Owner, set the opening balance, and invite the members.

**Free-plan limits and what they mean here**

| Limit | Value | Effect on UGFF |
| --- | --- | --- |
| Vercel Hobby use | [Non-commercial, personal use only](https://vercel.com/docs/limits/fair-use-guidelines) | A private group managing its own savings is the intended case, but confirm you are comfortable with it. If not, Pro is the paid alternative. |
| Neon Free storage | [1 GB per project](https://neon.com/faqs/free-plan-limits-and-quotas) | Years of data for 11 members fit easily |
| Neon Free compute | [100 CU-hours a month; scales to zero after 5 minutes idle](https://neon.com/faqs/free-plan-limits-and-quotas) | Light use stays within the allowance; expect a short wait on the first request after idle |
| Neon at the limit | Writes that add storage fail; no overage is billed | The group would be blocked, not charged |

I did not verify Vercel's function time limits, bandwidth limits or Neon's backup window; check these on first deploy.

## 8. Build Order & Acceptance Tests

Build in ten steps, each ending in something the group can use or you can test. Do not start step 7 (loans) before step 5 (payments) passes its tests, because loans reuse the same verify and cash-book logic.

1. **Setup:** Next.js with TypeScript, Drizzle, Neon connection, an empty app deployed to Vercel. Done when `/api/health` on the live site reads the database.
2. **Schema:** all 16 tables, enums, checks and the insert-only triggers; a seed script. Done when migrations run on an empty database and an `UPDATE` on `cash_entries` fails.
3. **Auth:** `setup-owner` script, invites, login, sessions, lockout, `requireRole`, audit helper.
4. **Members and settings:** member screens, contribution rules, opening balance, profile and language.
5. **Dues and payments:** `ensureDues`, record, confirm, dispute, verify, reject, receipts, cash entries.
6. **Dashboards and notifications:** the four role homes, member views limited to own data, notification list and reminders.
7. **Loans:** request, decision with installment schedule, disburse, repayments, closure.
8. **Expenses and corrections.**
9. **Cash book, reports and audit screen.**
10. **Polish:** Hindi translations, accessibility pass, export script, a trial month with the group using test money.

**Acceptance tests** (every one must pass before real money is entered)

| ID | Test | Pass when |
| --- | --- | --- |
| AT-01 | A member calls an Owner, President or Cashier endpoint, and reads another member's payment | 403, and no data in the body |
| AT-02 | Roles | Only an Owner can change roles; the last active Owner cannot be demoted or deactivated |
| AT-03 | Contribution rules | Sep 2024 gives ₹500 and Oct 2024 gives ₹1,000 for a seeded member; a member with their own rule gets that amount |
| AT-04 | Due date | A payment on the 4th is on time; the same unpaid balance on the 5th shows overdue |
| AT-05 | Cashier records a payment | It is `pending_verification` and changes no due, balance or cash entry |
| AT-06 | Member confirms | Status `verified`, receipt number set, due reduced, one `in` cash entry. The Cashier cannot verify their own entry. A repeated (`method`, `reference`) gives 409. |
| AT-07 | Two verify calls at the same moment | Exactly one cash entry exists |
| AT-08 | Loan request and decision | Approval with installments that do not add up to the approved amount gives 422; approving your own request gives 403; an amount above the fund balance gives 422 |
| AT-09 | Loan life | Disbursing needs approval; repayments reduce the balance; over-repaying is refused; a zero balance closes the loan |
| AT-10 | Expense | An unapproved expense cannot be paid; an approved one creates one `out` entry |
| AT-11 | Correction | Approval adds reversing rows and marks the original `reversed`; the original amounts stay unchanged; totals update |
| AT-12 | Direct SQL `UPDATE` or `DELETE` on `cash_entries` and `audit_log` | Rejected by the database |
| AT-13 | Fund check | Opening balance plus all `in` minus all `out` equals `/api/fund` |
| AT-14 | Member views | Statement and lists show only own rows; `/api/fund` gives a member the total only |
| AT-15 | Login safety | 5 wrong passwords lock for 15 minutes; an invite works once; a deactivated member's session stops working |
| AT-16 | Language and layout | Hindi persists after logout and login; amounts show Indian grouping; every screen is usable at 360 px |

Release 2 adds steps 12 to 14 and acceptance tests AT-17 to AT-25 (section 5.14), to pass before real money like the rest.

Hosting facts in Section 1 and Section 7 were taken from the linked vendor pages on 29 Nov 2026 and can change; recheck before deploying.
