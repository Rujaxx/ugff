import { randomInt } from "node:crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "@/lib/auth/password";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

/** S10: the Cashier records one payment, with member confirmation ON and OFF. */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const PASSWORD = "correct horse battery";
let ownerId = "";

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(handle.db);
  } finally {
    await handle.pool.end();
  }
  ownerId = (await seed("Olive Chairman", "chairman")).id;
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

test("ON: the cashier records cash, the sheet does not say 'posted', the member is asked", async ({
  page,
}) => {
  await setConfirmation(true);
  const cashier = await seed("Cleo On", "cashier");
  await seed("Asha On", "member");
  await logIn(page, cashier.phone);

  await page.goto("/payments/new");
  await noSideScroll(page);
  await page.getByRole("radio", { name: "Asha On" }).click();
  await expect(page.getByLabel("Amount")).not.toHaveValue("");
  await expect(page.getByTestId("applied-to")).toBeVisible();
  await expect(page.getByLabel("Reference")).toHaveCount(0); // cash: no reference

  await page.getByRole("button", { name: "Review" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(/from Asha On/)).toBeVisible();
  await expect(sheet.getByText("This will be posted immediately.")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Record payment" }).click();

  await expect(page).toHaveURL(/\/payments\?recorded=/);
  await expect(page.getByTestId("recorded-banner")).toHaveText(
    "Recorded. Asha On will be asked to confirm.",
  );
  await expect(page.getByTestId("payment-row").first()).toContainText("Awaiting");
});

test("OFF: the sheet says 'posted immediately' and the payment is verified at once", async ({
  page,
}) => {
  await setConfirmation(false);
  const cashier = await seed("Cleo Off", "cashier");
  await seed("Meera Off", "member");
  await logIn(page, cashier.phone);

  await page.goto("/payments/new");
  await page.getByRole("radio", { name: "Meera Off" }).click();
  await page.getByRole("button", { name: "Review" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("This will be posted immediately.")).toBeVisible();
  await sheet.getByRole("button", { name: "Record payment" }).click();

  await expect(page.getByTestId("recorded-banner")).toHaveText("Recorded and posted.");
  await expect(page.getByTestId("payment-row").first()).toContainText("Verified");
  await setConfirmation(true);
});

test("UPI needs a reference, a repeated one is refused under the field, values stay", async ({
  page,
}) => {
  await setConfirmation(true);
  const cashier = await seed("Cleo Upi", "cashier");
  await seed("Ravi Upi", "member");
  await logIn(page, cashier.phone);

  const record = async () => {
    await page.goto("/payments/new");
    await page.getByRole("radio", { name: "Ravi Upi" }).click();
    await page.getByRole("radio", { name: "UPI", exact: true }).click();
  };
  await record();
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByText("Enter the UPI or bank reference.")).toBeVisible();

  await page.getByLabel("Reference").fill("UPI-E2E-1");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record payment" }).click();
  await expect(page).toHaveURL(/\/payments\?recorded=/);

  await record();
  await page.getByLabel("Reference").fill("UPI-E2E-1");
  await page.getByLabel("Amount").fill("200");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("This reference was already used.")).toBeVisible();
  await expect(page.getByLabel("Amount")).toHaveValue("200");
  await expect(page.getByLabel("Reference")).toHaveValue("UPI-E2E-1");
  await noSideScroll(page);
});

test("a member cannot open the record screen", async ({ page }) => {
  const member = await seed("Plain Member", "member");
  await logIn(page, member.phone);
  await page.goto("/payments/new");
  await expect(page).toHaveURL(/\/forbidden$/);
});
