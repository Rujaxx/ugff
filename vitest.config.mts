import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    resolve: {
      alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
    },
    test: {
      environment: "node",
      // Integration tests share one database, so test files run one at a time.
      fileParallelism: false,
      include: ["tests/**/*.test.ts"],
      // Tests never touch the development or production database: the app's DATABASE_URL
      // is pointed at the test database (or left empty so DB tests skip).
      env: {
        ...env,
        DATABASE_URL: env.TEST_DATABASE_URL || "postgresql://unset:unset@localhost:1/unset",
        SESSION_SECRET: env.SESSION_SECRET || "test-session-secret-0123456789abcdef",
      },
    },
  };
});
