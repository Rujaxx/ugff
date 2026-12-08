import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { cashEntries, members } from "@/lib/db/schema";
import { resetDatabase } from "../helpers/db";

/** The opening balance can be set once, so every test starts from a freshly built database. */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

let token = "";

test.beforeEach(async ({ page }) => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    const [row] = await handle.db
      .insert(members)
      .values({ name: "Test owner", phone: "+919800000200", role: "chairman", status: "active" })
      .returning({ id: members.id });
    token = (await createSession(handle.db, row.id)).token;
  } finally {
    await handle.pool.end();
  }
  await page
    .context()
    .addCookies([{ name: SESSION_COOKIE, value: token, url: "http://localhost:3200" }]);
});

const section = (page: Page) => page.getByRole("region", { name: "Opening balance" });

test("the Chairman sets the opening balance through a confirmation, and it becomes read-only", async ({
  page,
}, info) => {
  await page.goto("/settings");
  await section(page).getByLabel("Cash in hand (₹)").fill("25,000");
  await section(page).getByLabel("Bank balance (₹)").fill("75000.50");
  await section(page).getByRole("button", { name: "Set opening balance" }).click();

  const sheet = page.getByRole("dialog", { name: "Set the opening balance?" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("Cash ₹25,000 and Bank ₹75,000.50");
  await page.screenshot({ path: `test-results/opening-confirm-${info.project.name}.png` });
  await sheet.getByRole("button", { name: "Yes, set it" }).click();

  await expect(page.getByTestId("opening-cash")).toHaveText("₹25,000");
  await expect(page.getByTestId("opening-bank")).toHaveText("₹75,000.50");
  await expect(section(page).getByText(/It is fixed/)).toBeVisible();
  await expect(section(page).getByRole("button", { name: "Set opening balance" })).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("opening-cash")).toHaveText("₹25,000");
  await expect(section(page).getByLabel("Cash in hand (₹)")).toHaveCount(0);

  const handle = createDb(testUrl!);
  try {
    const rows = await handle.db.select().from(cashEntries);
    expect(rows.map((r) => [r.account, r.amountPaise, r.category]).sort()).toEqual([
      ["bank", 7_500_050, "opening"],
      ["cash", 2_500_000, "opening"],
    ]);
  } finally {
    await handle.pool.end();
  }
});

test("cancelling the confirmation writes nothing", async ({ page }) => {
  await page.goto("/settings");
  await section(page).getByLabel("Cash in hand (₹)").fill("1000");
  await section(page).getByRole("button", { name: "Set opening balance" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(section(page).getByLabel("Cash in hand (₹)")).toHaveValue("1000");
  await page.reload();
  await expect(section(page).getByRole("button", { name: "Set opening balance" })).toBeVisible();
});

test("a bad or empty amount is explained before anything is confirmed", async ({ page }) => {
  await page.goto("/settings");
  await section(page).getByRole("button", { name: "Set opening balance" }).click();
  await expect(section(page).getByText("Enter an amount for cash, bank, or both.")).toBeVisible();
  await section(page).getByLabel("Cash in hand (₹)").fill("12abc");
  await section(page).getByRole("button", { name: "Set opening balance" }).click();
  await expect(section(page).getByText(/Enter an amount like 25000/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
