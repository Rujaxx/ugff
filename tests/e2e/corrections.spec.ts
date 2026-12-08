import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { recordPayment } from "@/lib/services/payments";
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

/** S18 on a phone: ask for a posted entry to be reversed, decide it, and read both entries. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;
let vice_chairman: Person;
let cashier: Person;
let asha: Person;
const paymentIds: string[] = [];

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  vice_chairman = await addMember("Priya Vice Chairman", "vice_chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  asha = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction(async (tx) => {
      await setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 1000000, bankPaise: 0 });
      // Payments post as they are recorded, so there is something verified to correct.
      await updateSettings(tx, {
        actorId: chairman.id,
        changes: { requireMemberConfirmation: false },
      });
      for (const amountPaise of [100000, 70000]) {
        const { payment } = await recordPayment(tx, {
          actorId: cashier.id,
          data: {
            memberId: asha.id,
            amountPaise,
            method: "cash",
            paidOn: new Date().toISOString().slice(0, 10),
          },
        });
        paymentIds.push(payment.id);
      }
    }),
  );
});

test("the Cashier asks, the Vice Chairman approves, and both entries are shown", async ({
  page,
}) => {
  await signInAs(page, cashier);
  await page.goto(`/payments/${paymentIds[0]}`);
  await page.getByRole("link", { name: "Request correction" }).click();
  await expect(page.getByTestId("correction-amount")).toHaveText("₹1,000");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("main")).toContainText("Write why it is wrong.");
  await page.getByLabel("Why is it wrong?").fill("Entered twice");
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("main")).toContainText("Waiting for the Vice Chairman to decide.");
  const url = page.url();

  await page.goto("/dashboard");
  await expect(page.getByTestId("home-corrections")).toContainText("1");

  await signInAs(page, vice_chairman);
  await page.goto("/approvals?type=correction");
  await page.getByRole("link", { name: /Correction · Asha Verma/ }).click();
  await expect(page).toHaveURL(url);
  await page.getByRole("button", { name: "Approve…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reverse it" }).click();
  await expect(page.getByTestId("original-entry")).toContainText("Reversed");
  await expect(page.getByTestId("reversing-entry")).toContainText("Out");
  await expect(page.getByRole("button", { name: "Approve…" })).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);

  await page.getByRole("link", { name: "Open the entry" }).click();
  await expect(page.getByRole("main")).toContainText("Reversed by a correction.");
  await expect(page.getByRole("link", { name: "See the correction" })).toBeVisible();
  await page.goto("/payments");
  await page.getByRole("link", { name: /Reversal/ }).click();
  await expect(page.getByRole("link", { name: "See the original payment" })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});

test("a rejected correction leaves the entry as it was, with the reason", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto(`/payments/${paymentIds[1]}`);
  await page.getByRole("link", { name: "Request correction" }).click();
  await page.getByLabel("Why is it wrong?").fill("Wrong amount");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("main")).toContainText("Waiting for the Vice Chairman");
  const url = page.url();
  await page.goto(`/payments/${paymentIds[1]}`);
  await expect(page.getByRole("link", { name: "A correction is waiting" })).toBeVisible();

  await signInAs(page, vice_chairman);
  await page.goto(url);
  await page.getByRole("button", { name: "Reject…" }).click();
  await page.getByRole("dialog").getByLabel("Why?").fill("The amount is right");
  await page.getByRole("dialog").getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByTestId("correction-amount")).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Rejected");
  await expect(page.getByRole("main")).toContainText("The amount is right");
  await page.goto(`/payments/${paymentIds[1]}`);
  await expect(page.getByRole("main")).toContainText("Counted in the fund.");
  await expect(page.getByRole("link", { name: "Start correction" })).toBeVisible();

  await page.goto("/corrections?status=rejected");
  await expect(page.getByTestId("correction-card")).toHaveCount(1);
  expect(await fitsWidth(page)).toBe(true);
});

test("the opening balance can be corrected from the cash book; members see none of it", async ({
  page,
}) => {
  await signInAs(page, cashier);
  await page.goto("/cashbook");
  await expect(page.getByRole("link", { name: "Request correction" })).toHaveCount(1);
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, asha);
  await page.goto(`/payments/${paymentIds[1]}`);
  await expect(page.getByRole("link", { name: /correction/i })).toHaveCount(0);
  await page.goto("/corrections");
  await expect(page).toHaveURL(/\/forbidden/);
});
