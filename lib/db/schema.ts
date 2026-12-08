import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Schema part A: members, invites, sessions, settings, contribution rules.
 * Money is integer paise. Times are timestamptz (UTC). Statuses are TEXT + CHECK.
 */

const id = () =>
  uuid("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const members = pgTable(
  "members",
  {
    id: id(),
    name: text("name").notNull(),
    /** E.164, e.g. +919876543210. Login identity. */
    phone: text("phone").notNull(),
    /** Optional contact info. Never a login. */
    email: text("email"),
    /** Optional profile details the member keeps up to date themselves. */
    address: text("address"),
    emergencyContactName: text("emergency_contact_name"),
    /** E.164, like `phone`. */
    emergencyContactPhone: text("emergency_contact_phone"),
    passwordHash: text("password_hash"),
    role: text("role").notNull().default("member"),
    status: text("status").notNull().default("active"),
    language: text("language").notNull().default("en"),
    joinedOn: date("joined_on", { mode: "string" }),
    mustChangePassword: integer("must_change_password").notNull().default(0),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    /** Set when created by a bulk import. */
    batchId: uuid("batch_id"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("members_phone_key").on(t.phone),
    uniqueIndex("members_email_key")
      .on(sql`lower(${t.email})`)
      .where(sql`${t.email} is not null`),
    // At most one active Chairman.
    uniqueIndex("members_one_active_chairman")
      .on(t.role)
      .where(sql`${t.role} = 'chairman' and ${t.status} = 'active'`),
    index("members_status_idx").on(t.status),
    index("members_batch_idx")
      .on(t.batchId)
      .where(sql`${t.batchId} is not null`),
    check(
      "members_role_check",
      sql`${t.role} in ('chairman', 'vice_chairman', 'cashier', 'member')`,
    ),
    check("members_status_check", sql`${t.status} in ('invited', 'active', 'inactive')`),
    check("members_language_check", sql`${t.language} in ('en', 'hi')`),
    check("members_phone_check", sql`${t.phone} ~ '^\\+91[6-9][0-9]{9}$'`),
    check("members_failed_logins_check", sql`${t.failedLogins} >= 0`),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("invites_token_hash_key").on(t.tokenHash),
    index("invites_member_idx").on(t.memberId),
    index("invites_created_by_idx").on(t.createdBy),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    userAgent: text("user_agent"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_key").on(t.tokenHash),
    index("sessions_member_idx").on(t.memberId),
  ],
);

export const settings = pgTable(
  "settings",
  {
    key: text("key").primaryKey(),
    value: jsonb("value").notNull(),
    updatedBy: uuid("updated_by").references(() => members.id, { onDelete: "restrict" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("settings_updated_by_idx").on(t.updatedBy)],
);

/**
 * What a member owes each month, effective from a month. `member_id` null is the group
 * default; a member row overrides it. The rule in force for a period is the one with the
 * latest `effective_from` on or before that period.
 */
export const contributionRules = pgTable(
  "contribution_rules",
  {
    id: id(),
    memberId: uuid("member_id").references(() => members.id, { onDelete: "restrict" }),
    amountPaise: integer("amount_paise").notNull(),
    /** First day of the month the rule starts, e.g. 2024-10-01. */
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "restrict" }),
    batchId: uuid("batch_id"),
    createdAt: createdAt(),
  },
  (t) => [
    // One rule per member per month, and one group-default rule per month.
    uniqueIndex("contribution_rules_member_from_key")
      .on(t.memberId, t.effectiveFrom)
      .where(sql`${t.memberId} is not null`),
    uniqueIndex("contribution_rules_default_from_key")
      .on(t.effectiveFrom)
      .where(sql`${t.memberId} is null`),
    index("contribution_rules_created_by_idx").on(t.createdBy),
    check("contribution_rules_amount_check", sql`${t.amountPaise} > 0`),
    check("contribution_rules_first_of_month_check", sql`extract(day from ${t.effectiveFrom}) = 1`),
  ],
);

/**
 * Schema part B: dues, payments, allocations, receipt counter.
 */

/** What a member owes for one month. Generated by the daily job and on demand. */
export const dues = pgTable(
  "dues",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    /** YYYY-MM */
    period: text("period").notNull(),
    amountDuePaise: integer("amount_due_paise").notNull(),
    /** The last on-time day (IST) for this period. */
    dueDate: date("due_date", { mode: "string" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("dues_member_period_key").on(t.memberId, t.period),
    index("dues_period_idx").on(t.period),
    check("dues_period_check", sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("dues_amount_check", sql`${t.amountDuePaise} > 0`),
  ],
);

/**
 * A recorded payment. Money moves offline; this is the record. A reversal is a new row
 * with `reverses_payment_id` set (amount stays positive).
 */
export const payments = pgTable(
  "payments",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    amountPaise: integer("amount_paise").notNull(),
    method: text("method").notNull(),
    reference: text("reference"),
    /** The real date of payment, entered by the recorder. */
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    status: text("status").notNull().default("pending_verification"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    /** When it was recorded. Never edited. */
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    verifiedBy: uuid("verified_by").references(() => members.id, { onDelete: "restrict" }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** How it became verified: the member confirmed, staff verified, or auto (setting off). */
    verifiedVia: text("verified_via"),
    memberResponse: text("member_response").notNull().default("none"),
    disputeNote: text("dispute_note"),
    receiptNo: text("receipt_no"),
    reversesPaymentId: uuid("reverses_payment_id"),
    /** Set on a payment entered again after the Chairman edited another: the one it replaces. */
    replacesPaymentId: uuid("replaces_payment_id"),
    batchId: uuid("batch_id"),
    /** The recorder's explicit split, kept while the payment waits to be verified. Null: oldest first. */
    plannedAllocations: jsonb("planned_allocations"),
  },
  (t) => [
    uniqueIndex("payments_receipt_no_key")
      .on(t.receiptNo)
      .where(sql`${t.receiptNo} is not null`),
    // A reversed payment keeps its reference, so the entry that replaces it may use it again.
    uniqueIndex("payments_method_reference_key")
      .on(t.method, t.reference)
      .where(sql`${t.reference} is not null and ${t.status} <> 'reversed'`),
    index("payments_replaces_idx").on(t.replacesPaymentId),
    index("payments_member_status_idx").on(t.memberId, t.status),
    index("payments_pending_idx")
      .on(t.status)
      .where(sql`${t.status} = 'pending_verification'`),
    index("payments_recorded_by_idx").on(t.recordedBy),
    index("payments_verified_by_idx").on(t.verifiedBy),
    index("payments_reverses_idx").on(t.reversesPaymentId),
    index("payments_batch_idx")
      .on(t.batchId)
      .where(sql`${t.batchId} is not null`),
    check("payments_amount_check", sql`${t.amountPaise} > 0`),
    check("payments_method_check", sql`${t.method} in ('cash', 'upi', 'bank')`),
    check(
      "payments_status_check",
      sql`${t.status} in ('pending_verification', 'verified', 'rejected', 'reversed')`,
    ),
    check(
      "payments_member_response_check",
      sql`${t.memberResponse} in ('none', 'confirmed', 'disputed')`,
    ),
    check(
      "payments_verified_via_check",
      sql`${t.verifiedVia} is null or ${t.verifiedVia} in ('member', 'staff', 'auto')`,
    ),
  ],
);

/** Splits one payment across dues. The sum equals the payment (enforced by a trigger in T2.5). */
export const paymentAllocations = pgTable(
  "payment_allocations",
  {
    id: id(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "restrict" }),
    dueId: uuid("due_id")
      .notNull()
      .references(() => dues.id, { onDelete: "restrict" }),
    amountPaise: integer("amount_paise").notNull(),
    /** What the money pays: the month's contribution, or the late fee that month earned. */
    kind: text("kind").notNull().default("due"),
    /** Set when a correction reverses the payment. The row stays; readers and checks use live rows only. */
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedByCorrectionId: uuid("reversed_by_correction_id"),
  },
  (t) => [
    uniqueIndex("payment_allocations_payment_due_key").on(t.paymentId, t.dueId, t.kind),
    check("payment_allocations_kind_check", sql`${t.kind} in ('due', 'late_fee')`),
    index("payment_allocations_due_idx").on(t.dueId),
    check("payment_allocations_amount_check", sql`${t.amountPaise} > 0`),
  ],
);

/** One counter row per calendar year; receipts are UGFF-YYYY-NNNN. Shared with loan repayments. */
export const receiptCounters = pgTable(
  "receipt_counters",
  {
    year: integer("year").primaryKey(),
    last: integer("last").notNull().default(0),
  },
  (t) => [check("receipt_counters_last_check", sql`${t.last} >= 0`)],
);

/**
 * Schema part C: loans, installments, repayments, expenses, corrections.
 */

/** Interest-free: the total to repay equals the amount disbursed. */
export const loans = pgTable(
  "loans",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    requestedPaise: integer("requested_paise").notNull(),
    purpose: text("purpose").notNull(),
    installmentsRequested: integer("installments_requested").notNull(),
    status: text("status").notNull().default("requested"),
    approvedPaise: integer("approved_paise"),
    /** The 5% file charge worked out at approval; 0 for loans approved before it existed. */
    fileChargePaise: integer("file_charge_paise").notNull().default(0),
    decidedBy: uuid("decided_by").references(() => members.id, { onDelete: "restrict" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    /** How many installments the approver set; the schedule itself is made at payout. */
    installmentsApproved: integer("installments_approved"),
    /** Optional: the Chairman's chosen date for the first installment. Otherwise a month after payout. */
    firstDueOn: date("first_due_on", { mode: "string" }),
    disbursedOn: date("disbursed_on", { mode: "string" }),
    disbursedBy: uuid("disbursed_by").references(() => members.id, { onDelete: "restrict" }),
    disbursementMethod: text("disbursement_method"),
    disbursementRef: text("disbursement_ref"),
    createdAt: createdAt(),
  },
  (t) => [
    // One active loan per member.
    uniqueIndex("loans_one_active_per_member")
      .on(t.memberId)
      .where(sql`${t.status} in ('requested', 'approved', 'disbursed')`),
    index("loans_status_idx").on(t.status),
    index("loans_decided_by_idx").on(t.decidedBy),
    index("loans_disbursed_by_idx").on(t.disbursedBy),
    check("loans_requested_check", sql`${t.requestedPaise} > 0`),
    check("loans_approved_check", sql`${t.approvedPaise} is null or ${t.approvedPaise} > 0`),
    check(
      "loans_file_charge_check",
      sql`${t.fileChargePaise} >= 0 and (${t.approvedPaise} is null or ${t.fileChargePaise} <= ${t.approvedPaise})`,
    ),
    check("loans_installments_check", sql`${t.installmentsRequested} > 0`),
    check(
      "loans_status_check",
      sql`${t.status} in ('requested', 'approved', 'rejected', 'disbursed', 'closed', 'cancelled')`,
    ),
    check(
      "loans_disbursement_method_check",
      sql`${t.disbursementMethod} is null or ${t.disbursementMethod} in ('cash', 'upi', 'bank')`,
    ),
  ],
);

/** The repayment schedule, set by the Vice Chairman at approval. */
export const loanInstallments = pgTable(
  "loan_installments",
  {
    id: id(),
    loanId: uuid("loan_id")
      .notNull()
      .references(() => loans.id, { onDelete: "restrict" }),
    seq: integer("seq").notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    amountPaise: integer("amount_paise").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("loan_installments_loan_seq_key").on(t.loanId, t.seq),
    check("loan_installments_seq_check", sql`${t.seq} > 0`),
    check("loan_installments_amount_check", sql`${t.amountPaise} > 0`),
  ],
);

/** Every change to a loan's schedule after payout: a moved date, a skip, a restructure. Insert-only. */
export const installmentChanges = pgTable(
  "installment_changes",
  {
    id: id(),
    loanId: uuid("loan_id")
      .notNull()
      .references(() => loans.id, { onDelete: "restrict" }),
    /** reschedule, skip or restructure. */
    kind: text("kind").notNull(),
    /** The installment moved or skipped (its number before the change); null for a restructure. */
    seq: integer("seq"),
    fromDate: date("from_date", { mode: "string" }),
    toDate: date("to_date", { mode: "string" }),
    reason: text("reason").notNull(),
    /** The schedule before the change, as a list of {seq, dueDate, amountPaise}. */
    before: jsonb("before").notNull(),
    changedBy: uuid("changed_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("installment_changes_loan_idx").on(t.loanId, t.createdAt),
    index("installment_changes_changed_by_idx").on(t.changedBy),
    check(
      "installment_changes_kind_check",
      sql`${t.kind} in ('reschedule', 'skip', 'restructure')`,
    ),
  ],
);

/** Mirrors payments: same verify and confirm flow, same receipt counter. */
export const loanRepayments = pgTable(
  "loan_repayments",
  {
    id: id(),
    loanId: uuid("loan_id")
      .notNull()
      .references(() => loans.id, { onDelete: "restrict" }),
    amountPaise: integer("amount_paise").notNull(),
    method: text("method").notNull(),
    reference: text("reference"),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    status: text("status").notNull().default("pending_verification"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    verifiedBy: uuid("verified_by").references(() => members.id, { onDelete: "restrict" }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedVia: text("verified_via"),
    memberResponse: text("member_response").notNull().default("none"),
    disputeNote: text("dispute_note"),
    receiptNo: text("receipt_no"),
    reversesRepaymentId: uuid("reverses_repayment_id"),
    batchId: uuid("batch_id"),
  },
  (t) => [
    uniqueIndex("loan_repayments_receipt_no_key")
      .on(t.receiptNo)
      .where(sql`${t.receiptNo} is not null`),
    uniqueIndex("loan_repayments_method_reference_key")
      .on(t.method, t.reference)
      .where(sql`${t.reference} is not null`),
    index("loan_repayments_loan_status_idx").on(t.loanId, t.status),
    index("loan_repayments_pending_idx")
      .on(t.status)
      .where(sql`${t.status} = 'pending_verification'`),
    index("loan_repayments_recorded_by_idx").on(t.recordedBy),
    index("loan_repayments_verified_by_idx").on(t.verifiedBy),
    index("loan_repayments_reverses_idx").on(t.reversesRepaymentId),
    index("loan_repayments_batch_idx")
      .on(t.batchId)
      .where(sql`${t.batchId} is not null`),
    check("loan_repayments_amount_check", sql`${t.amountPaise} > 0`),
    check("loan_repayments_method_check", sql`${t.method} in ('cash', 'upi', 'bank')`),
    check(
      "loan_repayments_status_check",
      sql`${t.status} in ('pending_verification', 'verified', 'rejected', 'reversed')`,
    ),
    check(
      "loan_repayments_member_response_check",
      sql`${t.memberResponse} in ('none', 'confirmed', 'disputed')`,
    ),
    check(
      "loan_repayments_verified_via_check",
      sql`${t.verifiedVia} is null or ${t.verifiedVia} in ('member', 'staff', 'auto')`,
    ),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    category: text("category").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    purpose: text("purpose").notNull(),
    status: text("status").notNull().default("requested"),
    decidedBy: uuid("decided_by").references(() => members.id, { onDelete: "restrict" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    paidBy: uuid("paid_by").references(() => members.id, { onDelete: "restrict" }),
    paidOn: date("paid_on", { mode: "string" }),
    method: text("method"),
    reference: text("reference"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("expenses_method_reference_key")
      .on(t.method, t.reference)
      .where(sql`${t.reference} is not null`),
    index("expenses_status_idx").on(t.status),
    index("expenses_submitted_by_idx").on(t.submittedBy),
    index("expenses_decided_by_idx").on(t.decidedBy),
    index("expenses_paid_by_idx").on(t.paidBy),
    check("expenses_amount_check", sql`${t.amountPaise} > 0`),
    check(
      "expenses_status_check",
      sql`${t.status} in ('requested', 'approved', 'rejected', 'paid', 'cancelled')`,
    ),
    check(
      "expenses_method_check",
      sql`${t.method} is null or ${t.method} in ('cash', 'upi', 'bank')`,
    ),
  ],
);

/** A request to reverse a posted payment, repayment, expense or cash entry. */
export const corrections = pgTable(
  "corrections",
  {
    id: id(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    reason: text("reason").notNull(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("requested"),
    decidedBy: uuid("decided_by").references(() => members.id, { onDelete: "restrict" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("corrections_target_idx").on(t.targetType, t.targetId),
    index("corrections_status_idx").on(t.status),
    index("corrections_requested_by_idx").on(t.requestedBy),
    index("corrections_decided_by_idx").on(t.decidedBy),
    check(
      "corrections_target_type_check",
      sql`${t.targetType} in ('payment', 'loan_repayment', 'expense', 'cash_entry', 'fine_payment')`,
    ),
    check("corrections_status_check", sql`${t.status} in ('requested', 'approved', 'rejected')`),
    check("corrections_reason_check", sql`length(btrim(${t.reason})) > 0`),
  ],
);

/**
 * Schema part D: cash book, notifications, audit log, push subscriptions.
 */

/**
 * The cash and bank book. Insert-only (triggers in T2.5). A reversal is an entry with the
 * opposite direction and `reverses_entry_id` set; the amount stays positive.
 */
export const cashEntries = pgTable(
  "cash_entries",
  {
    id: id(),
    account: text("account").notNull(),
    direction: text("direction").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    category: text("category").notNull(),
    /** What produced the entry (payment, loan_repayment, loan, expense, transfer). Null for opening, adjustment and income. */
    sourceType: text("source_type"),
    sourceId: uuid("source_id"),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    narration: text("narration"),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "restrict" }),
    reversesEntryId: uuid("reverses_entry_id").references((): AnyPgColumn => cashEntries.id, {
      onDelete: "restrict",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index("cash_entries_account_date_idx").on(t.account, t.entryDate, t.createdAt),
    index("cash_entries_source_idx")
      .on(t.sourceType, t.sourceId)
      .where(sql`${t.sourceId} is not null`),
    index("cash_entries_created_by_idx").on(t.createdBy),
    // An entry can be reversed at most once.
    uniqueIndex("cash_entries_reverses_key")
      .on(t.reversesEntryId)
      .where(sql`${t.reversesEntryId} is not null`),
    check("cash_entries_account_check", sql`${t.account} in ('cash', 'bank')`),
    check("cash_entries_direction_check", sql`${t.direction} in ('in', 'out')`),
    check("cash_entries_amount_check", sql`${t.amountPaise} > 0`),
    check(
      "cash_entries_category_check",
      sql`${t.category} in ('opening', 'contribution', 'loan_out', 'loan_back', 'expense', 'adjustment', 'income', 'transfer', 'file_charge', 'investment', 'investment_return', 'fine')`,
    ),
    check(
      "cash_entries_source_pair_check",
      sql`(${t.sourceType} is null) = (${t.sourceId} is null)`,
    ),
  ],
);

/**
 * A fine on a member: a reason, an amount and a date to pay by. The Chairman sets it (a Vice
 * Chairman's is held). Paid in full once, or waived with a reason; a paid one is put right only
 * by a correction of its payment.
 */
export const fines = pgTable(
  "fines",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    reason: text("reason").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    dueOn: date("due_on").notNull(),
    status: text("status").notNull().default("unpaid"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    waivedBy: uuid("waived_by").references(() => members.id, { onDelete: "restrict" }),
    waivedReason: text("waived_reason"),
    waivedAt: timestamp("waived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("fines_member_status_idx").on(t.memberId, t.status),
    index("fines_created_by_idx").on(t.createdBy),
    index("fines_waived_by_idx").on(t.waivedBy),
    check("fines_status_check", sql`${t.status} in ('unpaid', 'paid', 'waived')`),
    check("fines_amount_check", sql`${t.amountPaise} > 0`),
    check(
      "fines_waived_check",
      sql`(${t.status} = 'waived') = (${t.waivedAt} is not null and ${t.waivedReason} is not null)`,
    ),
  ],
);

/** The money that paid a fine: one cash entry (category fine) and a receipt number. */
export const finePayments = pgTable(
  "fine_payments",
  {
    id: id(),
    fineId: uuid("fine_id")
      .notNull()
      .references(() => fines.id, { onDelete: "restrict" }),
    amountPaise: integer("amount_paise").notNull(),
    method: text("method").notNull(),
    reference: text("reference"),
    paidOn: date("paid_on").notNull(),
    receiptNo: text("receipt_no").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    cashEntryId: uuid("cash_entry_id").notNull(),
    /** Set when a correction reversed it; the fine is unpaid again. */
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("fine_payments_recorded_by_idx").on(t.recordedBy),
    uniqueIndex("fine_payments_one_live_key")
      .on(t.fineId)
      .where(sql`${t.reversedAt} is null`),
    uniqueIndex("fine_payments_receipt_key").on(t.receiptNo),
    check("fine_payments_method_check", sql`${t.method} in ('cash', 'upi', 'bank')`),
    check("fine_payments_amount_check", sql`${t.amountPaise} > 0`),
  ],
);

/**
 * A proposal for a major decision. The people who may vote are the active members when it opens
 * (proposal_voters). The result is worked out once, when the window ends, and stored with the
 * counts. No money moves.
 */
export const proposals = pgTable(
  "proposals",
  {
    id: id(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    opensAt: timestamp("opens_at", { withTimezone: true }).notNull(),
    closesAt: timestamp("closes_at", { withTimezone: true }).notNull(),
    quorumPercent: integer("quorum_percent").notNull().default(50),
    approvalPercent: integer("approval_percent").notNull().default(50),
    /** open until the window ends; closed once the result is stored. */
    status: text("status").notNull().default("open"),
    result: text("result"),
    eligibleCount: integer("eligible_count").notNull(),
    yesCount: integer("yes_count"),
    noCount: integer("no_count"),
    abstainCount: integer("abstain_count"),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("proposals_status_closes_idx").on(t.status, t.closesAt),
    index("proposals_created_by_idx").on(t.createdBy),
    check("proposals_status_check", sql`${t.status} in ('open', 'closed')`),
    check(
      "proposals_result_check",
      sql`(${t.status} = 'open' and ${t.result} is null) or (${t.status} = 'closed' and ${t.result} in ('passed', 'not_passed', 'expired'))`,
    ),
    check(
      "proposals_percent_check",
      sql`${t.quorumPercent} between 1 and 100 and ${t.approvalPercent} between 1 and 99`,
    ),
    check("proposals_window_check", sql`${t.closesAt} > ${t.opensAt}`),
  ],
);

/** Who may vote on a proposal: the active members at the moment it opened. Insert-only. */
export const proposalVoters = pgTable(
  "proposal_voters",
  {
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "restrict" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
  },
  (t) => [
    primaryKey({ columns: [t.proposalId, t.memberId] }),
    index("proposal_voters_member_idx").on(t.memberId),
  ],
);

/** One vote each, final. Insert-only. */
export const proposalVotes = pgTable(
  "proposal_votes",
  {
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "restrict" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    choice: text("choice").notNull(),
    votedAt: timestamp("voted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.proposalId, t.memberId] }),
    index("proposal_votes_member_idx").on(t.memberId),
    check("proposal_votes_choice_check", sql`${t.choice} in ('yes', 'no', 'abstain')`),
  ],
);

/**
 * An investment of the group's money. Recording it pays the money out (one cash entry); the
 * Chairman records it, and a Vice Chairman's entry is held for the Chairman like any change.
 * Several can be open at once. Closing ends it; returns come back as cash entries.
 */
export const investments = pgTable(
  "investments",
  {
    id: id(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    account: text("account").notNull(),
    investedOn: date("invested_on").notNull(),
    maturesOn: date("matures_on"),
    status: text("status").notNull().default("open"),
    /** The latest value the Chairman noted, or null while none was noted. */
    valuePaise: integer("value_paise"),
    cashEntryId: uuid("cash_entry_id").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: uuid("closed_by").references(() => members.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("investments_status_idx").on(t.status),
    index("investments_created_by_idx").on(t.createdBy),
    index("investments_closed_by_idx").on(t.closedBy),
    check("investments_status_check", sql`${t.status} in ('open', 'closed')`),
    check("investments_amount_check", sql`${t.amountPaise} > 0`),
    check("investments_account_check", sql`${t.account} in ('cash', 'bank')`),
  ],
);

/** What happened to an investment later: a value noted, a return received, or its closing. Insert-only. */
export const investmentEvents = pgTable(
  "investment_events",
  {
    id: id(),
    investmentId: uuid("investment_id")
      .notNull()
      .references(() => investments.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    /** The new value or the money received; null for closing. */
    amountPaise: integer("amount_paise"),
    note: text("note"),
    /** The cash entry of a return. */
    cashEntryId: uuid("cash_entry_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("investment_events_investment_idx").on(t.investmentId, t.createdAt),
    index("investment_events_created_by_idx").on(t.createdBy),
    check("investment_events_kind_check", sql`${t.kind} in ('value', 'return', 'close')`),
    check(
      "investment_events_amount_check",
      sql`(${t.kind} = 'close' and ${t.amountPaise} is null) or (${t.kind} <> 'close' and ${t.amountPaise} >= 0)`,
    ),
  ],
);

/**
 * The Chairman adds to or deducts from a member's account, with a reason. Insert-only: a mistake
 * is put right with another row. The money moves through one cash entry (category adjustment).
 */
export const memberAdjustments = pgTable(
  "member_adjustments",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    /** credit adds to the member's account (money in); debit deducts (money out). */
    direction: text("direction").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    reason: text("reason").notNull(),
    account: text("account").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    cashEntryId: uuid("cash_entry_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("member_adjustments_member_idx").on(t.memberId, t.createdAt),
    index("member_adjustments_created_by_idx").on(t.createdBy),
    check("member_adjustments_direction_check", sql`${t.direction} in ('credit', 'debit')`),
    check("member_adjustments_amount_check", sql`${t.amountPaise} > 0`),
    check("member_adjustments_account_check", sql`${t.account} in ('cash', 'bank')`),
  ],
);

/** The 5% file charge kept from an approved loan at payout: one row per paid-out loan. */
export const loanFees = pgTable(
  "loan_fees",
  {
    id: id(),
    loanId: uuid("loan_id")
      .notNull()
      .references(() => loans.id, { onDelete: "restrict" }),
    approvedPaise: integer("approved_paise").notNull(),
    percent: integer("percent").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    // No foreign key: cash_entries is insert-only and must stay truncation-proof by its trigger.
    cashEntryId: uuid("cash_entry_id").notNull(),
    /** Set when the payout is corrected: the charge is taken back with it. */
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("loan_fees_loan_key")
      .on(t.loanId)
      .where(sql`${t.reversedAt} is null`),
    check(
      "loan_fees_amount_check",
      sql`${t.amountPaise} >= 0 and ${t.amountPaise} <= ${t.approvedPaise}`,
    ),
  ],
);

/**
 * In-app notifications. Stores a type and params so each member reads them in their own
 * language at render time; title/body are optional fallbacks. `dedupe_key` makes reminders
 * idempotent.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    type: text("type").notNull(),
    params: jsonb("params")
      .notNull()
      .default(sql`'{}'::jsonb`),
    title: text("title"),
    body: text("body"),
    link: text("link"),
    readAt: timestamp("read_at", { withTimezone: true }),
    dedupeKey: text("dedupe_key"),
    batchId: uuid("batch_id"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("notifications_dedupe_key")
      .on(t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    index("notifications_member_unread_idx")
      .on(t.memberId, t.readAt)
      .where(sql`${t.readAt} is null`),
    index("notifications_member_created_idx").on(t.memberId, t.createdAt),
    index("notifications_batch_idx")
      .on(t.batchId)
      .where(sql`${t.batchId} is not null`),
    check("notifications_type_check", sql`length(btrim(${t.type})) > 0`),
  ],
);

/** Insert-only record of every write (triggers in T2.5). `actor_id` is null for system jobs. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorId: uuid("actor_id").references(() => members.id, { onDelete: "restrict" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    /** Text, because some entities (settings) are keyed by name, not UUID. */
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: text("ip"),
  },
  (t) => [
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
    index("audit_log_actor_at_idx").on(t.actorId, sql`${t.at} desc`),
    check("audit_log_action_check", sql`length(btrim(${t.action})) > 0`),
    check("audit_log_entity_type_check", sql`length(btrim(${t.entityType})) > 0`),
  ],
);

/** Web Push subscriptions, one row per browser/device endpoint. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("push_subscriptions_endpoint_key").on(t.endpoint),
    index("push_subscriptions_member_idx").on(t.memberId),
  ],
);

/**
 * One closing per calendar month (YYYY-MM). The Cashier counts cash and reads the bank balance,
 * the Chairman or Vice Chairman confirms, and a closed month refuses new cash entries dated in it. The
 * figures are stored on the row each time it is saved and frozen when it closes.
 */
export const periodClosings = pgTable(
  "period_closings",
  {
    id: id(),
    period: text("period").notNull(),
    status: text("status").notNull().default("draft"),
    openingCashPaise: integer("opening_cash_paise").notNull().default(0),
    openingBankPaise: integer("opening_bank_paise").notNull().default(0),
    /** Everything that came into the account in the month, transfers included. */
    inCashPaise: integer("in_cash_paise").notNull().default(0),
    inBankPaise: integer("in_bank_paise").notNull().default(0),
    outCashPaise: integer("out_cash_paise").notNull().default(0),
    outBankPaise: integer("out_bank_paise").notNull().default(0),
    /** Receipts and payments with the moves between cash and bank left out. */
    receiptsPaise: integer("receipts_paise").notNull().default(0),
    paymentsPaise: integer("payments_paise").notNull().default(0),
    expectedCashPaise: integer("expected_cash_paise").notNull().default(0),
    expectedBankPaise: integer("expected_bank_paise").notNull().default(0),
    countedCashPaise: integer("counted_cash_paise"),
    countedBankPaise: integer("counted_bank_paise"),
    differenceNote: text("difference_note"),
    preparedBy: uuid("prepared_by").references(() => members.id, { onDelete: "restrict" }),
    submittedBy: uuid("submitted_by").references(() => members.id, { onDelete: "restrict" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => members.id, { onDelete: "restrict" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("period_closings_period_key").on(t.period),
    index("period_closings_prepared_by_idx").on(t.preparedBy),
    index("period_closings_submitted_by_idx").on(t.submittedBy),
    index("period_closings_reviewed_by_idx").on(t.reviewedBy),
    check("period_closings_period_check", sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("period_closings_status_check", sql`${t.status} in ('draft', 'submitted', 'closed')`),
    check(
      "period_closings_closed_check",
      sql`${t.status} <> 'closed' or (${t.reviewedBy} is not null and ${t.closedAt} is not null and ${t.countedCashPaise} is not null and ${t.countedBankPaise} is not null)`,
    ),
  ],
);

/** A notice from the Chairman or Vice Chairman that every member reads, on Home and in a list. */
export const announcements = pgTable(
  "announcements",
  {
    id: id(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    /** The last day it shows (IST); null means until it is ended. */
    endsOn: date("ends_on", { mode: "string" }),
    /** Set when the poster ends it early. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: uuid("ended_by").references(() => members.id, { onDelete: "restrict" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("announcements_created_idx").on(t.createdAt),
    index("announcements_created_by_idx").on(t.createdBy),
    index("announcements_ended_by_idx").on(t.endedBy),
    check("announcements_title_check", sql`length(btrim(${t.title})) between 1 and 100`),
    check("announcements_body_check", sql`length(btrim(${t.body})) between 1 and 1000`),
  ],
);

/**
 * Extra roles a member holds besides `members.role` (Release 3): one person can be Cashier and
 * Vice Chairman. `members.role` is always the highest of the set; access is the union.
 */
export const memberRoles = pgTable(
  "member_roles",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("member_roles_member_role_key").on(t.memberId, t.role),
    index("member_roles_role_idx").on(t.role),
    check("member_roles_role_check", sql`${t.role} in ('vice_chairman', 'cashier')`),
  ],
);

/**
 * A change by a Vice Chairman that waits for the Chairman (Release 3). The request is kept as it
 * was sent and run again, as the Vice Chairman, when the Chairman approves.
 */
export const pendingChanges = pgTable(
  "pending_changes",
  {
    id: id(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => members.id, { onDelete: "restrict" }),
    /** Like "POST /loans/[id]/decision". */
    route: text("route").notNull(),
    params: jsonb("params")
      .notNull()
      .default(sql`'{}'::jsonb`),
    body: jsonb("body"),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => members.id, { onDelete: "restrict" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    /** What happened when it was run, for a change that failed. */
    result: jsonb("result"),
    createdAt: createdAt(),
  },
  (t) => [
    index("pending_changes_status_idx").on(t.status, t.createdAt),
    index("pending_changes_requested_by_idx").on(t.requestedBy),
    index("pending_changes_decided_by_idx").on(t.decidedBy),
    check(
      "pending_changes_status_check",
      sql`${t.status} in ('pending', 'applying', 'approved', 'rejected', 'failed')`,
    ),
  ],
);
