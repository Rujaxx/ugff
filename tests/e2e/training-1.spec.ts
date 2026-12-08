import { expect, test, type Page } from "@playwright/test";
import { addMember, freshDatabase, signInAs, testUrl, type Person } from "../helpers/e2e";

/**
 * Training handbook, part 1 (chapters 1 to 4): takes the screenshots in docs/training/images.
 * Not a test of behaviour. Run on purpose: TRAINING=1 npx playwright test training-1 --project=phone
 */

test.skip(!testUrl || !process.env.TRAINING, "run on purpose with TRAINING=1");
test.setTimeout(240_000);

const OUT = "docs/training/images";

/** A tall screenshot is taken by making the phone window tall, so the fixed bars sit at the edges. */
async function shot(page: Page, name: string, tall = false) {
  await page.waitForTimeout(500);
  const size = page.viewportSize()!;
  if (tall) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({
      width: size.width,
      height: Math.min(Math.max(height, size.height), 2400),
    });
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  if (tall) await page.setViewportSize(size);
}

test("part 1: sign-in, setup, dues, payments", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone size only");
  await freshDatabase();
  const chairman = await addMember("Olive Chairman", "chairman");
  const cashier = await addMember("Chetan Cashier", "cashier");
  const asha = await addMember("Asha Verma");
  await addMember("Ben Dsouza");
  await addMember("Cara Iyer");
  const as = (p: Person) => signInAs(page, p);

  // Chapter 1: signing in
  await page.context().clearCookies();
  await page.goto("/login");
  await shot(page, "c01-01-login");
  await page.getByLabel("Phone number").fill("9000000000");
  await page.getByLabel("Password", { exact: true }).fill("wrong password");
  await page.getByRole("button", { name: "Log in" }).click();
  await shot(page, "c01-02-login-wrong");
  await as(asha);
  await page.goto("/profile");
  await shot(page, "c01-03-profile", true);

  // Chapter 2: group setup (Chairman)
  await as(chairman);
  await page.goto("/dashboard");
  await shot(page, "c02-01-chairman-home", true);
  await page.goto("/settings");
  await shot(page, "c02-02-settings", true);
  const section = page.getByRole("region", { name: "Opening balance" });
  await section.getByLabel("Cash in hand (₹)").fill("25000");
  await section.getByLabel("Bank balance (₹)").fill("75000");
  await section.scrollIntoViewIfNeeded();
  await shot(page, "c02-03-opening-balance");
  await section.getByRole("button", { name: "Set opening balance" }).click();
  await shot(page, "c02-04-opening-balance-confirm");
  await page.getByRole("dialog").getByRole("button", { name: "Yes, set it" }).click();
  await expect(page.getByTestId("opening-cash")).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await shot(page, "c02-05-opening-balance-set");
  await page.goto("/members");
  await shot(page, "c02-06-members");
  await page.getByRole("link", { name: "Add member" }).click();
  await page.getByLabel("Full name").fill("Dev Kumar");
  await page.getByLabel("Mobile number").fill("9811122233");
  await page.getByLabel("Monthly contribution (optional)").fill("500");
  await shot(page, "c02-07-add-member");
  await page.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByRole("heading", { name: "Member added" })).toBeVisible();
  await shot(page, "c02-08-invite-link");
  await page.goto("/members");
  await page
    .getByRole("link", { name: /Asha Verma/ })
    .first()
    .click();
  await shot(page, "c02-09-member-detail", true);
  await page.goto("/members/contributions");
  await shot(page, "c02-10-contributions", true);

  // Chapter 3: dues
  await as(asha);
  await page.goto("/dues");
  await shot(page, "c03-01-member-dues", true);
  await as(cashier);
  await page.goto("/dues");
  await shot(page, "c03-02-cashier-dues", true);

  // Chapter 4: payments
  await page.goto("/payments/new");
  await page.getByRole("radio", { name: "Asha Verma" }).click();
  await shot(page, "c04-01-record-payment", true);
  await page.getByRole("button", { name: "Review" }).click();
  await shot(page, "c04-02-record-review");
  await page.getByRole("dialog").getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByTestId("recorded-banner")).toBeVisible();
  await shot(page, "c04-03-recorded", true);
  await page.goto("/payments/collect");
  await page.getByRole("checkbox", { name: "Ben Dsouza" }).check();
  await page.getByRole("checkbox", { name: "Cara Iyer" }).check();
  await shot(page, "c04-04-collect-sheet", true);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await shot(page, "c04-05-collect-review", true);
  await page.getByRole("button", { name: "Submit 2 payments" }).click();
  await shot(page, "c04-06-collect-submit");
  await page.getByRole("dialog").getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByTestId("collect-summary")).toBeVisible();
  await shot(page, "c04-07-collect-done", true);

  await as(asha);
  await page.goto("/payments");
  await shot(page, "c04-08-member-payments", true);
  await page.getByTestId("payment-row").first().click();
  await shot(page, "c04-09-member-payment-detail", true);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await shot(page, "c04-10-member-confirm");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Confirmed by the member")).toBeVisible();
  await shot(page, "c04-11-confirmed", true);

  await as(chairman);
  await page.goto("/approvals");
  await shot(page, "c04-12-approvals", true);
  await page.getByRole("checkbox", { name: /Select .* from Ben Dsouza/ }).check();
  await page.getByRole("button", { name: /^Verify 1/ }).click();
  await shot(page, "c04-13-verify");
  await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByTestId("approval-report")).toBeVisible();
  await shot(page, "c04-14-verified");
  await page.goto("/payments");
  await page.getByTestId("payment-row").filter({ hasText: "Asha Verma" }).first().click();
  await shot(page, "c04-15-payment-receipt", true);
  await page.getByTestId("payment-edit").click();
  await shot(page, "c04-16-edit-payment");
});
