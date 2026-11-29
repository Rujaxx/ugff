import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components (stable in Next 16) is off on purpose: every UGFF screen is per-user and
  // dynamic, and the mode keeps hidden routes mounted, which we do not want in a private
  // finance app. Revisit when it becomes the default in the next major version.
  cacheComponents: false,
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

export default nextConfig;
