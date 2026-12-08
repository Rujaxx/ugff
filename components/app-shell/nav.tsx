"use client";

import {
  BookOpen,
  Banknote,
  CalendarCheck,
  CalendarDays,
  ChartNoAxesColumn,
  ClipboardCheck,
  Ellipsis,
  HandCoins,
  House,
  Bell,
  PencilLine,
  Receipt,
  ScrollText,
  Settings,
  UserRound,
  GitPullRequestArrow,
  TrendingUp,
  Vote,
  Gavel,
  Megaphone,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeKey, isActive, type NavItem, type NavKey, type RoleNav, railItems } from "@/lib/nav";

const ICONS: Record<NavKey, LucideIcon> = {
  home: House,
  dues: CalendarDays,
  loans: HandCoins,
  alerts: Bell,
  me: UserRound,
  collect: Wallet,
  payments: Banknote,
  approvals: ClipboardCheck,
  members: Users,
  cashbook: BookOpen,
  more: Ellipsis,
  expenses: Receipt,
  corrections: PencilLine,
  reports: ChartNoAxesColumn,
  closing: CalendarCheck,
  announcements: Megaphone,
  changes: GitPullRequestArrow,
  investments: TrendingUp,
  votes: Vote,
  fines: Gavel,
  audit: ScrollText,
  settings: Settings,
  profile: UserRound,
};

interface Props {
  nav: RoleNav;
  labels: Record<NavKey, string>;
  navLabel: string;
  logo: { src: string; alt: string };
}

function Entry({
  entry,
  label,
  current,
  layout,
}: {
  entry: NavItem;
  label: string;
  current: boolean;
  layout: "bar" | "rail";
}) {
  const Icon = ICONS[entry.key];
  const base =
    layout === "bar"
      ? "flex h-16 flex-1 flex-col items-center justify-center gap-0.5 text-meta"
      : "flex min-h-12 items-center gap-3 rounded-card px-3 text-body";
  const state = current ? "text-accent font-medium" : "text-ink-muted";
  const rail = layout === "rail" && current ? " bg-accent-soft" : "";
  return (
    <li className={layout === "bar" ? "flex flex-1" : undefined}>
      <Link
        href={entry.href}
        aria-current={current ? "page" : undefined}
        className={`${base} ${state}${rail}`}
      >
        <Icon size={24} strokeWidth={1.75} aria-hidden="true" />
        <span className={layout === "bar" ? "max-w-full truncate px-1 leading-tight" : undefined}>
          {label}
        </span>
      </Link>
    </li>
  );
}

/** Bottom bar on phones, a 240 px left rail from 768 px up. Both come from the same role list. */
export function Nav({ nav, labels, navLabel, logo }: Props) {
  const pathname = usePathname();
  const lit = activeKey(nav, pathname);

  return (
    <>
      <nav
        aria-label={navLabel}
        className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-page pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
      >
        <ul className="flex">
          {nav.primary.map((entry) => (
            <Entry
              key={entry.key}
              entry={entry}
              label={labels[entry.key]}
              current={lit === entry.key}
              layout="bar"
            />
          ))}
        </ul>
      </nav>
      <nav
        aria-label={navLabel}
        className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col gap-4 overflow-y-auto border-r border-line bg-page p-4 md:flex print:hidden"
      >
        <Image src={logo.src} alt={logo.alt} width={64} height={64} className="rounded-full" />
        <ul className="flex flex-col gap-1">
          {railItems(nav).map((entry) => (
            <Entry
              key={entry.key}
              entry={entry}
              label={labels[entry.key]}
              current={isActive(pathname, entry.href)}
              layout="rail"
            />
          ))}
        </ul>
      </nav>
    </>
  );
}
