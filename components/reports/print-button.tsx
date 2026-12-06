"use client";

import { Printer } from "lucide-react";
import { buttonClass } from "@/components/ui/state-panel";

/** Opens the browser's print window, where the report can also be saved as a PDF. */
export function PrintButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className={`${buttonClass} w-full print:hidden`}
    >
      <Printer size={18} className="mr-2" aria-hidden="true" />
      {label}
    </button>
  );
}
