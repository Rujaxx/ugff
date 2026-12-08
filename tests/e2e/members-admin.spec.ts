import { randomInt } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { memberRoles, members } from "@/lib/db/schema";
import { resetDatabase } from "../helpers/db";

/** Adding and managing members (S20 actions, S21 new member), as the Chairman. */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const tokens = {} as Record<string, string>;
const ids = {} as Record<string, string>;
const PASSWORD = "correct horse battery";

/** A phone nobody else in this run has: 9 plus nine random digits (national form). */
const randomPhone = () => `9${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    const add = async (key: string, name: string, role: string, phone: string) => {
      const [row] = await handle.db
        .insert(members)
        .values({ name, phone, role, status: "active", passwordHash: "x" })
        .returning({ id: members.id });
      ids[key] = row.id;
      tokens[key] = (await createSession(handle.db, row.id)).token;
    };
    await add("chairman", "Olive Chairman", "chairman", "+919800000401");
    await add("vice_chairman", "Priya Vice Chairman", "vice_chairman", "+919800000402");
    await add("cashier", "Chitra Cashier", "cashier", "+919800000403");
  } finally {
    await handle.pool.end();
  }
});

/** A fresh active member to act on, with a live session of their own. */
async function seedMember(name: string, extra: { role?: string } = {}) {
  const handle = createDb(testUrl!);
  try {
    const [row] = await handle.db
      .insert(members)
      .values({
        name,
        phone: `+91${randomPhone()}`,
        role: extra.role ?? "member",
        status: "active",
        passwordHash: "x",
      })
      .returning({ id: members.id });
    const { token } = await createSession(handle.db, row.id);
    return { id: row.id, token };
  } finally {
    await handle.pool.end();
  }
}

async function signInAs(page: Page, who: string) {
  await page
    .context()
    .addCookies([{ name: SESSION_COOKIE, value: tokens[who], url: "http://localhost:3200" }]);
}

async function openMenu(page: Page, item: string) {
  await page.getByLabel("Member actions").click();
  await page.getByRole("button", { name: item }).click();
}

test("the Chairman adds a member, copies the link, and the member joins with it", async ({
  page,
  browser,
}, info) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await signInAs(page, "chairman");
  await page.goto("/members");
  await page.getByRole("link", { name: "Add member" }).click();
  await expect(page).toHaveURL(/\/members\/new$/);

  const phone = randomPhone();
  await page.getByLabel("Full name").fill("Nisha Rao");
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByLabel("Role", { exact: true }).selectOption("cashier");
  await page.getByLabel("Monthly contribution (optional)").fill("500");
  await page.getByRole("button", { name: "Add member" }).click();

  await expect(page.getByRole("heading", { name: "Member added" })).toBeVisible();
  const link = await page.getByLabel("Invite link").inputValue();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{20,}$/);
  await expect(page.getByText(/Works once\. Expires on \d{2}-\d{2}-\d{4}\./)).toBeVisible();
  await page.screenshot({ path: `test-results/member-added-${info.project.name}.png` });

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();

  // A different person, a different browser: the link sets their password and signs them in.
  const other = await browser.newContext();
  const joined = await other.newPage();
  await joined.goto(link);
  await expect(joined.getByRole("heading", { name: "Welcome, Nisha Rao" })).toBeVisible();
  await joined.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await joined.getByLabel("Confirm password").fill(PASSWORD);
  await joined.getByRole("button", { name: "Set password and continue" }).click();
  await expect(joined).toHaveURL(/\/dashboard$/);
  await other.close();

  // The Chairman now sees her as an active Cashier.
  await page.getByRole("link", { name: "Open member" }).click();
  await expect(page.getByRole("heading", { name: "Nisha Rao" })).toBeVisible();
  await expect(page.getByText("Cashier", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
});

test("a phone number that is taken shows an error under the field and adds nobody", async ({
  page,
}) => {
  await signInAs(page, "chairman");
  await page.goto("/members/new");
  await page.getByLabel("Full name").fill("Copycat");
  await page.getByLabel("Mobile number").fill("9800000401"); // the Chairman's number
  await page.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByText("Another member already has this number.")).toBeVisible();
  await expect(page.getByLabel("Mobile number")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Member added" })).toHaveCount(0);
});

test("the form checks name, phone and amount before sending", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/members/new");
  await page.getByLabel("Monthly contribution (optional)").fill("abc");
  await page.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByText("Enter the member's name.")).toBeVisible();
  await expect(page.getByText("Enter a 10-digit Indian mobile number.")).toBeVisible();
  await expect(page.getByText("Enter an amount in rupees, like 500.")).toBeVisible();
  await expect(page.getByLabel("Full name")).toBeFocused();
});

test("the new-member page does not scroll sideways", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto("/members/new");
  await page.getByLabel("Monthly contribution (optional)").fill("500");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a Cashier cannot add members; a Vice Chairman can, for the Chairman to approve", async ({
  page,
}) => {
  await signInAs(page, "cashier");
  await page.goto("/members/new");
  await expect(page).toHaveURL(/\/forbidden$/);
  await signInAs(page, "vice_chairman");
  await page.goto("/members");
  await expect(page.getByRole("link", { name: "Add member" })).toBeVisible();
});

test("the Chairman edits a member's name and email", async ({ page }) => {
  const { id } = await seedMember("Before Edit");
  await signInAs(page, "chairman");
  await page.goto(`/members/${id}`);
  await openMenu(page, "Edit details");
  await page.getByLabel("Full name").fill("After Edit");
  await page.getByLabel("Email (optional)").fill("after@example.com");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "After Edit" })).toBeVisible();
  await expect(page.getByRole("link", { name: "after@example.com" })).toBeVisible();
});

test("editing to a phone another member has is refused", async ({ page }) => {
  const { id } = await seedMember("Phone Clash");
  await signInAs(page, "chairman");
  await page.goto(`/members/${id}`);
  await openMenu(page, "Edit details");
  await page.getByLabel("Mobile number").fill("9800000402"); // the Vice Chairman's number
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Another member already has this number.")).toBeVisible();
});

test("the Chairman changes a member's role", async ({ page }) => {
  const { id } = await seedMember("Future Cashier");
  await signInAs(page, "chairman");
  await page.goto(`/members/${id}`);
  await openMenu(page, "Change role");
  await page.getByLabel("Cashier", { exact: true }).check();
  await page.getByLabel("Vice Chairman", { exact: true }).check();
  await page.getByRole("button", { name: "Save" }).click();
  // One person, both roles, shown together.
  await expect(page.getByText("Cashier", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Vice Chairman", { exact: true }).first()).toBeVisible();
});

test("the last active Cashier cannot be moved to another role", async ({ page }) => {
  // Chitra is the only active Cashier in this database until the role test above adds another,
  // so make the check deterministic: demote everyone else who holds the role first.
  const handle = createDb(testUrl!);
  try {
    await handle.db
      .update(members)
      .set({ role: "member" })
      .where(and(eq(members.role, "cashier"), ne(members.id, ids.cashier)));
    await handle.db.delete(memberRoles).where(eq(memberRoles.role, "cashier"));
  } finally {
    await handle.pool.end();
  }
  await signInAs(page, "chairman");
  await page.goto(`/members/${ids.cashier}`);
  await openMenu(page, "Change role");
  await page.getByLabel("Cashier", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByText("The group needs an active Cashier. Make someone else one first."),
  ).toBeVisible();
});

test("deactivating asks first, ends their session and marks them inactive", async ({
  page,
  browser,
}) => {
  const { id, token } = await seedMember("Leaving Member");
  const theirs = await browser.newContext();
  await theirs.addCookies([{ name: SESSION_COOKIE, value: token, url: "http://localhost:3200" }]);
  const theirPage = await theirs.newPage();
  await theirPage.goto("/dashboard");
  await expect(theirPage).toHaveURL(/\/dashboard$/);

  await signInAs(page, "chairman");
  await page.goto(`/members/${id}`);
  await openMenu(page, "Deactivate");
  await expect(page.getByRole("heading", { name: "Deactivate Leaving Member?" })).toBeVisible();
  await page.getByRole("button", { name: "Deactivate", exact: true }).last().click();
  await expect(page.getByText("Inactive", { exact: true })).toBeVisible();

  await theirPage.goto("/dashboard");
  await expect(theirPage).toHaveURL(/\/login/);
  await theirs.close();

  // And they can be brought back.
  await openMenu(page, "Reactivate");
  await page.getByRole("button", { name: "Reactivate", exact: true }).last().click();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
});

test("the Chairman's own page has no deactivate or role change", async ({ page }) => {
  await signInAs(page, "chairman");
  await page.goto(`/members/${ids.chairman}`);
  await page.getByLabel("Member actions").click();
  await expect(page.getByRole("button", { name: "Edit details" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Deactivate" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change role" })).toHaveCount(0);
});

test("a member with no amount is flagged, and setting one clears the flag", async ({ page }) => {
  const { id } = await seedMember("No Amount Yet");
  await signInAs(page, "chairman");

  await page.goto("/members");
  await expect(
    page.locator("main").getByText("No amount set").filter({ visible: true }).first(),
  ).toBeVisible();

  await page.goto(`/members/${id}`);
  await expect(page.getByText("No monthly amount is set for this member")).toBeVisible();
  await openMenu(page, "Add contribution amount");
  await page.getByLabel("Amount per month").fill("abc");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter an amount in rupees, like 500.")).toBeVisible();

  await page.getByLabel("Amount per month").fill("750");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("No monthly amount is set for this member")).toHaveCount(0);

  await page
    .getByRole("navigation", { name: "Member sections" })
    .getByRole("link", { name: "Profile" })
    .click();
  await expect(page.getByText(/₹750 from/)).toBeVisible();
});
