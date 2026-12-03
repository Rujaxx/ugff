import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./lib/i18n/request.ts");

const nextConfig: NextConfig = {
  // A second build folder lets a check run beside a developer's `next dev` (which owns `.next`).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Cache Components (stable in Next 16) is off on purpose: every UGFF screen is per-user and
  // dynamic, and the mode keeps hidden routes mounted, which we do not want in a private
  // finance app. Revisit when it becomes the default in the next major version.
  cacheComponents: false,
  // Lets a phone on the home Wi-Fi use `next dev` by IP. Without this, dev blocks the page's
  // scripts, so buttons do nothing. Dev only; it has no effect on a production build.
  allowedDevOrigins: ["192.168.29.*"],
  turbopack: {
    // Pin the project root (a stray lockfile in a parent folder confuses detection).
    root: path.resolve("."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
