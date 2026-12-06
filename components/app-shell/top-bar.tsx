"use client";

import { ArrowLeft, Bell } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { isDetailPath, titleKeyFor, type NavKey } from "@/lib/nav";

interface Props {
  appName: string;
  mark: { src: string; width: number; height: number };
  titles: Record<NavKey, string>;
  unread: number;
  labels: { back: string; notifications: string; notificationsUnread: string; capped: string };
}

/** Sticky top bar: mark or back arrow, the page title with its copper rule, and the bell. */
export function TopBar({ appName, mark, titles, unread, labels }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const key = titleKeyFor(pathname);
  const title = key ? titles[key] : appName;
  const detail = isDetailPath(pathname);

  return (
    <header className="sticky top-0 z-10 border-b border-line bg-page print:hidden">
      <div className="flex h-14 items-center gap-3 px-4">
        {detail ? (
          <button
            type="button"
            onClick={() => router.back()}
            aria-label={labels.back}
            className="-ml-2 flex size-11 items-center justify-center rounded-card"
          >
            <ArrowLeft size={24} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : (
          <Image
            src={mark.src}
            alt=""
            width={mark.width}
            height={mark.height}
            className="h-7 w-auto"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-serif text-lead leading-tight">{title}</p>
          <div className="mt-0.5 h-0.5 w-8 bg-accent" aria-hidden="true" />
        </div>
        <Link
          href="/notifications"
          aria-label={unread > 0 ? labels.notificationsUnread : labels.notifications}
          className="relative -mr-2 flex size-11 items-center justify-center rounded-card"
        >
          <Bell size={24} strokeWidth={1.75} aria-hidden="true" />
          {unread > 0 ? (
            <span
              aria-hidden="true"
              className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-accent px-1 text-center text-[0.6875rem] font-medium leading-5 text-on-accent"
            >
              {unread > 99 ? labels.capped : unread}
            </span>
          ) : null}
        </Link>
      </div>
    </header>
  );
}
