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

/** S14 to S16 on a phone: ask for a loan, see it, and the list the Vice Chairman sees. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;

let cashier: Person;
let asha: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  await addMember("Priya Vice Chairman", "vice_chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  asha = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 5000000, bankPaise: 0 }),
    ),
  );
});

test("a member asks for a loan from the menu and can only have one", async ({ page }) => {
  await signInAs(page, asha);
  await page.goto("/dashboard");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Loans" })
    .click();
  await expect(page.getByRole("main")).toContainText("You have no loans.");
  await page.getByRole("link", { name: "Request a loan" }).click();
  await expect(page.getByTestId("group-balance")).toHaveCount(0);
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByRole("main")).toContainText("Enter an amount above zero.");
  await page.getByLabel("Amount").fill("20000");
  await page.getByLabel("What is it for?").fill("Medical");
  await page.getByRole("button", { name: "One installment fewer" }).click();
  await expect(page.getByRole("main")).toContainText("About ₹4,000 a month");
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole("button", { name: "Submit request" }).click();

  await expect(page.getByRole("main")).toContainText("Your approver has been notified.");
  await expect(page.getByTestId("loan-amount")).toHaveText("₹20,000");
  expect(await fitsWidth(page)).toBe(true);
  await page.goto("/loans/new");
  await expect(page.getByRole("heading", { name: "One loan at a time" })).toBeVisible();
});

test("the Vice Chairman sees the pending request with funds available", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto("/loans?status=requested");
  const card = page.getByTestId("loan-card");
  await expect(card).toContainText("Asha Verma");
  await expect(card).toContainText("Funds available now");
  expect(await fitsWidth(page)).toBe(true);
});

test("the borrower can withdraw the request", async ({ page }) => {
  await signInAs(page, asha);
  await page.goto("/loans");
  await page.getByTestId("loan-card").click();
  await page.getByRole("button", { name: "Cancel request" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw it" }).click();
  await expect(page.getByRole("main")).toContainText("Cancelled");
  await expect(page.getByRole("button", { name: "Cancel request" })).toHaveCount(0);
});

test("the Vice Chairman approves with an equal split and the Cashier pays it out", async ({
  page,
}) => {
  await signInAs(page, asha);
  await page.goto("/loans/new");
  await page.getByLabel("Amount").fill("10000");
  await page.getByLabel("What is it for?").fill("School fees");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByTestId("loan-amount")).toHaveText("₹10,000");
  await expect(page.getByRole("button", { name: "Approve…" })).toHaveCount(0);
  const url = page.url().split("?")[0]!;

  await signInAs(page, chairman);
  await page.goto(url);
  await expect(page.getByTestId("group-balance")).toContainText("₹50,000");
  await page.getByRole("button", { name: "Keep pending" }).click();
  await expect(page.getByRole("main")).toContainText("Left pending.");
  await page.getByRole("button", { name: "Approve…" }).click();
  const sheet = page.getByRole("dialog", { name: "Approve the loan" });
  await sheet.getByLabel("Approved amount").fill("60000");
  await expect(sheet).toContainText("More than the group balance");
  await sheet.getByLabel("Approved amount").fill("9000");
  await sheet.getByRole("button", { name: "Remove an installment" }).click();
  await sheet.getByRole("button", { name: "Remove an installment" }).click();
  await sheet.getByRole("button", { name: "Remove an installment" }).click();
  await expect(sheet.getByTestId("planned")).toContainText("About ₹2,850 a month");
  await expect(sheet.getByTestId("file-charge")).toContainText("File charge ₹450");
  const first = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  await sheet.getByLabel("First installment due on (optional)").fill(first);
  expect(await fitsWidth(page)).toBe(true);
  await sheet.getByRole("button", { name: "Approve ₹9,000" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Approved");
  // No dates yet: the schedule is made when the loan is paid out.
  await expect(page.getByTestId("schedule-later")).toContainText("set when the loan is paid out");
  await expect(page.getByTestId("installment")).toHaveCount(0);

  await signInAs(page, cashier);
  await page.goto(url);
  await page.getByRole("button", { name: "Record disbursement" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record payout" }).click();
  await expect(page.getByRole("main")).toContainText("Being repaid");
  await expect(page.getByTestId("outstanding")).toHaveText("₹8,550");
  await expect(page.getByTestId("installment")).toHaveCount(3);
  const [y, m, d] = first.split("-");
  await expect(page.getByTestId("installment").first()).toContainText(`${d}-${m}-${y}`);
  await expect(page.getByRole("main")).toContainText("File charge (5%)");
  await expect(page.getByRole("main")).toContainText("No repayments yet.");
  expect(await fitsWidth(page)).toBe(true);
});

test("a request can be rejected with a reason", async ({ page }) => {
  const ben = await addMember("Ben Dsouza");
  await signInAs(page, ben);
  await page.goto("/loans/new");
  await page.getByLabel("Amount").fill("1000");
  await page.getByLabel("What is it for?").fill("Phone");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByTestId("loan-amount")).toHaveText("₹1,000");
  const url = page.url().split("?")[0]!;

  await signInAs(page, chairman);
  await page.goto(url);
  await page.getByRole("button", { name: "Reject…" }).click();
  const sheet = page.getByRole("dialog", { name: "Reject the request" });
  await sheet.getByLabel("Why?").fill("Next month please");
  await sheet.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Next month please");
  await expect(page.getByRole("button", { name: "Approve…" })).toHaveCount(0);
});
