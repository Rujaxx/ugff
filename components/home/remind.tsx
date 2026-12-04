import { getTranslations } from "next-intl/server";
import { RemindButton } from "./remind-button";

/** The remind button with its texts: for one member, or for all `count` overdue members. */
export async function Remind({
  member,
  count,
}: {
  member?: { id: string; name: string };
  count?: number;
}) {
  const t = await getTranslations("home");
  return (
    <RemindButton
      memberIds={member ? [member.id] : undefined}
      labels={{
        button: member ? t("remind.one") : t("remind.all"),
        name: member ? t("remind.oneName", { name: member.name }) : t("remind.all"),
        title: member ? t("remind.oneName", { name: member.name }) : t("remind.allTitle"),
        body: member
          ? t("remind.oneBody", { name: member.name })
          : t("remind.allBody", { count: count ?? 0 }),
        confirm: t("remind.confirm"),
        cancel: t("remind.cancel"),
        working: t("remind.working"),
        result: t.raw("remind.result") as string,
        errFailed: t("remind.errFailed"),
      }}
    />
  );
}
