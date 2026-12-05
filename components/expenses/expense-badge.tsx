import { Ban, Check, CircleDashed, ThumbsUp, X } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import type { ExpenseStatus } from "@/lib/validation/expense.schema";

const LOOK: Record<ExpenseStatus, { tone: Tone; icon: typeof Check }> = {
  requested: { tone: "warn", icon: CircleDashed },
  approved: { tone: "info", icon: ThumbsUp },
  rejected: { tone: "bad", icon: X },
  paid: { tone: "neutral", icon: Check },
  cancelled: { tone: "neutral", icon: Ban },
};

export function ExpenseBadge({ status, label }: { status: ExpenseStatus; label: string }) {
  const { tone, icon } = LOOK[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
