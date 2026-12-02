import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LanguageToggle } from "@/components/app-shell/language-toggle";
import { BrandHeader } from "@/components/ui/brand-header";
import { getCurrentSession } from "@/lib/auth/server-session";
import { brand } from "@/lib/brand";
import { LOCALES, toLocale } from "@/lib/i18n";
import { getLocale } from "next-intl/server";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (await getCurrentSession()) redirect("/dashboard");
  const { expired } = await searchParams;
  const [t, c, locale] = await Promise.all([
    getTranslations("auth.login"),
    getTranslations("common"),
    getLocale(),
  ]);

  return (
    <>
      <BrandHeader logo={brand.logo} alt={c("app.logoAlt")} name={brand.name} />
      {expired ? (
        <p role="status" className="mb-4 rounded-card bg-accent-soft px-3 py-2 text-body">
          {t("sessionExpired")}
        </p>
      ) : null}
      <LoginForm
        labels={{
          phone: t("phone"),
          phoneHint: t("phoneHint"),
          password: t("password"),
          show: t("showPassword"),
          hide: t("hidePassword"),
          submit: t("submit"),
          submitting: t("submitting"),
          phoneInvalid: t("phoneInvalid"),
          passwordRequired: t("passwordRequired"),
          wrong: t("wrong"),
          serverError: t("serverError"),
          unavailable: t("unavailable"),
          lockedTemplate: t("locked", { time: "{time}" }),
        }}
      />
      <div className="mt-6">
        <LanguageToggle
          current={toLocale(locale)}
          label={c("language.label")}
          options={LOCALES.map((l) => ({
            locale: l,
            name: c(`language.${l}`),
            switchLabel: c("language.switchTo", { language: c(`language.${l}`) }),
          }))}
        />
      </div>
      <p className="mt-6 text-center text-meta text-ink-muted">{t("forgot")}</p>
    </>
  );
}
