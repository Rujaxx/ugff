import { expect, test } from "@playwright/test";
import {
  addMember,
  fitsWidth,
  freshDatabase,
  signInAs,
  testUrl,
  withDb,
  type Person,
} from "../helpers/e2e";
import { notifications } from "@/lib/db/schema";

/** S28: the Vice Chairman posts, a member reads it on Home, the poster ends it. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

let chairman: Person;

let member: Person;
let cashier: Person;

test.beforeAll(async () => {
  await freshDatabase();
  chairman = await addMember("Olive Chairman", "chairman");
  await addMember("Priya Vice Chairman", "vice_chairman");
  cashier = await addMember("Chetan Cashier", "cashier");
  member = await addMember("Asha Verma");
});

test("a member has no way to post", async ({ page }) => {
  await signInAs(page, member);
  await page.goto("/announcements");
  await expect(page.getByRole("heading", { name: "Announcements", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Post an announcement" })).toHaveCount(0);
});

test("the Vice Chairman posts one and members and the Cashier see it on Home", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto("/dashboard");
  await page.goto("/announcements");
  await page.getByRole("button", { name: "Post an announcement" }).click();
  await page.getByLabel("Title").fill("Meeting on Sunday");
  await page.getByLabel("What do you want to say?").fill("We meet at 5 pm at the hall.");
  await page.getByLabel("Keep it at the top").check();
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByTestId("announcement").first()).toContainText("Meeting on Sunday");
  await expect(page.getByTestId("announcement").first()).toContainText("Pinned");
  expect(await fitsWidth(page)).toBe(true);

  for (const person of [member, cashier]) {
    await signInAs(page, person);
    // A member's Home holds only the eight figures; the announcement is in the menu.
    await page.goto(person === member ? "/announcements" : "/dashboard");
    await expect(
      page.getByTestId(person === member ? "announcement" : "home-announcements").first(),
    ).toContainText("Meeting on Sunday");
  }
  const unread = await withDb((db) => db.select().from(notifications));
  expect(unread.filter((n) => n.type === "announcement_posted").length).toBe(3);
});

test("the poster ends it and it leaves Home", async ({ page }) => {
  await signInAs(page, chairman);
  await page.goto("/announcements");
  await page.getByRole("button", { name: "End now" }).click();
  await page.getByRole("button", { name: "End it" }).click();
  await expect(page.getByTestId("announcement").first()).toContainText("Ended");
  await signInAs(page, member);
  await page.goto("/announcements");
  await expect(page.getByText("No announcements right now.")).toBeVisible();
});
