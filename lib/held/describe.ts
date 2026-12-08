import { inArray } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { expenses, loanRepayments, loans, members, payments } from "@/lib/db/schema";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";

/** Words for a held change, so the Chairman reads sentences and not the request's raw fields. */

export interface DescribeLabels {
  fields: Record<string, string>;
  yes: string;
  no: string;
  /** "{count} installments of about {amount}" */
  installments: string;
  /** "{count} items" */
  items: string;
  target: {
    loan: string;
    expense: string;
    payment: string;
    repayment: string;
    member: string;
  };
}

export interface ChangeText {
  /** What the change is about, for example "Loan of Asha Verma for ₹10,000"; null when not known. */
  target: string | null;
  lines: { label: string; value: string }[];
}

/** Never shown, whatever a request carries. */
const HIDDEN = new Set(["password", "newPassword", "currentPassword", "token", "id", "ids"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "approvedPaise" becomes "Approved", "memberId" becomes "Member", "paidOn" becomes "Paid on". */
export function humanize(key: string): string {
  const words = key
    .replace(/(Paise|Ids?)$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function idsIn(body: unknown, into: Set<string>): void {
  if (typeof body === "string") {
    if (UUID.test(body)) into.add(body);
  } else if (Array.isArray(body)) {
    for (const item of body) idsIn(item, into);
  } else if (body && typeof body === "object") {
    for (const value of Object.values(body)) idsIn(value, into);
  }
}

function plain(
  key: string,
  value: unknown,
  labels: DescribeLabels,
  names: Map<string, string>,
): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? labels.yes : labels.no;
  if (typeof value === "number") return key.endsWith("Paise") ? formatRupees(value) : String(value);
  if (typeof value === "string") {
    if (UUID.test(value)) return names.get(value) ?? null;
    if (DAY.test(value)) return dmy(value);
    return /^[a-z]+(_[a-z]+)*$/.test(value) && value.length <= 24 ? humanize(value) : value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    if (value.every((v) => typeof v === "string" && UUID.test(v))) {
      const found = (value as string[]).map((v) => names.get(v)).filter(Boolean);
      return found.length === value.length
        ? found.join(", ")
        : fill(labels.items, { count: value.length });
    }
    return fill(labels.items, { count: value.length });
  }
  return null;
}

/** The fields of a request as label and value pairs a person can read. */
export function describeBody(
  body: unknown,
  labels: DescribeLabels,
  names: Map<string, string>,
): { label: string; value: string }[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) return [];
  const lines: { label: string; value: string }[] = [];
  const labelOf = (key: string) => labels.fields[key] ?? humanize(key);
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (HIDDEN.has(key)) continue;
    if (key === "installments" && Array.isArray(value) && value.length > 0) {
      const first = (value[0] as { amountPaise?: number }).amountPaise;
      lines.push({
        label: labelOf(key),
        value:
          typeof first === "number"
            ? fill(labels.installments, { count: value.length, amount: formatRupees(first) })
            : fill(labels.items, { count: value.length }),
      });
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [inner, innerValue] of Object.entries(value as Record<string, unknown>)) {
        if (HIDDEN.has(inner)) continue;
        const text = plain(inner, innerValue, labels, names);
        if (text !== null) lines.push({ label: labelOf(inner), value: text });
      }
      continue;
    }
    const text = plain(key, value, labels, names);
    if (text !== null) lines.push({ label: labelOf(key), value: text });
  }
  return lines;
}

interface Item {
  id: string;
  route: string;
  params: Record<string, string>;
  body: unknown;
}

/** Read every held change in one go: look up the people and records its request points to. */
export async function describeChanges(
  db: Db | Tx,
  items: Item[],
  labels: DescribeLabels,
): Promise<Map<string, ChangeText>> {
  const ids = new Set<string>();
  const loanIds = new Set<string>();
  const expenseIds = new Set<string>();
  const paymentIds = new Set<string>();
  const repaymentIds = new Set<string>();
  const memberIds = new Set<string>();
  const kindOf = (route: string) => {
    const path = route.slice(route.indexOf(" ") + 1);
    if (path.startsWith("/loan-repayments/[id]")) return "repayment";
    if (path.startsWith("/loans/[id]")) return "loan";
    if (path.startsWith("/expenses/[id]")) return "expense";
    if (path.startsWith("/payments/[id]")) return "payment";
    if (path.startsWith("/members/[id]")) return "member";
    return null;
  };
  for (const item of items) {
    idsIn(item.body, ids);
    const id = item.params.id;
    const kind = kindOf(item.route);
    if (!id || !kind) continue;
    ({
      loan: loanIds,
      expense: expenseIds,
      payment: paymentIds,
      repayment: repaymentIds,
      member: memberIds,
    })[kind].add(id);
  }

  const loanRows = loanIds.size
    ? await db
        .select({
          id: loans.id,
          memberId: loans.memberId,
          asked: loans.requestedPaise,
          approved: loans.approvedPaise,
        })
        .from(loans)
        .where(inArray(loans.id, [...loanIds]))
    : [];
  const expenseRows = expenseIds.size
    ? await db
        .select({ id: expenses.id, amount: expenses.amountPaise, purpose: expenses.purpose })
        .from(expenses)
        .where(inArray(expenses.id, [...expenseIds]))
    : [];
  const paymentRows = paymentIds.size
    ? await db
        .select({ id: payments.id, memberId: payments.memberId, amount: payments.amountPaise })
        .from(payments)
        .where(inArray(payments.id, [...paymentIds]))
    : [];
  const repaymentRows = repaymentIds.size
    ? await db
        .select({
          id: loanRepayments.id,
          loanId: loanRepayments.loanId,
          amount: loanRepayments.amountPaise,
        })
        .from(loanRepayments)
        .where(inArray(loanRepayments.id, [...repaymentIds]))
    : [];
  const repaymentLoans = repaymentRows.length
    ? await db
        .select({ id: loans.id, memberId: loans.memberId })
        .from(loans)
        .where(
          inArray(
            loans.id,
            repaymentRows.map((r) => r.loanId),
          ),
        )
    : [];

  const wanted = new Set<string>([...ids, ...memberIds]);
  for (const r of loanRows) wanted.add(r.memberId);
  for (const r of paymentRows) wanted.add(r.memberId);
  for (const r of repaymentLoans) wanted.add(r.memberId);
  const names = new Map<string, string>();
  if (wanted.size > 0) {
    for (const m of await db
      .select({ id: members.id, name: members.name })
      .from(members)
      .where(inArray(members.id, [...wanted]))) {
      names.set(m.id, m.name);
    }
  }
  const loanOwner = new Map(repaymentLoans.map((l) => [l.id, l.memberId]));

  const out = new Map<string, ChangeText>();
  for (const item of items) {
    const id = item.params.id ?? "";
    const kind = kindOf(item.route);
    let target: string | null = null;
    if (kind === "loan") {
      const l = loanRows.find((r) => r.id === id);
      if (l)
        target = fill(labels.target.loan, {
          name: names.get(l.memberId) ?? "",
          amount: formatRupees(l.approved ?? l.asked),
        });
    } else if (kind === "expense") {
      const e = expenseRows.find((r) => r.id === id);
      if (e)
        target = fill(labels.target.expense, {
          amount: formatRupees(e.amount),
          purpose: e.purpose,
        });
    } else if (kind === "payment") {
      const p = paymentRows.find((r) => r.id === id);
      if (p)
        target = fill(labels.target.payment, {
          name: names.get(p.memberId) ?? "",
          amount: formatRupees(p.amount),
        });
    } else if (kind === "repayment") {
      const r = repaymentRows.find((x) => x.id === id);
      if (r) {
        const owner = loanOwner.get(r.loanId);
        target = fill(labels.target.repayment, {
          name: (owner && names.get(owner)) ?? "",
          amount: formatRupees(r.amount),
        });
      }
    } else if (kind === "member") {
      const name = names.get(id);
      if (name) target = fill(labels.target.member, { name });
    }
    out.set(item.id, { target, lines: describeBody(item.body, labels, names) });
  }
  return out;
}
