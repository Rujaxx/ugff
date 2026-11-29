/**
 * Single place for the group's identity: name, logo and colours.
 * Change a value here (or swap the files in public/brand/) and the whole app follows.
 * The CSS variables are generated from `brand.colors` (see `cssVariables`).
 * Hard-coded hex colours are blocked by ESLint everywhere else.
 */
export const brand = {
  name: "Unity Group for Financial Freedom",
  shortName: "UGFF",
  logo: "/brand/ugff-logo.jpeg",
  mark: "/brand/ugff-mark.png",
  colors: {
    bg: "#FFFFFF",
    surface: "#F4F4F2",
    surface2: "#EAEAE7",
    line: "#DDDCD8",
    ink: "#1F1F1D",
    inkMuted: "#5E5D58",
    accent: "#9A5B35",
    accentSoft: "#F3E7DF",
    onAccent: "#FFFFFF",
    ok: "#1E6B4A",
    warn: "#8A5A00",
    bad: "#A12B2B",
    info: "#2B5C8A",
  },
} as const;

export type BrandColor = keyof typeof brand.colors;

const toKebab = (key: string) => key.replace(/([a-z])([A-Z0-9])/g, "$1-$2").toLowerCase();

/** CSS custom properties for :root, e.g. `--ink-muted: #5E5D58;` */
export function cssVariables(colors: Record<string, string> = brand.colors): string {
  const lines = Object.entries(colors).map(([key, value]) => `--${toKebab(key)}:${value};`);
  return `:root{${lines.join("")}}`;
}
