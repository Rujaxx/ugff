import type { LucideIcon } from "lucide-react";

export type Tone = "neutral" | "info" | "warn" | "bad" | "ok";

const TONE: Record<Tone, string> = {
  neutral: "text-ink-muted border-line",
  info: "text-info border-info",
  warn: "text-warn border-warn",
  bad: "text-bad border-bad",
  ok: "text-ok border-ok",
};

/** A small status pill. It always carries text and an icon, so colour is never the only signal. */
export function Badge({
  tone = "neutral",
  icon: Icon,
  children,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  children: string;
}) {
  return (
    <span
      className={`inline-flex min-h-7 items-center gap-1 rounded-card border px-2 text-meta font-medium ${TONE[tone]}`}
    >
      {Icon ? <Icon size={14} strokeWidth={2} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
