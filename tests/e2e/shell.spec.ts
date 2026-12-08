import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { resetDatabase } from "../helpers/db";

/** The signed-in shell for each role: the right nav, at phone and at tablet width. */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const ROLES = {
  member: { phone: "+919800000001", links: ["Home", "Dues", "Loans", "Alerts", "More"] },
  cashier: { phone: "+919800000002", links: ["Home", "Collect", "Payments", "Dues", "More"] },
  vice_chairman: {
    phone: "+919800000003",
    links: ["Home", "Approvals", "Members", "Cash book", "More"],
  },
  chairman: {
    phone: "+919800000004",
    links: ["Home", "Approvals", "Members", "Cash book", "More"],
  },
} as const;
type RoleName = keyof typeof ROLES;

const tokens = {} as Record<RoleName, string>;

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    for (const [role, { phone }] of Object.entries(ROLES)) {
      const [row] = await handle.db
        .insert(members)
        .values({
          name: `Test ${role}`,
          phone,
          role,
          status: "active",
          language: "en",
        })
        .returning({ id: members.id });
      tokens[role as RoleName] = (await createSession(handle.db, row.id)).token;
    }
  } finally {
    await handle.pool.end();
  }
});

async function signInAs(page: Page, role: RoleName) {
  await page.context().addCookies([
    {
      name: SESSION_COOKIE,
      value: tokens[role],
      url: "http://localhost:3200",
    },
  ]);
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });
const isWide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 768;

for (const role of Object.keys(ROLES) as RoleName[]) {
  test(`${role}: shell shows the right navigation`, async ({ page }, info) => {
    await signInAs(page, role);
    await page.goto("/dashboard");

    await expect(page.getByRole("heading", { name: `Welcome, Test ${role}` })).toBeVisible();
    await expect(nav(page)).toBeVisible();

    if (isWide(page)) {
      // The rail lists every destination directly, so it is a superset of the bar.
      for (const label of ROLES[role].links.filter((l) => l !== "More")) {
        await expect(nav(page).getByRole("link", { name: label, exact: true })).toBeVisible();
      }
      await expect(nav(page).getByRole("link", { name: "More", exact: true })).toHaveCount(0);
      const box = await nav(page).boundingBox();
      expect(box?.width).toBe(240);
    } else {
      const names = await nav(page).getByRole("link").allInnerTexts();
      expect(names.map((n) => n.trim())).toEqual([...ROLES[role].links]);
      expect(await nav(page).getByRole("link").count()).toBeLessThanOrEqual(5);
    }
    await expect(nav(page).locator('[aria-current="page"]')).toHaveText("Home");

    // No sideways scroll at any width.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.screenshot({ path: `test-results/shell-${role}-${info.project.name}.png` });
  });
}

test("the top bar has a named bell and no unnamed icon-only controls", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Notifications" })).toBeVisible();
  // Measure the finished page, not the loading skeleton.
  await expect(page.getByTestId("home-closing")).toBeVisible();
  const unnamed = await page
    .locator("a, button")
    .evaluateAll(
      (els) =>
        els.filter((el) => !(el.textContent ?? "").trim() && !el.getAttribute("aria-label")).length,
    );
  expect(unnamed).toBe(0);
});

test("the Chairman's More tab opens the rest of the menu, with Settings", async ({ page }) => {
  test.skip(isWide(page), "the wide rail has no More step");
  await signInAs(page, "chairman");
  await page.goto("/dashboard");
  await nav(page).getByRole("link", { name: "More" }).click();
  await expect(page).toHaveURL(/\/more$/);
  for (const label of [
    "Dues",
    "Payments",
    "Expenses",
    "Corrections",
    "Reports",
    "Audit log",
    "Profile",
  ]) {
    await expect(page.getByRole("link", { name: label })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
  await expect(nav(page).locator('[aria-current="page"]')).toHaveText("More");
});

test("the Vice Chairman's More tab lists Settings (changes there are held)", async ({ page }) => {
  test.skip(isWide(page), "the wide rail has no More step");
  await signInAs(page, "vice_chairman");
  await page.goto("/more");
  await expect(page.getByRole("link", { name: "Payments" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
});

for (const role of Object.keys(ROLES) as RoleName[]) {
  test(`${role}: every menu entry opens a real screen`, async ({ page }) => {
    await signInAs(page, role);
    await page.goto("/dashboard");

    const hrefsIn = (links: Locator) =>
      links.evaluateAll((els) => els.map((el) => el.getAttribute("href")!));
    const hrefs = await hrefsIn(nav(page).getByRole("link"));
    if (hrefs.includes("/more")) {
      await page.goto("/more");
      hrefs.push(...(await hrefsIn(page.getByRole("main").getByRole("link"))));
    }
    expect(hrefs.length).toBeGreaterThanOrEqual(4);

    for (const href of hrefs) {
      const response = await page.goto(href);
      expect(response?.status(), href).toBe(200);
      expect(new URL(page.url()).pathname).toBe(href);
      await expect(page.getByRole("heading", { name: "Page not found" }), href).toHaveCount(0);
    }
  });
}

test("an unknown page shows the not-found page with a way home", async ({ page }) => {
  await signInAs(page, "member");
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Home" })).toBeVisible();
});

test("a member who is not signed in is sent to the login page", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?expired=1$/);
});

test("switching to Hindi changes the screen at once and lasts across a reload", async ({
  page,
}) => {
  await signInAs(page, "member");
  await page.goto("/profile");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await page.getByRole("button", { name: /हिन्दी/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await expect(
    page
      .getByRole("navigation", { name: "मुख्य मेनू" })
      .getByRole("link", { name: "होम", exact: true }),
  ).toBeVisible();

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await expect(
    page
      .getByRole("navigation", { name: "मुख्य मेनू" })
      .getByRole("link", { name: "होम", exact: true }),
  ).toBeVisible();

  // Back to English so later tests start from the saved default.
  await page.getByRole("button", { name: /English/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("keyboard focus is visible on a nav link", async ({ page }) => {
  await signInAs(page, "member");
  await page.goto("/dashboard");
  await page.keyboard.press("Tab"); // skip link
  await page.keyboard.press("Tab"); // first focusable in the page
  const outline = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el ? getComputedStyle(el).outlineStyle : "none";
  });
  expect(outline).not.toBe("none");
});
