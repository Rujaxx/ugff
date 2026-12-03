"use client";

import {
  Bell,
  CircleCheck,
  CircleX,
  HandCoins,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

export interface ListItem {
  id: string;
  type: string;
  text: string;
  when: string;
  link: string | null;
  unread: boolean;
}
export interface ListGroup {
  key: string;
  heading: string;
  items: ListItem[];
}

const ICONS: Record<string, LucideIcon> = {
  payment_recorded: HandCoins,
  payment_confirmed: CircleCheck,
  payment_verified: ShieldCheck,
  payment_rejected: CircleX,
  payment_disputed: TriangleAlert,
};

interface Props {
  groups: ListGroup[];
  hasUnread: boolean;
  labels: { markAllRead: string; unread: string; errFailed: string };
}

/** S24: tap an entry to open it (and mark it read); "Mark all read" clears the badge. */
export function NotificationList({ groups, hasUnread, labels }: Props) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function post(body: unknown): Promise<boolean> {
    try {
      const res = await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function open(item: ListItem) {
    if (item.unread) await post({ ids: [item.id] });
    if (item.link) router.push(item.link);
    router.refresh();
  }

  async function markAll() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    const ok = await post({ all: true });
    setBusy(false);
    if (ok) router.refresh();
    else setFailed(true);
  }

  return (
    <div className="space-y-6">
      {hasUnread ? (
        <button
          type="button"
          onClick={markAll}
          disabled={busy}
          className="min-h-11 rounded-card border border-line px-4 text-body text-accent"
        >
          {labels.markAllRead}
        </button>
      ) : null}
      {failed ? (
        <p role="alert" className="text-meta text-bad">
          {labels.errFailed}
        </p>
      ) : null}
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`g-${group.key}`} className="space-y-2">
          <h2 id={`g-${group.key}`} className="text-meta font-medium uppercase text-ink-muted">
            {group.heading}
          </h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {group.items.map((item) => {
              const Icon = ICONS[item.type] ?? Bell;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => open(item)}
                    className="flex min-h-16 w-full items-start gap-3 px-4 py-3 text-left"
                  >
                    <Icon
                      size={22}
                      strokeWidth={1.75}
                      aria-hidden="true"
                      className="mt-0.5 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-body ${item.unread ? "font-medium" : ""}`}>
                        {item.text}
                      </span>
                      <span className="block text-meta text-ink-muted">{item.when}</span>
                    </span>
                    {item.unread ? (
                      <span
                        role="img"
                        aria-label={labels.unread}
                        className="mt-2 size-2.5 shrink-0 rounded-full bg-accent"
                      />
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
