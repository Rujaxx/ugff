import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/messages/en/audit.json";
import hi from "@/messages/hi/audit.json";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".ts")) out.push(full);
  }
  return out;
}

const emitted = new Set(
  walk("lib").flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/action:\s*"([a-z_]+\.[a-z_.]+)"/g)].map((m) => m[1]!),
  ),
);

function actionsOf(messages: unknown): Record<string, string> {
  const found = (o: unknown): Record<string, string> | undefined => {
    if (!o || typeof o !== "object") return undefined;
    if ("payment_reverse" in o) return o as Record<string, string>;
    for (const v of Object.values(o)) {
      const r = found(v);
      if (r) return r;
    }
    return undefined;
  };
  return found(messages) ?? {};
}

describe("audit log wording", () => {
  it("has a plain sentence, in both languages, for every action the code writes", () => {
    expect(emitted.size).toBeGreaterThan(40);
    for (const [name, messages] of [
      ["en", en],
      ["hi", hi],
    ] as const) {
      const texts = actionsOf(messages);
      const missing = [...emitted].filter((a) => !texts[a.replaceAll(".", "_")]);
      expect(missing, `missing in ${name}`).toEqual([]);
    }
  });
});
