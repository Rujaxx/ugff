import Link from "next/link";
import { getLocale } from "next-intl/server";
import { list, Panel, quietLink, RowLink } from "@/components/home/parts";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { monthLabel } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { listClosings } from "@/lib/services/closing";
import type { Viewer } from "@/lib/services/dues";

/**
 * Home, for the Chairman, Vice Chairman and Cashier: the newest month that has ended and is not closed
 * yet, and what it needs from them. The Cashier has no More menu, so this is their way in.
 */
export async function ClosingPanel({ viewer }: { viewer: Viewer }) {
  const locale = toLocale(await getLocale());
  const t = (await loadMessages(locale)).closing;
  const months = await listClosings(getDb(), { viewer });
  const open = months.find((m) => m.ended && m.status !== "closed");
  const month = open ? monthLabel(open.period, locale) : "";
  return (
    <Panel
      title={t.home.title}
      testId="home-closing"
      aside={
        <Link href="/closing" className={quietLink}>
          {t.home.all}
        </Link>
      }
    >
      {open ? (
        <ul className={list}>
          <RowLink href={`/closing/${open.period}`}>
            <span className="text-body">
              {fill(open.status === "submitted" ? t.home.waiting : t.home.toClose, { month })}
            </span>
          </RowLink>
        </ul>
      ) : (
        <p className="text-body text-ink-muted">{t.home.none}</p>
      )}
    </Panel>
  );
}
