import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Release 3 (AT-26): the greeting word is gone from every screen and string. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx?|json)$/.test(name) ? [path] : [];
  });
}

describe("wording", () => {
  it("never says Namaste, in English or Hindi", () => {
    const hits = ["app", "components", "lib", "messages"]
      .flatMap(files)
      .filter((path) => /namaste|नमस्ते/i.test(readFileSync(path, "utf8")));
    expect(hits).toEqual([]);
  });
});
