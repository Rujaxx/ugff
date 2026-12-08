import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getDb } from "@/lib/db/client";
import { correctionLink, correctionTarget } from "@/lib/services/corrections";
import type { Viewer } from "@/lib/services/dues";
import type { CorrectionTarget } from "@/lib/validation/correction.schema";

const link = "inline-flex min-h-11 items-center text-body text-accent underline";

/**
 * On a posted entry, for staff: ask for it to be corrected, or follow the correction it already
 * has. The Cashier "requests"; the Chairman and Vice Chairman "start" one. Members see nothing here.
 */
export async function CorrectionEntry({
  viewer,
  type,
  id,
  payout = false,
}: {
  viewer: Viewer;
  type: CorrectionTarget;
  id: string;
  /** Name the loan payout, where it sits among other things. */
  payout?: boolean;
}) {
  if (viewer.role === "member") return null;
  const found = await correctionTarget(getDb(), viewer, type, id);
  const t = await getTranslations("corrections");

  const existing = found.openCorrectionId ?? found.approvedCorrectionId;
  if (existing) {
    return (
      <Link href={correctionLink(existing)} className={link}>
        {t(found.openCorrectionId ? "entry.waiting" : "entry.done")}
      </Link>
    );
  }
  if (!found.canRequest) return null;
  const verb = viewer.role === "cashier" ? "request" : "start";
  return (
    <Link href={`/corrections/new?type=${type}&id=${id}`} className={link}>
      {t(payout ? `entry.${verb}Payout` : `entry.${verb}`)}
    </Link>
  );
}
