import Link from "next/link";
import { getLocale } from "next-intl/server";
import { Panel, quietLink } from "@/components/home/parts";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { loadMessages, toLocale } from "@/lib/i18n";
import { waitingCount } from "@/lib/services/held-changes";

/** Home, Chairman only: how many Vice Chairman changes wait. Nothing shows when none do. */
export async function ChangesPanel() {
  const count = await waitingCount(getDb());
  if (count === 0) return null;
  const t = (await loadMessages(toLocale(await getLocale()))).changes;
  return (
    <Panel
      title={t.title}
      testId="home-changes"
      aside={
        <Link href="/changes" className={quietLink}>
          {t.panelOpen}
        </Link>
      }
    >
      <p className="px-4 py-3 text-body">{fill(t.panel, { count })}</p>
    </Panel>
  );
}
