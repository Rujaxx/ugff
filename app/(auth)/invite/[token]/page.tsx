import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { LanguageToggle } from "@/components/app-shell/language-toggle";
import { BrandHeader } from "@/components/ui/brand-header";
import { buttonClass } from "@/components/ui/state-panel";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password";
import { brand } from "@/lib/brand";
import { getDb } from "@/lib/db/client";
import { LOCALES, toLocale } from "@/lib/i18n";
import { inspectInvite } from "@/lib/services/invites";
import { InviteForm } from "./invite-form";

// A link with a secret in it: keep it out of search results and out of Referer headers.
export const metadata: Metadata = { robots: { index: false }, referrer: "no-referrer" };

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const [t, c, locale] = await Promise.all([
    getTranslations("auth.invite"),
    getTranslations("common"),
    getLocale(),
  ]);
  const check = await inspectInvite(getDb(), token);
  const current = toLocale(locale);

  return (
    <>
      <BrandHeader logo={brand.logo} alt={c("app.logoAlt")} name={brand.name} />
      {check.state === "ok" ? (
        <>
          <h1 className="font-serif text-title">
            {t(check.purpose === "reset" ? "resetWelcome" : "welcome", { name: check.name })}
          </h1>
          <p className="mb-4 mt-1 text-body text-ink-muted">
            {t(check.purpose === "reset" ? "resetIntro" : "intro")}
          </p>
          <InviteForm
            token={token}
            language={current}
            minLength={MIN_PASSWORD_LENGTH}
            labels={{
              password: t("password"),
              confirm: t("confirm"),
              rule: t("rule", { count: MIN_PASSWORD_LENGTH }),
              mismatch: t("mismatch"),
              language: t("language"),
              submit: t("submit"),
              submitting: t("submitting"),
              serverError: t("serverError"),
            }}
          >
            <LanguageToggle
              current={current}
              label={t("language")}
              options={LOCALES.map((l) => ({
                locale: l,
                name: c(`language.${l}`),
                switchLabel: c("language.switchTo", { language: c(`language.${l}`) }),
              }))}
            />
          </InviteForm>
        </>
      ) : (
        <div role="alert" className="space-y-4 text-center">
          <h1 className="font-serif text-title">{t("badLinkTitle")}</h1>
          <p className="text-body text-ink-muted">{t("badLink")}</p>
          <Link href="/login" className={`${buttonClass} w-full`}>
            {t("toLogin")}
          </Link>
        </div>
      )}
    </>
  );
}
