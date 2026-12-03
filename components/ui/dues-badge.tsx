import { AlertCircle, CalendarDays, Check, CircleDashed, Minus } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import type { DueBadge } from "@/lib/services/members";

const LOOK: Record<DueBadge, { tone: Tone; icon: typeof Check }> = {
  none: { tone: "neutral", icon: Minus },
  due: { tone: "info", icon: CalendarDays },
  part: { tone: "warn", icon: CircleDashed },
  paid: { tone: "neutral", icon: Check },
  overdue: { tone: "bad", icon: AlertCircle },
};

export function DuesBadge({ state, label }: { state: DueBadge; label: string }) {
  const { tone, icon } = LOOK[state];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
