import { expect, test } from "@playwright/test";
import { verifyPayment, disputePayment, rejectPayment } from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";

/** T6.3: Confirm all, clearing a dispute, the rejection reason and a manual split. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;
let cashier: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
});

const today = () => new Date().toISOString().slice(0, 10);

async function record(member: Person, amountPaise = 100000) {
  const { payment } = await withDb((db) =>
    db.transaction((tx) =>
      recordPayment(tx, {
        actorId: cashier.id,
        data: { memberId: member.id, amountPaise, method: "cash", paidOn: today() },
      }),
    ),
  );
  return payment.id;
}

test("a member confirms all pending payments in one go", async ({ page }) => {
  const asha = await addMember("Asha Verma");
  await record(asha);
  await record(asha);
  await signInAs(page, asha);
  await page.goto("/payments");
  await expect(page.getByTestId("confirm-all")).toContainText("2 payments are waiting");
  await page.getByRole("button", { name: "Confirm all" }).click();
  await page.getByRole("button", { name: "Confirm 2 · ₹2,000" }).click();
  await expect(page.getByTestId("confirm-all-result")).toHaveText("2 confirmed, 0 not changed.");
  await expect(page.getByTestId("confirm-all")).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);
});

test("the Chairman clears a dispute and a rejection shows its reason", async ({ page }) => {
  const rahul = await addMember("Rahul Shah");
  const paid = await record(rahul);
  const refused = await record(rahul);
  const actor = { id: chairman.id, role: "chairman" as const };
  await withDb(async (db) => {
    await db.transaction((tx) => verifyPayment(tx, { paymentId: paid, actor }));
    await db.transaction((tx) =>
      disputePayment(tx, { paymentId: paid, actor: { id: rahul.id, role: "member" }, note: "?" }),
    );
    await db.transaction((tx) =>
      rejectPayment(tx, { paymentId: refused, actor, reason: "Entered twice" }),
    );
  });

  await signInAs(page, chairman);
  await page.goto(`/payments/${paid}`);
  await page.getByRole("button", { name: "Clear dispute…" }).click();
  await page.getByLabel("What did you find?").fill("Matches the cash box");
  await page.getByRole("button", { name: "Clear dispute", exact: true }).click();
  await expect(page.getByText("Dispute looked into and cleared")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear dispute…" })).toHaveCount(0);

  await signInAs(page, rahul);
  await page.goto(`/payments/${refused}`);
  await expect(page.getByTestId("reject-reason")).toContainText("Entered twice");
});

test("the Cashier changes how a payment is split across months", async ({ page }) => {
  const meera = await addMember("Meera Pillai");
  await signInAs(page, cashier);
  await page.goto(`/payments/new?member=${meera.id}`);
  await page.getByLabel("Amount", { exact: true }).fill("1000");
  await page.getByRole("button", { name: "Change the split" }).click();
  const boxes = page.getByLabel(/^Amount for /);
  await expect(boxes).toHaveCount(4);
  await boxes.nth(0).fill("600");
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByText("The months must add up to the amount")).toBeVisible();
  await boxes.nth(1).fill("400");
  await expect(page.getByTestId("split-total")).toHaveText("₹1,000 of ₹1,000");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByTestId("recorded-banner")).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});
