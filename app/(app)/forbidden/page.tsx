import { getTranslations } from "next-intl/server";
import { HomeLink, StatePanel } from "@/components/ui/state-panel";

/** S28: where a signed-in member lands when a page is not allowed for their role. */
export default async function ForbiddenPage() {
  const t = await getTranslations("common");
  return (
    <StatePanel
      title={t("system.forbidden.title")}
      body={t("system.forbidden.body")}
      action={<HomeLink label={t("actions.goHome")} />}
    />
  );
}
