import { expect, test } from "@playwright/test";
import { setOpeningBalance } from "@/lib/services/cashbook";
import { decideLoan, disburseLoan, requestLoan } from "@/lib/services/loans";
import { istDate } from "@/lib/services/dues";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";

/** S16 on a phone: change a date, skip, and pay off in full. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;
let cashier: Person;
let asha: Person;
let ben: Person;
let url = "";
let approvedUrl = "";

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  asha = await addMember("Asha Verma");
  ben = await addMember("Ben Dsouza");
  const today = istDate(new Date());
  const id = await withDb(async (db) => {
    await db.transaction((tx) =>
      setOpeningBalance(tx, { actorId: chairman.id, cashPaise: 5_000_000, bankPaise: 0 }),
    );
    const loan = await db.transaction((tx) =>
      requestLoan(tx, {
        actor: { id: asha.id, role: "member" },
        data: { requestedPaise: 1_000_000, purpose: "Repairs", installmentsRequested: 4 },
      }),
    );
    await db.transaction((tx) =>
      decideLoan(tx, {
        actor: { id: chairman.id, role: "chairman" },
        loanId: loan.id,
        data: { decision: "approve", approvedPaise: 1_000_000, installments: 4 },
      }),
    );
    await db.transaction((tx) =>
      disburseLoan(tx, {
        actor: { id: cashier.id, role: "cashier" },
        loanId: loan.id,
        data: { method: "cash", disbursedOn: today },
      }),
    );
    const second = await db.transaction((tx) =>
      requestLoan(tx, {
        actor: { id: ben.id, role: "member" },
        data: { requestedPaise: 600_000, purpose: "School", installmentsRequested: 3 },
      }),
    );
    await db.transaction((tx) =>
      decideLoan(tx, {
        actor: { id: chairman.id, role: "chairman" },
        loanId: second.id,
        data: { decision: "approve", approvedPaise: 600_000, installments: 3 },
      }),
    );
    approvedUrl = `/loans/${second.id}`;
    return loan.id;
  });
  url = `/loans/${id}`;
});

test("the Chairman changes a date and skips an installment, with a reason", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto(url);
  await expect(page.getByTestId("installment")).toHaveCount(4);
  const second = page.getByTestId("installment").nth(1);
  await second.getByRole("button", { name: "Change date" }).click();
  const sheet = page.getByRole("dialog");
  const to = new Date(Date.now() + 75 * 86_400_000).toISOString().slice(0, 10);
  await sheet.getByLabel("New date").fill(to);
  await sheet.getByRole("button", { name: "Change date" }).click();
  await expect(sheet).toContainText("Write why.");
  await sheet.getByLabel("Why?").fill("Member asked");
  expect(await fitsWidth(page)).toBe(true);
  await sheet.getByRole("button", { name: "Change date" }).click();
  await expect(page.getByTestId("installment").nth(1)).toContainText("Moved from");
  const [y, m, d] = to.split("-");
  await expect(page.getByTestId("installment").nth(1)).toContainText(`${d}-${m}-${y}`);

  await page.getByTestId("installment").first().getByRole("button", { name: "Skip" }).click();
  await page.getByRole("dialog").getByLabel("Why?").fill("Hard month");
  await page.getByRole("dialog").getByRole("button", { name: "Skip it" }).click();
  await expect(page.getByTestId("installment").last()).toContainText("Moved from");
  await expect(page.getByTestId("installment")).toHaveCount(4);
});

test("the member sees the exact payoff, and the Cashier records it", async ({ page }) => {
  await signInAs(page, asha);
  await page.goto(url);
  await expect(page.getByTestId("payoff-card")).toContainText("Pay off in full: ₹10,000");
  await expect(page.getByRole("button", { name: "Record payoff" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Skip" })).toHaveCount(0);

  await signInAs(page, cashier);
  await page.goto(url);
  await expect(page.getByRole("button", { name: "Change date" })).toHaveCount(0);
  await page.getByRole("button", { name: "Record payoff" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByTestId("payoff-owed")).toContainText("₹10,000");
  expect(await fitsWidth(page)).toBe(true);
  await sheet.getByRole("button", { name: "Record payoff" }).click();
  await expect(page.getByTestId("payoff-card")).toContainText("A repayment is waiting");

  await signInAs(page, asha);
  await page.goto(url);
  await page.getByRole("button", { name: "Confirm", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Closed");
  await expect(page.getByTestId("outstanding")).toHaveText("₹0");
});

test("an approved loan can be changed by the Chairman and withdrawn by the borrower", async ({
  page,
}) => {
  await signInAs(page, chairman);
  await page.goto(approvedUrl);
  await page.getByRole("button", { name: "Change the approval" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Approved amount").fill("4000");
  await sheet.getByLabel("Number of installments").fill("4");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(sheet).toContainText("Write why.");
  await sheet.getByLabel("Why?").fill("Group agreed");
  expect(await fitsWidth(page)).toBe(true);
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByTestId("loan-amount")).toHaveText("₹4,000");
  await expect(page.getByTestId("schedule-later")).toContainText("About ₹1,000 a month");

  await signInAs(page, ben);
  await page.goto(approvedUrl);
  await expect(page.getByRole("button", { name: "Change the approval" })).toHaveCount(0);
  await page.getByRole("button", { name: "Withdraw approval" }).click();
  await page.getByRole("dialog").getByLabel("Why?").fill("Not needed");
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw approval" }).click();
  await expect(page.getByRole("main")).toContainText("Cancelled");
  await expect(page.getByRole("button", { name: "Withdraw approval" })).toHaveCount(0);
});
