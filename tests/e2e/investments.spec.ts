import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { addMember, fitsWidth, freshDatabase, signInAs, testUrl, withDb } from "../helpers/e2e";

/** AT-33: two investments open at once, one closed, a return recorded against it. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

test("invest twice, close one, record its return and see the profit", async ({ page }) => {
  await freshDatabase();
  const chairman = await addMember("Olive Chairman", "chairman");
  const cashier = await addMember("Chetan Cashier", "cashier");
  const asha = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 1000000, bankPaise: 500000 }),
    ),
  );

  await signInAs(page, asha);
  await page.goto("/investments");
  await expect(page).toHaveURL(/forbidden/);

  await signInAs(page, chairman);
  await page.goto("/investments");
  for (const [name, amount] of [
    ["Bank FD", "3000"],
    ["Gold coins", "2000"],
  ] as const) {
    await page.getByTestId("invest-open").click();
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Amount").fill(amount);
    await page.getByRole("button", { name: "Invest", exact: true }).click();
    await expect(page.getByTestId("investment").filter({ hasText: name })).toBeVisible();
  }
  await expect(page.getByTestId("invested-total")).toContainText("₹5,000");
  expect(await fitsWidth(page)).toBe(true);

  await page.getByTestId("investment").filter({ hasText: "Bank FD" }).click();
  await page.getByTestId("inv-value").click();
  await page.getByLabel("Worth today").fill("3200");
  await page.getByRole("button", { name: "Save value" }).click();
  await expect(page.getByTestId("investment-event").first()).toContainText("Value noted");
  await page.getByTestId("inv-close").click();
  await page.getByRole("button", { name: "Close it" }).click();
  await expect(page.getByRole("main")).toContainText("Closed");
  await page.getByTestId("inv-return").click();
  await page.getByLabel("Amount received").fill("3300");
  await page.getByRole("button", { name: "Save return" }).click();
  await expect(page.getByTestId("result")).toContainText("Profit: ₹300");
  expect(await fitsWidth(page)).toBe(true);

  await page.goto("/investments");
  await expect(page.getByTestId("invested-total")).toContainText("₹2,000");

  await signInAs(page, cashier);
  await page.goto("/dashboard");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "More" })
    .click();
  await page.getByRole("link", { name: "Investments" }).click();
  await expect(page.getByTestId("investment")).toHaveCount(2);
  await expect(page.getByTestId("invest-open")).toHaveCount(0);
});
