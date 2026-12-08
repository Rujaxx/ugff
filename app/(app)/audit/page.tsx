import { asc } from "drizzle-orm";
import Link from "next/link";
import { getLocale } from "next-intl/server";
import { EntryButton } from "@/components/audit/entry-button";
import { inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { diffRows } from "@/lib/audit-diff";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { fill } from "@/lib/fill";
import { dayTimeIst } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { dayParam, memberParam } from "@/lib/report-params";
import { listAudit, type AuditRecord } from "@/lib/services/audit-log";
import { AUDIT_ENTITIES, type AuditEntity } from "@/lib/validation/audit.schema";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** What each role may filter by: the Vice Chairman has no Settings or Logins. */
const CHIPS: Record<string, readonly AuditEntity[]> = {
  chairman: AUDIT_ENTITIES,
  vice_chairman: ["payments", "loans", "expenses", "members", "corrections"],
};

/** S27: what was done, by whom, in plain words, with the values before and after. Read only. */
export default async function AuditPage({ searchParams }: PageProps<"/audit">) {
  const session = await requireSession();
  const viewer = { id: session.memberId, role: session.role };
  const staff = session.role === "chairman" || session.role === "vice_chairman";
  const query = await searchParams;
  const chips = CHIPS[session.role] ?? [];
  const entity = chips.find((c) => c === first(query.entity));
  const actorId = staff ? memberParam({ memberId: first(query.actor) }) : undefined;
  const from = dayParam(query, "from");
  const to = dayParam(query, "to");
  const before = first(query.before);

  const db = getDb();
  const { items, nextBefore } = await listAudit(db, {
    viewer,
    entity,
    actorId,
    from,
    to,
    before: before && /^[\w :.+\-|]{10,100}$/.test(before) ? before : undefined,
  }).catch(() => ({ items: [], nextBefore: null }));
  const everyone = staff
    ? await db
        .select({ id: members.id, name: members.name })
        .from(members)
        .orderBy(asc(members.name))
    : [];

  const labels = (await loadMessages(toLocale(await getLocale()))).audit;
  const filtered = Boolean(entity || actorId || from || to);

  const link = (change: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const next = { entity, actor: actorId, from, to, ...change };
    for (const [key, value] of Object.entries(next)) if (value) params.set(key, value);
    const text = params.toString();
    return text ? `/audit?${text}` : "/audit";
  };

  const sentence = (r: AuditRecord) => {
    const template =
      (labels.actions as Record<string, string>)[r.action.replace(/\./g, "_")] ?? labels.unknown;
    return fill(template, {
      actor: r.actor?.name ?? labels.someone,
      subject: r.subjectName ?? labels.aMember,
      amount: r.amountPaise !== null ? formatRupees(r.amountPaise) : labels.anAmount,
      action: r.action,
    });
  };
  const showsAmount = (r: AuditRecord) =>
    r.amountPaise !== null &&
    !((labels.actions as Record<string, string>)[r.action.replace(/\./g, "_")] ?? "").includes(
      "{amount}",
    );

  const line = (r: AuditRecord) => (
    <EntryButton
      sentence={sentence(r)}
      when={dayTimeIst(r.at)}
      amount={showsAmount(r) ? formatRupees(r.amountPaise!) : null}
      by={r.actor?.name ?? labels.someone}
      about={r.subjectName}
      rows={diffRows(r.before, r.after)}
      labels={labels.sheet}
    />
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <header>
        <h1 className="font-serif text-title">{labels.title}</h1>
        <p className="text-meta text-ink-muted">
          {
            labels.scope[
              session.role === "member" || session.role === "cashier" ? "own" : session.role
            ]
          }
        </p>
      </header>

      {chips.length > 0 ? (
        <nav aria-label={labels.chipsLabel} className="flex flex-wrap gap-2">
          {[undefined, ...chips].map((chip) => (
            <Link
              key={chip ?? "all"}
              href={link({ entity: chip, before: undefined })}
              aria-current={entity === chip ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-card border px-3 text-body ${
                entity === chip ? "border-accent bg-accent-soft font-medium" : "border-line"
              }`}
            >
              {chip ? labels.chips[chip] : labels.chips.all}
            </Link>
          ))}
        </nav>
      ) : null}

      <details className="rounded-card border border-line" open={Boolean(actorId || from || to)}>
        <summary className="flex min-h-12 cursor-pointer items-center px-4 text-body">
          {labels.filters}
        </summary>
        <form action="/audit" method="get" className="space-y-3 px-4 pb-4">
          {entity ? <input type="hidden" name="entity" value={entity} /> : null}
          {staff ? (
            <label className="block space-y-1.5">
              <span className="block text-body font-medium">{labels.actor}</span>
              <select name="actor" defaultValue={actorId ?? ""} className={inputClass}>
                <option value="">{labels.anyone}</option>
                {everyone.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {(["from", "to"] as const).map((key) => (
            <label key={key} className="block space-y-1.5">
              <span className="block text-body font-medium">{labels[key]}</span>
              <input
                type="date"
                name={key}
                defaultValue={(key === "from" ? from : to) ?? ""}
                className={inputClass}
              />
            </label>
          ))}
          <div className="flex gap-2">
            <button type="submit" className={`${buttonClass} flex-1`}>
              {labels.apply}
            </button>
            <Link
              href={link({ actor: undefined, from: undefined, to: undefined })}
              className="inline-flex min-h-12 flex-1 items-center justify-center rounded-card border border-line text-body"
            >
              {labels.clear}
            </Link>
          </div>
        </form>
      </details>

      {items.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">
          {filtered ? labels.emptyFiltered : labels.empty}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {items.map((item) =>
            item.kind === "entry" ? (
              <li key={item.entry.id}>{line(item.entry)}</li>
            ) : (
              <li key={item.batchId} data-testid="audit-batch">
                <details>
                  <summary className="min-h-14 cursor-pointer px-4 py-3">
                    <span className="block text-meta text-ink-muted">
                      {dayTimeIst((item.summary ?? item.entries[0]!).at)}
                    </span>
                    <span className="block text-body break-words">
                      {item.summary ? sentence(item.summary) : null}
                    </span>
                    <span className="mt-1 inline-block rounded-card border border-line px-2 text-meta">
                      {fill(labels.batch, { count: item.count })}
                    </span>
                  </summary>
                  <ul className="divide-y divide-line border-t border-line">
                    {item.entries.map((r) => (
                      <li key={r.id} className="pl-3">
                        {line(r)}
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ),
          )}
        </ul>
      )}

      {nextBefore ? (
        <Link
          href={link({ before: nextBefore })}
          className="inline-flex min-h-11 items-center text-body text-accent"
        >
          {labels.showOlder}
        </Link>
      ) : null}
    </div>
  );
}
