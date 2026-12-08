import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { addMember, fitsWidth, freshDatabase, signInAs, testUrl, withDb } from "../helpers/e2e";

/** AT-29: request, Vice Chairman's held approval, Chairman approves it, Cashier pays out. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

test("a loan goes from the member through the Chairman's approval to the Cashier's payout", async ({
  page,
}) => {
  await freshDatabase();
  const chairman = await addMember("Olive Chairman", "chairman");
  const vice = await addMember("Priya Vice", "vice_chairman");
  const cashier = await addMember("Chetan Cashier", "cashier");
  const asha = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 5000000, bankPaise: 0 }),
    ),
  );

  // 1. The member asks.
  await signInAs(page, asha);
  await page.goto("/loans/new");
  await page.getByLabel("Amount").fill("10000");
  await page.getByLabel("What is it for?").fill("School fees");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByTestId("loan-amount")).toHaveText("₹10,000");
  const url = page.url().split("?")[0]!;

  // 2. The Vice Chairman's approval is held, so the loan is still waiting.
  await signInAs(page, vice);
  await page.goto(url);
  await page.getByRole("button", { name: "Approve…" }).click();
  await page
    .getByRole("dialog", { name: "Approve the loan" })
    .getByRole("button", { name: "Approve ₹10,000" })
    .click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByTestId("held-notice")).toContainText("Sent to the Chairman for approval");
  await page.goto(url);
  await expect(page.getByRole("button", { name: "Approve…" })).toBeVisible();

  // 3. The Chairman approves the held change, and the loan is approved.
  await signInAs(page, chairman);
  await page.goto("/changes");
  await expect(page.getByTestId("held-target")).toHaveText("Loan of Asha Verma for ₹10,000");
  await expect(page.getByTestId("held-change")).toContainText("6 installments of about ₹1,583");
  await expect(page.getByTestId("held-change")).not.toContainText("amountPaise");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).last().click();
  await expect(
    page.getByTestId("held-change").first().getByText("Approved", { exact: true }),
  ).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole("main")).toContainText("Approved");
  await expect(page.getByTestId("file-charge")).toHaveCount(0);

  // 4. Only the Cashier pays it out, and the member's account follows.
  await signInAs(page, cashier);
  await page.goto(url);
  await page.getByRole("button", { name: "Record disbursement" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record payout" }).click();
  await expect(page.getByTestId("outstanding")).toHaveText("₹9,500");
  await expect(page.getByRole("main")).toContainText("File charge (5%)");

  await signInAs(page, asha);
  await page.goto("/dashboard");
  await expect(page.getByTestId("fig-loan-taken")).toContainText("₹10,000");
  await expect(page.getByTestId("fig-applications")).toContainText("1");
  await expect(page.getByTestId("fig-approved")).toContainText("1");
  await expect(page.getByTestId("fig-emi-amount")).toContainText("₹9,500");
  expect(await fitsWidth(page)).toBe(true);
});
