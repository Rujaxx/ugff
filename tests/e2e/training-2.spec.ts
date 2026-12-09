import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { addMember, freshDatabase, signInAs, testUrl, withDb } from "../helpers/e2e";
import { shot } from "../helpers/training";

/**
 * Training handbook, part 2 (chapters 5 to 8): loans, repayments, expenses, cash book.
 * Not a test of behaviour. Run on purpose: TRAINING=1 npx playwright test training-2 --project=phone
 */

// A switch for a screenshot run, not configuration the app reads.
// eslint-disable-next-line no-restricted-syntax
test.skip(!testUrl || !process.env.TRAINING, "run on purpose with TRAINING=1");
test.setTimeout(240_000);

test("part 2: loans, repayments, expenses, cash book", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone size only");
  await freshDatabase();
  const chairman = await addMember("Olive Chairman", "chairman");
  const vice = await addMember("Priya Vice", "vice_chairman");
  const cashier = await addMember("Chetan Cashier", "cashier");
  const asha = await addMember("Asha Verma");
  await addMember("Ben Dsouza");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 5000000, bankPaise: 2000000 }),
    ),
  );

  // Chapter 5: a loan
  await signInAs(page, asha);
  await page.goto("/loans");
  await shot(page, "c05-01-loans-empty");
  await page.goto("/loans/new");
  await page.getByLabel("Amount").fill("10000");
  await page.getByLabel("What is it for?").fill("School fees");
  await shot(page, "c05-02-request-form", true);
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByTestId("loan-amount")).toBeVisible();
  const url = page.url().split("?")[0]!;
  await shot(page, "c05-03-requested", true);

  await signInAs(page, vice);
  await page.goto(url);
  await shot(page, "c05-04-decision-screen", true);
  await page.getByRole("button", { name: "Approve…" }).click();
  await shot(page, "c05-05-approve-sheet");
  await page
    .getByRole("dialog", { name: "Approve the loan" })
    .getByRole("button", { name: "Approve ₹10,000" })
    .click();
  await shot(page, "c05-06-approve-confirm");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByTestId("held-notice")).toBeVisible();
  await shot(page, "c05-07-held-notice", true);

  await signInAs(page, chairman);
  await page.goto("/dashboard");
  await shot(page, "c05-08-chairman-waiting", true);
  await page.goto("/changes");
  await shot(page, "c05-09-held-changes", true);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await shot(page, "c05-10-held-approve");
  await page.getByRole("button", { name: "Approve", exact: true }).last().click();
  await expect(page.getByTestId("held-change").first()).toContainText("Approved");
  await page.goto(url);
  await shot(page, "c05-11-loan-approved", true);

  await signInAs(page, cashier);
  await page.goto(url);
  await page.getByRole("button", { name: "Record disbursement" }).click();
  await shot(page, "c05-12-payout-sheet");
  await page.getByRole("dialog").getByRole("button", { name: "Record payout" }).click();
  await expect(page.getByTestId("outstanding")).toBeVisible();
  await shot(page, "c05-13-paid-out", true);

  await signInAs(page, asha);
  await page.goto("/dashboard");
  await shot(page, "c05-14-member-home", true);

  // Chapter 6: repayments
  await signInAs(page, cashier);
  await page.goto(url);
  await page.getByRole("button", { name: "Record repayment" }).click();
  const sheet = page.getByRole("dialog", { name: "Repayment from Asha Verma" });
  await sheet.getByLabel("Amount").fill("1000");
  await shot(page, "c06-01-repayment-sheet");
  await sheet.getByRole("button", { name: "Record repayment" }).click();
  await expect(page.getByTestId("repayment")).toContainText("Waiting for Asha Verma to confirm.");
  await shot(page, "c06-02-repayment-waiting", true);

  await signInAs(page, asha);
  await page.goto(url);
  await shot(page, "c06-03-member-loan", true);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await shot(page, "c06-04-repayment-confirm");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByTestId("outstanding")).toHaveText("₹9,000");
  await shot(page, "c06-05-repayment-counted", true);

  await signInAs(page, cashier);
  await page.goto("/loans");
  await shot(page, "c06-06-loans-list", true);
  await page.getByRole("link", { name: "Repayment round" }).click();
  await shot(page, "c06-07-repayment-round", true);

  // Chapter 7: an expense
  await page.goto("/expenses/new");
  await page.getByLabel("Category").selectOption("Meeting");
  await page.getByLabel("Amount").fill("750");
  await page.getByLabel("What is it for?").fill("Tea and snacks");
  await shot(page, "c07-01-expense-form", true);
  await page.getByRole("button", { name: "Submit expense" }).click();
  await expect(page.getByTestId("expense-amount")).toBeVisible();
  await shot(page, "c07-02-expense-submitted", true);

  await signInAs(page, chairman);
  await page.goto("/approvals?type=expense");
  await shot(page, "c07-03-expense-queue");
  await page.getByRole("link", { name: /Expense · Chetan Cashier/ }).click();
  await page.getByRole("button", { name: "Approve…" }).click();
  await shot(page, "c07-04-expense-approve");
  await page.getByRole("dialog").getByRole("button", { name: "Approve ₹750" }).click();
  await expect(page.getByRole("main")).toContainText("Waiting to be paid");
  await shot(page, "c07-05-expense-approved", true);

  await signInAs(page, cashier);
  await page.goto("/expenses?status=approved");
  await page.getByTestId("expense-card").click();
  await page.getByRole("button", { name: "Record payment" }).click();
  await shot(page, "c07-06-expense-pay");
  await page.getByRole("dialog").getByRole("radio", { name: "Cash" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save payment" }).click();
  await expect(page.getByRole("main")).toContainText("Paid");
  await shot(page, "c07-07-expense-paid", true);

  // Chapter 8: the cash book and moving money
  await page.goto("/cashbook");
  await shot(page, "c08-01-cashbook", true);
  await page.getByRole("button", { name: "Record income" }).click();
  await page.getByLabel("Where did it come from?").fill("Savings account");
  await page.getByLabel("Amount").fill("500");
  await shot(page, "c08-02-income-form");
  await page.getByRole("button", { name: "Review" }).click();
  await shot(page, "c08-03-income-review");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("closing-balance")).toBeVisible();
  await page.getByRole("button", { name: "Move between cash and bank" }).click();
  await page.getByLabel("Amount").fill("2000");
  await shot(page, "c08-04-transfer-form");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("closing-balance")).toBeVisible();
  await shot(page, "c08-05-cashbook-after", true);
  await page.getByRole("link", { name: "Bank", exact: true }).click();
  await shot(page, "c08-06-bank-side", true);

  await signInAs(page, chairman);
  await page.goto(`/members/${asha.id}`);
  await page.getByTestId("adjust-open").click();
  await page.getByLabel("Amount").fill("250");
  await page.getByLabel("Reason").fill("Cash handed in");
  await shot(page, "c08-07-adjust-account");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Cash handed in");
  await shot(page, "c08-08-adjusted", true);
});
