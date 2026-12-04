import { getTranslations } from "next-intl/server";
import { ConfirmAllSection } from "@/components/payments/confirm-all-section";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { ensureReminders } from "@/lib/services/reminders";
import { CashierHome } from "./cashier-home";
import { LeaderHome } from "./leader-home";
import { MemberHome } from "./member-home";

/** S03 to S06: each role's home. Everyone also sees their own payments waiting for them. */
export default async function DashboardPage() {
  const session = await requireSession();
  const t = await getTranslations("home");
  // There is no job to rely on: opening a home or the alerts creates any reminder that is due.
  await ensureReminders(getDb());
  const Home =
    session.role === "member" ? MemberHome : session.role === "cashier" ? CashierHome : LeaderHome;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="font-serif text-title">{t("greeting", { name: session.name })}</h1>
      <ConfirmAllSection memberId={session.memberId} />
      <Home session={session} />
    </div>
  );
}
