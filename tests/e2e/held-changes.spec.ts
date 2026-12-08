import { expect, test } from "@playwright/test";
import { announcements } from "@/lib/db/schema";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";

/** AT-27: a Vice Chairman's change waits; the Chairman approves it on a phone. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;
let vice: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  vice = await addMember("Priya Vice", "vice_chairman");
  await addMember("Chetan Cashier", "cashier");
});

test("a Vice Chairman's announcement waits, then takes effect when the Chairman approves", async ({
  page,
}) => {
  await signInAs(page, vice);
  await page.goto("/announcements");
  await page.getByRole("button", { name: "Post an announcement" }).click();
  await page.getByLabel("Title").fill("Hall booked");
  await page.getByLabel("What do you want to say?").fill("Sunday at 5 pm.");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByTestId("held-notice")).toContainText("Sent to the Chairman for approval");
  expect(await withDb((db) => db.select().from(announcements))).toHaveLength(0);

  await page.goto("/changes");
  await expect(page.getByTestId("held-change")).toContainText("Post an announcement");
  await expect(page.getByTestId("held-change")).toContainText("Waiting");
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, chairman);
  await page.goto("/dashboard");
  await expect(page.getByTestId("home-changes")).toContainText("1");
  await page.goto("/changes");
  await expect(page.getByTestId("held-change")).toContainText("Hall booked");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).last().click();
  await expect(page.getByTestId("held-change").first()).toContainText("Approved");
  expect(await withDb((db) => db.select().from(announcements))).toHaveLength(1);

  await page.goto("/announcements");
  await expect(page.getByTestId("announcement").first()).toContainText("Hall booked");
});

test("the Chairman can turn a held change down", async ({ page }) => {
  await signInAs(page, vice);
  await page.goto("/announcements");
  await page.getByRole("button", { name: "Post an announcement" }).click();
  await page.getByLabel("Title").fill("Not needed");
  await page.getByLabel("What do you want to say?").fill("Skip.");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByTestId("held-notice")).toBeVisible();

  await signInAs(page, chairman);
  await page.goto("/changes");
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await page.getByRole("button", { name: "Reject", exact: true }).last().click();
  await expect(page.getByTestId("held-change").first()).toContainText("Rejected");
  const rows = await withDb((db) => db.select().from(announcements));
  expect(rows.map((r) => r.title)).not.toContain("Not needed");
});
