import { expect, test } from "@playwright/test";
import { recordPayment } from "@/lib/services/payments";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";

/** S03 to S06: each role's home at 360 px. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let owner: Person;
let president: Person;
let cashier: Person;
let asha: Person;

test.beforeAll(async () => {
  await freshDatabase();
  owner = await addMember("Olive Owner", "owner");
  president = await addMember("Priya President", "president");
  cashier = await addMember("Chetan Cashier", "cashier");
  asha = await addMember("Asha Verma");
  const rahul = await addMember("Rahul Shah");
  await withDb((db) =>
    db.transaction((tx) =>
      recordPayment(tx, {
        actorId: cashier.id,
        data: {
          memberId: rahul.id,
          amountPaise: 50000,
          method: "cash",
          paidOn: new Date().toISOString().slice(0, 10),
        },
      }),
    ),
  );
});

test("a member sees their month and the fund total, and nobody else", async ({ page }) => {
  await signInAs(page, asha);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Namaste, Asha Verma" })).toBeVisible();
  await expect(page.getByTestId("month-card")).toContainText("₹1,000");
  await expect(page.getByTestId("fund-tile")).toContainText("₹0");
  await expect(page.getByRole("main")).not.toContainText("Rahul");
  await expect(page.getByRole("main")).not.toContainText("Bank");
  expect(await fitsWidth(page)).toBe(true);
});

test("the Cashier sees tiles and recent entries", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/dashboard");
  await expect(page.getByTestId("tile-awaiting")).toContainText("1");
  await expect(page.getByRole("main")).toContainText("Rahul Shah");
  await page.getByRole("link", { name: "Open the cash book" }).click();
  await expect(page.getByRole("heading", { name: "Cash book", level: 1 })).toBeVisible();
  await page.goto("/dashboard");
  expect(await fitsWidth(page)).toBe(true);
});

test("the President sees what is waiting and opens it", async ({ page }) => {
  await signInAs(page, president);
  await page.goto("/dashboard");
  await expect(page.getByTestId("waiting")).toContainText("Payments to verify");
  await expect(page.getByTestId("setup-checklist")).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);
  await page.getByTestId("waiting").getByRole("link").click();
  await expect(page).toHaveURL(/\/approvals\?type=payment/);
});

test("the Owner also gets members, the checklist and the backup card", async ({ page }) => {
  await signInAs(page, owner);
  await page.goto("/dashboard");
  await expect(page.getByTestId("tile-members")).toContainText("5 active of 5");
  await expect(page.getByTestId("setup-checklist")).toContainText("Set the opening balance");
  await expect(page.getByTestId("backup-card")).toContainText("No export taken yet.");
  expect(await fitsWidth(page)).toBe(true);
});
