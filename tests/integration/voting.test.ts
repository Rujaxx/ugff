import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { createDb, type DbHandle, type Tx } from "@/lib/db/client";
import { auditLog, members, notifications, proposalVotes, proposals } from "@/lib/db/schema";
import type { Viewer } from "@/lib/services/dues";
import {
  castVote,
  createProposal,
  endOfIstDay,
  getProposal,
  listProposals,
  resultOf,
} from "@/lib/services/voting";
import type { VoteChoice } from "@/lib/validation/proposal.schema";
import { resetDatabase } from "../helpers/db";

const testUrl = loadConfig().TEST_DATABASE_URL;
const NOW = new Date("2026-12-08T04:30:00.000Z");
const AFTER = new Date("2026-12-11T00:00:00.000Z");

describe("the result of a vote", () => {
  const base = { quorumPercent: 50, approvalPercent: 50 };
  it("needs the quorum, then more than the approval share of yes plus no", () => {
    expect(resultOf({ eligible: 10, yes: 3, no: 1, abstain: 1, ...base })).toBe("passed");
    expect(resultOf({ eligible: 10, yes: 2, no: 2, abstain: 1, ...base })).toBe("not_passed");
    expect(resultOf({ eligible: 10, yes: 2, no: 1, abstain: 1, ...base })).toBe("expired");
    expect(resultOf({ eligible: 10, yes: 0, no: 0, abstain: 5, ...base })).toBe("not_passed");
    expect(resultOf({ eligible: 0, yes: 0, no: 0, abstain: 0, ...base })).toBe("expired");
    expect(
      resultOf({ eligible: 3, yes: 2, no: 1, abstain: 0, quorumPercent: 100, approvalPercent: 66 }),
    ).toBe("passed");
    expect(
      resultOf({ eligible: 3, yes: 2, no: 1, abstain: 0, quorumPercent: 100, approvalPercent: 67 }),
    ).toBe("not_passed");
  });
  it("ends at the close of the last day in India", () => {
    expect(endOfIstDay("2026-12-10").toISOString()).toBe("2026-12-10T18:29:59.999Z");
  });
});

describe.skipIf(!testUrl)("voting (AT-22)", () => {
  let handle: DbHandle;
  let chairman: Viewer;
  let vice: Viewer;
  let cashier: Viewer;
  let people: Viewer[];
  let phone = 0;
  const tx = <T>(fn: (t: Tx) => Promise<T>) => handle.db.transaction(fn);
  const add = async (name: string, role: Viewer["role"], status = "active") => {
    const [row] = await handle.db
      .insert(members)
      .values({ name, phone: `+9198710${String(++phone).padStart(5, "0")}`, role, status })
      .returning({ id: members.id });
    return { id: row!.id, role };
  };
  const open = (over = {}) =>
    tx((t) =>
      createProposal(t, {
        actor: chairman,
        now: NOW,
        data: {
          title: "Buy a hall",
          description: "Should the group buy a hall?",
          closesOn: "2026-12-10",
          quorumPercent: 50,
          approvalPercent: 50,
          ...over,
        },
      }),
    );
  const vote = (proposalId: string, actor: Viewer, choice: VoteChoice, now = NOW) =>
    tx((t) => castVote(t, { actor, proposalId, choice, now }));

  beforeAll(async () => {
    await resetDatabase(testUrl!);
    handle = createDb(testUrl!);
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    chairman = await add("Olive", "chairman");
    vice = await add("Priya", "vice_chairman");
    cashier = await add("Chetan", "cashier");
    people = [await add("Asha", "member"), await add("Ben", "member"), await add("Cara", "member")];
    await add("Gone", "member", "inactive");
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("snapshots the active members; a late joiner and a stranger cannot vote", async () => {
    const p = await open();
    expect(p.eligibleCount).toBe(6);
    const late = await add("Late", "member");
    await expect(vote(p.id, late, "yes")).rejects.toMatchObject({ code: "forbidden" });
    const told = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.type, "vote_opened"));
    expect(told).toHaveLength(5);
    expect(told.some((n) => n.memberId === chairman.id)).toBe(false);
  });

  it("takes one final vote each, refuses after the window, and hides who voted what", async () => {
    const p = await open({ title: "Second" });
    await vote(p.id, people[0]!, "yes");
    await vote(p.id, chairman, "yes");
    await expect(vote(p.id, people[0]!, "no")).rejects.toMatchObject({ code: "wrong_state" });
    await expect(vote(p.id, people[1]!, "no", AFTER)).rejects.toMatchObject({
      code: "wrong_state",
    });
    await expect(handle.db.update(proposalVotes).set({ choice: "no" })).rejects.toThrow();

    const member = await getProposal(handle.db, { viewer: people[0]!, id: p.id, now: NOW });
    expect(member).toMatchObject({
      turnout: 2,
      counts: null,
      voters: null,
      myChoice: "yes",
      canVote: false,
    });
    const asBen = await getProposal(handle.db, { viewer: people[1]!, id: p.id, now: NOW });
    expect(asBen.canVote).toBe(true);
    const leader = await getProposal(handle.db, { viewer: vice, id: p.id, now: NOW });
    expect(leader.counts).toEqual({ yes: 2, no: 0, abstain: 0 });
    expect(leader.voters?.find((v) => v.name === "Asha")?.choice).toBe("yes");
    const log = await handle.db.select().from(auditLog).where(eq(auditLog.action, "proposal.vote"));
    expect(JSON.stringify(log.map((l) => l.after))).not.toContain("yes");
  });

  it("settles once at the end of the window: passed, not passed or expired", async () => {
    const pass = await open({ title: "Pass" });
    const fail = await open({ title: "Fail" });
    const thin = await open({ title: "Thin" });
    const all = [chairman, vice, cashier, ...people];
    for (const v of all.slice(0, 4)) await vote(pass.id, v, "yes");
    for (const v of all.slice(0, 2)) await vote(fail.id, v, "yes");
    for (const v of all.slice(2, 4)) await vote(fail.id, v, "no");
    for (const v of all.slice(0, 2)) await vote(thin.id, v, "yes");

    const before = await listProposals(handle.db, { viewer: people[0]!, now: NOW });
    expect(before.every((p) => p.status === "open")).toBe(true);

    const after = await listProposals(handle.db, { viewer: people[0]!, now: AFTER });
    const byTitle = (t: string) => after.find((p) => p.title === t)!;
    expect(byTitle("Pass")).toMatchObject({
      status: "closed",
      result: "passed",
      counts: { yes: 4, no: 0, abstain: 0 },
    });
    expect(byTitle("Fail")).toMatchObject({ result: "not_passed" });
    expect(byTitle("Thin")).toMatchObject({ result: "expired" });
    await expect(vote(pass.id, people[2]!, "yes", AFTER)).rejects.toMatchObject({
      code: "wrong_state",
    });

    // Run again: nothing is worked out twice.
    await listProposals(handle.db, { viewer: people[0]!, now: AFTER });
    const results = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "proposal.result"));
    expect(results.filter((r) => r.entityId === pass.id)).toHaveLength(1);
    const [row] = await handle.db.select().from(proposals).where(eq(proposals.id, pass.id));
    expect(row!.settledAt).not.toBeNull();
    const told = await handle.db
      .select()
      .from(notifications)
      .where(eq(notifications.type, "vote_passed"));
    expect(told.length).toBeGreaterThan(0);
  });

  it("is opened by the Chairman or Vice Chairman, within sensible dates", async () => {
    await expect(
      tx((t) =>
        createProposal(t, {
          actor: cashier,
          now: NOW,
          data: {
            title: "x",
            description: "x",
            closesOn: "2026-12-10",
            quorumPercent: 50,
            approvalPercent: 50,
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(open({ closesOn: "2026-12-01" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(open({ closesOn: "2027-06-01" })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
