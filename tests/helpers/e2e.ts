import { randomInt } from "node:crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { like } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { loadConfig } from "@/lib/config";
import { createDb, type Db } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { members, notifications } from "@/lib/db/schema";
import { ensureReminders } from "@/lib/services/reminders";
import { resetDatabase } from "./db";

/** Shared set-up for browser specs: a fresh database, people, and signing in without the form. */

export const testUrl = loadConfig().TEST_DATABASE_URL;
export const BASE_URL = "http://localhost:3200";

export async function freshDatabase(): Promise<void> {
  await resetDatabase(testUrl!);
  await withDb(async (db) => {
    await migrate(db, { migrationsFolder: "lib/db/migrations" });
    await seedContributionRules(db);
  });
}

/** Open the test database for one piece of work and close it again. */
export async function withDb<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const handle = createDb(testUrl!);
  try {
    return await work(handle.db);
  } finally {
    await handle.pool.end();
  }
}

export interface Person {
  id: string;
  name: string;
  /** The ten digits typed on the login screen. */
  phone: string;
}

export async function addMember(name: string, role = "member"): Promise<Person> {
  const phone = `9${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  return withDb(async (db) => {
    const [row] = await db
      .insert(members)
      .values({ name, phone: `+91${phone}`, role, status: "active", language: "en" })
      .returning({ id: members.id });
    return { id: row!.id, name, phone };
  });
}

/** Put a fresh session cookie in the browser: the same as having logged in as this person. */
export async function signInAs(page: Page, person: Person): Promise<void> {
  const { token } = await withDb((db) => createSession(db, person.id));
  await page.context().clearCookies();
  await page.context().addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL }]);
}

/**
 * Dues reminders depend on today's date. Create whatever is due now and mark it read, so a test
 * about other notifications counts the same on every day of the month.
 */
export async function settleReminders(): Promise<void> {
  await withDb(async (db) => {
    await ensureReminders(db);
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(like(notifications.type, "dues_%"));
  });
}

/** Nothing on the page may need sideways scrolling. */
export async function fitsWidth(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}
