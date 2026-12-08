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

/** A whole loan on a phone: ask, approve, pay out, repay, confirm, verify, close (AT-08, AT-09). */

test.skip(!testUrl, "needs TEST_DATABASE_URL");
test.describe.configure({ mode: "serial" });

let chairman: Person;
let vice_chairman: Person;
let cashier: Person;
let asha: Person;
let url: string;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  vice_chairman = await addMember("Priya Vice Chairman", "vice_chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  asha = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 5000000, bankPaise: 0 }),
    ),
  );
});

test("ask, approve from Approvals, and pay out from the Cashier home", async ({ page }) => {
  await signInAs(page, asha);
  await page.goto("/loans/new");
  await page.getByLabel("Amount").fill("6000");
  await page.getByLabel("What is it for?").fill("Repairs");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByTestId("loan-amount")).toHaveText("₹6,000");
  url = page.url().split("?")[0]!;

  await signInAs(page, vice_chairman);
  await page.goto("/dashboard");
  await page
    .getByTestId("waiting")
    .getByRole("link", { name: /Loan requests/ })
    .click();
  await page.getByTestId("approval-row").getByRole("link").click();
  await page.getByRole("button", { name: "Approve…" }).click();
  await page.getByRole("button", { name: "Approve ₹6,000" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("button", { name: "Approve…" })).toHaveCount(0);

  await signInAs(page, cashier);
  await page.goto("/dashboard");
  await page
    .getByTestId("home-loans")
    .getByRole("link", { name: /to pay out/ })
    .click();
  await page.getByTestId("loan-card").click();
  await page.getByRole("button", { name: "Record disbursement" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record payout" }).click();
  await expect(page.getByTestId("outstanding")).toHaveText("₹6,000");
});

test("the Cashier records, the borrower confirms", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto(url);
  await page.getByRole("button", { name: "Record repayment" }).click();
  const sheet = page.getByRole("dialog", { name: "Repayment from Asha Verma" });
  await sheet.getByLabel("Amount").fill("7000");
  await sheet.getByRole("button", { name: "Record repayment" }).click();
  await expect(sheet).toContainText("Enter an amount up to ₹6,000.");
  await sheet.getByLabel("Amount").fill("1000");
  await sheet.getByRole("button", { name: "Record repayment" }).click();
  await expect(page.getByTestId("repayment")).toContainText("Waiting for Asha Verma to confirm.");
  await expect(page.getByTestId("outstanding")).toHaveText("₹6,000");

  await signInAs(page, asha);
  await page.goto("/dashboard");
  await expect(page.getByTestId("loan-card-home")).toContainText("₹1,000 repaid is waiting");
  expect(await fitsWidth(page)).toBe(true);
  await page.getByTestId("loan-card-home").click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByTestId("outstanding")).toHaveText("₹5,000");
  expect(await fitsWidth(page)).toBe(true);
});

test("a repayment round, verified from Approvals, closes the loan", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/loans");
  await page.getByRole("link", { name: "Repayment round" }).click();
  await page.getByRole("checkbox", { name: "Select Asha Verma" }).check();
  await page.getByLabel("Amount from Asha Verma").fill("5000");
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole("button", { name: "Record 1 · ₹5,000" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("1 recorded, 0 not recorded.");
  await expect(page.getByRole("main")).toContainText("No loan is waiting for a repayment.");

  await signInAs(page, vice_chairman);
  await page.goto("/approvals?type=repayment");
  await page.getByRole("checkbox", { name: "Select ₹5,000 from Asha Verma" }).check();
  await page.getByRole("button", { name: "Verify 1 · ₹5,000" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByTestId("approval-report")).toContainText("1 verified, 0 not changed.");

  await page.goto(url);
  await expect(page.getByRole("main")).toContainText("Closed");
  await expect(page.getByTestId("outstanding")).toHaveText("₹0");
  await expect(page.getByRole("button", { name: "Record repayment" })).toHaveCount(0);
});
