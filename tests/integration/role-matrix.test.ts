import { readdirSync } from "node:fs";
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as acceptRoute } from "@/app/api/invite/accept/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { GET as healthRoute } from "@/app/api/health/route";
import { POST as localeRoute } from "@/app/api/locale/route";
import { POST as inviteRoute } from "@/app/api/members/[id]/invite/route";
import { POST as contributionRoute } from "@/app/api/members/[id]/contribution-rules/route";
import { POST as deactivateRoute } from "@/app/api/members/[id]/deactivate/route";
import { POST as reactivateRoute } from "@/app/api/members/[id]/reactivate/route";
import { GET as memberGet, PATCH as memberPatch } from "@/app/api/members/[id]/route";
import { GET as membersGet, POST as membersPost } from "@/app/api/members/route";
import { POST as membersBulk } from "@/app/api/members/bulk/route";
import { POST as bulkContributions } from "@/app/api/members/bulk-contribution-rules/route";
import { GET as duesGet } from "@/app/api/dues/route";
import { GET as cashbookGet } from "@/app/api/cashbook/route";
import { GET as fundGet } from "@/app/api/fund/route";
import { GET as notificationsGet } from "@/app/api/notifications/route";
import { POST as notificationsRead } from "@/app/api/notifications/read/route";
import { POST as bulkRemind } from "@/app/api/notifications/bulk-remind/route";
import { GET as paymentsGet, POST as paymentsPost } from "@/app/api/payments/route";
import { GET as paymentGet } from "@/app/api/payments/[id]/route";
import { POST as bulkRecord } from "@/app/api/payments/bulk/route";
import { POST as bulkVerify } from "@/app/api/payments/bulk/verify/route";
import { POST as bulkReject } from "@/app/api/payments/bulk/reject/route";
import { POST as bulkConfirm } from "@/app/api/payments/bulk/confirm/route";
import { POST as paymentConfirm } from "@/app/api/payments/[id]/confirm/route";
import { POST as paymentDispute } from "@/app/api/payments/[id]/dispute/route";
import { POST as paymentClearDispute } from "@/app/api/payments/[id]/clear-dispute/route";
import { POST as paymentReject } from "@/app/api/payments/[id]/reject/route";
import { POST as paymentVerify } from "@/app/api/payments/[id]/verify/route";
import { GET as duesSummaryGet } from "@/app/api/dues/summary/route";
import { GET as meGet, PATCH as mePatch } from "@/app/api/me/route";
import { POST as passwordRoute } from "@/app/api/me/password/route";
import { GET as openingGet, PUT as openingPut } from "@/app/api/settings/opening-balance/route";
import { GET as settingsGet, PATCH as settingsPatch } from "@/app/api/settings/route";
import { GET as loansGet } from "@/app/api/loans/route";
import { POST as loansPost } from "@/app/api/loans/route";
import { GET as loanGet } from "@/app/api/loans/[id]/route";
import { POST as loanCancel } from "@/app/api/loans/[id]/cancel/route";
import { POST as loanDecision } from "@/app/api/loans/[id]/decision/route";
import { POST as loanDisburse } from "@/app/api/loans/[id]/disburse/route";
import { POST as loanRepay } from "@/app/api/loans/[id]/repayments/route";
import { GET as repaymentGet } from "@/app/api/loan-repayments/[id]/route";
import { POST as repaymentConfirm } from "@/app/api/loan-repayments/[id]/confirm/route";
import { POST as repaymentDispute } from "@/app/api/loan-repayments/[id]/dispute/route";
import { POST as repaymentVerify } from "@/app/api/loan-repayments/[id]/verify/route";
import { POST as repaymentReject } from "@/app/api/loan-repayments/[id]/reject/route";
import { POST as repaymentClear } from "@/app/api/loan-repayments/[id]/clear-dispute/route";
import { POST as repaymentBulk } from "@/app/api/loan-repayments/bulk/route";
import { POST as repaymentBulkVerify } from "@/app/api/loan-repayments/bulk/verify/route";
import { POST as repaymentBulkReject } from "@/app/api/loan-repayments/bulk/reject/route";
import { GET as expensesGet } from "@/app/api/expenses/route";
import { POST as expensesPost } from "@/app/api/expenses/route";
import { GET as expenseGet } from "@/app/api/expenses/[id]/route";
import { POST as expenseCancel } from "@/app/api/expenses/[id]/cancel/route";
import { POST as expenseDecision } from "@/app/api/expenses/[id]/decision/route";
import { POST as expensePay } from "@/app/api/expenses/[id]/pay/route";
import { GET as correctionList } from "@/app/api/corrections/route";
import { POST as correctionAsk } from "@/app/api/corrections/route";
import { GET as correctionOne } from "@/app/api/corrections/[id]/route";
import { POST as correctionApprove } from "@/app/api/corrections/[id]/approve/route";
import { POST as correctionReject } from "@/app/api/corrections/[id]/reject/route";
import { GET as reportStatement } from "@/app/api/reports/statement/route";
import { GET as reportCollection } from "@/app/api/reports/collection/route";
import { GET as reportFundPosition } from "@/app/api/reports/fund-position/route";
import { GET as auditList } from "@/app/api/audit/route";
import { POST as incomePost } from "@/app/api/cashbook/income/route";
import { POST as transferPost } from "@/app/api/cashbook/transfers/route";
import { GET as closingList } from "@/app/api/closing/route";
import { GET as closingGet } from "@/app/api/closing/[period]/route";
import { POST as closingPrepare } from "@/app/api/closing/[period]/route";
import { POST as closingSubmit } from "@/app/api/closing/[period]/submit/route";
import { POST as closingConfirm } from "@/app/api/closing/[period]/confirm/route";
import { POST as adjustmentPost } from "@/app/api/cashbook/adjustments/route";
import { GET as duesAgingGet } from "@/app/api/reports/dues-aging/route";
import { GET as loanRegisterGet } from "@/app/api/reports/loan-register/route";
import { GET as expenseRegisterGet } from "@/app/api/reports/expense-register/route";
import { GET as annualGet } from "@/app/api/reports/annual/route";
import { GET as announcementsGet } from "@/app/api/announcements/route";
import { POST as announcementsPost } from "@/app/api/announcements/route";
import { POST as announcementEnd } from "@/app/api/announcements/[id]/end/route";
import { GET as changesGet } from "@/app/api/changes/route";
import { POST as changeApprove } from "@/app/api/changes/[id]/approve/route";
import { POST as changeReject } from "@/app/api/changes/[id]/reject/route";
import { POST as paymentAmend } from "@/app/api/payments/[id]/amend/route";
import { POST as paymentDelete } from "@/app/api/payments/[id]/delete/route";
import { POST as adjustmentsPost } from "@/app/api/members/[id]/adjustments/route";
import { GET as adjustmentsGet } from "@/app/api/members/[id]/adjustments/route";
import { GET as invList } from "@/app/api/investments/route";
import { POST as invPost } from "@/app/api/investments/route";
import { GET as invGet } from "@/app/api/investments/[id]/route";
import { POST as invValue } from "@/app/api/investments/[id]/value/route";
import { POST as invReturn } from "@/app/api/investments/[id]/return/route";
import { POST as invClose } from "@/app/api/investments/[id]/close/route";
import { GET as propList } from "@/app/api/proposals/route";
import { POST as propPost } from "@/app/api/proposals/route";
import { GET as propGet } from "@/app/api/proposals/[id]/route";
import { POST as propVote } from "@/app/api/proposals/[id]/vote/route";
import { GET as fineList } from "@/app/api/fines/route";
import { POST as finePost } from "@/app/api/fines/route";
import { GET as fineGet } from "@/app/api/fines/[id]/route";
import { POST as finePay } from "@/app/api/fines/[id]/payments/route";
import { POST as fineWaive } from "@/app/api/fines/[id]/waive/route";
import { POST as loanReschedule } from "@/app/api/loans/[id]/installments/[seq]/reschedule/route";
import { POST as loanSkip } from "@/app/api/loans/[id]/installments/[seq]/skip/route";
import { POST as loanPayoff } from "@/app/api/loans/[id]/payoff/route";
import { POST as loanWithdraw } from "@/app/api/loans/[id]/withdraw/route";
import { POST as loanEditApproval } from "@/app/api/loans/[id]/edit-approval/route";
import { POST as loanRestructure } from "@/app/api/loans/[id]/restructure/route";
import { POST as loanSettle } from "@/app/api/loans/[id]/settle/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { resetDatabase } from "../helpers/db";

/**
 * Who may call which handler (AT-01, auth part). Every route file under app/api must appear in
 * this table, so a new handler cannot ship without its row. A "denied" call must answer 401 (no
 * session) or 403 (wrong role) BEFORE doing anything; an "allowed" call must get past the
 * session and role check (it then fails on its empty body or unknown id, which is fine here).
 */

const testUrl = loadConfig().TEST_DATABASE_URL;
const ORIGIN = "http://ugff.test";
const ROLES = ["anonymous", "member", "cashier", "vice_chairman", "chairman"] as const;
type Who = (typeof ROLES)[number];

type Handler = (
  req: Request,
  ctx: { params: Promise<{ id: string; period: string }> },
) => Promise<Response>;

interface Row {
  file: string;
  method: "GET" | "POST" | "PATCH" | "PUT";
  path: string;
  handler: Handler;
  /** Who gets past the session and role checks. */
  allowed: readonly Who[];
}

const SIGNED_IN: readonly Who[] = ["member", "cashier", "vice_chairman", "chairman"];
const EVERYONE: readonly Who[] = ROLES;
const STAFF: readonly Who[] = ["cashier", "vice_chairman", "chairman"];
const ANY_UUID = "00000000-0000-4000-8000-000000000000";

const MATRIX: Row[] = [
  {
    file: "health/route.ts",
    method: "GET",
    path: "/api/health",
    handler: healthRoute as Handler,
    allowed: EVERYONE,
  },
  {
    file: "auth/login/route.ts",
    method: "POST",
    path: "/api/auth/login",
    handler: loginRoute as Handler,
    allowed: EVERYONE,
  },
  {
    file: "auth/logout/route.ts",
    method: "POST",
    path: "/api/auth/logout",
    handler: logoutRoute as Handler,
    allowed: EVERYONE,
  },
  {
    file: "invite/accept/route.ts",
    method: "POST",
    path: "/api/invite/accept",
    handler: acceptRoute as Handler,
    allowed: EVERYONE,
  },
  {
    file: "locale/route.ts",
    method: "POST",
    path: "/api/locale",
    handler: localeRoute as Handler,
    allowed: EVERYONE,
  },
  {
    file: "payments/route.ts",
    method: "GET",
    path: "/api/payments",
    handler: paymentsGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "payments/[id]/route.ts",
    method: "GET",
    path: `/api/payments/${ANY_UUID}`,
    handler: paymentGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "payments/bulk/route.ts",
    method: "POST",
    path: "/api/payments/bulk",
    handler: bulkRecord as Handler,
    allowed: ["chairman", "vice_chairman", "cashier"],
  },
  {
    file: "payments/bulk/verify/route.ts",
    method: "POST",
    path: "/api/payments/bulk/verify",
    handler: bulkVerify as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "payments/bulk/reject/route.ts",
    method: "POST",
    path: "/api/payments/bulk/reject",
    handler: bulkReject as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "payments/bulk/confirm/route.ts",
    method: "POST",
    path: "/api/payments/bulk/confirm",
    handler: bulkConfirm as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "payments/route.ts",
    method: "POST",
    path: "/api/payments",
    handler: paymentsPost as Handler,
    allowed: ["chairman", "vice_chairman", "cashier"],
  },
  {
    file: "payments/[id]/confirm/route.ts",
    method: "POST",
    path: `/api/payments/${ANY_UUID}/confirm`,
    handler: paymentConfirm as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "payments/[id]/clear-dispute/route.ts",
    method: "POST",
    path: `/api/payments/${ANY_UUID}/clear-dispute`,
    handler: paymentClearDispute as Handler,
    allowed: ["vice_chairman", "chairman"],
  },
  {
    file: "notifications/bulk-remind/route.ts",
    method: "POST",
    path: "/api/notifications/bulk-remind",
    handler: bulkRemind as Handler,
    allowed: STAFF,
  },
  {
    file: "cashbook/route.ts",
    method: "GET",
    path: "/api/cashbook",
    handler: cashbookGet as Handler,
    allowed: STAFF,
  },
  {
    file: "fund/route.ts",
    method: "GET",
    path: "/api/fund",
    handler: fundGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "payments/[id]/dispute/route.ts",
    method: "POST",
    path: `/api/payments/${ANY_UUID}/dispute`,
    handler: paymentDispute as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "payments/[id]/verify/route.ts",
    method: "POST",
    path: `/api/payments/${ANY_UUID}/verify`,
    handler: paymentVerify as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "payments/[id]/reject/route.ts",
    method: "POST",
    path: `/api/payments/${ANY_UUID}/reject`,
    handler: paymentReject as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "notifications/route.ts",
    method: "GET",
    path: "/api/notifications",
    handler: notificationsGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "notifications/read/route.ts",
    method: "POST",
    path: "/api/notifications/read",
    handler: notificationsRead as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "dues/route.ts",
    method: "GET",
    path: "/api/dues",
    handler: duesGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "dues/summary/route.ts",
    method: "GET",
    path: "/api/dues/summary",
    handler: duesSummaryGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "me/route.ts",
    method: "GET",
    path: "/api/me",
    handler: meGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "me/route.ts",
    method: "PATCH",
    path: "/api/me",
    handler: mePatch as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "me/password/route.ts",
    method: "POST",
    path: "/api/me/password",
    handler: passwordRoute as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: `members/[id]/invite/route.ts`,
    method: "POST",
    path: `/api/members/${ANY_UUID}/invite`,
    handler: inviteRoute as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "settings/route.ts",
    method: "GET",
    path: "/api/settings",
    handler: settingsGet as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "settings/route.ts",
    method: "PATCH",
    path: "/api/settings",
    handler: settingsPatch as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "settings/opening-balance/route.ts",
    method: "GET",
    path: "/api/settings/opening-balance",
    handler: openingGet as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "settings/opening-balance/route.ts",
    method: "PUT",
    path: "/api/settings/opening-balance",
    handler: openingPut as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/route.ts",
    method: "GET",
    path: "/api/members",
    handler: membersGet as Handler,
    allowed: STAFF,
  },
  {
    file: "members/[id]/route.ts",
    method: "GET",
    path: `/api/members/${ANY_UUID}`,
    handler: memberGet as Handler,
    allowed: STAFF,
  },
  {
    file: "members/bulk/route.ts",
    method: "POST",
    path: "/api/members/bulk",
    handler: membersBulk as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/bulk-contribution-rules/route.ts",
    method: "POST",
    path: "/api/members/bulk-contribution-rules",
    handler: bulkContributions as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/route.ts",
    method: "POST",
    path: "/api/members",
    handler: membersPost as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/[id]/route.ts",
    method: "PATCH",
    path: `/api/members/${ANY_UUID}`,
    handler: memberPatch as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/[id]/deactivate/route.ts",
    method: "POST",
    path: `/api/members/${ANY_UUID}/deactivate`,
    handler: deactivateRoute as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/[id]/reactivate/route.ts",
    method: "POST",
    path: `/api/members/${ANY_UUID}/reactivate`,
    handler: reactivateRoute as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/[id]/contribution-rules/route.ts",
    method: "POST",
    path: `/api/members/${ANY_UUID}/contribution-rules`,
    handler: contributionRoute as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loans/route.ts",
    method: "GET",
    path: `/api/loans`,
    handler: loansGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "loans/route.ts",
    method: "POST",
    path: `/api/loans`,
    handler: loansPost as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "loans/[id]/route.ts",
    method: "GET",
    path: `/api/loans/${ANY_UUID}`,
    handler: loanGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "loans/[id]/cancel/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/cancel`,
    handler: loanCancel as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "loans/[id]/decision/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/decision`,
    handler: loanDecision as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loans/[id]/disburse/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/disburse`,
    handler: loanDisburse as Handler,
    allowed: STAFF,
  },
  {
    file: "loans/[id]/repayments/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/repayments`,
    handler: loanRepay as Handler,
    allowed: STAFF,
  },
  {
    file: "loan-repayments/[id]/route.ts",
    method: "GET",
    path: `/api/loan-repayments/${ANY_UUID}`,
    handler: repaymentGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "loan-repayments/[id]/confirm/route.ts",
    method: "POST",
    path: `/api/loan-repayments/${ANY_UUID}/confirm`,
    handler: repaymentConfirm as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "loan-repayments/[id]/dispute/route.ts",
    method: "POST",
    path: `/api/loan-repayments/${ANY_UUID}/dispute`,
    handler: repaymentDispute as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "loan-repayments/[id]/verify/route.ts",
    method: "POST",
    path: `/api/loan-repayments/${ANY_UUID}/verify`,
    handler: repaymentVerify as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loan-repayments/[id]/reject/route.ts",
    method: "POST",
    path: `/api/loan-repayments/${ANY_UUID}/reject`,
    handler: repaymentReject as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loan-repayments/[id]/clear-dispute/route.ts",
    method: "POST",
    path: `/api/loan-repayments/${ANY_UUID}/clear-dispute`,
    handler: repaymentClear as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loan-repayments/bulk/route.ts",
    method: "POST",
    path: `/api/loan-repayments/bulk`,
    handler: repaymentBulk as Handler,
    allowed: STAFF,
  },
  {
    file: "loan-repayments/bulk/verify/route.ts",
    method: "POST",
    path: `/api/loan-repayments/bulk/verify`,
    handler: repaymentBulkVerify as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loan-repayments/bulk/reject/route.ts",
    method: "POST",
    path: `/api/loan-repayments/bulk/reject`,
    handler: repaymentBulkReject as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "expenses/route.ts",
    method: "GET",
    path: `/api/expenses`,
    handler: expensesGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "expenses/route.ts",
    method: "POST",
    path: `/api/expenses`,
    handler: expensesPost as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "expenses/[id]/route.ts",
    method: "GET",
    path: `/api/expenses/${ANY_UUID}`,
    handler: expenseGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "expenses/[id]/cancel/route.ts",
    method: "POST",
    path: `/api/expenses/${ANY_UUID}/cancel`,
    handler: expenseCancel as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "expenses/[id]/decision/route.ts",
    method: "POST",
    path: `/api/expenses/${ANY_UUID}/decision`,
    handler: expenseDecision as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "expenses/[id]/pay/route.ts",
    method: "POST",
    path: `/api/expenses/${ANY_UUID}/pay`,
    handler: expensePay as Handler,
    allowed: STAFF,
  },
  {
    file: "corrections/route.ts",
    method: "GET",
    path: `/api/corrections`,
    handler: correctionList as Handler,
    allowed: STAFF,
  },
  {
    file: "corrections/route.ts",
    method: "POST",
    path: `/api/corrections`,
    handler: correctionAsk as Handler,
    allowed: STAFF,
  },
  {
    file: "corrections/[id]/route.ts",
    method: "GET",
    path: `/api/corrections/${ANY_UUID}`,
    handler: correctionOne as Handler,
    allowed: STAFF,
  },
  {
    file: "corrections/[id]/approve/route.ts",
    method: "POST",
    path: `/api/corrections/${ANY_UUID}/approve`,
    handler: correctionApprove as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "corrections/[id]/reject/route.ts",
    method: "POST",
    path: `/api/corrections/${ANY_UUID}/reject`,
    handler: correctionReject as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "reports/statement/route.ts",
    method: "GET",
    path: `/api/reports/statement`,
    handler: reportStatement as Handler,
    allowed: ["member", "cashier", "vice_chairman", "chairman"],
  },
  {
    file: "reports/collection/route.ts",
    method: "GET",
    path: `/api/reports/collection`,
    handler: reportCollection as Handler,
    allowed: ["cashier", "vice_chairman", "chairman"],
  },
  {
    file: "reports/fund-position/route.ts",
    method: "GET",
    path: `/api/reports/fund-position`,
    handler: reportFundPosition as Handler,
    allowed: ["cashier", "vice_chairman", "chairman"],
  },
  {
    file: "audit/route.ts",
    method: "GET",
    path: `/api/audit`,
    handler: auditList as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "cashbook/income/route.ts",
    method: "POST",
    path: `/api/cashbook/income`,
    handler: incomePost as Handler,
    allowed: STAFF,
  },
  {
    file: "cashbook/transfers/route.ts",
    method: "POST",
    path: `/api/cashbook/transfers`,
    handler: transferPost as Handler,
    allowed: STAFF,
  },
  {
    file: "closing/route.ts",
    method: "GET",
    path: `/api/closing`,
    handler: closingList as Handler,
    allowed: STAFF,
  },
  {
    file: "closing/[period]/route.ts",
    method: "GET",
    path: `/api/closing/2026-11`,
    handler: closingGet as Handler,
    allowed: STAFF,
  },
  {
    file: "closing/[period]/route.ts",
    method: "POST",
    path: `/api/closing/2026-11`,
    handler: closingPrepare as Handler,
    allowed: STAFF,
  },
  {
    file: "closing/[period]/submit/route.ts",
    method: "POST",
    path: `/api/closing/2026-11/submit`,
    handler: closingSubmit as Handler,
    allowed: STAFF,
  },
  {
    file: "closing/[period]/confirm/route.ts",
    method: "POST",
    path: `/api/closing/2026-11/confirm`,
    handler: closingConfirm as Handler,
    allowed: ["vice_chairman", "chairman"],
  },
  {
    file: "cashbook/adjustments/route.ts",
    method: "POST",
    path: `/api/cashbook/adjustments`,
    handler: adjustmentPost as Handler,
    allowed: ["vice_chairman", "chairman"],
  },
  {
    file: "reports/dues-aging/route.ts",
    method: "GET",
    path: `/api/reports/dues-aging`,
    handler: duesAgingGet as Handler,
    allowed: STAFF,
  },
  {
    file: "reports/loan-register/route.ts",
    method: "GET",
    path: `/api/reports/loan-register`,
    handler: loanRegisterGet as Handler,
    allowed: STAFF,
  },
  {
    file: "reports/expense-register/route.ts",
    method: "GET",
    path: `/api/reports/expense-register`,
    handler: expenseRegisterGet as Handler,
    allowed: STAFF,
  },
  {
    file: "reports/annual/route.ts",
    method: "GET",
    path: `/api/reports/annual`,
    handler: annualGet as Handler,
    allowed: STAFF,
  },
  {
    file: "announcements/route.ts",
    method: "GET",
    path: `/api/announcements`,
    handler: announcementsGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "announcements/route.ts",
    method: "POST",
    path: `/api/announcements`,
    handler: announcementsPost as Handler,
    allowed: ["vice_chairman", "chairman"],
  },
  {
    file: "announcements/[id]/end/route.ts",
    method: "POST",
    path: `/api/announcements/${ANY_UUID}/end`,
    handler: announcementEnd as Handler,
    allowed: ["vice_chairman", "chairman"],
  },
  {
    file: "changes/route.ts",
    method: "GET",
    path: `/api/changes`,
    handler: changesGet as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "changes/[id]/approve/route.ts",
    method: "POST",
    path: `/api/changes/${ANY_UUID}/approve`,
    handler: changeApprove as Handler,
    allowed: ["chairman"],
  },
  {
    file: "changes/[id]/reject/route.ts",
    method: "POST",
    path: `/api/changes/${ANY_UUID}/reject`,
    handler: changeReject as Handler,
    allowed: ["chairman"],
  },
  {
    file: "payments/[id]/amend/route.ts",
    method: "POST",
    path: `/api/payments/${ANY_UUID}/amend`,
    handler: paymentAmend as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "payments/[id]/delete/route.ts",
    method: "POST",
    path: `/api/payments/${ANY_UUID}/delete`,
    handler: paymentDelete as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/[id]/adjustments/route.ts",
    method: "POST",
    path: `/api/members/${ANY_UUID}/adjustments`,
    handler: adjustmentsPost as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "members/[id]/adjustments/route.ts",
    method: "GET",
    path: `/api/members/${ANY_UUID}/adjustments`,
    handler: adjustmentsGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "investments/route.ts",
    method: "GET",
    path: `/api/investments`,
    handler: invList as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "investments/route.ts",
    method: "POST",
    path: `/api/investments`,
    handler: invPost as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "investments/[id]/route.ts",
    method: "GET",
    path: `/api/investments/${ANY_UUID}`,
    handler: invGet as Handler,
    allowed: STAFF,
  },
  {
    file: "investments/[id]/value/route.ts",
    method: "POST",
    path: `/api/investments/${ANY_UUID}/value`,
    handler: invValue as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "investments/[id]/return/route.ts",
    method: "POST",
    path: `/api/investments/${ANY_UUID}/return`,
    handler: invReturn as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "investments/[id]/close/route.ts",
    method: "POST",
    path: `/api/investments/${ANY_UUID}/close`,
    handler: invClose as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "proposals/route.ts",
    method: "GET",
    path: `/api/proposals`,
    handler: propList as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "proposals/route.ts",
    method: "POST",
    path: `/api/proposals`,
    handler: propPost as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "proposals/[id]/route.ts",
    method: "GET",
    path: `/api/proposals/${ANY_UUID}`,
    handler: propGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "proposals/[id]/vote/route.ts",
    method: "POST",
    path: `/api/proposals/${ANY_UUID}/vote`,
    handler: propVote as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "fines/route.ts",
    method: "GET",
    path: `/api/fines`,
    handler: fineList as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "fines/route.ts",
    method: "POST",
    path: `/api/fines`,
    handler: finePost as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "fines/[id]/route.ts",
    method: "GET",
    path: `/api/fines/${ANY_UUID}`,
    handler: fineGet as Handler,
    allowed: SIGNED_IN,
  },
  {
    file: "fines/[id]/payments/route.ts",
    method: "POST",
    path: `/api/fines/${ANY_UUID}/payments`,
    handler: finePay as Handler,
    allowed: STAFF,
  },
  {
    file: "fines/[id]/waive/route.ts",
    method: "POST",
    path: `/api/fines/${ANY_UUID}/waive`,
    handler: fineWaive as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loans/[id]/installments/[seq]/reschedule/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/installments/1/reschedule`,
    handler: loanReschedule as unknown as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loans/[id]/installments/[seq]/skip/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/installments/1/skip`,
    handler: loanSkip as unknown as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loans/[id]/payoff/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/payoff`,
    handler: loanPayoff as unknown as Handler,
    allowed: STAFF,
  },
  {
    file: "loans/[id]/withdraw/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/withdraw`,
    handler: loanWithdraw as unknown as Handler,
    allowed: ["chairman", "vice_chairman", "cashier", "member"],
  },
  {
    file: "loans/[id]/edit-approval/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/edit-approval`,
    handler: loanEditApproval as unknown as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loans/[id]/restructure/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/restructure`,
    handler: loanRestructure as unknown as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
  {
    file: "loans/[id]/settle/route.ts",
    method: "POST",
    path: `/api/loans/${ANY_UUID}/settle`,
    handler: loanSettle as unknown as Handler,
    allowed: ["chairman", "vice_chairman"],
  },
];

describe.skipIf(!testUrl)("role matrix", () => {
  let handle: DbHandle;
  const ids = {} as Record<Who, string | undefined>;
  // A fresh session per call: the logout row would otherwise end the shared one.
  const cookieFor = async (who: Who) =>
    ids[who] ? `${SESSION_COOKIE}=${(await createSession(handle.db, ids[who]!)).token}` : undefined;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    for (const [i, role] of ROLES.slice(1).entries()) {
      const [row] = await handle.db
        .insert(members)
        .values({ name: role, phone: `+91981000000${i}`, role, status: "active" })
        .returning({ id: members.id });
      ids[role] = row.id;
    }
  });

  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  it("covers every route file under app/api", () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === "route.ts") {
          found.push(path.relative("app/api", full).split(path.sep).join("/"));
        }
      }
    };
    walk("app/api");
    expect(found.sort()).toEqual([...new Set(MATRIX.map((row) => row.file))].sort());
  });

  for (const row of MATRIX) {
    describe(`${row.method} ${row.file}`, () => {
      for (const who of ROLES) {
        const allowed = row.allowed.includes(who);
        it(`${who} is ${allowed ? "let through" : "refused"}`, async () => {
          const headers = new Headers();
          if (row.method !== "GET") {
            headers.set("origin", ORIGIN);
            headers.set("content-type", "application/json");
          }
          const cookie = await cookieFor(who);
          if (cookie) headers.set("cookie", cookie);
          const request = new Request(`${ORIGIN}${row.path}`, {
            method: row.method,
            headers,
            body: row.method === "GET" ? undefined : "{}",
          });
          const response = await row.handler(request, {
            params: Promise.resolve({ id: ANY_UUID, period: "2026-11" }),
          });
          if (allowed) {
            expect([401, 403]).not.toContain(response.status);
          } else {
            expect(response.status).toBe(who === "anonymous" ? 401 : 403);
          }
        });
      }
    });
  }
});
