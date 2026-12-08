import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "@/lib/auth/password";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { confirmPayment, disputePayment } from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { resetDatabase } from "../helpers/db";

/** S08 dues, S09 list, S12 detail and the receipt JPG. */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const PASSWORD = "correct horse battery";

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
  } finally {
    await handle.pool.end();
  }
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

/** Record a payment; with `confirmed`, the member confirms it, so it is verified with a receipt. */
async function payment(memberId: string, cashierId: string, confirmed: boolean) {
  const handle = createDb(testUrl!);
  try {
    const recorded = await handle.db.transaction((tx) =>
      recordPayment(tx, {
        actorId: cashierId,
        data: {
          memberId,
          amountPaise: 150000,
          method: "cash",
          paidOn: new Date().toISOString().slice(0, 10),
        },
      }),
    );
    const id = recorded.payment.id;
    if (confirmed) {
      await handle.db.transaction((tx) =>
        confirmPayment(tx, { paymentId: id, actor: { id: memberId, role: "member" } }),
      );
    }
    return id;
  } finally {
    await handle.pool.end();
  }
}

async function logIn(page: Page, phone: string) {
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

test("a member opens a verified payment and downloads the receipt as a JPG", async ({ page }) => {
  const cashier = await seed("Cleo Receipts", "cashier");
  const member = await seed("Asha Receipts", "member");
  const id = await payment(member.id, cashier.id, true);

  await logIn(page, member.phone);
  await page.goto(`/payments/${id}`);
  await expect(page.getByTestId("payment-amount")).toHaveText("₹1,500");
  await expect(page.getByText("Verified", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/UGFF-\d{4}-\d{4}/).first()).toBeVisible();
  await noSideScroll(page);

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByRole("button", { name: "Download receipt (JPG)" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^UGFF-\d{4}-\d{4}\.jpg$/);
  const file = await download.path();
  const bytes = readFileSync(file);
  expect(bytes.length).toBeGreaterThan(10_000);
  expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]); // a real JPEG
  await expect(page.getByText("Receipt saved.")).toBeVisible();
});

test("a pending payment offers Confirm and Dispute to the member, and no download", async ({
  page,
}) => {
  const cashier = await seed("Cleo Pending", "cashier");
  const member = await seed("Meera Pending", "member");
  const id = await payment(member.id, cashier.id, false);

  await logIn(page, member.phone);
  await page.goto(`/payments/${id}`);
  await expect(page.getByText("Awaiting", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Download receipt (JPG)" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dispute" })).toBeVisible();

  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Confirm ₹1,500?" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByRole("button", { name: "Download receipt (JPG)" })).toBeVisible();
  await expect(page.getByText("Confirmed by the member")).toBeVisible();
});

test("the cashier sees the waiting note, and the list and dues screens work", async ({ page }) => {
  const cashier = await seed("Cleo Lists", "cashier");
  const member = await seed("Ravi Lists", "member");
  const id = await payment(member.id, cashier.id, false);

  await logIn(page, cashier.phone);
  await page.goto("/payments");
  await expect(page.getByRole("heading", { name: "Payments", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Awaiting", exact: true }).click();
  await expect(page.getByTestId("payment-row").first()).toContainText("Ravi Lists");
  await noSideScroll(page);

  await page.goto(`/payments/${id}`);
  await expect(page.getByText("Waiting for Ravi Lists or the Chairman.")).toBeVisible();

  await page.goto("/dues");
  await expect(page.getByTestId("dues-month")).toBeVisible();
  await expect(page.getByText("Expected")).toBeVisible();
  await page.getByRole("link", { name: "Later month" }).click();
  await expect(page).toHaveURL(/period=\d{4}-\d{2}/);
  await noSideScroll(page);
});

test("a disputed payment shows the flag and the note", async ({ page }) => {
  const cashier = await seed("Cleo Dispute", "cashier");
  const member = await seed("Dev Dispute", "member");
  const id = await payment(member.id, cashier.id, true);
  const handle = createDb(testUrl!);
  try {
    await handle.db.transaction((tx) =>
      disputePayment(tx, {
        paymentId: id,
        actor: { id: member.id, role: "member" },
        note: "The amount is wrong",
      }),
    );
  } finally {
    await handle.pool.end();
  }

  await logIn(page, member.phone);
  await page.goto(`/payments/${id}`);
  await expect(page.getByText("The amount is wrong")).toBeVisible();
  await expect(page.getByRole("button", { name: "Dispute" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download receipt (JPG)" })).toBeVisible();
});

test("a member cannot open someone else's payment", async ({ page }) => {
  const cashier = await seed("Cleo Private", "cashier");
  const chairman = await seed("Olga Private", "member");
  const stranger = await seed("Sam Private", "member");
  const id = await payment(chairman.id, cashier.id, false);

  await logIn(page, stranger.phone);
  await page.goto(`/payments/${id}`);
  // The page streams behind a loading state, so the screen (not the status) shows the 404.
  await expect(page.getByText("Page not found")).toBeVisible();
  await expect(page.getByTestId("payment-amount")).toHaveCount(0);
});
