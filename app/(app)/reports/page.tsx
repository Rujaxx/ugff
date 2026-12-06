import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";

/** S23: the reports this person may open. Everyone has their own statement. */
export default async function ReportsPage() {
  const session = await requireSession();
  const t = await getTranslations("reports");
  const staff = session.role !== "member";
  const reports = [
    { href: "/reports/statement", name: t("statement.title"), about: t("statement.about") },
    ...(staff
      ? [
          {
            href: "/reports/collection",
            name: t("collection.title"),
            about: t("collection.about"),
          },
          { href: "/reports/fund", name: t("fund.title"), about: t("fund.about") },
          { href: "/reports/collection-list", name: t("list.title"), about: t("list.about") },
        ]
      : []),
  ];
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t("title")}</h1>
      <ul className="divide-y divide-line rounded-card border border-line bg-surface">
        {reports.map((report) => (
          <li key={report.href}>
            <Link
              href={report.href}
              className="flex min-h-16 items-center justify-between gap-3 px-4 py-3"
            >
              <span className="min-w-0">
                <span className="block text-body font-medium">{report.name}</span>
                <span className="block text-meta text-ink-muted">{report.about}</span>
              </span>
              <ChevronRight size={20} aria-hidden="true" className="shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
