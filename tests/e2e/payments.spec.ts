import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "@/lib/auth/password";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";
import { settleReminders } from "../helpers/e2e";

/**
 * The first slice, end to end on a phone (T5.9): the Cashier records, the member confirms, the
 * receipt downloads; with confirmation OFF it posts at once; a member disputes a verified payment
 * and the Chairman sees it flagged. Each test uses its own people so they do not depend on each other.
 */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const PASSWORD = "correct horse battery";
let ownerId = "";
let ownerPhone = "";

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
  } finally {
    await handle.pool.end();
  }
  const chairman = await seed("Olive Slice", "chairman");
  ownerId = chairman.id;
  ownerPhone = chairman.phone;
});

async function seed(name: string, role: string) {
  const national = `9${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  const handle = createDb(testUrl!);
  try {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+91${national}`,
        role,
        status: "active",
        passwordHash: await hashPassword(PASSWORD),
      })
      .returning({ id: members.id });
    return { id: row.id, phone: national };
  } finally {
    await handle.pool.end();
  }
}

async function setConfirmation(on: boolean) {
  const handle = createDb(testUrl!);
  try {
    await handle.db.transaction((tx) =>
      updateSettings(tx, { actorId: ownerId, changes: { requireMemberConfirmation: on } }),
    );
  } finally {
    await handle.pool.end();
  }
}

async function logIn(page: Page, phone: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Phone number").fill(phone);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** The Cashier records a cash payment for the named member and lands on the list. */
async function cashierRecords(page: Page, cashierPhone: string, memberName: string) {
  await logIn(page, cashierPhone);
  await page.goto("/payments/new");
  await page.getByRole("radio", { name: memberName }).click();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record payment" }).click();
  await expect(page).toHaveURL(/\/payments\?recorded=/);
}

test("ON: Cashier records, member confirms, the receipt downloads as a JPG", async ({ page }) => {
  await setConfirmation(true);
  const cashier = await seed("Cleo Slice On", "cashier");
  const member = await seed("Asha Slice On", "member");

  await cashierRecords(page, cashier.phone, "Asha Slice On");
  await expect(page.getByTestId("recorded-banner")).toHaveText(
    "Recorded. Asha Slice On will be asked to confirm.",
  );
  await expect(page.getByTestId("payment-row").first()).toContainText("Awaiting");
  await noSideScroll(page);

  // The member sees the bell, opens the payment and confirms it.
  await settleReminders();
  await logIn(page, member.phone);
  await page.getByRole("link", { name: /Notifications, 1 unread/ }).click();
  await page.getByText(/was recorded for you/).click();
  await expect(page).toHaveURL(/\/payments\/[0-9a-f-]+$/);
  await expect(page.getByRole("button", { name: "Download receipt (JPG)" })).toHaveCount(0);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();

  await expect(page.getByText(/UGFF-\d{4}-\d{4}/).first()).toBeVisible();
  await noSideScroll(page);

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("button", { name: "Download receipt (JPG)" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^UGFF-\d{4}-\d{4}\.jpg$/);
  const bytes = readFileSync(await download.path());
  expect(bytes.length).toBeGreaterThan(10_000);
  expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  await expect(page.getByText("Receipt saved.")).toBeVisible();
});

test("OFF: Cashier records and it posts at once, with a receipt", async ({ page }) => {
  await setConfirmation(false);
  const cashier = await seed("Cleo Slice Off", "cashier");
  await seed("Meera Slice Off", "member");

  await logIn(page, cashier.phone);
  await page.goto("/payments/new");
  await page.getByRole("radio", { name: "Meera Slice Off" }).click();
  await page.getByRole("button", { name: "Review" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("This will be posted immediately.")).toBeVisible();
  await sheet.getByRole("button", { name: "Record payment" }).click();

  await expect(page.getByTestId("recorded-banner")).toHaveText("Recorded and posted.");
  const row = page.getByTestId("payment-row").first();
  await expect(row).toContainText("Verified");
  await expect(row).toContainText(/UGFF-\d{4}-\d{4}/);
  await noSideScroll(page);
  await setConfirmation(true);
});

test("a member disputes a verified payment and the Chairman sees it flagged", async ({ page }) => {
  await setConfirmation(true);
  const cashier = await seed("Cleo Slice Dispute", "cashier");
  const member = await seed("Ravi Slice Dispute", "member");

  await cashierRecords(page, cashier.phone, "Ravi Slice Dispute");

  // The member confirms (so it is verified), then disputes it.
  await logIn(page, member.phone);
  await page.goto("/payments");
  await page.getByTestId("payment-row").first().getByRole("link").first().click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText(/UGFF-\d{4}-\d{4}/).first()).toBeVisible();

  await page.getByRole("button", { name: "Dispute" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Send dispute" }).click();
  await expect(sheet.getByText("Please write a few words (up to 300 characters).")).toBeVisible();
  await sheet.getByLabel("What is wrong?").fill("I paid half of this amount.");
  await sheet.getByRole("button", { name: "Send dispute" }).click();
  await expect(
    page.getByText("Disputed. The Chairman or Vice Chairman will look into it."),
  ).toBeVisible();
  await expect(page.getByText("I paid half of this amount.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Dispute" })).toHaveCount(0);

  // The Chairman sees the flag in the list, filters to it, and reads the note on the detail.
  await logIn(page, ownerPhone);
  await page.getByRole("link", { name: /Notifications, \d+ unread/ }).click();
  await expect(page.getByText(/Ravi Slice Dispute/).first()).toBeVisible();
  await page.goto("/payments");
  const row = page.getByTestId("payment-row").filter({ hasText: "Ravi Slice Dispute" });
  await expect(row).toContainText("Disputed");
  await page.getByRole("link", { name: "Disputed", exact: true }).click();
  await page.screenshot({ path: "shots/slice1-list.png" });
  await row.getByRole("link").first().click();
  await expect(
    page.getByText("Disputed. The Chairman or Vice Chairman will look into it."),
  ).toBeVisible();
  await expect(page.getByText("I paid half of this amount.")).toBeVisible();
  await noSideScroll(page);
  await page.screenshot({ path: "shots/slice1-detail.png" });
  await page.goto("/dues");
  await expect(page.getByTestId("dues-month")).toBeVisible();
  await page.screenshot({ path: "shots/slice1-dues.png" });
});
