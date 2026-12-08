import { expect, test } from "@playwright/test";
import { cashEntries } from "@/lib/db/schema";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";

/** S29: the Cashier counts November, the Vice Chairman confirms, and the month is locked. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let cashier: Person;
let vice_chairman: Person;

test.beforeAll(async () => {
  await freshDatabase();
  await addMember("Olive Chairman", "chairman");
  vice_chairman = await addMember("Priya Vice Chairman", "vice_chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  await withDb((db) =>
    db.insert(cashEntries).values([
      {
        account: "cash",
        direction: "in",
        amountPaise: 100_000,
        category: "opening",
        entryDate: "2026-11-01",
      },
      {
        account: "bank",
        direction: "in",
        amountPaise: 50_000,
        category: "opening",
        entryDate: "2026-11-01",
      },
      {
        account: "bank",
        direction: "in",
        amountPaise: 20_000,
        category: "income",
        entryDate: "2026-11-10",
        narration: "Interest: Savings account",
      },
    ]),
  );
});

test("the Cashier counts the month and sends it, with a note for the difference", async ({
  page,
}) => {
  await signInAs(page, cashier);
  await page.goto("/dashboard");
  await page
    .getByTestId("home-closing")
    .getByRole("link", { name: /Close Nov 2026/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Nov 2026", level: 1 })).toBeVisible();
  await expect(page.getByTestId("closing-status")).toHaveText("Not started");
  // Opening 1,000 cash + 500 bank; 200 in at the bank: should be 1,000 and 700.
  await expect(page.getByTestId("closing-figures")).toContainText("₹1,000");
  await expect(page.getByTestId("closing-figures")).toContainText("₹700");

  await page.getByLabel("Cash counted").fill("990");
  await page.getByLabel("Bank balance (from the statement)").fill("700");
  await page.getByRole("button", { name: "Save the count" }).click();
  await expect(page.getByTestId("closing-status")).toHaveText("Counted, not sent");
  await expect(page.getByTestId("closing-counted")).toContainText("₹10 short");

  // A difference needs a note before it can be sent.
  await page.getByRole("button", { name: "Send for confirmation" }).click();
  await expect(page.getByTestId("closing-actions").getByRole("alert")).toContainText(
    "Write a note about the difference",
  );
  await page.getByRole("button", { name: "Count again" }).click();
  await page.getByLabel("Note about any difference").fill("A ten rupee note was torn");
  await page.getByRole("button", { name: "Save the count" }).click();
  await page.getByRole("button", { name: "Send for confirmation" }).click();
  await expect(page.getByTestId("closing-status")).toHaveText("Waiting for confirmation");
  await expect(
    page.getByText("Waiting for the Chairman or Vice Chairman to confirm."),
  ).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});

test("the Vice Chairman confirms and the month is locked", async ({ page }) => {
  await signInAs(page, vice_chairman);
  await page.goto("/dashboard");
  await page
    .getByTestId("home-closing")
    .getByRole("link", { name: /Nov 2026 is waiting for confirmation/ })
    .click();
  await page.getByRole("button", { name: "Confirm and close the month" }).click();
  await page.getByRole("button", { name: "Close the month", exact: true }).click();
  await expect(page.getByTestId("closing-status")).toHaveText("Closed");
  await expect(page.getByTestId("closing-closed")).toContainText("This month is locked");
  await expect(page.getByTestId("closing-closed")).toContainText("Counted by Chetan Cashier");
});

test("a back-dated entry in the closed month is refused with a clear message", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/cashbook");
  await page.getByRole("button", { name: "Record income" }).click();
  await page.getByLabel("Where did it come from?").fill("Late interest");
  await page.getByLabel("Amount").fill("50");
  await page.getByLabel("Date").fill("2026-11-20");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/That month is closed/)).toBeVisible();
});
