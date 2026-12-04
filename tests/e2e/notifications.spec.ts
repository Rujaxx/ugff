import { randomInt } from "node:crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "@/lib/auth/password";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { recordPayment } from "@/lib/services/payments";
import { resetDatabase } from "../helpers/db";
import { settleReminders } from "../helpers/e2e";

/** S24 and the bell: recording a payment tells the member, in their language. */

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

async function seed(name: string, role: string, language = "en", joinedOn?: string) {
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
        language,
        joinedOn,
        passwordHash: await hashPassword(PASSWORD),
      })
      .returning({ id: members.id });
    return { id: row.id, phone: national };
  } finally {
    await handle.pool.end();
  }
}

async function recordFor(memberId: string, actorId: string) {
  const handle = createDb(testUrl!);
  try {
    await handle.db.transaction((tx) =>
      recordPayment(tx, {
        actorId,
        data: {
          memberId,
          amountPaise: 150000,
          method: "cash",
          paidOn: new Date().toISOString().slice(0, 10),
        },
      }),
    );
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

test("a recorded payment shows a badge, then the list, then clears when read", async ({ page }) => {
  const cashier = await seed("Cleo Cash", "cashier");
  const member = await seed("Badge Member", "member");
  await recordFor(member.id, cashier.id);
  await settleReminders();

  await logIn(page, member.phone);
  const bell = page.getByRole("link", { name: /Notifications, 1 unread/ });
  await expect(bell).toBeVisible();

  await bell.click();
  await expect(page).toHaveURL(/\/notifications$/);
  await expect(page.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(
    page.getByText("A payment of ₹1,500 was recorded for you. Please confirm it."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByRole("button", { name: "Mark all read" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Notifications", exact: true })).toBeVisible();
});

test("an empty list says so, and the text follows the member's language", async ({ page }) => {
  // Not joined yet, so nothing is due from them and no reminder can appear.
  const empty = await seed("Quiet Member", "member", "en", "2099-01-01");
  await logIn(page, empty.phone);
  await page.goto("/notifications");
  await expect(page.getByText("No notifications yet.")).toBeVisible();

  const cashier = await seed("Cleo Two", "cashier");
  const hindi = await seed("Hindi Member", "member", "hi");
  await recordFor(hindi.id, cashier.id);
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel(/फ़ोन|Phone/).fill(hindi.phone);
  await page
    .getByLabel(/पासवर्ड|Password/)
    .first()
    .fill(PASSWORD);
  await page.getByRole("button", { name: /लॉग इन|Log in/ }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/notifications");
  await expect(page.getByText("₹1,500 का भुगतान दर्ज हुआ है", { exact: false })).toBeVisible();
});
