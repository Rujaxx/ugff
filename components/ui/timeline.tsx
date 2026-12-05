export interface TimelineEvent {
  key: string;
  label: string;
  who: string | null;
  when: string;
  note?: string | null;
  /** Has not happened yet: drawn as an empty dot. */
  open?: boolean;
}

/** What happened to one record, oldest first. */
export function Timeline({ title, events }: { title: string; events: TimelineEvent[] }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="font-serif text-lead">{title}</h2>
      <ol className="space-y-2">
        {events.map((event) => (
          <li key={event.key} className="flex gap-3 text-body">
            <span
              aria-hidden="true"
              className={`mt-2 size-2 shrink-0 rounded-full border border-accent ${
                event.open ? "" : "bg-accent"
              }`}
            />
            <span className="min-w-0 flex-1 break-words">
              {event.label}
              {event.who ? <span className="text-ink-muted"> · {event.who}</span> : null}
              {event.note ? (
                <span className="block text-meta text-ink-muted">{event.note}</span>
              ) : null}
            </span>
            <span className="text-meta text-ink-muted">{event.when}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
