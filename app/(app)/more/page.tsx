import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { navFor } from "@/lib/nav";

/** What the "More" tab opens for the Chairman, Vice Chairman and a member. */
export default async function MorePage() {
  const session = await requireSession();
  const t = await getTranslations("common");
  const { more } = navFor(session.role);
  return (
    <ul className="divide-y divide-line rounded-card border border-line">
      {more.map((entry) => (
        <li key={entry.key}>
          <Link href={entry.href} className="flex min-h-14 items-center justify-between px-4">
            <span className="text-body">{t(`nav.${entry.key}`)}</span>
            <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
