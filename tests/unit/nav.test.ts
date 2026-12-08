import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  activeKey,
  isActive,
  isDetailPath,
  NOT_BUILT,
  navFor,
  railItems,
  titleKeyFor,
} from "@/lib/nav";

const hasPage = (href: string) => existsSync(`app/(app)${href}/page.tsx`);

const keys = (items: { key: string }[]) => items.map((item) => item.key);

describe("navFor (USER_STORIES 9.2)", () => {
  it("gives a member Home, Dues, Loans, Alerts, More", () => {
    expect(keys(navFor("member").primary)).toEqual(["home", "dues", "loans", "alerts", "more"]);
    expect(keys(navFor("member").more)).toEqual([
      "payments",
      "expenses",
      "announcements",
      "votes",
      "fines",
      "me",
    ]);
  });

  it("gives a cashier Home, Collect, Payments, Dues, More", () => {
    expect(keys(navFor("cashier").primary)).toEqual([
      "home",
      "collect",
      "payments",
      "dues",
      "more",
    ]);
    expect(keys(navFor("cashier").more)).toEqual(["investments", "votes", "fines", "me"]);
  });

  it("gives the Vice Chairman and Chairman the same bar, ending in More", () => {
    for (const role of ["vice_chairman", "chairman"] as const) {
      expect(keys(navFor(role).primary)).toEqual([
        "home",
        "approvals",
        "members",
        "cashbook",
        "more",
      ]);
    }
  });

  it("puts Settings and Held changes in More for both leaders", () => {
    expect(keys(navFor("chairman").more)).toEqual([
      "loans",
      "dues",
      "payments",
      "expenses",
      "investments",
      "corrections",
      "reports",
      "closing",
      "announcements",
      "votes",
      "fines",
      "audit",
      "settings",
      "changes",
      "profile",
    ]);
    expect(keys(navFor("vice_chairman").more)).toContain("settings");
    expect(keys(navFor("vice_chairman").more)).toContain("changes");
  });

  it("never has more than five bar items", () => {
    for (const role of ["chairman", "vice_chairman", "cashier", "member"] as const) {
      expect(navFor(role).primary.length).toBeLessThanOrEqual(5);
    }
  });

  it("lists every destination directly on the wide rail, without More", () => {
    expect(keys(railItems(navFor("chairman")))).toEqual([
      "home",
      "approvals",
      "members",
      "cashbook",
      "loans",
      "dues",
      "payments",
      "expenses",
      "investments",
      "corrections",
      "reports",
      "closing",
      "announcements",
      "votes",
      "fines",
      "audit",
      "settings",
      "changes",
      "profile",
    ]);
    expect(keys(railItems(navFor("member")))).toEqual([
      "home",
      "dues",
      "loans",
      "alerts",
      "payments",
      "expenses",
      "announcements",
      "votes",
      "fines",
      "me",
    ]);
  });

  it("links to real, unique paths that have a page", () => {
    for (const role of ["chairman", "vice_chairman", "cashier", "member"] as const) {
      const hrefs = railItems(navFor(role)).map((item) => item.href);
      expect(new Set(hrefs).size).toBe(hrefs.length);
      for (const href of hrefs) expect(hasPage(href), `${href} has a page`).toBe(true);
    }
  });

  it("hides a destination only while its page is missing", () => {
    for (const key of NOT_BUILT) {
      expect(hasPage(`/${key}`), `remove "${key}" from NOT_BUILT`).toBe(false);
    }
  });
});

describe("active item", () => {
  it("matches a path or anything beneath it, but not a look-alike prefix", () => {
    expect(isActive("/payments", "/payments")).toBe(true);
    expect(isActive("/payments/abc", "/payments")).toBe(true);
    expect(isActive("/payments-old", "/payments")).toBe(false);
  });

  it("lights More for pages inside it", () => {
    const chairman = navFor("chairman");
    expect(activeKey(chairman, "/payments/new")).toBe("more");
    expect(activeKey(chairman, "/more")).toBe("more");
    expect(activeKey(chairman, "/members/123")).toBe("members");
    expect(activeKey(chairman, "/dashboard")).toBe("home");
  });

  it("lights nothing for an unknown page, More for a member menu page", () => {
    expect(activeKey(navFor("member"), "/nowhere")).toBeNull();
    expect(activeKey(navFor("member"), "/expenses")).toBe("more");
  });
});

describe("titles and back arrow", () => {
  it("picks the longest matching route for the title", () => {
    expect(titleKeyFor("/payments/collect")).toBe("collect");
    expect(titleKeyFor("/payments/abc")).toBe("payments");
    expect(titleKeyFor("/notifications")).toBe("alerts");
    expect(titleKeyFor("/nowhere")).toBeNull();
  });

  it("shows the back arrow on detail screens only", () => {
    expect(isDetailPath("/payments/abc")).toBe(true);
    expect(isDetailPath("/loans/new")).toBe(true);
    expect(isDetailPath("/payments")).toBe(false);
    expect(isDetailPath("/payments/collect")).toBe(false);
    expect(isDetailPath("/dashboard")).toBe(false);
  });
});
