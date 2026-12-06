import { formatRupees } from "@/lib/money";

/** Before and after values of an audit entry, lined up one field to a row for two columns. */

export interface DiffRow {
  /** The field, in words. */
  label: string;
  before: string | null;
  after: string | null;
  changed: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** "amountPaise" -> "Amount", "verified_via" -> "Verified via", "a.b" -> "A b". */
export function humanize(path: string): string {
  const words = path
    .replace(/Paise$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function show(path: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" && path.endsWith("Paise") && Number.isSafeInteger(value)) {
    return formatRupees(value);
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

/** Every leaf of a JSON value by its path: `{a: {b: 1}, c: [2]}` gives `a.b` and `c.0`. */
function flatten(value: unknown, path = "", out = new Map<string, string>()) {
  if (isRecord(value)) {
    for (const [key, inner] of Object.entries(value)) {
      flatten(inner, path ? `${path}.${key}` : key, out);
    }
  } else if (Array.isArray(value)) {
    if (value.length === 0) out.set(path, "—");
    value.forEach((inner, i) => flatten(inner, `${path}.${i}`, out));
  } else if (path) {
    out.set(path, show(path.split(".").pop()!, value));
  }
  return out;
}

/** One row per field in either side; `changed` where the two differ or one side lacks it. */
export function diffRows(before: unknown, after: unknown): DiffRow[] {
  const left = flatten(before);
  const right = flatten(after);
  const paths = [...new Set([...left.keys(), ...right.keys()])];
  return paths.map((path) => {
    const b = left.get(path) ?? null;
    const a = right.get(path) ?? null;
    return { label: humanize(path), before: b, after: a, changed: b !== a };
  });
}
