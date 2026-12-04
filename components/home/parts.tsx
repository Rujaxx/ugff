import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/** Small pieces shared by the four home screens. */

export const card = "rounded-card border border-line bg-surface p-4";

export function Tile({
  label,
  value,
  note,
  href,
  testId,
}: {
  label: string;
  value: string;
  note?: string;
  href?: string;
  testId?: string;
}) {
  const body = (
    <>
      <span className="block text-meta text-ink-muted">{label}</span>
      <span className="block font-serif text-title">{value}</span>
      {note ? <span className="block text-meta text-ink-muted">{note}</span> : null}
    </>
  );
  return href ? (
    <Link href={href} data-testid={testId} className={`${card} block min-h-20`}>
      {body}
    </Link>
  ) : (
    <div data-testid={testId} className={`${card} min-h-20`}>
      {body}
    </div>
  );
}

export function Panel({
  title,
  aside,
  testId,
  children,
}: {
  title: string;
  aside?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section data-testid={testId} className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-serif text-lead">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
        <span className="flex flex-1 items-center justify-between gap-3">{children}</span>
        <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
      </Link>
    </li>
  );
}

export const list = "divide-y divide-line rounded-card border border-line bg-surface";
export const quietLink = "inline-flex min-h-11 items-center text-body text-accent";
export const secondaryButton =
  "inline-flex min-h-12 items-center justify-center rounded-card border border-line px-4 text-body";
