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

/** S14 to S16 on a phone: ask for a loan, see it, and the list the President sees. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let president: Person;
let asha: Person;

test.beforeAll(async () => {
  await freshDatabase();
  const owner = await addMember("Olive Owner", "owner");
  president = await addMember("Priya President", "president");
  asha = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: owner.id, cashPaise: 5000000, bankPaise: 0 }),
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

test("the President sees the pending request with funds available", async ({ page }) => {
  await signInAs(page, president);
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
