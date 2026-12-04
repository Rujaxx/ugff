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

/** S22: the cash book from the President's menu. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let president: Person;
let member: Person;

test.beforeAll(async () => {
  await freshDatabase();
  const owner = await addMember("Olive Owner", "owner");
  president = await addMember("Priya President", "president");
  member = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: owner.id, cashPaise: 12_450_000, bankPaise: 500_000 }),
    ),
  );
});

test("the President reads both accounts from the menu", async ({ page }) => {
  await signInAs(page, president);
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
