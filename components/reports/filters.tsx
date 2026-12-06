import type { ReactNode } from "react";
import { inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";

/** The period selector of a report: a plain GET form, so a report has an address of its own. */
export function ReportFilters({
  action,
  submit,
  children,
}: {
  action: string;
  submit: string;
  children: ReactNode;
}) {
  return (
    <form action={action} method="get" className="space-y-3 rounded-card border border-line p-4">
      {children}
      <button type="submit" className={`${buttonClass} w-full`}>
        {submit}
      </button>
    </form>
  );
}

export function DateFilter({
  name,
  label,
  type = "date",
  value,
}: {
  name: string;
  label: string;
  type?: "date" | "month";
  value?: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-body font-medium">{label}</span>
      <input type={type} name={name} defaultValue={value ?? ""} className={inputClass} />
    </label>
  );
}
