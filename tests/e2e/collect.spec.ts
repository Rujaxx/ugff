import { randomInt } from "node:crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "@/lib/auth/password";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members } from "@/lib/db/schema";
import { recordPayment } from "@/lib/services/payments";
import { updateSettings } from "@/lib/services/settings";
import { resetDatabase } from "../helpers/db";

/** S11: the collection sheet, review, result and "Fix and retry". */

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

async function takeReference(memberId: string, cashierId: string, reference: string) {
  const handle = createDb(testUrl!);
  try {
    await handle.db.transaction((tx) =>
      recordPayment(tx, {
        actorId: cashierId,
        data: {
          memberId,
          amountPaise: 100000,
          method: "upi",
          reference,
          paidOn: new Date().toISOString().slice(0, 10),
        },
      }),
    );
  } finally {
    await handle.pool.end();
  }
}

let ownerId = "";

async function confirmationOn() {
  // There is one Chairman for the whole file.
  if (!ownerId) ownerId = (await seed("Olive Collect", "chairman")).id;
  const handle = createDb(testUrl!);
  try {
    await handle.db.transaction((tx) =>
      updateSettings(tx, { actorId: ownerId, changes: { requireMemberConfirmation: true } }),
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

test("collect cash from two members: review, submit, both recorded", async ({ page }) => {
  await confirmationOn();
  const cashier = await seed("Cleo Collect", "cashier");
  await seed("Asha Collect", "member");
  await seed("Bela Collect", "member");
  await logIn(page, cashier.phone);

  await page.goto("/payments/collect");
  await noSideScroll(page);
  await expect(page.getByTestId("collect-selected")).toContainText("0 selected");
  await page.getByRole("checkbox", { name: "Asha Collect" }).check();
  await page.getByRole("checkbox", { name: "Bela Collect" }).check();
  await expect(page.getByTestId("collect-selected")).toContainText("2 selected");

  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByTestId("review-row")).toHaveCount(2);
  await noSideScroll(page);
  await page.getByRole("button", { name: "Submit 2 payments" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("These will be posted immediately.")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Submit", exact: true }).click();

  await expect(page.getByTestId("collect-summary")).toHaveText("2 recorded, 0 not recorded.");
  await expect(page.getByTestId("result-line")).toHaveCount(2);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(/\/payments$/);
  await expect(page.getByTestId("payment-row").first()).toContainText("Awaiting");
});

test("UPI rows need a reference; a taken one fails alone and can be fixed and retried", async ({
  page,
}) => {
  await confirmationOn();
  const cashier = await seed("Cleo Retry", "cashier");
  const holder = await seed("Holder Retry", "member");
  await seed("Xena Retry", "member");
  await seed("Yash Retry", "member");
  await takeReference(holder.id, cashier.id, "DUP-REF");
  await logIn(page, cashier.phone);

  await page.goto("/payments/collect");
  await page.getByRole("radio", { name: "UPI", exact: true }).click();
  const xena = page.getByRole("checkbox", { name: "Xena Retry" });
  await expect(xena).toBeDisabled();
  await expect(page.getByText("Reference needed").first()).toBeVisible();

  const setReference = async (name: string, reference: string) => {
    await page.getByRole("button", { name: `Edit ${name}` }).click();
    await page.getByLabel("Reference").fill(reference);
    await page.getByRole("button", { name: "Save" }).click();
  };
  await setReference("Xena Retry", "DUP-REF");
  await setReference("Yash Retry", "DUP-REF");
  // The same reference on two rows is flagged at once, and Review is blocked.
  await xena.check();
  await page.getByRole("checkbox", { name: "Yash Retry" }).check();
  await expect(page.getByText("Reference used twice")).toBeVisible();
  await expect(page.getByRole("button", { name: "Review", exact: true })).toBeDisabled();

  await setReference("Yash Retry", "FRESH-REF");
  await expect(page.getByRole("button", { name: "Review", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  // The dry run already says Xena's reference was used before.
  await expect(page.getByTestId("review-row").filter({ hasText: "Xena Retry" })).toContainText(
    "This reference was already used.",
  );
  await page.getByRole("button", { name: "Submit 2 payments" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit", exact: true }).click();

  await expect(page.getByTestId("collect-summary")).toHaveText("1 recorded, 1 not recorded.");
  await expect(page.getByTestId("result-line").filter({ hasText: "Xena Retry" })).toContainText(
    "This reference was already used.",
  );
  await expect(page.getByTestId("result-line").filter({ hasText: "Yash Retry" })).toContainText(
    "Recorded",
  );

  await page.getByRole("button", { name: "Fix and retry 1" }).click();
  await expect(page.getByTestId("collect-selected")).toContainText("1 selected");
  await setReference("Xena Retry", "NEW-REF-X");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Submit 1 payments" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByTestId("collect-summary")).toHaveText("1 recorded, 0 not recorded.");
  await noSideScroll(page);
});

test("a member cannot open the collection sheet", async ({ page }) => {
  const member = await seed("Plain Collect", "member");
  await logIn(page, member.phone);
  await page.goto("/payments/collect");
  await expect(page).toHaveURL(/\/forbidden$/);
});
