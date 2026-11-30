import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { getSettings } from "@/lib/services/settings";
import { SettingsForm } from "./settings-form";

/** S26: the Owner's settings. Everyone else is sent to the "no access" page. */
export default async function SettingsPage() {
  const session = await requireSession();
  if (session.role !== "owner") redirect("/forbidden");

  const [t, settings] = await Promise.all([getTranslations("settings"), getSettings(getDb())]);
  const labels = {
    groupTitle: t("group.title"),
    groupName: t("group.name"),
    contributionsTitle: t("contributions.title"),
    defaultAmount: t("contributions.defaultAmount"),
    defaultAmountHint: t("contributions.defaultAmountHint"),
    dueDay: t("contributions.dueDay"),
    dueDayHint: t("contributions.dueDayHint"),
    loansTitle: t("loans.title"),
    maxAmount: t("loans.maxAmount"),
    maxInstallments: t("loans.maxInstallments"),
    noLimitHint: t("loans.noLimitHint"),
    oneActive: t("loans.oneActive"),
    expensesTitle: t("expenses.title"),
    categories: t("expenses.categories"),
    categoryLabelTemplate: t("expenses.categoryLabel", { number: "{number}" }),
    addCategory: t("expenses.add"),
    removeTemplate: t("expenses.remove", { name: "{name}" }),
    membersCanSubmit: t("expenses.membersCanSubmit"),
    membersCanSubmitHint: t("expenses.membersCanSubmitHint"),
    paymentsTitle: t("payments.title"),
    requireConfirmation: t("payments.requireConfirmation"),
    requireConfirmationHint: t("payments.requireConfirmationHint"),
    on: t("switch.on"),
    off: t("switch.off"),
    save: t("save"),
    saving: t("saving"),
    saved: t("saved"),
    nothingToSave: t("nothingToSave"),
    errors: {
      groupName: t("errors.groupName"),
      dueDay: t("errors.dueDay"),
      amount: t("errors.amount"),
      installments: t("errors.installments"),
      categoryEmpty: t("errors.categoryEmpty"),
      categoryDuplicate: t("errors.categoryDuplicate"),
      noCategories: t("errors.noCategories"),
      categoryInUse: t("errors.categoryInUse"),
      saveFailed: t("errors.saveFailed"),
    },
  };
  return <SettingsForm initial={settings} labels={labels} />;
}
