import { Ban, Check, CircleDashed, RotateCcw, ThumbsUp, X } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import type { ExpenseViewStatus } from "@/lib/validation/expense.schema";

const LOOK: Record<ExpenseViewStatus, { tone: Tone; icon: typeof Check }> = {
  requested: { tone: "warn", icon: CircleDashed },
  approved: { tone: "info", icon: ThumbsUp },
  rejected: { tone: "bad", icon: X },
  paid: { tone: "neutral", icon: Check },
  cancelled: { tone: "neutral", icon: Ban },
  reversed: { tone: "neutral", icon: RotateCcw },
};

export function ExpenseBadge({ status, label }: { status: ExpenseViewStatus; label: string }) {
  const { tone, icon } = LOOK[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
