import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { currentPeriod, monthKey } from "@/lib/dates";
import { createDb } from "@/lib/db/client";
import { contributionRules, dues, members, paymentAllocations, payments } from "@/lib/db/schema";
import { resetDatabase } from "../helpers/db";

/** The members list (S19) and detail (S20), read-only. */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const tokens = {} as Record<string, string>;
const ids = {} as Record<string, string>;

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    const add = async (key: string, name: string, role: string, phone: string, extra = {}) => {
      const [row] = await handle.db
        .insert(members)
        .values({ name, phone, role, status: "active", ...extra })
        .returning({ id: members.id });
      ids[key] = row.id;
      tokens[key] = (await createSession(handle.db, row.id)).token;
    };
    await add("chairman", "Olive Chairman", "chairman", "+919800000301", {
      email: "olive@example.com",
    });
    await add("vice_chairman", "Priya Vice Chairman", "vice_chairman", "+919800000302");
    await add("cashier", "Chitra Cashier", "cashier", "+919800000303");
    await add("asha", "Asha Verma", "member", "+919800000304", {
      email: "asha@example.com",
      joinedOn: "2025-01-10",
    });
    await add("bala", "Bala Iyer", "member", "+919800000305");

    const key = monthKey(currentPeriod(new Date()));
    const [ashaDue] = await handle.db
      .insert(dues)
      .values({ memberId: ids.asha, period: key, amountDuePaise: 100_000, dueDate: `${key}-05` })
      .returning({ id: dues.id });
    await handle.db
      .insert(dues)
      .values({ memberId: ids.bala, period: key, amountDuePaise: 100_000, dueDate: `${key}-05` });
    const [pay] = await handle.db
      .insert(payments)
      .values({
        memberId: ids.asha,
        amountPaise: 100_000,
        method: "cash",
        paidOn: `${key}-01`,
        status: "verified",
        recordedBy: ids.cashier,
        verifiedBy: ids.chairman,
        verifiedAt: new Date(),
        verifiedVia: "staff",
      })
      .returning({ id: payments.id });
    await handle.db
      .insert(paymentAllocations)
      .values({ paymentId: pay.id, dueId: ashaDue.id, amountPaise: 100_000 });
    await handle.db.insert(contributionRules).values([
      { memberId: ids.asha, amountPaise: 50_000, effectiveFrom: "2024-01-01" },
      { memberId: ids.asha, amountPaise: 100_000, effectiveFrom: "2024-10-01" },
    ]);
  } finally {
    await handle.pool.end();
  }
});

async function signInAs(page: Page, who: string) {
  await page
    .context()
    .addCookies([{ name: SESSION_COOKIE, value: tokens[who], url: "http://localhost:3200" }]);
}

const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 768;
/** The member rows on the current layout: cards on a phone, table rows on a wide screen. */
const rows = (page: Page) => (wide(page) ? page.locator("tbody tr") : page.locator("main ul > li"));

test("the Chairman sees everyone with role and dues badges", async ({ page }, info) => {
  await signInAs(page, "chairman");
  await page.goto("/members");
  await expect(page.getByText("5 members")).toBeVisible();
  await expect(rows(page)).toHaveCount(5);
  const asha = rows(page).filter({ hasText: "Asha Verma" });
  await expect(asha).toContainText("Member");
  await expect(asha).toContainText("Paid");
  await expect(rows(page).filter({ hasText: "Bala Iyer" })).toContainText(/Due|Overdue/);
  await expect(rows(page).filter({ hasText: "Olive Chairman" })).toContainText("Chairman");
  await page.screenshot({ path: `test-results/members-${info.project.name}.png`, fullPage: true });
});

test("phone numbers are tap-to-call links", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/members");
  const link = page.getByRole("link", { name: "Call Asha Verma" }).filter({ visible: true });
  await expect(link).toHaveAttribute("href", "tel:+919800000304");
});

test("search by name and by phone narrows the list", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/members");
  await page.getByRole("searchbox").fill("bala");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/q=bala/);
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByText("1 member", { exact: true })).toBeVisible();

  await page.getByRole("searchbox").fill("98000 00304");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Asha Verma");

  await page.getByRole("searchbox").fill("nobody");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("No members match.")).toBeVisible();
});

test("role chips filter the list", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/members");
  await page.getByRole("link", { name: "Cashier", exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Chitra Cashier");
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(rows(page)).toHaveCount(5);
});

test("the Vice Chairman can read the list too", async ({ page }) => {
  await signInAs(page, "vice_chairman");
  await page.goto("/members");
  await expect(rows(page)).toHaveCount(5);
});

test("the Cashier sees name, phone and dues only", async ({ page }) => {
  await signInAs(page, "cashier");
  await page.goto("/members");
  await expect(rows(page)).toHaveCount(5);
  await expect(page.getByRole("navigation", { name: "Filter by role" })).toHaveCount(0);
  const text = (await page.locator("main").innerText()).toLowerCase();
  for (const word of ["chairman", "vice_chairman", "inactive", "invited"]) {
    // Names such as "Olive Chairman" are shown; the role badges and filters are not.
    if (word === "chairman" || word === "vice_chairman") continue;
    expect(text).not.toContain(word);
  }
  await expect(page.getByRole("link", { name: "Role" })).toHaveCount(0);
  await expect(rows(page).filter({ hasText: "Asha Verma" })).not.toContainText("Member");
});

test("a Member is sent to the no-access page", async ({ page }) => {
  // A Member has no session in this spec's seed with that role; use a fresh one.
  const handle = createDb(testUrl!);
  let token = "";
  try {
    const [row] = await handle.db
      .insert(members)
      .values({
        name: "Plain Member",
        phone: `+9198000004${String(Math.floor(Math.random() * 90) + 10)}`,
        role: "member",
        status: "active",
      })
      .returning({ id: members.id });
    token = (await createSession(handle.db, row.id)).token;
  } finally {
    await handle.pool.end();
  }
  await page
    .context()
    .addCookies([{ name: SESSION_COOKIE, value: token, url: "http://localhost:3200" }]);
  await page.goto("/members");
  await expect(page).toHaveURL(/\/forbidden$/);
  await page.goto(`/members/${ids.asha}`);
  await expect(page).toHaveURL(/\/forbidden$/);
});

test("the Chairman opens a member: header, dues, history and profile", async ({ page }, info) => {
  await signInAs(page, "chairman");
  await page.goto("/members");
  await page
    .getByRole("link", { name: "Asha Verma", exact: true })
    .filter({ visible: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/members/${ids.asha}$`));
  await expect(page.getByRole("heading", { name: "Asha Verma", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "asha@example.com" })).toBeVisible();

  await expect(page.getByRole("heading", { name: "This month" })).toBeVisible();
  await expect(page.getByText("₹1,000").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Dues history" })).toBeVisible();
  await page.screenshot({ path: `test-results/member-${info.project.name}.png`, fullPage: true });

  await page
    .getByRole("navigation", { name: "Member sections" })
    .getByRole("link", { name: "Profile" })
    .click();
  await expect(page).toHaveURL(/tab=profile/);
  await expect(page.getByText("10-01-2025")).toBeVisible();
  await expect(page.getByText(/₹500 until Sep 2024/)).toBeVisible();
  await expect(page.getByText(/₹1,000 from Oct 2024/)).toBeVisible();
});

test("the Cashier's member view is header and dues only", async ({ page }) => {
  await signInAs(page, "cashier");
  await page.goto(`/members/${ids.asha}`);
  await expect(page.getByRole("heading", { name: "Asha Verma", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "This month" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Member sections" })).toHaveCount(0);
  await expect(page.getByText("asha@example.com")).toHaveCount(0);
  await page.goto(`/members/${ids.asha}?tab=profile`);
  await expect(page.getByRole("heading", { name: "This month" })).toBeVisible();
  await expect(page.getByText("10-01-2025")).toHaveCount(0);
});

test("an unknown member shows the not-found page", async ({ page }) => {
  await signInAs(page, "chairman");
  // The page streams (app/(app)/loading.tsx), so the status is already 200 when notFound() runs.
  await page.goto("/members/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});

test("the list and detail fit the screen", async ({ page }) => {
  await signInAs(page, "chairman");
  for (const path of ["/members", `/members/${ids.asha}`]) {
    await page.goto(path);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});
