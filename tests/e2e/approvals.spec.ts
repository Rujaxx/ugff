import { expect, test } from "@playwright/test";
import { verifyPayment } from "@/lib/services/payment-flow";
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

/** S07: the approvals queue, bulk verify and reject, and an item someone else got to first. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;
let vice_chairman: Person;
let cashier: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  vice_chairman = await addMember("Priya Vice Chairman", "vice_chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
});

async function record(memberName: string, by: Person = cashier) {
  const member = await addMember(memberName);
  const { payment } = await withDb((db) =>
    db.transaction((tx) =>
      recordPayment(tx, {
        actorId: by.id,
        data: {
          memberId: member.id,
          amountPaise: 100000,
          method: "cash",
          paidOn: new Date().toISOString().slice(0, 10),
        },
      }),
    ),
  );
  return payment.id;
}

test("the Vice Chairman verifies two together, rejects one, and cannot tick their own", async ({
  page,
}) => {
  await record("Asha Verma");
  await record("Rahul Shah");
  await record("Meera Pillai");
  await record("Own Entry", vice_chairman);

  await signInAs(page, vice_chairman);
  await page.goto("/dashboard");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Approvals" })
    .click();
  await expect(page.getByRole("heading", { name: "Approvals", level: 1 })).toBeVisible();
  await expect(page.getByTestId("approval-row")).toHaveCount(4);

  const own = page.getByTestId("approval-row").filter({ hasText: "Own Entry" });
  await expect(own).toContainText("You recorded this");
  await expect(own.getByRole("checkbox")).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);

  await page.getByRole("checkbox", { name: "Select ₹1,000 from Asha Verma" }).check();
  await page.getByRole("checkbox", { name: "Select ₹1,000 from Rahul Shah" }).check();
  await page.getByRole("button", { name: "Verify 2 · ₹2,000" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByTestId("approval-report")).toContainText("2 verified, 0 not changed.");
  await expect(page.getByTestId("approval-row")).toHaveCount(2);

  await page.getByRole("checkbox", { name: "Select ₹1,000 from Meera Pillai" }).check();
  await page.getByRole("button", { name: "Reject…" }).click();
  await page.getByLabel("Reason (used for all of them)").fill("Counted twice");
  await page.getByRole("button", { name: "Reject payments" }).click();
  await expect(page.getByTestId("approval-report")).toContainText("1 rejected, 0 not changed.");
  await expect(page.getByTestId("approval-row")).toHaveCount(1);
});

test("a payment someone else verified first is reported with their name", async ({ page }) => {
  const id = await record("Late Comer");
  await signInAs(page, vice_chairman);
  await page.goto("/approvals?type=payment");
  await page.getByRole("checkbox", { name: "Select ₹1,000 from Late Comer" }).check();

  await withDb((db) =>
    db.transaction((tx) =>
      verifyPayment(tx, { paymentId: id, actor: { id: chairman.id, role: "chairman" } }),
    ),
  );

  await page.getByRole("button", { name: "Verify 1 · ₹1,000" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByTestId("approval-report")).toContainText(
    "Late Comer: Already verified by Olive Chairman",
  );
});

test("the Cashier has no approvals screen", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/approvals");
  await expect(page).toHaveURL(/\/forbidden/);
});
