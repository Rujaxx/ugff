import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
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
    // At most one active owner.
    uniqueIndex("members_one_active_owner")
      .on(t.role)
      .where(sql`${t.role} = 'owner' and ${t.status} = 'active'`),
    index("members_status_idx").on(t.status),
    index("members_batch_idx")
      .on(t.batchId)
      .where(sql`${t.batchId} is not null`),
    check("members_role_check", sql`${t.role} in ('owner', 'president', 'cashier', 'member')`),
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
    batchId: uuid("batch_id"),
  },
  (t) => [
    uniqueIndex("payments_receipt_no_key")
      .on(t.receiptNo)
      .where(sql`${t.receiptNo} is not null`),
    uniqueIndex("payments_method_reference_key")
      .on(t.method, t.reference)
      .where(sql`${t.reference} is not null`),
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
  },
  (t) => [
    uniqueIndex("payment_allocations_payment_due_key").on(t.paymentId, t.dueId),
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
