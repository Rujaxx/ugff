import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { recordPaymentsBulk } from "@/lib/services/bulk";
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

/** S27 on a phone: the log in words, scoped to who is looking, with before and after values. */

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
  const paidOn = new Date().toISOString().slice(0, 10);
  await withDb(async (db) => {
    await db.transaction(async (tx) => {
      await setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 1000000, bankPaise: 0 });
      await updateSettings(tx, {
        actorId: chairman.id,
        changes: { requireMemberConfirmation: false, dueDay: 7 },
      });
      await recordPayment(tx, {
        actorId: cashier.id,
        data: { memberId: asha.id, amountPaise: 100000, method: "cash", paidOn },
      });
    });
    await recordPaymentsBulk(db, {
      actorId: cashier.id,
      items: [chairman, vice_chairman, cashier].map((m) => ({
        memberId: m.id,
        amountPaise: 10000,
        method: "cash",
        paidOn,
      })),
    });
  });
});

test("the Chairman reads entries in words and opens the values before and after", async ({
  page,
}) => {
  await signInAs(page, chairman);
  await page.goto("/audit");
  await expect(
    page.getByRole("button", {
      name: /Chetan Cashier recorded a payment of ₹1,000 for Asha Verma/,
    }),
  ).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page
    .getByRole("button", { name: /changed the settings/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByTestId("audit-values")).toContainText("Before");
  await expect(sheet.locator('[data-changed="true"]').first()).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  await sheet.getByRole("button", { name: "Close" }).click();
});

test("a bulk action is one batch that opens to its items", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto("/audit?entity=payments");
  const batch = page.getByTestId("audit-batch");
  await expect(batch).toHaveCount(1);
  await expect(batch).toContainText("Batch of 3");
  await batch.locator("summary").click();
  await expect(batch.getByTestId("audit-entry")).toHaveCount(3);
});

test("the Vice Chairman sees no settings or logins, the Cashier only their own actions", async ({
  page,
}) => {
  await signInAs(page, vice_chairman);
  await page.goto("/audit");
  await expect(page.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Logins", exact: true })).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText("changed the settings");
  await expect(page.getByRole("main")).toContainText("recorded a payment");

  await signInAs(page, cashier);
  await page.goto("/audit");
  await expect(page.getByRole("main")).toContainText("What you did.");
  await expect(page.getByRole("main")).not.toContainText("changed the settings");
  await expect(page.getByRole("main")).toContainText("Chetan Cashier recorded a payment");
  await expect(
    page.getByRole("main").getByRole("link", { name: "Payments", exact: true }),
  ).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, asha);
  await page.goto("/audit");
  await expect(page.getByRole("main")).not.toContainText("recorded a payment");
});
