import { and, eq, inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as bulkRoute } from "@/app/api/payments/bulk/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { auditLog, members, payments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import {
  confirmPaymentsBulk,
  recordPaymentsBulk,
  rejectPaymentsBulk,
  verifyPaymentsBulk,
} from "@/lib/services/bulk";
import type { Actor } from "@/lib/services/payment-flow";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
/** 4 Dec 2026, 10:00 IST. */
const NOW = new Date("2026-12-04T04:30:00.000Z");

describe.skipIf(!testUrl)("bulk actions (T5.8)", () => {
  let handle: DbHandle;
  let chairman: Actor;
  let vice_chairman: Actor;
  let cashier: Actor;
  let seq = 0;

  const add = async (name: string, role = "member") => {
    const [row] = await handle.db
      .insert(members)
      .values({ name, phone: `+9198800${String(++seq).padStart(5, "0")}`, role, status: "active" })
      .returning({ id: members.id });
    return { id: row.id, role: role as Actor["role"] };
  };
  const setConfirmation = (on: boolean) =>
    handle.db.transaction((t) =>
      updateSettings(t, { actorId: chairman.id, changes: { requireMemberConfirmation: on } }),
    );
  const row = (memberId: string, over: Record<string, unknown> = {}) => ({
    memberId,
    amountPaise: 100000,
    method: "cash",
    paidOn: "2026-12-03",
    ...over,
  });
  const record = (items: unknown[], dryRun = false) =>
    recordPaymentsBulk(handle.db, { actorId: cashier.id, items, dryRun, now: NOW });

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = await add("Chairman", "chairman");
    vice_chairman = await add("Pres", "vice_chairman");
    cashier = await add("Cleo", "cashier");
  });
  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  describe("record many (CAS-20)", () => {
    it("11 rows with one repeated reference: 10 succeed, 1 is reported, all share one batch id", async () => {
      await setConfirmation(true);
      // A UPI payment already on file uses up the reference the 11th row will try again.
      const first = await add("First");
      await record([row(first.id, { method: "upi", reference: "UPI-TAKEN" })]);

      const people = [];
      for (let i = 0; i < 11; i++) people.push(await add(`Member ${i}`));
      const items = people.map((p, i) =>
        i === 10 ? row(p.id, { method: "upi", reference: "UPI-TAKEN" }) : row(p.id),
      );
      const out = await record(items);

      expect(out.succeeded).toBe(10);
      expect(out.failed).toBe(1);
      expect(out.results[10]).toMatchObject({
        ok: false,
        code: "duplicate_payment",
        field: "reference",
      });
      expect(out.results.slice(0, 10).every((r) => r.ok && r.id)).toBe(true);

      const saved = await handle.db
        .select()
        .from(payments)
        .where(
          inArray(
            payments.id,
            out.results.flatMap((r) => (r.id ? [r.id] : [])),
          ),
        );
      expect(saved).toHaveLength(10);
      expect(new Set(saved.map((p) => p.batchId))).toEqual(new Set([out.batchId]));
      expect(saved.every((p) => p.status === "pending_verification")).toBe(true);

      // One audit row per payment, plus one for the whole batch.
      const logs = await handle.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, "payment.record"),
            inArray(
              auditLog.entityId,
              saved.map((p) => p.id),
            ),
          ),
        );
      expect(logs).toHaveLength(10);
      const [summary] = await handle.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, "payment.bulk_record"), eq(auditLog.entityId, out.batchId!)),
        );
      expect(summary.after).toEqual({ succeeded: 10, failed: 1 });
    });

    it("a dry run saves nothing but gives the answer a real run would", async () => {
      const a = await add("Dry A");
      const b = await add("Dry B");
      const before = await handle.db.select().from(payments);
      const out = await record(
        [row(a.id), row(b.id, { method: "upi" }), row(b.id, { amountPaise: 99_999_999 })],
        true,
      );
      expect(out.dryRun).toBe(true);
      expect(out.batchId).toBeNull();
      expect(out.results.map((r) => [r.ok, r.code])).toEqual([
        [true, undefined],
        [false, "invalid_input"], // UPI needs a reference
        [false, "limit_exceeded"],
      ]);
      expect(await handle.db.select().from(payments)).toHaveLength(before.length);
    });

    it("a reference used twice inside the batch is refused on the second row", async () => {
      const a = await add("Twice A");
      const b = await add("Twice B");
      const out = await record([
        row(a.id, { method: "bank", reference: "REF-DUP" }),
        row(b.id, { method: "bank", reference: " ref-dup " }),
      ]);
      expect(out.results.map((r) => r.ok)).toEqual([true, false]);
      expect(out.results[1]).toMatchObject({ code: "duplicate_payment", field: "reference" });
    });

    it("a bad row reports its field and does not stop the rest", async () => {
      const a = await add("Shape A");
      const b = await add("Shape B");
      const out = await record([
        row(a.id, { paidOn: "2999-01-01" }),
        { memberId: "not-a-uuid", amountPaise: 1, method: "cash", paidOn: "2026-12-03" },
        row(b.id),
      ]);
      expect(out.results[0]).toMatchObject({ ok: false, code: "invalid_input", field: "paidOn" });
      expect(out.results[1]).toMatchObject({ ok: false, code: "invalid_input", field: "memberId" });
      expect(out.results[2].ok).toBe(true);
    });

    it("more than 50 rows is refused whole with 422, and an empty batch is refused", async () => {
      const many = Array.from({ length: 51 }, () => row("00000000-0000-4000-8000-000000000000"));
      const tooBig = await record(many).catch((e) => e);
      expect(tooBig).toBeInstanceOf(AppError);
      expect((tooBig as AppError).code).toBe("batch_too_large");
      const empty = await record([]).catch((e) => e);
      expect((empty as AppError).code).toBe("invalid_input");
    });

    it("with confirmation OFF every row is verified at once with its own receipt", async () => {
      await setConfirmation(false);
      const a = await add("Auto A");
      const b = await add("Auto B");
      const out = await record([row(a.id), row(b.id)]);
      const saved = await handle.db
        .select()
        .from(payments)
        .where(
          inArray(
            payments.id,
            out.results.map((r) => r.id!),
          ),
        );
      expect(saved.every((p) => p.status === "verified")).toBe(true);
      expect(new Set(saved.map((p) => p.receiptNo)).size).toBe(2);
      await setConfirmation(true);
    });

    it("POST /api/payments/bulk: the cashier gets per-item results, a member gets 403", async () => {
      const x = await add("Route X");
      const call = async (who: Actor) => {
        const { token } = await createSession(handle.db, who.id);
        return bulkRoute(
          new Request("http://ugff.test/api/payments/bulk", {
            method: "POST",
            headers: {
              cookie: `${SESSION_COOKIE}=${token}`,
              "content-type": "application/json",
              origin: "http://ugff.test",
            },
            body: JSON.stringify({ items: [row(x.id)] }),
          }),
          { params: Promise.resolve({}) } as never,
        );
      };
      const ok = await call(cashier);
      expect(ok.status).toBe(200);
      const json = (await ok.json()) as { data: { succeeded: number; batchId: string } };
      expect(json.data.succeeded).toBe(1);
      expect((await call(await add("Just Member"))).status).toBe(403);
    });
  });

  describe("verify, reject and confirm many", () => {
    it("bulk verify decides each on its own: an already verified one is reported, the rest pass", async () => {
      await setConfirmation(true);
      const people = [await add("V1"), await add("V2"), await add("V3")];
      const out = await record(people.map((p) => row(p.id)));
      const ids = out.results.map((r) => r.id!);
      // Verify the second one first, singly.
      await verifyPaymentsBulk(handle.db, { actor: vice_chairman, ids: [ids[1]], now: NOW });

      const result = await verifyPaymentsBulk(handle.db, { actor: chairman, ids, now: NOW });
      expect(result.succeeded).toBe(2);
      expect(result.results[1]).toMatchObject({ ok: false, code: "wrong_state" });
      const rows = await handle.db.select().from(payments).where(inArray(payments.id, ids));
      expect(rows.every((p) => p.status === "verified")).toBe(true);
      expect(new Set(rows.map((p) => p.receiptNo)).size).toBe(3);
    });

    it("a recorder who is also Chairman cannot bulk-verify their own entries while confirmation is ON", async () => {
      const m = await add("Own M");
      const mine = await recordPaymentsBulk(handle.db, {
        actorId: chairman.id,
        items: [row(m.id)],
        now: NOW,
      });
      const out = await verifyPaymentsBulk(handle.db, {
        actor: chairman,
        ids: mine.results.map((r) => r.id!),
        now: NOW,
      });
      expect(out.results[0]).toMatchObject({ ok: false, code: "self_approval" });
      const other = await verifyPaymentsBulk(handle.db, {
        actor: vice_chairman,
        ids: mine.results.map((r) => r.id!),
        now: NOW,
      });
      expect(other.succeeded).toBe(1);
    });

    it("bulk reject uses one reason for all", async () => {
      const people = [await add("R1"), await add("R2")];
      const out = await record(people.map((p) => row(p.id)));
      const ids = out.results.map((r) => r.id!);
      const result = await rejectPaymentsBulk(handle.db, {
        actor: chairman,
        ids,
        reason: "Wrong sheet",
        now: NOW,
      });
      expect(result.succeeded).toBe(2);
      const logs = await handle.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, "payment.reject"), inArray(auditLog.entityId, ids)));
      expect(logs.every((l) => JSON.stringify(l.after).includes("Wrong sheet"))).toBe(true);
    });

    it("a member confirms all their pending payments in one call; someone else's id is refused", async () => {
      const mem = await add("Confirmer");
      const other = await add("Bystander");
      await record([row(mem.id), row(mem.id, { amountPaise: 50000 })]);
      const theirs = await record([row(other.id)]);

      const refused = await confirmPaymentsBulk(handle.db, {
        actor: mem,
        ids: [theirs.results[0].id!],
        now: NOW,
      });
      expect(refused.results[0]).toMatchObject({ ok: false, code: "forbidden" });

      const all = await confirmPaymentsBulk(handle.db, { actor: mem, all: true, now: NOW });
      expect(all.succeeded).toBe(2);
      const mine = await handle.db.select().from(payments).where(eq(payments.memberId, mem.id));
      expect(mine.every((p) => p.status === "verified" && p.verifiedVia === "member")).toBe(true);

      const none = await confirmPaymentsBulk(handle.db, { actor: mem, all: true, now: NOW }).catch(
        (e) => e,
      );
      expect((none as AppError).code).toBe("invalid_input"); // nothing left to confirm
    });
  });
});
