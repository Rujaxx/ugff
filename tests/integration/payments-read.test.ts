import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as detailGet } from "@/app/api/payments/[id]/route";
import { GET as listGet } from "@/app/api/payments/route";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { closeDb, createDb, type DbHandle } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import {
  confirmPayment,
  disputePayment,
  rejectPayment,
  type Actor,
} from "@/lib/services/payment-flow";
import { getPaymentDetail, listPayments, payableMembers } from "@/lib/services/payment-queries";
import { recordPayment } from "@/lib/services/payments";
import type { RecordPaymentInput } from "@/lib/validation/payment.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-04T04:30:00.000Z");

describe.skipIf(!testUrl)("payment list and detail (MEM-25, S09, S12)", () => {
  let handle: DbHandle;
  let chairman: Actor;
  let cashier: Actor;
  let asha: Actor;
  let ravi: Actor;
  let seq = 0;

  const add = async (name: string, role = "member") => {
    const [row] = await handle.db
      .insert(members)
      .values({ name, phone: `+9198700${String(++seq).padStart(5, "0")}`, role, status: "active" })
      .returning({ id: members.id });
    return { id: row.id, role: role as Actor["role"] };
  };
  const tx = <T>(
    fn: (t: Parameters<Parameters<typeof handle.db.transaction>[0]>[0]) => Promise<T>,
  ) => handle.db.transaction(fn);
  const record = async (memberId: string, over: Partial<RecordPaymentInput> = {}) =>
    (
      await tx((t) =>
        recordPayment(t, {
          actorId: cashier.id,
          now: NOW,
          data: {
            memberId,
            amountPaise: 100000,
            method: "cash",
            paidOn: "2026-12-03",
            ...over,
          } as RecordPaymentInput,
        }),
      )
    ).payment;
  const viewer = (a: Actor) => ({ id: a.id, role: a.role });
  const call = async (
    a: Actor,
    handler: typeof listGet | typeof detailGet,
    url: string,
    id?: string,
  ) => {
    const { token } = await createSession(handle.db, a.id);
    return handler(new Request(url, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }), {
      params: Promise.resolve({ id: id ?? "" }),
    });
  };

  let pending: string;
  let verified: string;
  let rejected: string;
  let ravis: string;

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
    chairman = await add("Chairman", "chairman");
    cashier = await add("Cleo", "cashier");
    asha = await add("Asha");
    ravi = await add("Ravi");
    pending = (await record(asha.id, { paidOn: "2026-12-01" })).id;
    verified = (await record(asha.id, { paidOn: "2026-12-02", method: "upi", reference: "UPI-A1" }))
      .id;
    await tx((t) => confirmPayment(t, { paymentId: verified, actor: asha, now: NOW }));
    rejected = (await record(asha.id, { paidOn: "2026-11-20" })).id;
    await tx((t) =>
      rejectPayment(t, { paymentId: rejected, actor: chairman, reason: "No", now: NOW }),
    );
    ravis = (await record(ravi.id)).id;
    await tx((t) =>
      disputePayment(t, { paymentId: verified, actor: asha, note: "Wrong amount", now: NOW }),
    );
  });
  afterAll(async () => {
    await handle?.pool.end();
    await closeDb();
  });

  describe("list", () => {
    it("staff see everyone's, newest recorded first", async () => {
      const { items } = await listPayments(handle.db, { viewer: viewer(cashier) });
      expect(items.map((i) => i.id)).toEqual([ravis, rejected, verified, pending]);
      expect(items[0]).toMatchObject({ memberName: "Ravi", amountPaise: 100000 });
    });

    it("a member sees only their own, even when asking for someone else", async () => {
      const mine = await listPayments(handle.db, { viewer: viewer(asha), memberId: ravi.id });
      expect(mine.items.map((i) => i.memberId)).toEqual([asha.id, asha.id, asha.id]);
    });

    it("filters by status chip", async () => {
      const ids = async (status: "awaiting" | "verified" | "rejected" | "disputed") =>
        (await listPayments(handle.db, { viewer: viewer(chairman), status })).items.map(
          (i) => i.id,
        );
      expect(await ids("awaiting")).toEqual([ravis, pending]);
      expect(await ids("verified")).toEqual([verified]);
      expect(await ids("rejected")).toEqual([rejected]);
      expect(await ids("disputed")).toEqual([verified]);
    });

    it("filters by month paid and by method", async () => {
      const nov = await listPayments(handle.db, { viewer: viewer(chairman), period: "2026-11" });
      expect(nov.items.map((i) => i.id)).toEqual([rejected]);
      const upi = await listPayments(handle.db, { viewer: viewer(chairman), method: "upi" });
      expect(upi.items.map((i) => i.id)).toEqual([verified]);
    });

    it("pages with a cursor", async () => {
      const one = await listPayments(handle.db, { viewer: viewer(chairman), limit: 2 });
      expect(one.items).toHaveLength(2);
      expect(one.nextBefore).not.toBeNull();
      const two = await listPayments(handle.db, {
        viewer: viewer(chairman),
        limit: 2,
        before: new Date(one.nextBefore!),
      });
      expect(two.items.map((i) => i.id)).toEqual([verified, pending]);
      expect(two.nextBefore).toBeNull();
    });

    it("GET /api/payments answers with the viewer's scope", async () => {
      const res = await call(asha, listGet, "http://ugff.test/api/payments?status=verified");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { items: { id: string }[] } };
      expect(body.data.items.map((i) => i.id)).toEqual([verified]);
      const bad = await call(asha, listGet, "http://ugff.test/api/payments?status=nope");
      expect(bad.status).toBe(400);
    });
  });

  describe("detail", () => {
    it("shows who recorded and confirmed it, the months it covers and the dispute", async () => {
      const d = await getPaymentDetail(handle.db, viewer(asha), verified);
      expect(d).toMatchObject({
        memberName: "Asha",
        status: "verified",
        memberResponse: "disputed",
        disputeNote: "Wrong amount",
        verifiedVia: "member",
        recordedBy: { name: "Cleo", role: "cashier" },
        verifiedBy: { name: "Asha" },
      });
      expect(d.receiptNo).toMatch(/^UGFF-2026-\d{4}$/);
      expect(d.allocations).toEqual([{ period: "2026-12", kind: "due", amountPaise: 100000 }]);
      expect(d.disputedAt).toBeInstanceOf(Date);
      expect(d.viewer).toMatchObject({ isOwnPayment: true, isRecorder: false, canDecide: false });
    });

    it("a pending payment has no allocations or receipt yet", async () => {
      const d = await getPaymentDetail(handle.db, viewer(cashier), pending);
      expect(d.allocations).toEqual([]);
      expect(d.receiptNo).toBeNull();
      expect(d.viewer).toMatchObject({ isRecorder: true, isOwnPayment: false });
    });

    it("another member's payment is 'not found' for a member, like a missing one", async () => {
      const other = await getPaymentDetail(handle.db, viewer(ravi), pending).catch((e) => e);
      const missing = await getPaymentDetail(
        handle.db,
        viewer(ravi),
        "00000000-0000-4000-8000-000000000000",
      ).catch((e) => e);
      expect(other).toBeInstanceOf(AppError);
      expect((other as AppError).code).toBe("not_found");
      expect((missing as AppError).code).toBe("not_found");
    });

    it("GET /api/payments/:id works for the chairman and refuses a stranger with 404", async () => {
      const ok = await call(
        chairman,
        detailGet,
        `http://ugff.test/api/payments/${pending}`,
        pending,
      );
      expect(ok.status).toBe(200);
      const no = await call(ravi, detailGet, `http://ugff.test/api/payments/${pending}`, pending);
      expect(no.status).toBe(404);
    });
  });

  describe("payable members (S10)", () => {
    it("lists active members with what they still owe, oldest first, up to 3 months ahead", async () => {
      const list = await payableMembers(handle.db, NOW);
      const names = list.map((m) => m.name);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      const ravi = list.find((m) => m.name === "Ravi")!;
      expect(ravi.open.map((d) => d.period)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
      expect(ravi.open.every((d) => d.outstandingPaise > 0)).toBe(true);
    });

    it("counts only verified payments: Asha's confirmed one clears December, Ravi's pending one clears nothing", async () => {
      const list = await payableMembers(handle.db, NOW);
      const ashaOpen = list.find((m) => m.name === "Asha")!.open;
      const raviOpen = list.find((m) => m.name === "Ravi")!.open;
      expect(ashaOpen.map((d) => d.period)).toEqual(["2027-01", "2027-02", "2027-03"]); // December is paid
      expect(raviOpen[0].period).toBe("2026-12"); // his pending payment counts for nothing yet
    });
  });
});
