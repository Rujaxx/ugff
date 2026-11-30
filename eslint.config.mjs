import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "no-restricted-syntax": [
        "error",
        // process.env is read in one place only: lib/config.ts (parsed with Zod).
        {
          selector: "MemberExpression[object.name='process'][property.name='env']",
          message: "Read configuration through lib/config.ts, not process.env.",
        },
        // Colours live in lib/brand.ts only; use tokens (bg-accent, text-ink, ...) elsewhere.
        {
          selector: "Literal[value=/^#[0-9a-f]{3,8}$/i]",
          message: "No hard-coded hex colours. Use a token from lib/brand.ts.",
        },
      ],
    },
  },
  {
    files: [
      "lib/config.ts",
      "next.config.ts",
      "vitest.config.mts",
      "playwright.config.ts",
      "drizzle.config.ts",
    ],
    rules: { "no-restricted-syntax": "off" },
  },
  {
    files: ["lib/brand.ts"],
    rules: { "no-restricted-syntax": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".next-*/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
