import { Check, CircleDashed, X } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import type { CorrectionStatus } from "@/lib/validation/correction.schema";

const LOOK: Record<CorrectionStatus, { tone: Tone; icon: typeof Check }> = {
  requested: { tone: "warn", icon: CircleDashed },
  approved: { tone: "neutral", icon: Check },
  rejected: { tone: "bad", icon: X },
};

export function CorrectionBadge({ status, label }: { status: CorrectionStatus; label: string }) {
  const { tone, icon } = LOOK[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}

/** The name of what is being corrected, as a key under `corrections.kind`. */
export function targetKind(target: { type: string; cashCategory: string | null }) {
  if (target.type !== "cash_entry") {
    return target.type as "payment" | "loan_repayment" | "expense" | "fine_payment";
  }
  return target.cashCategory === "opening" || target.cashCategory === "loan_out"
    ? target.cashCategory
    : "other";
}
