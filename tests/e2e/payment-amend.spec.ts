import { expect, test } from "@playwright/test";
import { verifyPayment } from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { addMember, fitsWidth, freshDatabase, signInAs, testUrl, withDb } from "../helpers/e2e";

/** AT-31: the Chairman edits and deletes a payment and adjusts a member's account. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

test("edit, delete and account adjustment keep the history", async ({ page }) => {
  await freshDatabase();
  const cashier = await addMember("Chetan Cashier", "cashier");
  const asha = await addMember("Asha Verma");
  const chairman = await addMember("Olive Chairman", "chairman");
  const today = new Date().toISOString().slice(0, 10);
  const { payment } = await withDb((db) =>
    db.transaction((tx) =>
      recordPayment(tx, {
        actorId: cashier.id,
        data: { memberId: asha.id, amountPaise: 100000, method: "cash", paidOn: today },
      }),
    ),
  );

  await withDb((db) =>
    db.transaction((tx) =>
      verifyPayment(tx, { paymentId: payment.id, actor: { id: chairman.id, role: "chairman" } }),
    ),
  );

  await signInAs(page, chairman);
  await page.goto(`/payments/${payment.id}`);
  await page.getByTestId("payment-edit").click();
  await page.getByLabel("Amount").fill("800");
  await page.getByLabel("Why are you changing it?").fill("Member paid 800");
  await page.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByRole("link", { name: "Replaced by a newer entry" })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);

  await page.getByRole("link", { name: "Replaced by a newer entry" }).click();
  await expect(page.getByRole("link", { name: "Replaces an earlier entry" })).toBeVisible();
  await page.getByTestId("payment-delete").click();
  await page.getByLabel("Why are you changing it?").fill("Wrong member");
  await page.getByRole("button", { name: "Delete payment" }).click();
  await expect(page.getByTestId("payment-delete")).toHaveCount(0);

  await page.goto(`/members/${asha.id}`);
  await page.getByTestId("adjust-open").click();
  await page.getByLabel("Amount").fill("250");
  await page.getByLabel("Reason").fill("Cash handed in");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Cash handed in");
  expect(await fitsWidth(page)).toBe(true);
});
