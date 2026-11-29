import { describe, expect, it } from "vitest";
import { brand, cssVariables } from "@/lib/brand";

describe("cssVariables", () => {
  it("emits a :root block with kebab-case variable names", () => {
    const css = cssVariables();
    expect(css.startsWith(":root{")).toBe(true);
    expect(css).toContain(`--ink-muted:${brand.colors.inkMuted};`);
    expect(css).toContain(`--accent-soft:${brand.colors.accentSoft};`);
    expect(css).toContain(`--surface-2:${brand.colors.surface2};`);
    expect(css).toContain(`--on-accent:${brand.colors.onAccent};`);
  });

  it("changes when a colour changes", () => {
    const css = cssVariables({ ...brand.colors, accent: brand.colors.ink });
    expect(css).toContain(`--accent:${brand.colors.ink};`);
  });

  it("has a variable for every brand colour", () => {
    const css = cssVariables();
    expect((css.match(/--/g) ?? []).length).toBe(Object.keys(brand.colors).length);
  });
});
