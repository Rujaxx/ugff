import { z } from "zod";
import { phoneSchema } from "@/lib/validation/phone";

/**
 * The only place that reads process.env (enforced by an ESLint rule).
 * Parsing is lazy, so `next build` does not need production secrets.
 */

const emptyToUndefined = (value: unknown) => (value === "" ? undefined : value);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(emptyToUndefined, schema.optional());

const postgresUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\//, "must be a postgres:// or postgresql:// URL");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: postgresUrl,
  TEST_DATABASE_URL: optional(postgresUrl),
  SESSION_SECRET: z.string().min(32, "must be at least 32 characters"),
  CRON_SECRET: optional(z.string().min(16, "must be at least 16 characters")),
  // The public address (https://your-app.vercel.app), used in invite and reset links.
  APP_URL: optional(z.string().url("must be a full URL such as https://your-app.vercel.app")),
  // Same rules as everywhere else a phone number is accepted; the value is normalised.
  CHAIRMAN_PHONE: optional(phoneSchema),
  CHAIRMAN_PASSWORD: optional(z.string().min(10, "must be at least 10 characters")),
  VAPID_PUBLIC_KEY: optional(z.string().min(1)),
  VAPID_PRIVATE_KEY: optional(z.string().min(1)),
  VAPID_SUBJECT: optional(z.string().min(1)),
});

export type Config = z.infer<typeof envSchema>;

/** Parse an env object. Error messages name the variables, never their values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  return result.data;
}

let cached: Config | undefined;

/** Memoised config for application code. */
export function getConfig(): Config {
  cached ??= loadConfig();
  return cached;
}
