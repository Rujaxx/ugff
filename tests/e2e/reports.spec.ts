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

/** S23 on a phone: each report, its period selector and how it prints. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;
let cashier: Person;
let asha: Person;
let ben: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  asha = await addMember("Asha Verma");
  ben = await addMember("Ben Dsouza");
  await withDb((db) =>
    db.transaction(async (tx) => {
      await setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 1000000, bankPaise: 0 });
      await updateSettings(tx, {
        actorId: chairman.id,
        changes: { requireMemberConfirmation: false },
      });
      await recordPayment(tx, {
        actorId: cashier.id,
        data: {
          memberId: asha.id,
          amountPaise: 5000,
          method: "cash",
          paidOn: new Date().toISOString().slice(0, 10),
        },
      });
    }),
  );
});

test("a member reaches only their own statement, from their profile", async ({ page }) => {
  await signInAs(page, asha);
  await page.goto("/profile");
  await page.getByRole("main").getByRole("link", { name: "Reports" }).click();
  await expect(page.getByRole("main").getByRole("link")).toHaveCount(1);
  await page.getByRole("link", { name: /My statement/ }).click();
  await expect(page.getByTestId("report-covers")).toContainText("Asha Verma");
  await expect(page.getByTestId("total-paid")).toHaveText("₹50");
  await expect(page.getByLabel("Member")).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);

  await page.goto(`/reports/statement?memberId=${ben.id}`);
  await expect(page.getByTestId("report-covers")).toContainText("Asha Verma");
  await page.goto("/reports/fund");
  await expect(page).toHaveURL(/\/forbidden/);
});

test("staff read collection, the month list, the fund and anyone's statement", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/reports");
  await page.getByRole("link", { name: /Collection summary/ }).click();
  await expect(page.getByTestId("collected")).toHaveText("₹50");
  expect(await fitsWidth(page)).toBe(true);

  await page.goto("/reports/collection-list");
  await expect(page.getByTestId("list-pending")).toContainText("Ben Dsouza");
  await expect(page.getByTestId("list-pending")).not.toContainText("Asha Verma");
  expect(await fitsWidth(page)).toBe(true);

  await page.goto("/reports/fund");
  await expect(page.getByTestId("closing")).toHaveText("₹10,050");
  await expect(page.getByTestId("cash")).toHaveText("₹10,050");
  expect(await fitsWidth(page)).toBe(true);
  await page.getByLabel("From").fill("2020-01-01");
  await page.getByLabel("To").fill("2020-01-31");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByTestId("closing")).toHaveText("₹0");
  await expect(page.getByRole("main")).toContainText("No money moved in these dates.");

  await page.goto("/reports/statement");
  await page.getByLabel("Member").selectOption({ label: "Ben Dsouza" });
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByTestId("report-covers")).toContainText("Ben Dsouza");
});

test("on paper the app is left out and the report has a header and a table", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto("/reports/collection");
  await expect(page.getByTestId("print-header")).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("print-header")).toContainText("Made on");
  await expect(page.getByRole("button", { name: "Print / Save as PDF" })).toBeHidden();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("banner")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Expected" })).toBeVisible();
  const pdf = await page.pdf({ preferCSSPageSize: true });
  expect(pdf.byteLength).toBeGreaterThan(1000);
});
