import { randomInt } from "node:crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "@/lib/auth/password";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { issueInvite } from "@/lib/services/invites";
import { resetDatabase } from "../helpers/db";

/** The login and invite screens, on a phone first. */

const testUrl = loadConfig().TEST_DATABASE_URL;
test.skip(!testUrl, "needs TEST_DATABASE_URL");

const PASSWORD = "correct horse battery";
let ownerId: string;

test.beforeAll(async () => {
  await resetDatabase(testUrl!);
  const handle = createDb(testUrl!);
  try {
    await migrate(handle.db, { migrationsFolder: "lib/db/migrations" });
    [{ id: ownerId }] = await handle.db
      .insert(members)
      .values({
        name: "Chairman",
        phone: "+919800000099",
        role: "chairman",
        status: "active",
        language: "en",
      })
      .returning({ id: members.id });
  } finally {
    await handle.pool.end();
  }
});

/** A fresh member each time, so projects and retries never share a lockout counter. */
async function seedMember(status: "active" | "invited") {
  const digits = String(randomInt(0, 1_000_000_000)).padStart(9, "0");
  const national = `9${digits}`;
  const handle = createDb(testUrl!);
  try {
    const [row] = await handle.db
      .insert(members)
      .values({
        name: "Asha Verma",
        phone: `+91${national}`,
        role: "member",
        status,
        language: "en",
        passwordHash: status === "active" ? await hashPassword(PASSWORD) : null,
      })
      .returning({ id: members.id });
    let token: string | null = null;
    if (status === "invited") {
      token = await handle.db.transaction(
        async (tx) => (await issueInvite(tx, { memberId: row.id, actorId: ownerId })).token,
      );
    }
    return { national, token, id: row.id };
  } finally {
    await handle.pool.end();
  }
}

async function fillLogin(page: Page, phone: string, password: string) {
  await page.getByLabel("Phone number").fill(phone);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

test("login works and lands on the home screen", async ({ page }) => {
  const { national } = await seedMember("active");
  await page.goto("/login");
  await expect(page.getByRole("img", { name: "UGFF logo" })).toBeVisible();
  await expect(page.getByText("Unity Group for Financial Freedom")).toBeVisible();
  await fillLogin(page, national, PASSWORD);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Welcome, Asha Verma" })).toBeVisible();
});

test("a forgotten password: the Chairman's link sets a new one and the old one stops", async ({
  page,
}) => {
  const { national, id } = await seedMember("active");
  const handle = createDb(testUrl!);
  const ownerToken = (await createSession(handle.db, ownerId)).token;
  await handle.pool.end();
  await page
    .context()
    .addCookies([{ name: SESSION_COOKIE, value: ownerToken, url: "http://localhost:3200" }]);

  await page.goto(`/members/${id}`);
  await page.getByLabel("Member actions").click();
  await page.getByRole("button", { name: "Reset password" }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  const link = await page.getByLabel("Password reset link").inputValue();

  // The member opens the link on their own phone.
  await page.context().clearCookies();
  await page.goto(new URL(link).pathname);
  await expect(page.getByRole("heading", { name: "Hello, Asha Verma" })).toBeVisible();
  const next = "a brand new password";
  await page.getByLabel("Password", { exact: true }).fill(next);
  await page.getByLabel("Confirm password").fill(next);
  await page.getByRole("button", { name: "Set password and continue" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.context().clearCookies();
  await page.goto("/login");
  await fillLogin(page, national, PASSWORD);
  await expect(page.getByText("Phone number or password is incorrect.")).toBeVisible();
  await fillLogin(page, national, next);
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("the login page fits the screen and keeps the +91 chip", async ({ page }, info) => {
  await page.goto("/login?expired=1");
  await expect(page.getByText("Please log in again.")).toBeVisible();
  await expect(page.getByText("+91", { exact: true })).toBeVisible();
  await expect(page.getByText("Forgot password? Ask your Chairman for a new link.")).toBeVisible();
  expect(await page.getByRole("link", { name: /forgot/i }).count()).toBe(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `test-results/login-${info.project.name}.png` });
});

test("a wrong password shows one message under the password and keeps the phone", async ({
  page,
}) => {
  const { national } = await seedMember("active");
  await page.goto("/login");
  await fillLogin(page, national, "not the password");
  await expect(page.getByText("Phone number or password is incorrect.")).toBeVisible();
  await expect(page.getByLabel("Phone number")).toHaveValue(national);
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await expect(page).toHaveURL(/\/login/);
});

test("an unknown phone gets the same message as a wrong password", async ({ page }) => {
  await page.goto("/login");
  await fillLogin(page, "9000000001", "whatever it is");
  await expect(page.getByText("Phone number or password is incorrect.")).toBeVisible();
});

test("a bad phone number is caught before anything is sent", async ({ page }) => {
  await page.goto("/login");
  await fillLogin(page, "12345", "x");
  await expect(page.getByText(/Enter a 10-digit mobile number/)).toBeVisible();
});

test("five wrong passwords lock the form with a countdown", async ({ page }, info) => {
  const { national } = await seedMember("active");
  await page.goto("/login");
  for (let i = 0; i < 5; i++) {
    await fillLogin(page, national, `wrong password ${i}`);
    if (i < 4) {
      await expect(page.getByText("Phone number or password is incorrect.")).toBeVisible();
    }
  }
  await expect(page.getByText(/Too many attempts\. Try again in 1[45]:\d\d\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in" })).toBeDisabled();
  await expect(page.getByLabel("Phone number")).toBeDisabled();
  await expect(page.getByLabel("Phone number")).toHaveValue(national);
  await page.screenshot({ path: `test-results/login-locked-${info.project.name}.png` });

  // Even the right password does not get in while locked (checked through the API).
  const response = await page.request.post("/api/auth/login", {
    data: { phone: national, password: PASSWORD },
    headers: { origin: "http://localhost:3200" },
  });
  expect(response.status()).toBe(403);
});

test("the password can be shown and hidden", async ({ page }) => {
  await page.goto("/login");
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("Enter submits the login form", async ({ page }) => {
  const { national } = await seedMember("active");
  await page.goto("/login");
  await page.getByLabel("Phone number").fill(national);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("a signed-in member who opens /login goes straight to home", async ({ page }) => {
  const { national } = await seedMember("active");
  await page.goto("/login");
  await fillLogin(page, national, PASSWORD);
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/login");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("the login screen switches to Hindi", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: /हिन्दी/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await expect(page.getByLabel("फ़ोन नंबर")).toBeVisible();
  await page.getByRole("button", { name: /English/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("an invite link sets a password, signs in, and works only once", async ({ page }, info) => {
  const { token } = await seedMember("invited");
  await page.goto(`/invite/${token}`);
  await expect(page.getByRole("heading", { name: "Welcome, Asha Verma" })).toBeVisible();
  await page.screenshot({ path: `test-results/invite-${info.project.name}.png` });

  const submit = page.getByRole("button", { name: "Set password and continue" });
  await expect(submit).toBeDisabled();
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByLabel("Confirm password").fill("short");
  await expect(submit).toBeDisabled();

  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill("something else entirely");
  await expect(page.getByText("The two passwords do not match.")).toBeVisible();
  await expect(submit).toBeDisabled();

  await page.getByLabel("Confirm password").fill(PASSWORD);
  await submit.click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Welcome, Asha Verma" })).toBeVisible();

  // The same link, in a fresh browser session, no longer works.
  await page.context().clearCookies();
  await page.goto(`/invite/${token}`);
  await expect(
    page.getByText("This link has expired or was already used. Ask your Chairman for a new one."),
  ).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
});

test("an unknown invite link shows the not-working message and no form", async ({ page }) => {
  await page.goto("/invite/not-a-real-token");
  await expect(
    page.getByText("This link has expired or was already used. Ask your Chairman for a new one."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Set password and continue" })).toHaveCount(0);
});

test("choosing Hindi on the invite page is used for the new account", async ({ page }) => {
  const { token } = await seedMember("invited");
  await page.goto(`/invite/${token}`);
  await page.getByRole("button", { name: /हिन्दी/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await page.getByLabel("पासवर्ड", { exact: true }).fill(PASSWORD);
  await page.getByLabel("पासवर्ड दोबारा डालें").fill(PASSWORD);
  await page.getByRole("button", { name: "पासवर्ड बनाएँ और आगे बढ़ें" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
});
