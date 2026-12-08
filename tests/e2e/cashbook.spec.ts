import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";

/** S22: the cash book from the Vice Chairman's menu. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;
let vice_chairman: Person;
let member: Person;
let cashier: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  vice_chairman = await addMember("Priya Vice Chairman", "vice_chairman");
  member = await addMember("Asha Verma");
  cashier = await addMember("Chetan Cashier", "cashier");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 12_450_000, bankPaise: 500_000 }),
    ),
  );
});

test("the Vice Chairman reads both accounts from the menu", async ({ page }) => {
  await signInAs(page, vice_chairman);
  await page.goto("/dashboard");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Cash book" })
    .click();
  await expect(page.getByRole("heading", { name: "Cash book", level: 1 })).toBeVisible();
  await expect(page.getByTestId("closing-balance")).toHaveText("₹1,24,500");
  await expect(page.getByTestId("cash-entry")).toContainText("Opening balance");
  await page.getByRole("link", { name: "Bank", exact: true }).click();
  await expect(page.getByTestId("closing-balance")).toHaveText("₹5,000");
  expect(await fitsWidth(page)).toBe(true);
});

test("a member has no cash book", async ({ page }) => {
  await signInAs(page, member);
  await page.goto("/cashbook");
  await expect(page).toHaveURL(/\/forbidden/);
});

test("the Vice Chairman records interest income with a review step", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto("/cashbook?account=bank");
  await page.getByRole("button", { name: "Record income" }).click();
  await page.getByRole("radio", { name: "Bank", exact: true }).click();
  await page.getByLabel("Where did it come from?").fill("Savings account");
  await page.getByLabel("Amount").fill("500");
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByRole("heading", { name: "Check before saving" })).toBeVisible();
  await expect(page.getByText("Savings account")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("closing-balance")).toHaveText("₹5,500");
  await expect(page.getByTestId("cash-entry").last()).toContainText("Income: Interest");
  expect(await fitsWidth(page)).toBe(true);
});

test("the Cashier moves money from cash to bank, and the fund stays the same", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Cash book" }).click();
  await page.getByRole("button", { name: "Move between cash and bank" }).click();
  await page.getByLabel("Amount").fill("500");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("closing-balance")).toHaveText("₹1,24,000");
  await expect(page.getByTestId("cash-entry").last()).toContainText("Moved from Cash to Bank");
  await page.getByRole("link", { name: "See the Bank side" }).click();
  await expect(page.getByTestId("closing-balance")).toHaveText("₹6,000");
  await expect(page.getByTestId("cash-entry").last()).toContainText("Moved from Cash to Bank");
});

test("a transfer is refused when the account cannot cover it", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/cashbook?account=bank");
  await page.getByRole("button", { name: "Move between cash and bank" }).click();
  await page.getByRole("radio", { name: "Bank → Cash" }).click();
  await page.getByLabel("Amount").fill("7000");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("There is not enough in Bank for this.")).toBeVisible();
});
