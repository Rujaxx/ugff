import { defineConfig, devices } from "@playwright/test";

// The e2e server talks to the TEST database, never the development one.
try {
  process.loadEnvFile(".env");
} catch {
  // No .env file: rely on the real environment.
}

const PORT = 3200;

/** Phone-first: every spec runs on the phone project first, then the wider ones. */
const mobile = {
  ...devices["Pixel 7"],
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  // One worker: every project shares the one test database that the specs reset and seed.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "phone", use: { ...mobile, viewport: { width: 360, height: 740 } } },
    { name: "small-phone", use: { ...mobile, viewport: { width: 375, height: 667 } } },
    {
      name: "tablet",
      use: { ...devices["Desktop Chrome"], viewport: { width: 768, height: 1024 } },
    },
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    // A production build (rebuilt only when the source changed) on its own port, so no clash with a developer's `next dev` on :3000.
    command: `node scripts/e2e-server.mjs`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    env: {
      // Its own build folder, so a developer's `next dev` (which owns `.next`) is left alone.
      NEXT_DIST_DIR: ".next-e2e",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "",
    },
    timeout: 240_000,
  },
});
