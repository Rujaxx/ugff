import Link from "next/link";
import type { ReactNode } from "react";

/** A calm full-width message with an optional next step. Used by 403, 404 and error pages. */
export function StatePanel({
  title,
  body,
  action,
  note,
}: {
  title: string;
  body: string;
  action?: ReactNode;
  note?: string;
}) {
  return (
    <section className="mx-auto w-full max-w-md space-y-3 px-4 py-12">
      <h1 className="font-serif text-title">{title}</h1>
      <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
      <p className="text-body text-ink-muted">{body}</p>
      {action ? <div className="pt-2">{action}</div> : null}
      {note ? <p className="text-meta text-ink-muted">{note}</p> : null}
    </section>
  );
}

const buttonClass =
  "inline-flex min-h-12 items-center justify-center rounded-card bg-accent px-5 text-body font-medium text-on-accent";

export function HomeLink({ label }: { label: string }) {
  return (
    <Link href="/dashboard" className={buttonClass}>
      {label}
    </Link>
  );
}

export { buttonClass };
