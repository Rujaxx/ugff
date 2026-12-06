import Image from "next/image";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PrintButton } from "@/components/reports/print-button";
import { brand } from "@/lib/brand";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { istDate } from "@/lib/services/dues";
import { getSettings } from "@/lib/services/settings";

/**
 * One report: filters and a print button on screen; on paper, the logo, the group's name, what
 * the report covers and the day it was made, with the app around it left out.
 */
export async function ReportShell({
  title,
  covers,
  filters,
  children,
}: {
  title: string;
  /** What the report covers, e.g. "Dec 2026". */
  covers: string;
  /** The period selector. */
  filters: ReactNode;
  children: ReactNode;
}) {
  const [t, settings] = await Promise.all([getTranslations("reports"), getSettings(getDb())]);
  return (
    <div className="mx-auto max-w-3xl space-y-4 print:max-w-none">
      <Link
        href="/reports"
        className="inline-flex min-h-11 items-center text-body underline print:hidden"
      >
        {t("back")}
      </Link>
      <div
        className="hidden items-center gap-3 border-b border-line pb-3 print:flex"
        data-testid="print-header"
      >
        <Image src={brand.logo} alt="" width={56} height={56} loading="eager" />
        <div>
          <p className="font-serif text-lead">{settings.groupName}</p>
          <p className="text-meta">{t("generated", { date: dmy(istDate(new Date())) })}</p>
        </div>
      </div>
      <header>
        <h1 className="font-serif text-title">{title}</h1>
        <p className="text-meta text-ink-muted" data-testid="report-covers">
          {covers}
        </p>
      </header>
      <div className="print:hidden">{filters}</div>
      <PrintButton label={t("print")} />
      {children}
    </div>
  );
}
