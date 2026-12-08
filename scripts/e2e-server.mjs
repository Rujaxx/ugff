/* eslint-disable no-restricted-syntax -- a build helper outside the app: it passes the environment on to child processes */
// Start the e2e web server, building first only when the source is newer than the last build.
// `node scripts/e2e-server.mjs --check` prints "fresh" or "stale" and exits (no build, no server).
import { spawnSync, spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const dist = ".next-e2e";
const port = process.env.E2E_PORT ?? "3200";
// Everything a build reads. A new file or a changed one makes the build stale.
const inputs = [
  "app",
  "components",
  "lib",
  "messages",
  "public",
  "next.config.ts",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "postcss.config.mjs",
  "middleware.ts",
  "proxy.ts",
];

function newest(entry) {
  if (!existsSync(entry)) return 0;
  const stat = statSync(entry);
  if (!stat.isDirectory()) return stat.mtimeMs;
  return readdirSync(entry).reduce((latest, name) => {
    if (name === "node_modules" || name.startsWith(".")) return latest;
    return Math.max(latest, newest(path.join(entry, name)));
  }, stat.mtimeMs);
}

const marker = path.join(dist, "BUILD_ID");
const built = existsSync(marker) ? statSync(marker).mtimeMs : 0;
const stale = built === 0 || inputs.some((entry) => newest(entry) > built);

if (process.argv.includes("--check")) {
  console.log(stale ? "stale" : "fresh");
  process.exit(0);
}

if (stale) {
  const build = spawnSync("npm", ["run", "build"], {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, NEXT_DIST_DIR: dist },
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
} else {
  console.log("e2e build is up to date: skipping the build");
}
const server = spawn("npm", ["run", "start", "--", "-p", port], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, NEXT_DIST_DIR: dist },
});
server.on("exit", (code) => process.exit(code ?? 0));
