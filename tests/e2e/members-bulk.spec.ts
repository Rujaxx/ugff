import { expect, test } from "@playwright/test";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  type Person,
} from "../helpers/e2e";

/** OWN-21 and OWN-22 on a phone: import a list with one repeated phone, then raise amounts. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
});

test("the Chairman imports 11 rows with one duplicate phone and copies all links", async ({
  page,
}) => {
  const lines = Array.from(
    { length: 11 },
    (_, i) => `Friend ${i + 1},97000000${String(i + 10)},,member,1000`,
  );
  // The last row repeats the first row's phone.
  lines[10] = "Friend 11,9700000010,,member,1000";

  await signInAs(page, chairman);
  await page.goto("/members");
  await page.getByRole("link", { name: "Import a list" }).click();
  await page.getByLabel("Member list").fill(lines.join("\n"));
  await page.getByRole("button", { name: "Review" }).click();

  await expect(page.getByTestId("import-row")).toHaveCount(11);
  await expect(page.getByTestId("import-row").last()).toContainText("Duplicate phone");
  await expect(page.getByRole("button", { name: "Add 10 members" })).toBeDisabled();
  expect(await fitsWidth(page)).toBe(true);

  await page.getByRole("checkbox", { name: "Skip invalid rows" }).check();
  await page.getByRole("button", { name: "Add 10 members" }).click();
  await expect(page.getByRole("heading", { name: "10 members added" })).toBeVisible();
  const links = (await page.getByTestId("all-links").inputValue()).split("\n");
  expect(links).toHaveLength(10);
  expect(links[0]).toMatch(/^Friend 1: http.+\/invite\/.+/);
  await expect(page.getByRole("button", { name: "Copy all links" })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});

test("the Chairman changes the amount for many members from this month", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto("/members/contributions");
  await page.getByLabel("New monthly amount (₹)").fill("1500");
  await page.getByRole("button", { name: "Select all" }).click();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Change" }).click();
  await expect(page.getByTestId("contribution-result")).toHaveText("Changed for 11 members.");
  await expect(page.getByRole("main")).toContainText("₹1,500");
  expect(await fitsWidth(page)).toBe(true);
});
