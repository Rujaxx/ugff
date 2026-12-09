import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { istDate } from "@/lib/services/dues";
import { restructureLoan, rescheduleInstallment } from "@/lib/services/loan-installments";
import { decideLoan, disburseLoan, requestLoan } from "@/lib/services/loans";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";

/** T16.15: one ₹10,000 loan from request to payoff on a phone; the cash book and the member agree at each step. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");
test.describe.configure({ mode: "serial" });

let chairman: Person;
let cashier: Person;
let asha: Person;
let url = "";
const day = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * day).toISOString().slice(0, 10);

async function closing(page: import("@playwright/test").Page, who: Person) {
  await signInAs(page, who);
  await page.goto("/cashbook");
  await expect(page.getByTestId("closing-balance")).toBeVisible();
}

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  asha = await addMember("Asha Verma");
  await withDb((db) =>
    db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 5_000_000, bankPaise: 0 }),
    ),
  );
});

test("request, approve with a first date, and pay out ₹9,500 of ₹10,000", async ({ page }) => {
  await signInAs(page, asha);
  await page.goto("/loans/new");
  await page.getByLabel("Amount").fill("10000");
  await page.getByLabel("What is it for?").fill("Shop");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByTestId("loan-amount")).toHaveText("₹10,000");
  url = page.url().split("?")[0]!;
  const id = url.split("/").pop()!;

  await withDb(async (db) => {
    await db.transaction((tx) =>
      decideLoan(tx, {
        actor: { id: chairman.id, role: "chairman" },
        loanId: id,
        data: {
          decision: "approve",
          approvedPaise: 1_000_000,
          installments: 5,
          firstDueOn: inDays(30),
        },
      }),
    );
    await db.transaction((tx) =>
      disburseLoan(tx, {
        actor: { id: cashier.id, role: "cashier" },
        loanId: id,
        data: { method: "cash", disbursedOn: istDate(new Date()) },
      }),
    );
  });

  await page.goto(url);
  await expect(page.getByTestId("installment")).toHaveCount(5);
  await expect(page.getByTestId("outstanding")).toHaveText("₹10,000");
  expect(await fitsWidth(page)).toBe(true);
  await closing(page, cashier);
  await expect(page.getByTestId("closing-balance")).toHaveText("₹40,500");
});

test("a reschedule, a skip and a restructure change dates only, never money", async ({ page }) => {
  const id = url.split("/").pop()!;
  const asChairman = { id: chairman.id, role: "chairman" as const };
  await withDb(async (db) => {
    await db.transaction((tx) =>
      rescheduleInstallment(tx, {
        actor: asChairman,
        loanId: id,
        seq: 2,
        data: { toDate: inDays(75), reason: "Member asked" },
      }),
    );
  });
  await signInAs(page, chairman);
  await page.goto(url);
  await page.getByTestId("installment").first().getByRole("button", { name: "Skip" }).click();
  await page.getByRole("dialog").getByLabel("Why?").fill("Hard month");
  await page.getByRole("dialog").getByRole("button", { name: "Skip it" }).click();
  await expect(page.getByTestId("installment")).toHaveCount(5);
  await expect(page.getByTestId("outstanding")).toHaveText("₹10,000");

  await withDb((db) =>
    db.transaction((tx) =>
      restructureLoan(tx, {
        actor: asChairman,
        loanId: id,
        data: { installments: 4, firstDueOn: inDays(40), reason: "Group agreed" },
      }),
    ),
  );
  await page.goto(url);
  await expect(page.getByTestId("installment")).toHaveCount(4);
  await expect(page.getByTestId("outstanding")).toHaveText("₹10,000");
  await closing(page, cashier);
  await expect(page.getByTestId("closing-balance")).toHaveText("₹40,500");
});

test("a part prepayment lowers what is owed, and the payoff closes the loan", async ({ page }) => {
  await signInAs(page, cashier);
  await page.goto(url);
  await page.getByRole("button", { name: "Record repayment" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Amount").fill("2500");
  await sheet.getByRole("button", { name: "Record repayment" }).click();
  await signInAs(page, asha);
  await page.goto(url);
  await page.getByRole("button", { name: "Confirm", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByTestId("outstanding")).toHaveText("₹7,500");
  await expect(page.getByTestId("payoff-card")).toContainText("Pay off in full: ₹7,500");
  await closing(page, cashier);
  await expect(page.getByTestId("closing-balance")).toHaveText("₹43,000");

  await page.goto(url);
  await page.getByRole("button", { name: "Record payoff" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record payoff" }).click();
  await signInAs(page, asha);
  await page.goto(url);
  await page.getByRole("button", { name: "Confirm", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Closed");
  await expect(page.getByTestId("outstanding")).toHaveText("₹0");
  // ₹50,000 opening plus the ₹500 file charge, which is income once repaid.
  await closing(page, cashier);
  await expect(page.getByTestId("closing-balance")).toHaveText("₹50,500");
});
