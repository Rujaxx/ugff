import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { members, settings } from "@/lib/db/schema";
import { resetDatabase } from "../helpers/db";

/** The Chairman's settings screen (S26). */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const tokens = {} as Record<"chairman" | "cashier", string>;

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    for (const [i, role] of (["chairman", "cashier"] as const).entries()) {
      const [row] = await handle.db
        .insert(members)
        .values({ name: `Test ${role}`, phone: `+91980000010${i}`, role, status: "active" })
        .returning({ id: members.id });
      tokens[role] = (await createSession(handle.db, row.id)).token;
    }
  } finally {
    await handle.pool.end();
  }
});

// Each test starts from the defaults.
test.beforeEach(async () => {
  const handle = createDb(testUrl!);
  try {
    await handle.db.delete(settings).where(eq(settings.key, "group_name"));
    await handle.db.delete(settings).where(eq(settings.key, "expense_categories"));
    await handle.db.delete(settings).where(eq(settings.key, "loan_max_amount_paise"));
    await handle.db
      .insert(settings)
      .values({ key: "require_member_confirmation", value: true })
      .onConflictDoUpdate({ target: settings.key, set: { value: true } });
  } finally {
    await handle.pool.end();
  }
});

async function signInAs(page: Page, role: "chairman" | "cashier") {
  await page
    .context()
    .addCookies([{ name: SESSION_COOKIE, value: tokens[role], url: "http://localhost:3200" }]);
}

const confirmation = (page: Page) =>
  page.getByRole("switch", { name: "Require member confirmation" });

test("the Chairman turns the confirmation switch off and it stays off after a reload", async ({
  page,
}, info) => {
  await signInAs(page, "chairman");
  await page.goto("/settings");
  await expect(confirmation(page)).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: `test-results/settings-${info.project.name}.png`, fullPage: true });

  await confirmation(page).click();
  await expect(confirmation(page)).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();

  await page.reload();
  await expect(confirmation(page)).toHaveAttribute("aria-checked", "false");

  // Put it back, as a second save.
  await confirmation(page).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await page.reload();
  await expect(confirmation(page)).toHaveAttribute("aria-checked", "true");
});

test("saving with no change says so", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/settings");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("No changes to save.")).toBeVisible();
});

test("a bad due day is explained and nothing is saved", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/settings");
  await page.getByLabel("Last on-time day of the month").fill("31");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Enter a whole day from 1 to 28.")).toBeVisible();
  await expect(page.getByLabel("Last on-time day of the month")).toBeFocused();
});

test("loan limits can be set and cleared, categories added and removed", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/settings");

  await page.getByLabel("Maximum loan amount (₹)").fill("50,000");
  await page.getByLabel("Maximum installments").fill("12");
  await page.getByRole("button", { name: "Add category" }).click();
  await page.getByLabel("Category 5").fill("Travel");
  await page.getByRole("button", { name: "Remove Other" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Maximum loan amount (₹)")).toHaveValue("50000");
  await expect(page.getByLabel("Maximum installments")).toHaveValue("12");
  await expect(page.getByLabel("Category 4")).toHaveValue("Travel");
  await expect(page.getByRole("button", { name: "Remove Other" })).toHaveCount(0);

  await page.getByLabel("Maximum loan amount (₹)").fill("");
  await page.getByLabel("Maximum installments").fill("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Maximum loan amount (₹)")).toHaveValue("");
});

test("duplicate category names are refused", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/settings");
  await page.getByLabel("Category 2").fill("meeting");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Category names must all be different.")).toBeVisible();
});

test("the page fits the screen", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/settings");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a Cashier is sent to the no-access page", async ({ page }) => {
  await signInAs(page, "cashier");
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/forbidden$/);
  await expect(
    page.getByRole("heading", { name: "You don't have access to this page" }),
  ).toBeVisible();
});

test("the settings link opens from the Chairman's More menu", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "the wide rail links straight to it");
  await signInAs(page, "chairman");
  await page.goto("/more");
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});
