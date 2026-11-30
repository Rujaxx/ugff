import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ERROR_STATUS } from "@/lib/http/errors";
import { LOCALES, MODULES } from "@/lib/i18n";

const ROOT = path.resolve("messages");

type Tree = { [key: string]: string | Tree };

function load(locale: string, name: string): Tree {
  return JSON.parse(readFileSync(path.join(ROOT, locale, `${name}.json`), "utf8")) as Tree;
}

/** Every leaf as "a.b.c" -> message text. */
function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(full, value);
    else for (const [k, v] of flatten(value, full)) out.set(k, v);
  }
  return out;
}

/**
 * The `{name}` arguments of an ICU message, including those inside plural branches, as a sorted
 * unique list. Plural branch bodies use `#`, which needs no check.
 */
export function placeholders(message: string): string[] {
  const names = new Set<string>();
  // A "{" right after a plural keyword (one, other, =0 ...) opens a branch, not an argument.
  const argument =
    /(?<!(?:\b(?:zero|one|two|few|many|other)|=\d+)\s*)\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:,|\})/g;
  for (const match of message.matchAll(argument)) {
    names.add(match[1]);
  }
  return [...names].sort();
}

describe("message files", () => {
  it("has the same module files in every language, and no unregistered file", () => {
    for (const locale of LOCALES) {
      const files = readdirSync(path.join(ROOT, locale))
        .filter((file) => file.endsWith(".json"))
        .map((file) => file.replace(/\.json$/, ""))
        .sort();
      expect(files, locale).toEqual([...MODULES].sort());
    }
  });

  for (const name of MODULES) {
    describe(name, () => {
      const [base, ...others] = LOCALES;
      const reference = flatten(load(base, name));

      it("has at least one message", () => {
        expect(reference.size).toBeGreaterThan(0);
      });

      for (const locale of others) {
        const other = flatten(load(locale, name));

        it(`${locale} has exactly the ${base} keys`, () => {
          const missing = [...reference.keys()].filter((key) => !other.has(key));
          const extra = [...other.keys()].filter((key) => !reference.has(key));
          expect({ missing, extra }).toEqual({ missing: [], extra: [] });
        });

        it(`${locale} uses the same placeholders as ${base}`, () => {
          const mismatched = [...reference]
            .filter(([key]) => other.has(key))
            .filter(
              ([key, text]) =>
                placeholders(text).join() !== placeholders(other.get(key) as string).join(),
            )
            .map(([key]) => key);
          expect(mismatched).toEqual([]);
        });

        it(`${locale} has no empty messages`, () => {
          const empty = [...other].filter(([, text]) => !text.trim()).map(([key]) => key);
          expect(empty).toEqual([]);
        });
      }
    });
  }

  it("has a message for every API error code, in every language", () => {
    for (const locale of LOCALES) {
      const keys = new Set(flatten(load(locale, "errors")).keys());
      const missing = Object.keys(ERROR_STATUS).filter((code) => !keys.has(code));
      expect({ locale, missing }).toEqual({ locale, missing: [] });
    }
  });
});

describe("the parity checker itself", () => {
  it("reads plain and plural placeholders", () => {
    expect(placeholders("Hello {name}")).toEqual(["name"]);
    expect(placeholders("{count, plural, one {# item} other {# items}}")).toEqual(["count"]);
    expect(placeholders("{a} and {b}, {a}")).toEqual(["a", "b"]);
    expect(placeholders("No arguments")).toEqual([]);
  });

  it("notices a dropped or renamed placeholder", () => {
    expect(placeholders("Welcome, {name}")).not.toEqual(placeholders("स्वागत है"));
    expect(placeholders("Welcome, {name}")).not.toEqual(placeholders("स्वागत है, {naam}"));
  });
});
