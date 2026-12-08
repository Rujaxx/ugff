import { isLeader } from "@/lib/auth/roles";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { DuesBadge } from "@/components/ui/dues-badge";
import { inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { listMembers, type MemberSort } from "@/lib/services/members";

const ROLES = ["chairman", "vice_chairman", "cashier", "member"] as const;
const SORTS: MemberSort[] = ["name", "role", "dues"];

/** The first value of a query parameter that may repeat. */
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** S19: everyone in the group. The Cashier sees name, phone and dues only. */
export default async function MembersPage({ searchParams }: PageProps<"/members">) {
  const session = await requireSession();
  if (!["chairman", "vice_chairman", "cashier"].includes(session.role)) redirect("/forbidden");

  const raw = await searchParams;
  const search = one(raw.q)?.slice(0, 100) ?? "";
  const role = ROLES.find((r) => r === one(raw.role));
  const sortParam = one(raw.sort);
  const sort = SORTS.find((s) => s === sortParam) ?? "name";
  const staff = session.role !== "cashier";

  const [t, list] = await Promise.all([
    getTranslations("members"),
    listMembers(getDb(), { viewerRole: session.role, search, role, sort }),
  ]);

  /** A link to this page with some parameters changed. */
  const href = (change: { role?: string | null; sort?: string }) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    const nextRole = change.role === undefined ? role : change.role;
    if (nextRole) params.set("role", nextRole);
    const nextSort = change.sort ?? sort;
    if (nextSort !== "name") params.set("sort", nextSort);
    const query = params.toString();
    return query ? `/members?${query}` : "/members";
  };

  const chip = (active: boolean) =>
    `inline-flex min-h-11 items-center rounded-card border px-4 text-body ${
      active ? "border-accent bg-accent-soft font-medium" : "border-line"
    }`;

  return (
    <div className="space-y-4">
      {isLeader(session.role) ? (
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <Link href="/members/new" className={`${buttonClass} w-full md:w-auto`}>
            {t("list.add")}
          </Link>
          <div className="grid grid-cols-2 gap-2 md:flex">
            {(["import", "contributions"] as const).map((key) => (
              <Link
                key={key}
                href={`/members/${key}`}
                className="inline-flex min-h-12 items-center justify-center rounded-card border border-line px-4 text-center text-body"
              >
                {t(key === "import" ? "import.open" : "bulk.open")}
              </Link>
            ))}
          </div>
        </div>
      ) : null}
      <form action="/members" method="get" role="search" className="flex gap-2">
        {role ? <input type="hidden" name="role" value={role} /> : null}
        {sort !== "name" ? <input type="hidden" name="sort" value={sort} /> : null}
        <input
          name="q"
          type="search"
          defaultValue={search}
          aria-label={t("list.search")}
          placeholder={t("list.search")}
          className={inputClass}
        />
        <button type="submit" className={`${buttonClass} shrink-0`}>
          {t("list.searchButton")}
        </button>
      </form>

      {staff ? (
        <nav aria-label={t("list.rolesLabel")} className="flex flex-wrap gap-2">
          <Link
            href={href({ role: null })}
            aria-current={role ? undefined : "true"}
            className={chip(!role)}
          >
            {t("list.allRoles")}
          </Link>
          {ROLES.map((r) => (
            <Link
              key={r}
              href={href({ role: r })}
              aria-current={role === r ? "true" : undefined}
              className={chip(role === r)}
            >
              {t(`roles.${r}`)}
            </Link>
          ))}
        </nav>
      ) : null}

      <p className="text-meta text-ink-muted" role="status">
        {t("list.count", { count: list.length })}
      </p>

      {list.length === 0 ? (
        <p className="py-8 text-center text-body text-ink-muted">{t("list.empty")}</p>
      ) : (
        <>
          <ul className="space-y-2 md:hidden">
            {list.map((m) => (
              <li key={m.id} className="rounded-card border border-line p-3">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/members/${m.id}`} className="min-h-11 text-lead font-medium">
                    {m.name}
                  </Link>
                  <DuesBadge state={m.dues} label={t(`dues.${m.dues}`)} />
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <a
                    href={`tel:${m.phone}`}
                    aria-label={t("list.call", { name: m.name })}
                    className="inline-flex min-h-11 items-center text-body text-accent underline"
                  >
                    {m.phone}
                  </a>
                  {m.role ? (
                    <span className="flex gap-1">
                      <Badge>{t(`roles.${m.role as (typeof ROLES)[number]}`)}</Badge>
                      {m.noAmount ? <Badge tone="warn">{t("warn.noAmount")}</Badge> : null}
                      {m.status && m.status !== "active" ? (
                        <Badge tone="warn">
                          {t(`status.${m.status as "invited" | "inactive"}`)}
                        </Badge>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>

          <table className="hidden w-full text-left md:table">
            <thead className="border-b border-line text-meta text-ink-muted">
              <tr>
                <th scope="col" className="py-2 pr-3 font-medium">
                  <Link
                    href={href({ sort: "name" })}
                    aria-label={t("list.sortBy", { column: t("list.colName") })}
                  >
                    {t("list.colName")}
                  </Link>
                </th>
                {staff ? (
                  <th scope="col" className="py-2 pr-3 font-medium">
                    <Link
                      href={href({ sort: "role" })}
                      aria-label={t("list.sortBy", { column: t("list.colRole") })}
                    >
                      {t("list.colRole")}
                    </Link>
                  </th>
                ) : null}
                <th scope="col" className="py-2 pr-3 font-medium">
                  <Link
                    href={href({ sort: "dues" })}
                    aria-label={t("list.sortBy", { column: t("list.colDues") })}
                  >
                    {t("list.colDues")}
                  </Link>
                </th>
                <th scope="col" className="py-2 font-medium">
                  {t("list.colPhone")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 pr-3">
                    <Link href={`/members/${m.id}`} className="text-body font-medium underline">
                      {m.name}
                    </Link>
                  </td>
                  {staff ? (
                    <td className="py-2 pr-3">
                      <span className="flex gap-1">
                        <Badge>{t(`roles.${m.role as (typeof ROLES)[number]}`)}</Badge>
                        {m.noAmount ? <Badge tone="warn">{t("warn.noAmount")}</Badge> : null}
                        {m.status && m.status !== "active" ? (
                          <Badge tone="warn">
                            {t(`status.${m.status as "invited" | "inactive"}`)}
                          </Badge>
                        ) : null}
                      </span>
                    </td>
                  ) : null}
                  <td className="py-2 pr-3">
                    <DuesBadge state={m.dues} label={t(`dues.${m.dues}`)} />
                  </td>
                  <td className="py-2">
                    <a
                      href={`tel:${m.phone}`}
                      aria-label={t("list.call", { name: m.name })}
                      className="text-accent underline"
                    >
                      {m.phone}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
