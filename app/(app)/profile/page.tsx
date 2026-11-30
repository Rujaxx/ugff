import { getTranslations } from "next-intl/server";
import { LanguageToggle } from "@/components/app-shell/language-toggle";
import { SignOutButton } from "@/components/app-shell/sign-out-button";
import { requireSession } from "@/lib/auth/server-session";
import { LOCALES } from "@/lib/i18n";

// Placeholder: the full profile (S25) arrives in T4.6. Language and sign-out live here already.
export default async function ProfilePage() {
  const session = await requireSession();
  const t = await getTranslations("common");
  return (
    <section className="space-y-6">
      <h1 className="font-serif text-title">{session.name}</h1>
      <div className="space-y-2">
        <h2 className="text-lead font-medium">{t("language.label")}</h2>
        <LanguageToggle
          current={session.language}
          label={t("language.label")}
          options={LOCALES.map((locale) => ({
            locale,
            name: t(`language.${locale}`),
            switchLabel: t("language.switchTo", { language: t(`language.${locale}`) }),
          }))}
        />
      </div>
      <SignOutButton label={t("actions.signOut")} />
    </section>
  );
}
