import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";

// Placeholder: the role homes (S03 to S06) arrive with their features.
export default async function DashboardPage() {
  const session = await requireSession();
  const t = await getTranslations("common");
  return (
    <section className="space-y-2">
      <h1 className="font-serif text-title">{t("pages.welcome", { name: session.name })}</h1>
      <p className="text-body text-ink-muted">{t("system.comingSoon.body")}</p>
    </section>
  );
}
