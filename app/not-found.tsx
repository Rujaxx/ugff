import { getTranslations } from "next-intl/server";
import { HomeLink, StatePanel } from "@/components/ui/state-panel";

/** S28: page not found. */
export default async function NotFound() {
  const t = await getTranslations("common");
  return (
    <StatePanel
      title={t("system.notFound.title")}
      body={t("system.notFound.body")}
      action={<HomeLink label={t("actions.goHome")} />}
    />
  );
}
