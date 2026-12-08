import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { members, proposalVoters, proposalVotes, proposals } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { istDate, type Viewer } from "@/lib/services/dues";
import { notify } from "@/lib/services/notifications";
import { requireDecider } from "@/lib/services/posted-money";
import type { ProposalCreateInput, VoteChoice } from "@/lib/validation/proposal.schema";

export type ProposalRow = typeof proposals.$inferSelect;
export type ProposalResult = "passed" | "not_passed" | "expired";

const MAX_DAYS = 60;
export const proposalLink = (id: string) => `/votes/${id}`;

/** The end of a day in India, as an instant. */
export const endOfIstDay = (date: string): Date => new Date(`${date}T23:59:59.999+05:30`);

/**
 * The result, from the counts. Turnout (yes, no and abstain) must reach the quorum, else
 * "expired"; then yes must be above the approval percentage of yes plus no. Whole numbers only.
 */
export function resultOf(input: {
  eligible: number;
  yes: number;
  no: number;
  abstain: number;
  quorumPercent: number;
  approvalPercent: number;
}): ProposalResult {
  const turnout = input.yes + input.no + input.abstain;
  if (input.eligible === 0 || turnout * 100 < input.quorumPercent * input.eligible) {
    return "expired";
  }
  const decided = input.yes + input.no;
  if (decided > 0 && input.yes * 100 > input.approvalPercent * decided) return "passed";
  return "not_passed";
}

/** Open a proposal. The active members at this moment are the only ones who may vote. */
export async function createProposal(
  tx: Tx,
  input: { actor: Viewer; data: ProposalCreateInput; now?: Date; ip?: string | null },
): Promise<ProposalRow> {
  const { actor, data } = input;
  requireDecider(actor);
  const now = input.now ?? new Date();
  const today = istDate(now);
  if (data.closesOn < today) {
    throw new AppError("invalid_input", "The last day to vote cannot be in the past.", {
      field: "closesOn",
    });
  }
  if (endOfIstDay(data.closesOn).getTime() - now.getTime() > MAX_DAYS * 86_400_000) {
    throw new AppError("invalid_input", `Voting can stay open for at most ${MAX_DAYS} days.`, {
      field: "closesOn",
    });
  }
  const voters = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.status, "active"));
  const [row] = await tx
    .insert(proposals)
    .values({
      title: data.title,
      description: data.description,
      opensAt: now,
      closesAt: endOfIstDay(data.closesOn),
      quorumPercent: data.quorumPercent,
      approvalPercent: data.approvalPercent,
      eligibleCount: voters.length,
      createdBy: actor.id,
    })
    .returning();
  if (voters.length > 0) {
    await tx
      .insert(proposalVoters)
      .values(voters.map((v) => ({ proposalId: row!.id, memberId: v.id })));
  }
  await audit.log(tx, {
    actorId: actor.id,
    action: "proposal.open",
    entityType: "proposals",
    entityId: row!.id,
    after: {
      title: data.title,
      closesOn: data.closesOn,
      quorumPercent: data.quorumPercent,
      approvalPercent: data.approvalPercent,
      eligible: voters.length,
    },
    ip: input.ip,
  });
  await notify(
    tx,
    voters
      .filter((v) => v.id !== actor.id)
      .map((v) => ({
        memberId: v.id,
        type: "vote_opened",
        params: { title: data.title },
        link: proposalLink(row!.id),
      })),
  );
  return row!;
}

/** Cast a vote: eligible members only, inside the window, once, and it cannot be changed. */
export async function castVote(
  tx: Tx,
  input: {
    actor: Viewer;
    proposalId: string;
    choice: VoteChoice;
    now?: Date;
    ip?: string | null;
  },
): Promise<{ choice: VoteChoice }> {
  const now = input.now ?? new Date();
  const [p] = await tx
    .select()
    .from(proposals)
    .where(eq(proposals.id, input.proposalId))
    .for("update");
  if (!p) throw new AppError("not_found", "That proposal does not exist.");
  const [eligible] = await tx
    .select({ id: proposalVoters.memberId })
    .from(proposalVoters)
    .where(and(eq(proposalVoters.proposalId, p.id), eq(proposalVoters.memberId, input.actor.id)));
  if (!eligible) {
    throw new AppError("forbidden", "You were not a member when this vote opened.");
  }
  if (p.status !== "open" || p.closesAt.getTime() < now.getTime()) {
    throw new AppError("wrong_state", "Voting on this has ended.");
  }
  const [already] = await tx
    .select({ id: proposalVotes.memberId })
    .from(proposalVotes)
    .where(and(eq(proposalVotes.proposalId, p.id), eq(proposalVotes.memberId, input.actor.id)));
  if (already) throw new AppError("wrong_state", "You have already voted on this.");
  await tx.insert(proposalVotes).values({
    proposalId: p.id,
    memberId: input.actor.id,
    choice: input.choice,
    votedAt: now,
  });
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "proposal.vote",
    entityType: "proposals",
    entityId: p.id,
    // The choice is kept with the vote; the audit row says only that a vote was cast.
    after: { voted: true },
    ip: input.ip,
  });
  return { choice: input.choice };
}

/**
 * Work out the result of every proposal whose window has ended, once each. Called by every read,
 * so a result appears on the next look after the deadline. Safe to run twice at once.
 */
export async function settleDue(db: Db, now: Date = new Date()): Promise<number> {
  const due = await db
    .select({ id: proposals.id })
    .from(proposals)
    .where(and(eq(proposals.status, "open"), lte(proposals.closesAt, now)));
  let settled = 0;
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const [p] = await tx.select().from(proposals).where(eq(proposals.id, id)).for("update");
      if (!p || p.status !== "open") return;
      const counts = await tx
        .select({ choice: proposalVotes.choice, n: sql<number>`count(*)::int` })
        .from(proposalVotes)
        .where(eq(proposalVotes.proposalId, id))
        .groupBy(proposalVotes.choice);
      const n = (c: string) => counts.find((x) => x.choice === c)?.n ?? 0;
      const yes = n("yes");
      const no = n("no");
      const abstain = n("abstain");
      const result = resultOf({
        eligible: p.eligibleCount,
        yes,
        no,
        abstain,
        quorumPercent: p.quorumPercent,
        approvalPercent: p.approvalPercent,
      });
      await tx
        .update(proposals)
        .set({
          status: "closed",
          result,
          yesCount: yes,
          noCount: no,
          abstainCount: abstain,
          settledAt: now,
        })
        .where(eq(proposals.id, id));
      await audit.log(tx, {
        actorId: null,
        action: "proposal.result",
        entityType: "proposals",
        entityId: id,
        after: { result, yes, no, abstain, eligible: p.eligibleCount },
      });
      const people = await tx
        .select({ id: proposalVoters.memberId })
        .from(proposalVoters)
        .where(eq(proposalVoters.proposalId, id));
      const ids = new Set(people.map((x) => x.id));
      ids.add(p.createdBy);
      await notify(
        tx,
        [...ids].map((memberId) => ({
          memberId,
          type: `vote_${result}`,
          params: { title: p.title },
          link: proposalLink(id),
        })),
      );
      settled += 1;
    });
  }
  return settled;
}

export interface ProposalItem {
  id: string;
  title: string;
  description: string;
  opensAt: Date;
  closesAt: Date;
  quorumPercent: number;
  approvalPercent: number;
  status: "open" | "closed";
  result: ProposalResult | null;
  eligibleCount: number;
  /** Votes cast so far, whatever the choice. */
  turnout: number;
  /** Only once closed (or for the Chairman and Vice Chairman, live). */
  counts: { yes: number; no: number; abstain: number } | null;
  /** Can this viewer vote now, and what did they vote? */
  canVote: boolean;
  myChoice: VoteChoice | null;
  createdByName: string;
}

const isLeader = (v: Viewer) => v.role === "chairman" || v.role === "vice_chairman";

async function describe(db: Db | Tx, viewer: Viewer, rows: ProposalRow[], now: Date) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [votes, mine, mayVote, names] = await Promise.all([
    db
      .select({
        id: proposalVotes.proposalId,
        choice: proposalVotes.choice,
        n: sql<number>`count(*)::int`,
      })
      .from(proposalVotes)
      .where(inArray(proposalVotes.proposalId, ids))
      .groupBy(proposalVotes.proposalId, proposalVotes.choice),
    db
      .select({ id: proposalVotes.proposalId, choice: proposalVotes.choice })
      .from(proposalVotes)
      .where(and(inArray(proposalVotes.proposalId, ids), eq(proposalVotes.memberId, viewer.id))),
    db
      .select({ id: proposalVoters.proposalId })
      .from(proposalVoters)
      .where(and(inArray(proposalVoters.proposalId, ids), eq(proposalVoters.memberId, viewer.id))),
    db
      .select({ id: members.id, name: members.name })
      .from(members)
      .where(inArray(members.id, [...new Set(rows.map((r) => r.createdBy))])),
  ]);
  return rows.map((p): ProposalItem => {
    const n = (c: string) => votes.find((v) => v.id === p.id && v.choice === c)?.n ?? 0;
    const counts = { yes: n("yes"), no: n("no"), abstain: n("abstain") };
    const myChoice = (mine.find((m) => m.id === p.id)?.choice as VoteChoice | undefined) ?? null;
    const open = p.status === "open" && p.closesAt.getTime() >= now.getTime();
    return {
      id: p.id,
      title: p.title,
      description: p.description,
      opensAt: p.opensAt,
      closesAt: p.closesAt,
      quorumPercent: p.quorumPercent,
      approvalPercent: p.approvalPercent,
      status: p.status as "open" | "closed",
      result: p.result as ProposalResult | null,
      eligibleCount: p.eligibleCount,
      turnout: counts.yes + counts.no + counts.abstain,
      counts: p.status === "closed" || isLeader(viewer) ? counts : null,
      canVote: open && mayVote.some((m) => m.id === p.id) && !myChoice,
      myChoice,
      createdByName: names.find((x) => x.id === p.createdBy)?.name ?? "",
    };
  });
}

/** Everyone reads. Open ones first, then closed, newest first. Settles anything that has ended. */
export async function listProposals(
  db: Db,
  input: { viewer: Viewer; now?: Date },
): Promise<ProposalItem[]> {
  const now = input.now ?? new Date();
  await settleDue(db, now);
  const rows = await db
    .select()
    .from(proposals)
    .orderBy(sql`${proposals.status} = 'open' desc`, desc(proposals.createdAt));
  return describe(db, input.viewer, rows, now);
}

export interface VoterLine {
  memberId: string;
  name: string;
  choice: VoteChoice | null;
}

export async function getProposal(
  db: Db,
  input: { viewer: Viewer; id: string; now?: Date },
): Promise<ProposalItem & { voters: VoterLine[] | null }> {
  const now = input.now ?? new Date();
  await settleDue(db, now);
  const [row] = await db.select().from(proposals).where(eq(proposals.id, input.id));
  if (!row) throw new AppError("not_found", "That proposal does not exist.");
  const [item] = await describe(db, input.viewer, [row], now);
  // Who voted what: the Chairman and Vice Chairman only. Others see counts.
  let voters: VoterLine[] | null = null;
  if (isLeader(input.viewer)) {
    const people = await db
      .select({ memberId: proposalVoters.memberId, name: members.name })
      .from(proposalVoters)
      .innerJoin(members, eq(members.id, proposalVoters.memberId))
      .where(eq(proposalVoters.proposalId, row.id));
    const cast = await db
      .select({ memberId: proposalVotes.memberId, choice: proposalVotes.choice })
      .from(proposalVotes)
      .where(eq(proposalVotes.proposalId, row.id));
    voters = people
      .map((p) => ({
        ...p,
        choice: (cast.find((c) => c.memberId === p.memberId)?.choice as VoteChoice) ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  return { ...item!, voters };
}

/** Open proposals this member can still vote on, for Home. */
export async function openVotesFor(
  db: Db,
  viewer: Viewer,
  now: Date = new Date(),
): Promise<number> {
  const all = await listProposals(db, { viewer, now });
  return all.filter((p) => p.canVote).length;
}
