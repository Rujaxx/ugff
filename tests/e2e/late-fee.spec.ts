import { expect, test } from "@playwright/test";
import { dues } from "@/lib/db/schema";
import { addMember, fitsWidth, freshDatabase, signInAs, testUrl, withDb } from "../helpers/e2e";

/** AT-30: an overdue month earns a late fee, shown as its own line on Dues and Collect. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

test("a month paid late shows its fee on Dues and on the collection sheet", async ({ page }) => {
  await freshDatabase();
  const cashier = await addMember("Chetan Cashier", "cashier");
  const asha = await addMember("Asha Verma");
  await addMember("Olive Chairman", "chairman");
  // January 2026 was due by the 5th and is still unpaid: always many days late.
  await withDb((db) =>
    db.insert(dues).values({
      memberId: asha.id,
      period: "2026-01",
      amountDuePaise: 100000,
      dueDate: "2026-01-05",
    }),
  );

  await signInAs(page, asha);
  await page.goto("/dues");
  await expect(page.getByTestId("late-fee").first()).toContainText("Late fee");
  await expect(page.getByTestId("late-fee").first()).toContainText("at ₹50");
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, cashier);
  await page.goto("/payments/collect");
  await expect(page.getByRole("main")).toContainText("includes late fee");
  expect(await fitsWidth(page)).toBe(true);
});
