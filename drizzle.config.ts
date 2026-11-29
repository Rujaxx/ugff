import { defineConfig } from "drizzle-kit";

// drizzle-kit runs outside the app, so it reads its own environment variable.
export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema.ts",
  out: "./lib/db/migrations",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
