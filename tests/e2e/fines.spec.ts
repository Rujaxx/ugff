import { expect, test } from "@playwright/test";
import { addMember, fitsWidth, freshDatabase, signInAs, testUrl } from "../helpers/e2e";

/** AT-23 on a phone: the Chairman fines a member, the Cashier takes the payment, a waiver. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

test("fine a member, take the payment, and waive another", async ({ page }) => {
  await freshDatabase();
  const chairman = await addMember("Olive Chairman", "chairman");
  const cashier = await addMember("Chetan Cashier", "cashier");
  const asha = await addMember("Asha Verma");
  await addMember("Ben Dsouza");
  const later = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

  await signInAs(page, cashier);
  await page.goto("/fines");
  await expect(page.getByTestId("fine-new")).toHaveCount(0);

  await signInAs(page, chairman);
  await page.goto("/fines");
  for (const [who, reason, amount] of [
    ["Asha Verma", "Missed the meeting", "200"],
    ["Ben Dsouza", "Late to the meeting", "100"],
  ] as const) {
    await page.getByTestId("fine-new").click();
    await page.getByRole("radio", { name: who }).click();
    await page.getByLabel("Reason").fill(reason);
    await page.getByLabel("Amount").fill(amount);
    await page.getByLabel("Pay by").fill(later);
    await page.getByRole("button", { name: "Fine", exact: true }).click();
    await expect(page.getByTestId("fine").filter({ hasText: reason })).toBeVisible();
  }
  expect(await fitsWidth(page)).toBe(true);

  await page.getByTestId("fine").filter({ hasText: "Late to the meeting" }).click();
  await page.getByTestId("fine-waive").click();
  await page.getByLabel("Why is it waived?").fill("Was ill");
  await page.getByRole("button", { name: "Waive it" }).click();
  await expect(page.getByTestId("fine-waived")).toContainText("Was ill");

  await signInAs(page, cashier);
  await page.goto("/fines");
  await page.getByTestId("fine").filter({ hasText: "Missed the meeting" }).click();
  await expect(page.getByTestId("fine-waive")).toHaveCount(0);
  await page.getByTestId("fine-pay").click();
  await page.getByRole("button", { name: "Save payment" }).click();
  await expect(page.getByTestId("fine-payment")).toContainText("Receipt UGFF-");
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, asha);
  await page.goto("/fines");
  await expect(page.getByTestId("fine")).toHaveCount(1);
  await expect(page.getByTestId("fine")).toContainText("Paid");
  expect(await fitsWidth(page)).toBe(true);
});
