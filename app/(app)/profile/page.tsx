import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LanguageToggle } from "@/components/app-shell/language-toggle";
import { SignOutButton } from "@/components/app-shell/sign-out-button";
import { Badge } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { LOCALES } from "@/lib/i18n";
import { getProfile } from "@/lib/services/profile";
import { PasswordForm } from "./password-form";
import { ProfileForm } from "./profile-form";

/** S25: my details, language, password and sign out. Open to every signed-in member. */
export default async function ProfilePage() {
  const session = await requireSession();
  const [t, c] = await Promise.all([getTranslations("members"), getTranslations("common")]);
  const profile = await getProfile(getDb(), session.memberId);
  const roleKey = profile.role as "chairman" | "vice_chairman" | "cashier" | "member";

  return (
    <section className="space-y-8">
      <header className="space-y-1">
        <h1 className="font-serif text-title">{profile.name}</h1>
        <div className="flex flex-wrap items-center gap-2 text-body">
          <Badge>{t(`roles.${roleKey}`)}</Badge>
          <span>{profile.phone.replace(/^\+91/, "+91 ")}</span>
        </div>
        <p className="text-meta text-ink-muted">{t("profile.phoneNote")}</p>
        <div className="flex flex-wrap gap-x-5">
          <Link href="/reports" className="inline-flex min-h-11 items-center text-body underline">
            {c("nav.reports")}
          </Link>
          <Link href="/audit" className="inline-flex min-h-11 items-center text-body underline">
            {c("nav.audit")}
          </Link>
        </div>
      </header>

      <div className="space-y-3">
        <h2 className="text-lead font-medium">{t("profile.details")}</h2>
        <ProfileForm
          initial={{
            address: profile.address ?? "",
            emergencyName: profile.emergencyContactName ?? "",
            emergencyPhone: (profile.emergencyContactPhone ?? "").replace(/^\+91/, ""),
            email: profile.email ?? "",
          }}
          labels={{
            address: t("profile.address"),
            emergencyName: t("profile.emergencyName"),
            emergencyPhone: t("profile.emergencyPhone"),
            email: t("profile.email"),
            save: t("profile.save"),
            saving: t("profile.saving"),
            saved: t("profile.saved"),
            errEmail: t("profile.errEmail"),
            errEmailTaken: t("profile.errEmailTaken"),
            errPhone: t("profile.errPhone"),
            errFailed: t("profile.errFailed"),
          }}
        />
      </div>

      <div className="space-y-2">
        <h2 className="text-lead font-medium">{t("profile.language")}</h2>
        <LanguageToggle
          current={session.language}
          label={c("language.label")}
          options={LOCALES.map((locale) => ({
            locale,
            name: c(`language.${locale}`),
            switchLabel: c("language.switchTo", { language: c(`language.${locale}`) }),
          }))}
        />
      </div>

      <div className="space-y-3">
        <h2 className="text-lead font-medium">{t("profile.passwordTitle")}</h2>
        <PasswordForm
          labels={{
            current: t("profile.current"),
            next: t("profile.next"),
            nextHint: t("profile.nextHint"),
            confirm: t("profile.confirm"),
            change: t("profile.change"),
            changing: t("profile.changing"),
            changed: t("profile.changed"),
            errCurrent: t("profile.errCurrent"),
            errCurrentEmpty: t("profile.errCurrentEmpty"),
            errShort: t("profile.errShort"),
            errMismatch: t("profile.errMismatch"),
            errLocked: t("profile.errLocked"),
            errFailed: t("profile.errFailed"),
          }}
        />
      </div>

      <SignOutButton label={c("actions.signOut")} />
    </section>
  );
}
