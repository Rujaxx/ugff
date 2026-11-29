# UGFF MVP — User Stories by Role

Derived from `UGFF - Functional Requirements Document (FRD) for MVP.md`. No new scope: every story maps to FRD requirements (IDs in brackets), the build step (S1–S10 in `PLAN.md`) and the acceptance tests (AT-xx) that prove it. Group decisions (see `SPEC.md` section 9) override the FRD where they differ. Anything still unconfirmed is listed in section 7 with the default assumed here.

## 0. System principle: UGFF is a record book, not a payment platform

- **No money moves through the app.** Cash, UPI and bank transfers happen between people outside it. The app never sends, collects or holds money.
- **Decisions are made in person** (a loan approved at a meeting, an expense agreed, a payment received by hand). Afterwards a member **records the outcome** in the app so the group has one trusted, auditable history.
- So in these stories: "approve", "disburse", "pay" and "verify" mean **record that it was approved / handed over / paid / checked**. Each entry keeps who recorded it, when, and the details the group agreed.
- **Member confirmation is an Owner setting** (`Require member confirmation`, in Settings). **ON:** a recorded payment or loan repayment waits for the member to confirm (or the Owner/President to verify) before it counts. **OFF:** it counts the moment the Cashier records it. Either way the member can **dispute** an entry, even after it is verified; a dispute does not reverse it by itself, it flags it for the Owner and President (MEM-22).
- Rules that block self-recording (ROLE-03, ROLE-04) stay for now as audit-trail protection, but they are **not** payment safeguards. Special cases that only existed to move money safely (for example, "the Owner pays the Cashier's own expense") are relaxed below. See section 7.

## 1. How to read this

- **Roles:** Owner (O), President (P), Cashier (C), Member (M). Everyone contributes, so **O, P and C also have every Member story** (MEM-xx). Those are written once in section 3.
- **Story id:** `MEM-`, `CAS-`, `PRE-`, `OWN-` + number. Tags: `[FRD ref] · Sx · ATxx`.
- **Flow:** the numbered steps for that story; "→ ROLE" marks a hand-off to another role's story.
- **Status words:** payments: `pending_verification → verified | rejected | reversed`. Loans: `requested → approved | rejected → disbursed → closed` (or `cancelled`). Expenses: `requested → approved | rejected → paid` (or `cancelled`).

### Shared criteria (apply to every story, not repeated)
1. Phone-first: usable at 360 px, one column, 44 px targets, body text ≥ 16 px.
2. Amounts show as ₹ with Indian grouping (₹1,00,000); dates DD-MM-YYYY in IST.
3. Language follows the member's saved choice (English or Hindi), applied at once.
4. Every write is checked on the server for session, role and ownership; wrong role or someone else's record gives 403 with no data.
5. Every money or state change writes an `audit_log` row in the same transaction.
6. Every list has loading and empty states; a failed action never loses what was typed.
7. Approve, verify, reject, disburse and reverse each ask for confirmation showing the amount and the member's name.
8. The affected person gets an in-app notification for each state change (NOTE-02), and a generic phone push if they turned alerts on (section 6C).

### Who approves whom (ROLE-03)
| Request made by | Approved by |
| --- | --- |
| Member, Cashier | President |
| President | Owner |
| Owner | President |
Nobody approves their own request. Corrections: Cashier asks, **President** approves; **Owner** approves only when the entry is the President's own.

---

## 2. Feature-to-role map (who does what)

| Feature | Member | Cashier | President | Owner |
| --- | --- | --- | --- | --- |
| Account and profile | own | own | own | own + manages all members |
| Dues | sees own | sees all, overdue list | sees all | sees all, sets rules |
| Contribution payment | confirms (if the setting is on) and can dispute any time | records | verifies or rejects (setting on); handles disputes | verifies or rejects (setting on); sets the setting; handles disputes |
| Loan | requests, repays (in person), confirms entries | records disbursement and repayments | records the decision (not own) | records the President's decision; may record any disbursement |
| Expense | requests (if enabled) | requests, records payment | records the decision (not own) | records the President's decision; may record any payment |
| Correction | sees effect | requests | approves or rejects | approves President's own entries |
| Cash book, reports | own statement | all | all | all |
| Settings, roles, invites | — | — | — | all |
| Audit log | own actions | own actions | scoped | everything |

---

## 3. Member stories (MEM) — also apply to O, P, C

### 3.1 Account and profile
**MEM-01 — Join through an invite** `[AUTH-02, AUTH-03] · S3 · AT-15`
As an invited member, I want to open my invite link and set a password and language, so that I can use the app without public sign-up.
Flow: 1) Owner shares the link by WhatsApp (→ OWN-04). 2) I open `/invite/[token]`. 3) I choose a password (≥ 10 characters) and a language. 4) I land on my dashboard.
Accept: link works once and only within 7 days; a used or expired link shows a clear message; a password under 10 characters shows an error under the field.

**MEM-02 — Log in and log out** `[AUTH-04, AUTH-05] · S3 · AT-15`
As a member, I want to log in with my phone number and password, so that I see my own data.
Flow: 1) Enter my 10-digit phone number and password. 2) On success I reach my role's dashboard. 3) Logout ends the session.
Accept: five wrong passwords lock the account for 15 minutes with a clear "try again later" message; the session lasts 14 days; a deactivated member's session stops working at once.

**MEM-03 — Recover access** `[AUTH-06] · S3`
As a member who forgot my password, I want to ask the Owner for a new invite link, so that I can set a new password.
Flow: 1) I contact the Owner outside the app. 2) Owner reissues an invite (→ OWN-05). 3) I follow MEM-01 again.
Accept: older invites for me stop working.

**MEM-04 — Change my password** `[POST /api/me/password] · S3`
Flow: enter current password, new password (≥ 10 characters). Accept: my other sessions end; current session stays.

**MEM-05 — Edit my profile and language** `[PATCH /api/me, UI rule 3] · S4 · AT-16`
Flow: edit phone, address, emergency contact, language. Accept: I cannot change my role or status; Hindi persists after logout and login.

### 3.2 Dues
**MEM-10 — See what I owe this month** `[DUE-01…05] · S5, S6 · AT-03, AT-04`
As a member, I want to see this month's due, what I have paid and the status, so that I pay on time.
Flow: 1) Open Home or Dues. 2) See amount due, paid, balance and status (`upcoming`, `due`, `overdue`, `partial`, `paid`).
Accept: amount follows my contribution rule for the month; paid up to and including the 5th is on time; unpaid from the 6th shows overdue (updated automatically); I only ever see my own rows.

**MEM-11 — Pay ahead** `[DUE-06] · S5`
Accept: I can have payments allocated to dues up to 3 months ahead; beyond that the app refuses with a clear message.

**MEM-12 — See my dues history by month** `[GET /api/dues] · S5`
Flow: month switcher; each month shows amount, paid, balance, status.

### 3.3 Contribution payments (my side)
**MEM-20 — Be told a payment was recorded for me** `[NOTE-02] · S5, S6`
Flow: Cashier records my cash/UPI/bank payment (→ CAS-02); I get a notification. **Setting ON:** it shows as `pending_verification` and does **not** change my due yet (AT-05); I confirm it (MEM-21). **Setting OFF:** it is `verified` at once and my due is reduced immediately; I can still dispute it (MEM-22).

**MEM-21 — Confirm a payment (only when the Owner has turned confirmation on)** `[POST /payments/:id/confirm; setting require_member_confirmation] · S5 · AT-06`
As a member, I want to confirm a payment I really made, so that it is posted and I get a receipt, when the group wants that extra check.
Flow: 1) Open the notification. 2) Check amount, method, reference, date. 3) Tap Confirm (confirmation sheet shows amount and my name).
Accept: only exists while the setting is ON; status becomes `verified`; receipt number `UGFF-YYYY-NNNN` is created; my due is reduced; one `in` cash entry exists; I can only confirm my own payment. **Setting OFF:** there is no confirm step; the Cashier's entry is posted as `verified` in the same transaction (receipt number, dues allocated, cash entry), the audit log records that it was auto-verified by the recorder's entry, and the Cashier's own-entry rule (CAS-03) is not needed because nothing waits for a second person. Changing the setting affects only entries recorded afterwards; entries already pending stay pending and are still confirmed or verified.

**MEM-22 — Dispute a payment** `[POST /payments/:id/dispute] · S5`
As a member, I want to say a recorded payment is wrong, at any time, so that the group looks into it.
Flow: 1) Open the payment (pending or already verified). 2) Tap Dispute and write a note (required). 3) Owner, President and the recorder are notified (→ PRE-05 / OWN-09).
Accept: a pending payment stays pending (no cash entry). A **verified** payment stays verified and counted but is flagged "Disputed"; it is not reversed automatically. The Owner or President resolves it: clear the flag (entry was right) or open a correction (→ CAS-10, PRE-06) that reverses it. I am told the outcome. Only my own payment; one open dispute per payment.

**MEM-23 — See a payment rejected** `[reject] · S5`
Accept: I get a notification with the reason; nothing changed in my dues or the cash book. (Default: Cashier records a corrected payment, see CAS-02.)

**MEM-24 — See my receipt and download it as a JPG** `[payment detail; client-side image] · S5`
Flow: 1) Open a verified payment (→ detail screen S12). 2) The detail shows the receipt details: receipt number, member, amount, method, reference, periods covered, date, recorded by. 3) Tap "Download receipt (JPG)".
Accept: no separate receipt page and no PDF; the JPG is generated in the browser from the same details, named `UGFF-2026-0042.jpg`; on phones the share sheet is offered where the browser supports sharing files, otherwise a normal download; only for verified payments; only my own (staff can download any).

**MEM-25 — List my payments** `[GET /api/payments] · S5 · AT-14`
Accept: filters by period and status; only my rows.

### 3.4 Loans (my side)
**MEM-30 — Ask for an interest-free loan** `[POST /api/loans] · S7`
Flow: 1) Enter amount, purpose, number of installments wanted. 2) Submit. 3) The approver is notified (→ PRE-02, or OWN-10 if I am the President).
Accept: refused with a clear message if I already have an active loan (requested, approved or disbursed): I can apply again only after it is fully repaid; other members can still apply while someone else has an active loan; refused if an optional group limit is set and exceeded; status `requested`.

**MEM-31 — Cancel my request** `[POST /loans/:id/cancel] · S7`
Accept: only while `requested`.

**MEM-32 — See the decision** `[decision] · S7 · AT-08`
Accept: approved shows approved amount and installment dates and amounts; rejected shows the reason.

**MEM-33 — Follow my loan** `[GET /loans/:id] · S7 · AT-09`
Accept: timeline (requested, approved, disbursed, closed), installments with overdue marking, repayments, outstanding balance.

**MEM-34 — Confirm or dispute a repayment** `[loan-repayments confirm/dispute] · S7`
Same rules as MEM-21 and MEM-22 for repayments, including the setting: with confirmation ON the repayment waits for the borrower (or Owner/President); with it OFF it counts at once; the borrower can dispute either way. Accept: only verified repayments reduce the outstanding balance; repayments go to the oldest unpaid installment first.

**MEM-35 — Be told my loan is closed** `[closure notice] · S7 · AT-09`
Accept: at zero balance the loan becomes `closed` and I get a notice.

### 3.5 Expenses, group view, reports
**MEM-40 — Submit an expense (only if the Owner enabled it)** `[POST /api/expenses, members_can_submit_expenses] · S8`
Accept: category, amount, purpose; I can cancel while `requested`; I see only my own expenses.

**MEM-50 — See the group balance** `[GET /api/fund] · S6, S9 · AT-14`
Accept: members see the total only, not cash/bank split or loans outstanding.

**MEM-51 — My statement** `[reports/statement] · S9 · AT-14`
Accept: dues, payments, loans and repayments in date order, my rows only, printable to PDF.

**MEM-52 — Notifications and reminders** `[NOTE-01…03] · S6`
Accept: list, unread badge, mark read; reminders 3 days before the due date and when overdue, and for installments; never duplicated.

**MEM-58 — Turn on phone alerts** `[Web Push] · S6`
As a member, I want phone alerts when something needs me, so that I don't have to keep opening the app.
Flow: 1) Profile → Phone alerts. 2) On iPhone I first see "Install on iPhone: tap Share, then Add to Home Screen" and open the app from the Home Screen. 3) I tap Turn on; the phone asks permission. 4) I get a test alert. 5) I can turn it off any time; I can have several devices.
Accept: alerts are optional; text is generic ("You have an update in UGFF"), never a name or amount; tapping opens the right screen; a blocked permission shows how to re-enable it; the in-app list always has everything.

**MEM-53 — See my own audit trail** `[AUD-02] · S9`
Accept: only actions I took.

---

## 4. Cashier stories (CAS)

**CAS-01 — Cashier home** `[dashboard] · S6`
Shows today's collections, payments awaiting verification, overdue list, a "Record payment" button.

**CAS-02 — Record a member's payment** `[POST /api/payments] · S5 · AT-05, AT-06`
As the Cashier, I want to record money received from a member, so that it can be verified and posted.
Flow: 1) Tap Record payment. 2) Pick member, amount, method (cash/UPI/bank), reference (required for UPI and bank), date paid. 3) Review and confirm. 4) Setting ON: payment is `pending_verification` and the member is notified (→ MEM-20, MEM-21). Setting OFF: payment is `verified` immediately (receipt, dues and cash entry in the same transaction) and the member is notified (→ MEM-20, can dispute).
Accept: amount > 0; date not in the future; same method + reference twice gives a "duplicate" error; with no allocation chosen, money goes to the oldest unpaid dues; amount above all outstanding dues plus 3 advance months is refused; with the setting ON nothing changes in dues or cash book until verified; with it OFF everything posts at once, so the review screen says "This will be posted immediately".

**CAS-03 — Cannot verify my own entry** `[ROLE-04] · S5 · AT-06`
Accept: applies when member confirmation is ON. Verify is never offered to me for a payment I recorded; the API returns 403. It is posted only when the member confirms or another authorised person, preferably the President, verifies. When the setting is OFF the entry posts at once and the audit log marks it as auto-verified on entry. The audit log keeps every step in both modes.

**CAS-04 — Track payments awaiting verification** `[GET /payments?status] · S5, S6`
Flow: list by status; see which are pending, disputed, rejected.

**CAS-05 — Chase overdue dues** `[DUE-04] · S5, S6`
Accept: list of members with overdue balances for the month; I can see name, phone and dues only (not loans).

**CAS-06 — Disburse an approved loan** `[POST /loans/:id/disburse] · S7 · AT-09`
Flow: 1) Open an `approved` loan. 2) Enter method, reference, date. 3) Confirm (amount and borrower shown). 4) Loan becomes `disbursed`; one `loan_out` cash entry is created.
Accept: this records that the money was handed over outside the app; the loan must already be recorded as approved; the available balance (cash + bank) is checked again now and disbursement above it is refused (`insufficient_funds`); any of Owner, President or Cashier may record it, including when the borrower is the Cashier, because the entry is only a record. The borrower is notified and sees it in the loan timeline. The audit log shows who recorded it.

**CAS-07 — Record a loan repayment** `[POST /loans/:id/repayments] · S7 · AT-09`
Accept: same flow as CAS-02, including the confirmation setting (pending until the member confirms or Owner/President verifies when ON; counted at once when OFF); amount above the outstanding balance is refused; at zero the loan closes.

**CAS-08 — Pay an approved expense** `[POST /expenses/:id/pay] · S8 · AT-10`
Accept: records that an approved expense was paid outside the app; only `approved` expenses; one `out` cash entry; any of Owner, President or Cashier may record it, even for the Cashier's own expense, with the audit log showing who.

**CAS-09 — Submit an expense** `[POST /api/expenses] · S8`
Accept: category, amount, purpose; President approves (→ PRE-03).

**CAS-10 — Request a correction** `[POST /api/corrections] · S8 · AT-11`
As the Cashier, I want to ask for a wrong posted entry to be reversed, so that books stay correct without editing history.
Flow: 1) Pick the payment, repayment, expense or cash entry. 2) Write the reason (required). 3) Submit. 4) President decides (→ PRE-06). 5) On approval I record the right entry as a normal new one (CAS-02).
Accept: I cannot delete or edit a posted entry; the original amounts stay as they were.

**CAS-11 — View members (limited)** `[GET /api/members] · S4`
Accept: name, phone, this month's dues status; no role, loans or profile detail.

**CAS-12 — Cash book and reports** `[GET /cashbook, /reports/collection] · S9`
Accept: entries by account and date with running balance; collection report per member.

---

## 5. President stories (PRE)

**PRE-01 — Approval queue home** `[dashboard] · S6`
One list of everything waiting for me: loans, expenses, corrections, payments to verify, plus a fund overview.

**PRE-02 — Decide a loan request** `[POST /loans/:id/decision] · S7 · AT-08`
As the President, I want to approve or reject a loan with an installment schedule, so that the member knows exactly when to repay.
Flow: 1) Open a `requested` loan (not mine). 2) Approve: set approved amount (≤ requested) and installment dates and amounts (equal split by default, editable). Or reject with a note (required). 3) Confirm (amount and member shown). 4) Member is notified (→ MEM-32); Cashier disburses (→ CAS-06).
Accept: installments must add up exactly to the approved amount (else 422); approving my own request is refused (403); I have final authority on the approved amount; if the request is more than the available balance (cash + bank), approving the full amount is refused (422) and I can approve a lower amount that fits, or leave the request pending; a pending request shows me a "funds now available" badge once the balance covers it; no automatic approval.

**PRE-03 — Decide an expense** `[POST /expenses/:id/decision] · S8 · AT-10`
Accept: approve or reject (note required on reject); refused if amount exceeds the fund balance; not for my own expense.

**PRE-04 — Verify a payment without the member** `[POST /payments/:id/verify] · S5 · AT-06, AT-07`
Accept: allowed unless I recorded it; if another person verifies at the same moment, only one succeeds and exactly one cash entry exists.

**PRE-05 — Reject a payment or handle a dispute** `[reject, dispute notification] · S5`
Flow: 1) A member disputes (→ MEM-22), I am notified. 2) I check with the Cashier and member outside the app. 3) For a pending payment: reject with a reason, or verify. For an already verified payment: clear the dispute (it was right) or start a correction that reverses it (→ PRE-06).
Accept: reject needs a reason; no cash entry; member is notified; a verified payment is never changed except through a correction.

**PRE-06 — Approve or reject a correction** `[POST /corrections/:id/approve|reject] · S8 · AT-11`
Accept: approval adds reversing rows linked to the original, marks it `reversed`, undoes its allocations, and notifies the member; the original row's amounts never change; fund totals update. Corrections of my own entries go to the Owner (→ OWN-10).

**PRE-07 — See members, fund and loans** `[GET /members, /fund, /loans] · S4, S6, S9`
Accept: member list with dues status, full fund view (cash, bank, loans outstanding), all loans and payments.

**PRE-08 — Reports, cash book** `[reports, cashbook] · S9`
Accept: collection, fund position, statements for any member, printable.

**PRE-09 — Audit view (scoped)** `[AUD-02] · S9`
Accept: loans, expenses, payments, corrections and member changes, with before and after values.

**PRE-10 — My own requests go to the Owner** `[ROLE-03] · S7, S8`
As a President who needs a loan or expense, my request is decided by the Owner (→ OWN-10), never by me.

---

## 6. Owner stories (OWN)

### 6.1 Set-up and administration
**OWN-01 — Create the first Owner** `[AUTH-01] · S3`
Flow: run `setup-owner` once with the Owner's phone and password from environment variables (`OWNER_PHONE`, `OWNER_PASSWORD`); seed contribution rules (₹500 to Sep 2024, ₹1,000 from Oct 2024).
Accept: exactly one active Owner exists; the command can also reset the Owner's password (AUTH-06).

**OWN-02 — Set the opening balance** `[PUT /settings/opening-balance] · S4 · AT-13`
Accept: opening cash and bank set once, before any other entry, as `opening` cash entries.

**OWN-03 — Settings** `[/settings] · S4`
Last on-time day (default 5, so the 6th is overdue), default contribution, expense categories, optional loan caps (maximum amount or installments; empty means none), member-expense switch, **Require member confirmation of payments and repayments** (switch; default ON; applies to entries recorded after the change), group name. The one-active-loan rule is fixed, not a setting.
Accept: changes are audited; empty loan limits mean no limit.

**OWN-04 — Add a member and invite them** `[POST /api/members] · S3, S4`
Flow: 1) Enter name, phone (required), email (optional), role, starting contribution and effective month. 2) System creates the member, first rule and a 7-day invite link. 3) I share the link by WhatsApp (→ MEM-01).
Accept: a duplicate phone (or duplicate email, when given) gives a conflict error.

**OWN-05 — Reissue an invite** `[POST /members/:id/invite] · S3`
Accept: older invites for that member are cancelled.

**OWN-06 — Edit a member and change roles** `[PATCH /members/:id] · S4 · AT-02`
Accept: only I can change role or status; I cannot demote or deactivate the last active Owner; the group must always keep an active Owner, President and Cashier.

**OWN-07 — Deactivate a member** `[PATCH status] · S3, S4 · AT-15`
Accept: if they have open loans or unpaid dues I must confirm; their sessions end at once; no new dues from next month.

**OWN-08 — Set a contribution amount** `[POST /members/:id/contribution-rules] · S4 · AT-03`
Accept: effective from the first of a month, not in the past; existing dues unchanged; a member with no rule shows a warning to me.

### 6.2 Approvals and verification
**OWN-09 — Verify or reject a payment** `[verify, reject] · S5`
Same rules as PRE-04 and PRE-05.

**OWN-10 — Decide the President's own requests** `[ROLE-03] · S7, S8`
Accept: I approve or reject the President's loan, expense and corrections of the President's own entries; and my own requests are decided by the President.

**OWN-11 — Record a disbursement or expense payment** `[disburse, pay] · S7, S8`
Accept: same fields and cash entry as CAS-06 and CAS-08. I can record these whenever the Cashier is unavailable or it concerns the Cashier; there is no special Owner-only case.

### 6.3 Oversight
**OWN-12 — Owner home** `[dashboard] · S6`
Members, collected vs expected this month, fund balance, loans outstanding, my pending approvals, alerts (for example, a member without a contribution rule).

**OWN-13 — Full audit log** `[GET /api/audit] · S9`
Accept: I see everything, filterable by entity, actor and date, with before and after values.

**OWN-14 — Fund check and monthly backup** `[scripts/export.ts, check-fund] · S2, S10 · AT-13`
Accept: monthly export of all tables to a dated file; opening balance plus all `in` minus all `out` equals the fund balance.

---

## 6A. Bulk actions (make the Cashier's job easier)

**Design rules for every bulk action**
- A bulk action is a convenience over single actions, never a shortcut around them: it creates the same individual rows (one payment per member, one audit row per item) and tags them with one shared `batch_id`, so the audit log can show "recorded 9 payments in one go" and each item can still be corrected on its own.
- Always a review step first: a table of what will be created (member, amount, method, date) with a total, then one confirmation showing the count and total.
- Per-item results: items that fail (duplicate reference, over-allocation) are listed with a reason and the rest succeed; nothing is silently skipped. (Default; see section 7, question 9.)
- Phone-first: the list is a tap-to-select checklist with Select all, sticky total and one primary button.
- Limited to roles that can do the single action. Members never see bulk screens.

**CAS-20 — Record a month's collection in one sheet** `S5`
As the Cashier, I want to record everyone's payments for the meeting in one go, so that I don't enter eleven separate forms.
Flow: 1) Open "Collection sheet" for a month. 2) The list shows every active member with their due and balance, pre-filled with the due amount, method (default cash) and date. 3) I tick who paid, adjust amounts, methods and references where different. 4) Review the total and count. 5) Submit; each member gets a pending payment and a notification (→ MEM-21).
Accept: UPI/bank rows without a reference are flagged; duplicate method+reference is flagged per row; members already fully paid are shown greyed out; the whole batch shares one `batch_id`.

**CAS-21 — Record several loan repayments together** `S7`
Same sheet pattern for a loan repayment round: pick borrowers with due installments, tick, confirm.

**CAS-22 — Remind many members at once** `S6`
As the Cashier, I want to send an in-app reminder to all members with overdue dues, so that I don't chase each one.
Accept: choose members (default: all overdue), see the count, send; reminders are not duplicated for the same member and date (NOTE-03).

**CAS-23 — Print or share the month's collection list** `S9`
Accept: a printable list (paid, partial, pending per member) for meetings; same numbers as the collection report.

**PRE-20 / OWN-20 — Verify or reject several payments together** `S5`
Accept: tick several pending payments (not ones I recorded); verify all or reject all with one reason; each posts its own receipt and cash entry; items another person already verified are reported, not double-posted (AT-07).

**MEM-60 — Confirm all my pending entries in one tap** `S5`
Accept: only when member confirmation is ON. I see my pending payments in a list, tick or select all, and confirm; each can still be disputed individually.

**OWN-21 — Add many members at once** `S4`
As the Owner, I want to add the whole group from a list, so that setting up doesn't take eleven forms.
Flow: 1) Paste or upload name, phone, email (optional), role, starting contribution. 2) Review rows with errors flagged (missing or duplicate phone, duplicate email). 3) Confirm; each member gets an invite link; I copy all links in one go to share on WhatsApp.
Accept: only valid rows are created if I choose "skip invalid"; each member and invite is audited.

**OWN-22 — Change contribution amounts for many members** `S4`
Accept: pick members, enter new amount and effective month (first of a month, not in the past), review, confirm; existing dues unchanged.

---

## 6B. Transparency stories (members can see how the group works)

Goal: every member can trust the books without asking the Cashier. Visibility is decided: own data plus group totals only.

**MEM-54 — See my full trail** `S9`
Accept: my payments, loans and receipts, each with who recorded it and when, plus who verified, approved or confirmed it.

**MEM-55 — See why and when a decision was made on my request** `S7`
Accept: decision, note, decider and date appear on my loan or expense timeline.

**MEM-56 — Dropped.** You chose "own data plus group totals only", so there is no per-member status board; members never see another member's rows (FRD ROLE-05 stands). Group-level collection numbers (expected, collected, pending) are shown as totals only.

**MEM-57 — See group totals** `S6`
Accept: fund balance, total loans outstanding and total expenses this period, as numbers only (extends MEM-50).

**ALL — Every entry is traceable** `S9`
Accept: for any entry I may see, the screen shows recorded by, recorded at, last status change by whom; corrections show the original and the reversing entry together.

---

## 6C. Who is notified, and how

Every event creates an in-app notification (bell badge and Notifications list). Members who enabled phone alerts also get a generic push. Reminders come from the daily job (about 08:30–09:29 IST) and also on demand.

| Event | Who is told |
| --- | --- |
| Payment recorded | The member |
| Member confirms a payment (setting ON only) | The person who recorded it |
| Member disputes a payment (pending or verified) | Owner, President, and the recorder |
| Payment verified or rejected | The member and the recorder |
| Loan requested | The approver: President (Owner if the requester is the President) |
| Loan approved or rejected | The requester; on approval also the Cashier (to record disbursement) |
| Loan disbursed, repayment recorded, loan closed | The borrower |
| Expense requested | The approver (President; Owner if the requester is the President) |
| Expense approved, rejected or paid | The requester; on approval also the Cashier |
| Correction requested | President (Owner if it concerns the President's own entry) |
| Correction approved or rejected | The Cashier and the affected member |
| Role or status change | The member |
| Dues reminder: 3 days before the due date, and when overdue | Members with an unpaid balance (never duplicated) |
| Installment reminder | The borrower |
| Cashier sends reminders (CAS-22) | The selected members |
| Monthly backup reminder | The Owner |

Push text is generic and localised: "You have an update in UGFF" (informational) or "Something needs your attention in UGFF" (approvals, confirmations).

## 7. Decisions and defaults

| # | Topic | Status | Rule used in these stories |
| --- | --- | --- | --- |
| 1 | Disputed payment | Default | Owner or President rejects with a reason or verifies (PRE-05, OWN-09) |
| 2 | After a rejection | Default | Cashier records a corrected payment (CAS-02) |
| 3 | Cashier or President as borrower | **Decided** | No money moves, so any of Owner/President/Cashier may record disbursement or payment, even for the Cashier's own loan or expense; the audit log shows who. The President's own loan or expense is decided by the Owner (ROLE-03). |
| 4 | Same person, two roles | Default | One role each (FRD members table) |
| 5 | Dispute on a loan repayment | Default | Same as payments |
| 6 | Due date | **Decided** | On time through the 5th, overdue from the 6th, automatic |
| 7 | "Approve" as an in-app gate | Default | Records an in-person decision; the audit log keeps who and when; self-approval stays blocked as audit protection |
| 8 | Backdated entries | Default | The recorder enters the real date (not in the future); the recording time is stored separately and cannot be edited |
| 9 | Bulk actions on failure | Default | Per-item results with a failure list; each item audited and tagged with one `batch_id` |
| 10 | What members see of others | **Decided** | Own data plus group totals only |
| 11 | Loans | **Decided** | One active loan per member; balance checked at approval and disbursement; President may approve less or leave pending, with final authority |
| 12 | Cashier verifying own entry | **Decided** | Not allowed while member confirmation is ON; another authorised person, preferably the President. When the setting is OFF there is no verification step, so the entry posts on recording and the audit log shows who recorded it |
| 16 | Member confirmation of payments | **Decided** | Owner setting, default ON (keeps the earlier maker-checker decision; the Owner can switch it off). Applies to payments and loan repayments recorded after the change. Disputes are always possible, including after verification |
| 17 | Receipts | **Decided** | No separate receipt page and no PDF: receipt details are shown on the payment detail screen with a Download JPG button (made in the browser). Reports still have Print / Save as PDF |
| 13 | Contact details and login | **Decided** | Phone mandatory, unique and the only login; email optional contact info |
| 15 | Notifications | **Decided** | In-app list is the source of truth; optional phone alerts with Web Push (`web-push`, VAPID); one daily cron for reminders (Vercel Hobby: once a day, about an hour of drift); iPhone needs the app added to the Home Screen |
| 14 | Are Owner, President and Cashier also members? | **Decided** | Yes: each is one member with one role; they pay dues, appear on the collection sheet, and can request loans and expenses (approved by someone else per ROLE-03) |

## 8. Using these stories

- Each story becomes one or more Playwright specs (phone first), named by story id (e.g. `MEM-21-confirm-payment.spec.ts`).
- Each AT-xx in the FRD must be covered by at least one story above; coverage table to be added when the specs exist.
- Screen-by-screen build specs (layout, actions, states, rules) are in section 9.
- Feature hand-offs to check first in the trial month: **payment** (CAS-02 → MEM-21 only when confirmation is on → receipt JPG), **loan** (MEM-30 → PRE-02 → CAS-06 → CAS-07 → MEM-35), **expense** (CAS-09 → PRE-03 → CAS-08), **correction** (CAS-10 → PRE-06).

---

## 9. Screen specifications (for development)

How to use: build each screen at 360 px first (section 9.2), then widen. "Story" ids link back to sections 3–6C. Copy lives in `messages/<lang>/<module>.json`; the module is named per screen. Anything not stated follows the shared components in 9.3. Routes added to the FRD's 24: `/approvals`, `/payments/collect`, `/members/import`.

### 9.1 Design direction

- **Aesthetic: "Refined ledger"**: calm, paper-like and utilitarian, with one editorial touch. A trustworthy account book you can read at a glance, not a fintech dashboard.
- **DFII 13** (Impact 3, Fit 5, Feasibility 4, Performance 4, Consistency risk 3). Restraint over spectacle: this is money records for friends, so clarity and trust beat novelty.
- **Differentiation anchor** (what is recognisable with the logo removed): *the ledger rule*. Titles sit above a short copper rule; amounts are set in a serif with tabular figures; lists of entries read like ledger lines with a right-aligned amount column and a running balance; the receipt is a paper slip with perforated top and bottom edges.
- **Brand (decided):** white and light grey surfaces, one copper accent from the logo, logo `ugff-logo.jpeg`. No violet, no gradients, no shadows beyond a 1 px hairline, no illustrations, no decorative motion.
- **Logo use:** full circular logo on the login and invite screens (96 px) and on the downloaded receipt image (64 px); a cropped building mark (`public/brand/ugff-mark.png`, to be cut from the logo) at 28 px in the top bar and for app icons. Dev task: crop the mark and generate 192/512 px icons from the logo.

**Tokens** (CSS variables in one file, fed from `lib/brand.ts`; contrast to be confirmed with a checker at build)

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#FFFFFF` | page background |
| `--surface` | `#F4F4F2` | cards, inputs, bottom sheets (light grey) |
| `--surface-2` | `#EAEAE7` | pressed state, skeletons |
| `--line` | `#DDDCD8` | 1 px hairlines and borders |
| `--ink` | `#1F1F1D` | body text |
| `--ink-muted` | `#5E5D58` | secondary text (≥ 4.5:1 on white and on `--surface`) |
| `--accent` | `#9A5B35` | copper: primary button fill, links, the ledger rule (about 5.3:1 with white text) |
| `--accent-soft` | `#F3E7DF` | accent tint for selected or highlighted rows |
| `--ok` / `--warn` / `--bad` / `--info` | `#1E6B4A` / `#8A5A00` / `#A12B2B` / `#2B5C8A` | statuses, always with an icon and a label |

**Icons:** one family only: Lucide outline icons (`lucide-react`), 1.75 px stroke, 20 px in lists and 24 px in the top bar and nav, always in the current text colour (status icons take the status colour). No emoji anywhere in the UI; the `[bell]`, `[eye]`, `[info]` marks in the wireframes below stand for icons.
**Type:** headings and money figures in **Noto Serif** (+ Noto Serif Devanagari); everything else in **Noto Sans** (+ Noto Sans Devanagari); both via `next/font`, subset, `font-display: swap`; tabular figures on for all money. Scale: 14 (meta) / 16 (body, minimum) / 18 / 22 (page title) / 28 (money hero) / 36 (rare). Line height 1.5 body, 1.3 headings, 1.6 for Hindi.
**Focus:** every interactive element shows a 2 px `--accent` outline with a 2 px offset when focused by keyboard (`:focus-visible`), at least 3:1 against both white and `--surface`; never removed, never hidden under the sticky bars (scroll padding matches their height). Icon-only controls (bell, back arrow, password show/hide, row chevrons, ⋯ menus) must have an accessible name (`aria-label`) from the `common` messages, in both languages.
**Space and shape:** 4 px scale; page gutter 16; card padding 16; radius 8 (inputs, cards, buttons), 16 on the top corners of bottom sheets; borders 1 px `--line`; no drop shadows (a sheet gets a 40% black scrim instead).
**Motion:** 150 ms ease-out for press, sheet and toast; one entrance on route change (content fades up 4 px over 150 ms); nothing else; respects `prefers-reduced-motion`.

### 9.2 Layout shell (every signed-in screen)

```
┌──────────────────────────────┐ 360 px
│ [mark]  Title            [bell]3 │ top bar 56 px, sticky, white, bottom hairline
│ ──                           │ the ledger rule: 2 px copper, 32 px wide under the title
│                              │
│   page content               │ 16 px gutters, single column
│                              │
│  [ Primary action (full w) ] │ sticky action bar, only on forms / detail screens
├──────────────────────────────┤
│ Home  Dues  …  …   Me        │ bottom nav 64 px + safe area, 5 items max
└──────────────────────────────┘
```
- Content bottom padding = nav height + action bar height + safe area, so nothing hides behind them.
- A back arrow replaces the mark on detail screens; the bell shows the unread count (capped at 99+) and opens `/notifications`.
- Nav items per role: **Member** Home · Dues · Loans · Alerts · Me. **Cashier** Home · Collect · Payments · Dues · Me. **President / Owner** Home · Approvals · Members · Cashbook · More (More: Loans, Dues, Expenses, Corrections, Reports, Audit, Settings (Owner), Profile).
- At 768 px and wider: the bottom nav becomes a 240 px left rail with the logo on top; content max-width 960 px, centred; card lists become tables; sheets become centred dialogs (480 px).
- Route changes keep the top bar and nav mounted; only the content swaps (`(app)/layout.tsx`).

### 9.3 Shared components (spec once, reuse)

| Component | Behaviour |
| --- | --- |
| **MoneyText** | `₹1,00,000` Indian grouping, Noto Serif, tabular figures, right-aligned in lists; amounts are never shown negative; direction is shown by an In or Out label |
| **StatusBadge** | Pill, 24 px high, icon + label, colour from the map below; never colour alone |
| **Field** | Visible label above, input 48 px high, hint under, error under in `--bad` with an icon; `aria-describedby`; focus moves to the first error on submit |
| **PhoneField** | Fixed "+91" chip, 10-digit input, `inputmode="numeric"`, `autocomplete="tel-national"`, first digit 6–9; spaces stripped; stored as `+91…` |
| **AmountField** | `₹` prefix, `inputmode="decimal"`, up to 2 decimals, converts to paise; grouping shown on blur; minimum ₹1 |
| **Button** | Primary = copper fill, white text; Secondary = white with copper text and hairline; Danger = `--bad` fill; 48 px high, full width on phones; pending state shows a spinner and disables; double-tap safe |
| **ConfirmSheet** | Bottom sheet: title (the action), amount in MoneyText, member name, one-line consequence ("This records that Asha paid ₹1,000 in cash"), Confirm and Cancel. Required for approve, verify, reject, disburse, record-paid, reverse and every bulk submit |
| **BulkBar** | Sticky bar above the nav: "{n} selected · ₹{total}" and the primary action; appears when at least one row is selected |
| **DataList** | Phone: stacked cards, one per entry: title + MoneyText on top, meta below, StatusBadge last. Tablet and up: table with the same columns. "Load more" button (keyset), never infinite scroll |
| **FilterSheet** | A chips row for quick filters (status) and a "Filters" button opening a bottom sheet (period, member, method); the active filter count is shown on the button |
| **Timeline** | Vertical dots and lines: step, who, when (DD-MM-YYYY, 24-hour time in IST), note |
| **Toast** | Bottom, above the nav, 4 s, `aria-live=polite`; errors stay until dismissed |
| **EmptyState** | One plain sentence + one next-step button; never a blank page |
| **Skeleton** | Grey blocks the exact shape of the content, shown from 100 ms |
| **ErrorState** | What went wrong in plain words, Retry button, request id in small text |
| **MemberPicker** | Opens a searchable bottom sheet (name or phone), recent members on top, 44 px rows |

**Status badge map.** Colour is reserved for what needs a look: `--warn` (waiting on someone), `--bad` (a problem), `--info` (in progress), `--accent` (an active loan). Completed or normal states (Paid, Verified, Closed, Approved correction, Paid expense) are **neutral**: grey text on `--surface` with a check icon, so problems stand out on long lists. `--ok` is used only for explicit positive signals that deserve attention, such as "Funds available now" and a matching installment total.
| Kind | Status → label, colour, icon |
| --- | --- |
| Due | upcoming → "Upcoming" neutral clock · due → "Due" info calendar · partial → "Part paid" warn half-circle · paid → "Paid" neutral check · overdue → "Overdue" bad alert |
| Payment | pending_verification → "Awaiting confirmation" warn clock · verified → "Verified" neutral check · rejected → "Rejected" bad cross · reversed → "Reversed" grey undo · disputed (member_response) → "Disputed" bad flag |
| Loan | requested → "Requested" warn · approved → "Approved" info · rejected → "Rejected" bad · disbursed → "Active" accent · closed → "Closed" neutral check · cancelled → "Cancelled" grey |
| Expense | requested warn · approved info · rejected bad · paid neutral check · cancelled neutral |
| Correction | requested warn · approved neutral check · rejected bad |

### 9.4 Screens

Each screen lists route · roles · stories · i18n module, then **Layout** (top to bottom at 360 px), **Actions**, **States**, **Rules** and **Wider** (768 px and up). The common loading, empty and error states of 9.3 apply unless a screen adds specifics.

#### S01 Login: `/login` · public · MEM-02 · `auth`
```
        [ ugff-logo 96px ]
   Unity Group for Financial Freedom
   ──
   Phone number
   [+91] [ 98765 43210        ]
   Password
   [ ••••••••••            [eye] ]
   [        Log in           ]
   English | हिन्दी
   Forgot password? Ask your Owner for a new link.
```
- **Layout:** logo centred, group name in Noto Serif 22, then the form; language toggle (English / हिन्दी) as two text buttons; the forgot-password line is plain text, not a link (no self-service reset).
- **Actions:** Log in (also on Enter). Show/hide password toggle (44 px target, labelled).
- **Rules:** phone is 10 digits starting 6–9; password required; wrong credentials show one message under the password field ("Phone number or password is incorrect") without saying which is wrong; after 5 failures show "Too many attempts. Try again in 15 minutes." with a countdown and a disabled form; the typed phone is kept on failure; an already signed-in user is redirected to `/dashboard`.
- **States:** submitting (button spinner); locked (inline `--warn` banner); server error (toast, form kept).
- **Wider:** a 400 px card centred on `--surface`.

#### S02 Accept invite: `/invite/[token]` · public · MEM-01 · `auth`
- **Layout:** logo, "Welcome, {name}" (from the invite), "Set a password to start", then Password (live checklist "At least 10 characters"), Confirm password, Language (segmented English / हिन्दी, default English), button "Set password and continue".
- **Actions:** submit creates the password, marks the invite used, signs in and lands on `/dashboard`.
- **Rules:** password ≥ 10 characters and both fields equal; the language applies at once; an invalid, expired or used link shows an ErrorState "This link has expired or was already used. Ask your Owner for a new one." and no form.
- **States:** checking the link (skeleton), invalid link, submitting.

#### S03 Home, Member: `/dashboard` · MEM-10, MEM-21, MEM-50, MEM-57, MEM-60 · `dues`, `payments`, `common`
```
[mark] Home                    [bell]2
──
Namaste, Asha
┌───────────────────────────┐
│ December 2026       [Due] │
│ ₹1,000                    │  28 px serif
│ Paid ₹0 · Balance ₹1,000  │
│ On time through 5 Dec     │
└───────────────────────────┘
Pay your Cashier. They record it
in the app; you can see it here.
┌ Needs your action ────────┐
│ 2 payments to confirm  >  │  [Confirm all]
└───────────────────────────┘
┌ Loan ─────┐ ┌ Group fund ─┐
│ No active │ │ ₹1,24,500   │
│ Request > │ │ total       │
└───────────┘ └─────────────┘
Recent payments
 05-11  Cash        ₹1,000 ✓
 05-10  UPI         ₹1,000 ✓
[Home Dues Loans Alerts Me]
```
- **Layout:** greeting; month card (month name, StatusBadge, MoneyText hero for the amount due, a "Paid / Balance" line, and "On time through 5 {Month}"); when paid in full the card is `--accent-soft` with "Paid in full. Thank you."; the hint line under it; "Needs your action" card (shown only when the confirmation setting is ON and payments or repayments await my confirmation; "Confirm all" opens the bulk sheet); two half-width tiles (Loan, Group fund); "Recent payments" with the last 3 entries (date, method, amount, badge) and "See all".
- **Loan tile:** no loan → "No active loan" + "Request a loan"; active → outstanding amount, next installment date, badge; an overdue installment shows in `--bad`.
- **Group fund tile:** the total only, no split (MEM-50, MEM-57).
- **Actions:** month card → `/dues`; action card → `/payments?status=pending`; tiles → their screens.
- **States:** skeleton in the shape of the cards; no payments → "No payments yet."
- **Wider:** two columns: month card and action card left; tiles and recent list right.

#### S04 Home, Cashier: `/dashboard` · CAS-01, CAS-05, CAS-22 · `payments`, `dues`
- **Layout:** greeting; primary button "Collect payments" (→ `/payments/collect`) and secondary "Record one payment"; three tiles: Collected this month (₹ and "of ₹X"), Awaiting confirmation (count; hidden when the confirmation setting is OFF), Overdue (count); "Overdue members" list (name, balance, phone as a `tel:` link, a "Remind" button per row, "Remind all" in the header); "Recent entries" with the last 5 payments I recorded and their badges.
- **Actions:** Remind (single or all, via ConfirmSheet showing the count); tap a payment → `/payments/[id]`.
- **States:** no overdue members → "No overdue members."
- **Wider:** tiles in one row, lists side by side.

#### S05 Home, President: `/dashboard` · PRE-01, PRE-07 · `common`
- **Layout:** "Waiting for you" card on top: one row per type (Loans, Expenses, Corrections, Payments to verify) with count and chevron → `/approvals?type=`, plus the age of the oldest ("oldest 3 days"); fund tiles: Group balance, Cash, Bank, Loans outstanding; "Alerts" list (members overdue, a pending loan whose funds are now available, a member without a contribution rule).
- **Empty:** "Nothing is waiting for you."

#### S06 Home, Owner: `/dashboard` · OWN-12 · `common`
- **Layout:** as the President's, plus: Members count (active of total); "Collected vs expected this month" progress bar with amounts; a "Setup checklist" card until complete (opening balance set, all members invited, contribution rules set), each row linking to the screen; a "Backup" card with the date of the last export and a reminder after 30 days. "Waiting for you" lists only items where the Owner is the approver (the President's own requests and corrections).

#### S07 Approvals queue: `/approvals` · P, O · PRE-01, PRE-20, OWN-20 · `common`, `payments`, `loans`
- **Layout:** type chips (All, Loans, Expenses, Corrections, Payments) with counts; cards: type icon + title ("Loan request · Rahul"), amount, requester, age, StatusBadge. Payments to verify have a checkbox on each row.
- **Actions:** tap a card → its detail with the decision controls. On the Payments chip, select rows, then BulkBar "Verify {n} · ₹{total}" and a "Reject…" action (one shared reason). A payment I recorded is not selectable and shows "You recorded this".
- **Rules:** only items I may decide are listed (ROLE-03). In bulk results, an item someone else already handled appears as "Already verified by {name}".
- **Empty:** "Nothing is waiting for you."

#### S08 Dues: `/dues` · all (member own) · MEM-10, MEM-12, DUE-04, DUE-05 · `dues`
- **Layout:** month switcher (◀ December 2026 ▶; tap the month for a picker; up to 3 months ahead); summary tile (staff: Expected / Collected / Pending; member: my amount, paid, balance, badge); list: staff see one card per member (name, amount due, paid, balance, StatusBadge); a member sees one card per month of history below the switcher.
- **Staff extras:** filter chips (All, Overdue, Part paid, Paid); search by name; the Cashier gets "Remind overdue".
- **Rules:** overdue means unpaid from the 6th; a member without a contribution rule shows a `--warn` banner to the Owner only.
- **Wider:** a table with sortable columns.

#### S09 Payments list: `/payments` · O, P, C (member own) · MEM-25, CAS-04 · `payments`
- **Layout:** status chips (All, Awaiting, Verified, Rejected, Disputed); "Filters" (period, member, method); ledger-style rows: date and method on the left, MoneyText on the right, member and receipt number below, StatusBadge last.
- **Actions:** tap → `/payments/[id]`; staff can group by batch: a row "Recorded 9 payments · 03-12-2026" that expands.
- **Empty:** "No payments yet." with "Record a payment" for the Cashier.

#### S10 Record one payment: `/payments/new` · C (O, P allowed) · CAS-02 · `payments`
- **Layout:** MemberPicker; AmountField (prefilled with the member's balance for the current month, editable); Method segmented (Cash / UPI / Bank); Reference (shown only for UPI and Bank, required, hint "UPI or bank reference number"); Date paid (native date input, default today, max today); "Applied to" disclosure with the auto-allocation preview ("December ₹1,000") and an Edit link listing the dues; sticky "Review".
- **Actions:** Review → ConfirmSheet ("Record ₹1,000 cash from Asha on 03-12-2026?") → Confirm.
- **Rules:** amount > 0; date not in the future; reference required for UPI/Bank and unique per method (inline "This reference was already used"); an amount above all dues plus 3 advance months is refused with the limit stated. On success: toast "Recorded. Asha will be asked to confirm." (setting ON) or "Recorded and posted." (setting OFF), and the list opens with the new row highlighted. With the setting OFF the ConfirmSheet adds "This will be posted immediately."
- **States:** a member with no open dues shows "No dues open; this will go to {next month} in advance."

#### S11 Collection sheet: `/payments/collect` · C · CAS-20 · `payments`
```
[←] Collect · December 2026
──
Method for all:  (Cash)(UPI)(Bank)
Date: 03-12-2026      ☑ Select all due
┌ ☑ Asha K.       ₹1,000   >  ┐
│    Cash · due ₹1,000        │
├ ☐ Rahul S.      ₹1,000   >  ┤
│    Overdue                  │
├ ░ Meera P. (paid in full) ░░┤
└─────────────────────────────┘
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 9 selected · ₹9,000  [Review]
```
- **Layout:** header with the month; a method segmented control and a date that apply to all rows (each row can override); "Select all due"; one row per active member: checkbox, name, amount (prefilled with the balance), small meta (method, status). The chevron opens a sheet to edit that row's amount, method and reference. Fully paid members are greyed out and not selectable. Sticky BulkBar with count, total and "Review".
- **Review step:** a full-screen table (member, amount, method, reference), the total, "Submit {n} payments" → ConfirmSheet (with the setting OFF it says "These will be posted immediately").
- **Result screen:** one line per item: "Recorded" or the reason it failed (duplicate reference, missing reference, over the limit); "Done"; failed rows can be fixed and resubmitted ("Fix and retry {n}"). All created rows share one `batch_id`.
- **Rules:** UPI/Bank rows need a reference before they can be selected (the row shows a `--warn` "Reference needed"); duplicate references inside the sheet are flagged at once; at most 50 rows per batch.
- **Wider:** the same list as a table with inline editing.

#### S12 Payment detail and receipt: `/payments/[id]` · O, P, C (member own) · MEM-21, MEM-22, MEM-24, PRE-04, PRE-05 · `payments`
```
[←] Payment
──
        ₹1,000
   Asha K. · Cash · 03-12-2026
   [Verified]
 Period  December 2026
 Reference  —
 Recorded by  Ravi (Cashier), 03-12 18:42
 Receipt  UGFF-2026-0042
 ── Timeline ──
 ● Recorded     Ravi        03-12 18:42
 ● Verified     (on entry)  03-12 18:42
━━━━━━━━━━━━━━━━━━━━━━━━━━
 [ Download receipt (JPG) ]
 [ Dispute ]
```
- **Layout:** amount hero (MoneyText 28); member · method · date; StatusBadge; key-value list (period, reference, allocation lines such as "December ₹1,000", receipt number once verified); Timeline (recorded, confirmed or auto-verified, disputed, verified or rejected, reversed) with who and when; the dispute note when disputed. There is **no separate receipt page**: the receipt is the details above plus the download button.
- **Sticky actions by viewer and state:**
  - Member (own), pending (setting ON): **Confirm** (primary) and **Dispute** (secondary → sheet with a required note).
  - Member (own), verified: **Download receipt (JPG)** (primary) and **Dispute** (secondary; allowed after verification, see MEM-22).
  - Owner or President (not the recorder), pending or disputed: **Verify** and **Reject** (reason required); on a disputed verified payment: **Clear dispute** and **Start correction**.
  - The recorder, pending: no verify; the text "Waiting for {member} or the President."
  - Verified, staff: **Download receipt (JPG)**; the Cashier also gets "Request correction".
- **Receipt JPG:** generated in the browser from an off-screen "slip" (white, 360 px wide, perforated top and bottom edges drawn in CSS, logo 64 px, "Receipt UGFF-2026-0042" in Noto Serif, date, member, amount, method, reference, periods covered, recorded by, verified by, group name) with `html-to-image` (`toJpeg`, quality 0.92, 2× pixel ratio), fonts loaded first (including Devanagari); file name `UGFF-2026-0042.jpg`; uses the Web Share API with the file on phones when supported, otherwise a normal download. No server work and no PDF.
- **Rules:** every action goes through ConfirmSheet with amount and member name. If another person acts at the same moment, the screen refreshes with "Already verified by {name}". The download button appears only for verified payments.
- **States:** rejected shows the reason; reversed shows a link to the reversing entry; disputed shows the note and the flag.

#### S14 Loans list: `/loans` · all (member own) · MEM-33 · `loans`
- **Layout:** status chips; cards: borrower (staff only), requested and approved amounts, StatusBadge, outstanding for active loans, next installment date. A member with no loan sees "You have no loans." and "Request a loan" (disabled with the reason when I already have an active one).
- **Staff extras:** a "Pending" chip for requests; those waiting for funds show a "Funds available now" `--ok` tag when the balance covers them.

#### S15 Request a loan: `/loans/new` · all · MEM-30 · `loans`
- **Layout:** if I already have an active loan, the whole screen is an info state "You can request a new loan after your current loan is fully repaid" with a link to it. Otherwise: AmountField (requested), Purpose (textarea, 3 rows, 200 characters), Installments wanted (stepper 1–24 with an "≈ ₹X per month" hint), and for the Cashier, President and Owner a read-only line "Group balance ₹X"; sticky "Submit request".
- **Rules:** optional group caps (maximum amount or installments) show as helper text when set, with an error under the field when exceeded. After submit, the loan detail opens with status Requested and the line "Your approver has been notified."

#### S16 Loan detail and decision: `/loans/[id]` · O, P, C (member own) · MEM-32, MEM-33, PRE-02, CAS-06, CAS-07 · `loans`
```
[←] Loan · Rahul S.
──
   Requested ₹20,000   [Requested]
   Purpose: Medical
 Group balance ₹12,000   [info]
 ── Timeline ──
 ● Requested   Rahul   01-12
 ○ Decision    President
━━━━━━━━━━━━━━━━━━━━━━━━━━━
 [ Approve… ]  [ Reject… ]
```
- **Layout:** amount hero (requested, then approved once decided), borrower, purpose, installments requested; Timeline; once approved: an Installments list (date, amount, badge Upcoming / Paid / Overdue) and a Repayments list; an Outstanding tile (disbursed minus verified repayments).
- **Approver** (President, or the Owner for the President's loan) on a requested loan: buttons **Approve…**, **Reject…** and a text button **Keep pending**.
  - **Approve sheet (full screen on phones):** "Approved amount" AmountField, prefilled with the lower of the requested amount and the group balance, with the helper "Group balance ₹12,000". Above the balance it shows "More than the group balance" and Approve is disabled. Installments builder: count stepper; "Split equally" is the default and creates rows (date picker + amount) with the last row adjusting so the total equals the approved amount; a live line "Total ₹X of ₹Y" turns `--ok` when equal; optional note; "Approve ₹X" → ConfirmSheet.
  - **Keep pending:** records that funds are not available; the loan shows "Funds available now" later when the balance covers it. No automatic approval.
  - **Reject sheet:** reason required.
- **Cashier, Owner or President** on an approved loan: sticky **Record disbursement** → sheet with method, reference, date; the balance is re-checked and an error "Group balance is now ₹X, less than the loan" blocks it if it fell.
- **Cashier** on a disbursed loan: sticky **Record repayment** (AmountField capped at the outstanding amount, method, reference, date) → pending until the member confirms or the Owner/President verifies when the confirmation setting is ON, counted at once when it is OFF; the same pattern as S12.
- **Borrower:** Timeline, schedule and outstanding; **Cancel request** while requested; **Confirm** (setting ON) and **Dispute** on a repayment entry; the disbursement shows in the timeline.
- **Rules:** the requester never sees decision buttons for their own loan; a line "You requested this loan" replaces them.

#### S17 Expenses: `/expenses`, `/expenses/new`, `/expenses/[id]` · O, P, C (member own if enabled) · MEM-40, CAS-08, CAS-09, PRE-03 · `expenses`
- **List:** as S14, with category shown. **New:** Category select (from settings), AmountField, Purpose, and a "Group balance" line for staff. **Detail:** amount hero, category, purpose, Timeline; the approver gets Approve / Reject (reason) with the balance helper; after approval the Cashier, Owner or President gets **Record payment** (method, reference, date); the submitter can Cancel while requested.
- **Rules:** approving above the group balance is blocked with the same inline error as loans.

#### S18 Corrections: `/corrections` · O, P, C · CAS-10, PRE-06 · `corrections`
- **List:** status chips (Requested, Approved, Rejected); cards show the target (payment, repayment, expense or cash entry), amount, requester and reason.
- **New (Cashier):** opened from a verified entry's "Request correction": entry summary read-only, a required Reason textarea, Submit.
- **Detail (approver):** entry summary, reason, then Approve or Reject (reason). An approved correction shows the original and the reversing entry side by side, the original marked Reversed.
- **Rules:** the President approves; the Owner approves only when it concerns the President's own entry; the requester cannot approve.

#### S19 Members: `/members` · O, P, C · PRE-07, CAS-11 · `members`
- **Layout:** search (name or phone), role chips; cards: name, role badge, this month's dues badge, phone as a `tel:` link. The Owner sees "Add member" (primary) and "Import many" in a ⋯ menu. The Cashier sees name, phone and dues only.
- **Wider:** a table with sortable columns.

#### S20 Member detail: `/members/[id]` · O, P; C limited · OWN-04 to OWN-08 · `members`
- **Layout:** header (name, role badge, status badge, phone, optional email); segments **Dues**, **Payments**, **Loans**, **Profile**; the contribution history ("₹500 until Sep 2024 · ₹1,000 from Oct 2024").
- **Owner actions (⋯ menu):** Edit (name, phone, email); Change role (blocked with a message if it would leave the group without an Owner, President or Cashier); Deactivate (ConfirmSheet listing open loans and unpaid dues; sessions end; "This member will get no new dues from next month"); New invite link (shows the link with a Copy button; old links stop working); Add contribution amount (AmountField + month picker; first of a month, not in the past).
- **Cashier view:** header and the Dues segment only.

#### S21 Add member and import: `/members/new`, `/members/import` · O · OWN-04, OWN-21, OWN-22 · `members`
- **New:** name, PhoneField (required; inline error when taken), email (optional), role select, starting contribution (AmountField) and effective month; submit → a result screen with the invite link, a Copy button and the expiry date.
- **Import:** textarea or CSV upload with columns Name, Phone, Email (optional), Role, Contribution; a Review table with a status per row (OK, Missing phone, Duplicate phone, Duplicate email); a "Skip invalid rows" toggle; Submit → a result list with each invite link and **Copy all links** (one line per member: "Name: link"); at most 50 rows.
- **Bulk contribution change:** from the Members ⋯ menu: select members, amount, effective month, Review, Confirm.

#### S22 Cash book: `/cashbook` · O, P, C · CAS-12 · `cashbook`
- **Layout:** account segmented control (Cash / Bank) and a date range via FilterSheet; the opening balance row first; ledger lines: date, narration, a source badge (Contribution, Loan out, Loan back, Expense, Adjustment), an In or Out label with MoneyText, and the running balance (small, right-aligned) below; the closing balance in the list header.
- **Rules:** entries are read-only; tapping one opens its source (payment, loan, expense); a reversed entry is shown struck through in `--ink-muted` with a link to its reversal.
- **Wider:** a classic ledger table (Date, Narration, In, Out, Balance).

#### S23 Reports: `/reports` · all (member own) · MEM-51, PRE-08, CAS-23 · `reports`
- **Layout:** a list of reports: **My statement** (everyone), **Collection summary**, **Fund position**, **Month collection list** (the last three for Owner, President and Cashier). Each opens a screen with a period selector and "Print / Save as PDF"; on screen the tables are phone-first cards, in print they are tables.
- **Print:** A4, header with logo and group name, generated date, page numbers, no nav.

#### S24 Notifications: `/notifications` · all · MEM-52 · `notifications`
- **Layout:** entries (icon by type, text, time ago, unread dot) grouped by day (Today, Yesterday, Earlier); "Mark all read" in the header; tapping an entry opens its link and marks it read.
- **Empty:** "No notifications yet."

#### S25 Profile: `/profile` · all · MEM-04, MEM-05, MEM-58 · `members`, `notifications`
- **Layout:** header (name, role, phone read-only); editable: address, emergency contact (name, phone), email (optional); **Language** segmented English / हिन्दी (applies at once, saved); **Phone alerts** switch with the iPhone install steps when needed (numbered lines), a "Send test alert" button and the list of my devices with Remove; **Change password** (current, new ≥ 10, confirm); Log out.
- **Rules:** only the Owner can change a phone number, since it is the login; email edits are allowed; changing the password ends my other sessions.

#### S26 Settings: `/settings` · O · OWN-02, OWN-03 · `settings`
- **Layout:** grouped rows opening sub-screens: **Group** (name); **Contributions** (default amount; last on-time day = 5 with the helper "Paid up to this day is on time; the next day is overdue"); **Opening balance** (Cash, Bank; editable only until the first entry, then read-only with a note); **Loans** (optional maximum amount and installments; the one-active-loan rule shown as fixed text); **Expenses** (category list: add, rename, remove unused; "Members can submit expenses" switch); **Payments** ("Require member confirmation" switch, default ON, helper: "When on, a payment counts after the member confirms or the Owner/President verifies. When off, it counts as soon as it is recorded. Members can dispute either way."); **Backup** (date of the last export; instructions to run `npm run export`).
- **Rules:** every change is audited and the audit log shows the previous value.

#### S27 Audit log: `/audit` · O, P, C, M (scoped) · OWN-13, PRE-09, MEM-53 · `audit`
- **Layout:** filter chips by entity (Payments, Loans, Expenses, Members, Corrections, Settings, Logins), actor and date; entries: time, actor, the action in words ("Ravi recorded a payment of ₹1,000 for Asha"), and a "Batch of 9" tag for bulk entries that expands to its items; tapping opens a sheet with before and after values in two columns, changed values highlighted.
- **Rules:** read-only; scope per role (Owner everything; President loans, expenses, payments, corrections and member changes; Cashier and Member only their own actions).

#### S28 System pages
- **Not allowed (403):** "You don't have access to this page" and a button to Home. **Not found (404).** **Session expired:** redirect to `/login` with a banner "Please log in again". **Offline or server error:** ErrorState with Retry and the request id.

### 9.5 Cross-screen rules

- Lists show the newest first; dates are DD-MM-YYYY in IST; times use the 24-hour clock.
- After any successful write: a toast, return to the originating list, and the new or changed row briefly highlighted (`--accent-soft`, 1.5 s).
- Destructive or money actions never run on a single tap: they always open ConfirmSheet.
- Role-based visibility is driven by the server: the API says what the viewer can do (`canVerify`, `canDecide`, `canRecord`) and the screen renders buttons from that, never from the role name alone.
- Every action button has an accessible name that includes its target ("Verify ₹1,000 from Asha").
- Forms keep their input on any failure; the first invalid field gets focus and its message is announced via `aria-live`.
- Hindi: every string exists in both languages; layouts must not truncate (allow two lines; buttons wrap before they ellipsize).
