import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { Badge, type Tone } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { monthLabel } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { listClosings } from "@/lib/services/closing";

const TONE = {
  none: "neutral",
  draft: "info",
  submitted: "warn",
  closed: "ok",
} as const satisfies Record<string, Tone>;

/** S29: every month with where its closing stands. */
export default async function ClosingListPage() {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const locale = toLocale(await getLocale());
  const t = (await loadMessages(locale)).closing;
  const months = await listClosings(getDb(), {
    viewer: { id: session.memberId, role: session.role },
  });

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t.title}</h1>
      <p className="text-body text-ink-muted">{t.intro}</p>
      {months.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">{t.empty}</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {months.map((m) => (
            <li key={m.period} data-testid="closing-month">
              <Link
                href={`/closing/${m.period}`}
                className="flex min-h-14 items-center justify-between gap-3 px-4 py-3"
              >
                <span>
                  <span className="block text-body font-medium">
                    {fill(t.month, { month: monthLabel(m.period, locale) })}
                  </span>
                  {m.ended ? null : (
                    <span className="block text-meta text-ink-muted">{t.notEnded}</span>
                  )}
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone={TONE[m.status]}>{t.status[m.status]}</Badge>
                  <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
