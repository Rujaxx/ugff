import { isLeader } from "@/lib/auth/roles";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { currentPeriod, monthKey } from "@/lib/dates";
import { ImportForm, type ImportLabels } from "./import-form";

const KEYS = [
  "paste",
  "pasteHint",
  "file",
  "month",
  "review",
  "working",
  "reviewTitle",
  "rowOk",
  "missingName",
  "missingPhone",
  "badPhone",
  "duplicatePhone",
  "duplicateEmail",
  "badEmail",
  "badRole",
  "badAmount",
  "badRow",
  "skip",
  "add",
  "fixFirst",
  "tooMany",
  "empty",
  "failed",
  "doneTitle",
  "skipped",
  "copyAll",
  "copied",
  "copyFailed",
  "linksNote",
  "backToMembers",
  "again",
] as const satisfies readonly (keyof ImportLabels)[];

/** S21 (import): the Chairman adds the whole group from a pasted list or a CSV file. */
export default async function ImportMembersPage() {
  const session = await requireSession();
  if (!isLeader(session.role)) redirect("/forbidden");

  const t = await getTranslations("members");
  const labels = Object.fromEntries(
    KEYS.map((key) => [key, t.raw(`import.${key}`) as string]),
  ) as unknown as ImportLabels;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link href="/members" className="inline-flex min-h-11 items-center text-body underline">
        {t("new.back")}
      </Link>
      <h1 className="font-serif text-title">{t("import.title")}</h1>
      <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
      <ImportForm labels={labels} currentMonth={monthKey(currentPeriod(new Date()))} />
    </div>
  );
}
