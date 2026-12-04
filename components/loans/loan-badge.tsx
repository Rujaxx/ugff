import { Ban, Check, CircleDashed, HandCoins, ThumbsUp, X } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import type { LoanStatus } from "@/lib/validation/loan.schema";

const LOOK: Record<LoanStatus, { tone: Tone; icon: typeof Check }> = {
  requested: { tone: "info", icon: CircleDashed },
  approved: { tone: "ok", icon: ThumbsUp },
  rejected: { tone: "bad", icon: X },
  disbursed: { tone: "info", icon: HandCoins },
  closed: { tone: "neutral", icon: Check },
  cancelled: { tone: "neutral", icon: Ban },
};

export function LoanBadge({ status, label }: { status: LoanStatus; label: string }) {
  const { tone, icon } = LOOK[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
