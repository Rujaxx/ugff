import { randomInt } from "node:crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "@/lib/auth/password";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { resetDatabase } from "../helpers/db";

/** S25: my profile, language and password, as an ordinary member. */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const PASSWORD = "correct horse battery";

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
  } finally {
    await handle.pool.end();
  }
});

/** A fresh member with a real password, so tests never share a lockout counter. */
async function seedMember(name: string) {
  const national = `9${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  const handle = createDb(testUrl!);
  try {
    await handle.db.insert(members).values({
      name,
      phone: `+91${national}`,
      role: "member",
      status: "active",
      language: "en",
      passwordHash: await hashPassword(PASSWORD),
    });
  } finally {
    await handle.pool.end();
  }
  return national;
}

async function logIn(page: Page, phone: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Phone number").fill(phone);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test("a member saves their details and sees them after a reload", async ({ page }, info) => {
  const phone = await seedMember("Detail Keeper");
  await logIn(page, phone);
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Detail Keeper" })).toBeVisible();
  await expect(page.getByText("To change your number, ask the Chairman.")).toBeVisible();

  await page.getByLabel("Address (optional)").fill("12 Park Road, Pune");
  await page.getByLabel("Emergency contact name (optional)").fill("Asha");
  await page.getByLabel("Emergency contact number (optional)").fill("98765 43210");
  await page.getByLabel("Email (optional)").fill(`keeper${phone}@example.com`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.screenshot({ path: `test-results/profile-${info.project.name}.png` });

  await page.reload();
  await expect(page.getByLabel("Address (optional)")).toHaveValue("12 Park Road, Pune");
  await expect(page.getByLabel("Emergency contact number (optional)")).toHaveValue("9876543210");

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a bad emergency number and a bad email are caught before sending", async ({ page }) => {
  const phone = await seedMember("Typo Maker");
  await logIn(page, phone);
  await page.goto("/profile");
  await page.getByLabel("Emergency contact number (optional)").fill("123");
  await page.getByLabel("Email (optional)").fill("nope");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter a 10-digit Indian mobile number.")).toBeVisible();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
});

test("Hindi is applied at once and is still there after logging out and in", async ({
  page,
  context,
}) => {
  const phone = await seedMember("Hindi Reader");
  await logIn(page, phone);
  await page.goto("/profile");
  await page.getByRole("button", { name: /हिन्दी/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await expect(page.getByRole("heading", { name: "मेरी जानकारी" })).toBeVisible();

  await page.getByRole("button", { name: "साइन आउट" }).click();
  await expect(page).toHaveURL(/\/login/);

  // Drop the language cookie too: only the saved choice on the member can bring Hindi back.
  await context.clearCookies();
  await page.goto("/login");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await logIn(page, phone);
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
});

test("changing the password: a wrong current one is refused, then the new one logs in", async ({
  page,
  context,
}) => {
  const phone = await seedMember("Password Changer");
  await logIn(page, phone);
  await page.goto("/profile");

  await page.getByLabel("Current password").fill("not my password");
  await page.getByLabel("New password", { exact: true }).fill("a brand new secret");
  await page.getByLabel("Confirm new password").fill("a brand new secret");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your current password is incorrect.")).toBeVisible();

  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel("Confirm new password").fill("different one entirely");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("The two passwords do not match.")).toBeVisible();

  await page.getByLabel("Confirm new password").fill("a brand new secret");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText(/Password changed/)).toBeVisible();

  await context.clearCookies();
  await logIn(page, phone, "a brand new secret");
});
