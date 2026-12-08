import { expect, test } from "@playwright/test";
import { dues } from "@/lib/db/schema";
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

/** S03 to S06: each role's home at 360 px. */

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
  const rahul = await addMember("Rahul Shah");
  await withDb((db) =>
    db.transaction((tx) =>
      recordPayment(tx, {
        actorId: cashier.id,
        data: {
          memberId: rahul.id,
          amountPaise: 50000,
          method: "cash",
          paidOn: new Date().toISOString().slice(0, 10),
        },
      }),
    ),
  );
});

test("a member sees only the eight figures, and nobody else", async ({ page }) => {
  await signInAs(page, asha);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Welcome, Asha Verma" })).toBeVisible();
  await expect(page.getByTestId("member-figures").locator("> div")).toHaveCount(8);
  await expect(page.getByTestId("fig-balance")).toContainText("₹0");
  await expect(page.getByTestId("fig-applications")).toContainText("0");
  await page.getByRole("link", { name: "More" }).click();
  await expect(page.getByRole("link", { name: "Announcements" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Payments" })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByTestId("month-card")).toHaveCount(0);
  await expect(page.getByTestId("fund-tile")).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText("Rahul");
  await expect(page.getByRole("main")).not.toContainText("Bank");
  expect(await fitsWidth(page)).toBe(true);
});

test("the Cashier sees tiles and recent entries", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto("/dashboard");
  await expect(page.getByTestId("tile-awaiting")).toContainText("1");
  await expect(page.getByRole("main")).toContainText("Rahul Shah");
  await page.getByRole("link", { name: "Open the cash book" }).click();
  await expect(page.getByRole("heading", { name: "Cash book", level: 1 })).toBeVisible();
  await page.goto("/dashboard");
  expect(await fitsWidth(page)).toBe(true);
});

test("the Cashier reminds an overdue member once a day", async ({ page }) => {
  await withDb((db) =>
    db.insert(dues).values({
      memberId: asha.id,
      period: "2026-01",
      amountDuePaise: 100000,
      dueDate: "2026-01-05",
    }),
  );
  await signInAs(page, cashier);
  await page.goto("/dashboard");
  const row = page.getByTestId("overdue-row").filter({ hasText: "Asha Verma" });
  await row.getByRole("button", { name: "Remind Asha Verma" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
  await expect(row.getByTestId("remind-result")).toHaveText("1 sent, 0 already reminded today.");
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, asha);
  await page.goto("/notifications");
  await expect(page.getByRole("main")).toContainText("Please pay your Cashier");
});

test("the Vice Chairman sees what is waiting and opens it", async ({ page }) => {
  await signInAs(page, vice_chairman);
  await page.goto("/dashboard");
  await expect(page.getByTestId("waiting")).toContainText("Payments to verify");
  expect(await fitsWidth(page)).toBe(true);
  await page.getByTestId("waiting").getByRole("link").click();
  await expect(page).toHaveURL(/\/approvals\?type=payment/);
});

test("the Chairman also gets members, the checklist and the backup card", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto("/dashboard");
  await expect(page.getByTestId("tile-members")).toContainText("5 active of 5");
  await expect(page.getByTestId("setup-checklist")).toContainText("Set the opening balance");
  await expect(page.getByTestId("backup-card")).toContainText("No export taken yet.");
  expect(await fitsWidth(page)).toBe(true);
});
