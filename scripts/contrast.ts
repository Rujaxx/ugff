/**
 * Checks WCAG contrast of the brand colour pairs the UI relies on.
 * Run: npm run check:contrast   (exits 1 if any pair is below its minimum)
 */
import { brand, type BrandColor } from "../lib/brand";

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

// [foreground, background, minimum ratio, what it is used for]
const pairs: [BrandColor, BrandColor, number, string][] = [
  ["ink", "bg", 4.5, "body text on page"],
  ["ink", "surface", 4.5, "body text on cards"],
  ["inkMuted", "bg", 4.5, "secondary text on page"],
  ["inkMuted", "surface", 4.5, "secondary text on cards"],
  ["accent", "bg", 4.5, "links and rule on page"],
  ["accent", "surface", 4.5, "links on cards"],
  ["onAccent", "accent", 4.5, "primary button text"],
  ["ok", "bg", 4.5, "ok text on page"],
  ["ok", "surface", 4.5, "ok text on cards"],
  ["warn", "bg", 4.5, "warn text on page"],
  ["warn", "surface", 4.5, "warn text on cards"],
  ["bad", "bg", 4.5, "bad text on page"],
  ["bad", "surface", 4.5, "bad text on cards"],
  ["info", "bg", 4.5, "info text on page"],
  ["info", "surface", 4.5, "info text on cards"],
  ["onAccent", "bad", 4.5, "danger button text"],
  ["accent", "bg", 3, "focus ring on page (non-text, 3:1)"],
  ["accent", "surface", 3, "focus ring on cards (non-text, 3:1)"],
];

let failed = 0;
for (const [fg, bg, min, use] of pairs) {
  const ratio = contrastRatio(brand.colors[fg], brand.colors[bg]);
  const ok = ratio >= min;
  if (!ok) failed += 1;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${ratio.toFixed(2)}:1 (min ${min})  ${fg} on ${bg}  ${use}`,
  );
}
if (failed > 0) {
  console.error(`${failed} pair(s) below the minimum contrast.`);
  process.exit(1);
}
console.log("All brand colour pairs meet their minimum contrast.");
