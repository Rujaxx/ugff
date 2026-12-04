import { getTranslations } from "next-intl/server";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { ownConfirmable } from "@/lib/services/payment-queries";
import { getSettings } from "@/lib/services/settings";
import { ConfirmAll, type ConfirmAllLabels } from "./confirm-all";

type Method = "cash" | "upi" | "bank";

/** "Confirm all" for the signed-in person's own pending payments, while confirmation is ON. */
export async function ConfirmAllSection({ memberId }: { memberId: string }) {
  const db = getDb();
  const settings = await getSettings(db);
  if (!settings.requireMemberConfirmation) return null;
  const rows = await ownConfirmable(db, memberId);
  const t = await getTranslations("payments");
  const labels: ConfirmAllLabels = {
    waiting: t("confirmAll.waiting", { count: rows.length }),
    button: t("confirmAll.button"),
    title: t("confirmAll.title"),
    body: t("confirmAll.body"),
    submit: t.raw("confirmAll.submit") as string,
    cancel: t("confirmAll.cancel"),
    working: t("confirmAll.working"),
    result: t.raw("confirmAll.result") as string,
    errFailed: t("confirmAll.errFailed"),
  };
  // Rendered even with nothing waiting, so the "confirmed" message survives the refresh.
  return (
    <ConfirmAll
      labels={labels}
      items={rows.map((r) => ({
        id: r.id,
        amountPaise: r.amountPaise,
        label: t("confirmAll.item", {
          date: dmy(r.paidOn),
          method: t(`methods.${r.method as Method}`),
        }),
      }))}
    />
  );
}
