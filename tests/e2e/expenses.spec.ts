import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { updateSettings } from "@/lib/services/settings";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";

/** S17 on a phone: submit an expense, decide it, pay it, and the ways to get there. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;
let vice_chairman: Person;
let cashier: Person;
let asha: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  vice_chairman = await addMember("Priya Vice Chairman", "vice_chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  asha = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 1000000, bankPaise: 0 }),
    ),
  );
});

test("an expense goes from the Cashier to the Vice Chairman and is paid", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/dashboard");
  await page.getByTestId("home-expenses").getByRole("link", { name: "Submit an expense" }).click();
  await expect(page.getByTestId("group-balance")).toContainText("₹10,000");
  await page.getByRole("button", { name: "Submit expense" }).click();
  await expect(page.getByRole("main")).toContainText("Choose a category.");
  await page.getByLabel("Category").selectOption("Meeting");
  await page.getByLabel("Amount").fill("750");
  await page.getByLabel("What is it for?").fill("Tea and snacks");
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole("button", { name: "Submit expense" }).click();
  await expect(page.getByTestId("expense-amount")).toHaveText("₹750");
  await expect(page.getByRole("main")).toContainText("Your approver has been notified.");
  const url = page.url().split("?")[0]!;

  await signInAs(page, vice_chairman);
  await page.goto("/approvals?type=expense");
  await page.getByRole("link", { name: /Expense · Chetan Cashier/ }).click();
  await expect(page).toHaveURL(url);
  await page.getByRole("button", { name: "Approve…" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Group balance ₹10,000");
  await sheet.getByRole("button", { name: "Approve ₹750" }).click();
  await expect(page.getByRole("main")).toContainText("Waiting to be paid");
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, cashier);
  await page.goto("/expenses?status=approved");
  await page.getByTestId("expense-card").click();
  await page.getByRole("button", { name: "Record payment" }).click();
  const pay = page.getByRole("dialog");
  await pay.getByRole("radio", { name: "UPI" }).click();
  await pay.getByRole("button", { name: "Save payment" }).click();
  await expect(pay).toContainText("Enter the UPI or bank reference.");
  await pay.getByRole("radio", { name: "Cash" }).click();
  await pay.getByRole("button", { name: "Save payment" }).click();
  await expect(page.getByRole("button", { name: "Record payment" })).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("Paid");
  expect(await fitsWidth(page)).toBe(true);
});

test("approving above the balance is blocked, and a rejection shows its reason", async ({
  page,
}) => {
  await signInAs(page, cashier);
  await page.goto("/expenses/new");
  await page.getByLabel("Category").selectOption("Other");
  await page.getByLabel("Amount").fill("50000");
  await page.getByLabel("What is it for?").fill("New roof");
  await page.getByRole("button", { name: "Submit expense" }).click();
  await expect(page.getByTestId("expense-amount")).toHaveText("₹50,000");
  const url = page.url().split("?")[0]!;

  await signInAs(page, vice_chairman);
  await page.goto(url);
  await page.getByRole("button", { name: "Approve…" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("More than the group balance");
  await expect(sheet.getByRole("button", { name: "Approve ₹50,000" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Reject…" }).click();
  await page.getByRole("dialog").getByLabel("Why?").fill("Too costly this year");
  await page.getByRole("dialog").getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Too costly this year");
  await expect(page.getByRole("button", { name: "Approve…" })).toHaveCount(0);
});

test("a member sees expenses only once the Chairman allows it, and can withdraw one", async ({
  page,
}) => {
  await signInAs(page, asha);
  await page.goto("/dashboard");
  await expect(page.getByTestId("home-expenses")).toHaveCount(0);
  await page.goto("/expenses/new");
  await expect(page.getByRole("main")).toContainText("Members cannot submit expenses");

  await withDb((db) =>
    db.transaction((tx) =>
      updateSettings(tx, { actorId: chairman.id, changes: { membersCanSubmitExpenses: true } }),
    ),
  );
  await page.goto("/dashboard");
  await page.getByTestId("home-expenses").getByRole("link", { name: "Submit an expense" }).click();
  await expect(page.getByTestId("group-balance")).toHaveCount(0);
  await page.getByLabel("Category").selectOption("Charity");
  await page.getByLabel("Amount").fill("200");
  await page.getByLabel("What is it for?").fill("Flowers");
  await page.getByRole("button", { name: "Submit expense" }).click();
  await expect(page.getByTestId("expense-amount")).toHaveText("₹200");
  await page.getByRole("button", { name: "Cancel expense" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw it" }).click();
  await expect(page.getByRole("main")).toContainText("Cancelled");

  await page.goto("/expenses");
  await expect(page.getByTestId("expense-card")).toHaveCount(1);
  await expect(page.getByRole("main")).not.toContainText("New roof");
  expect(await fitsWidth(page)).toBe(true);
});
