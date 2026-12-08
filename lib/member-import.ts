/**
 * Turn pasted or uploaded member lists into import rows. Columns, in order: Name, Phone, Email
 * (optional), Role (optional), Contribution in rupees (optional). Commas or tabs (a paste from a
 * spreadsheet) separate them; a value with a comma in it can be wrapped in double quotes. Nothing
 * is judged here: the server checks every row, so the review shows exactly what saving would do.
 */

import { parseRupees } from "@/lib/money";

export interface ImportRow {
  name: string;
  phone: string;
  email?: string;
  role?: string;
  contributionPaise?: number;
}

const ROLE_WORDS: Record<string, string> = {
  member: "member",
  cashier: "cashier",
  vice_chairman: "vice_chairman",
  सदस्य: "member",
  कोषाध्यक्ष: "cashier",
  अध्यक्ष: "vice_chairman",
};

/** Split one line into cells, honouring double quotes ("" is a quote inside them). */
export function splitLine(line: string, separator: "," | "\t"): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (ch === separator) {
      cells.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

/** Blank lines are skipped, and so is a first line that starts with "Name". */
export function parseMemberList(text: string): ImportRow[] {
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  const separator = lines.some((line) => line.includes("\t")) ? "\t" : ",";
  const rows = lines.map((line) => splitLine(line, separator));
  if (rows[0] && /^(name|नाम)$/i.test(rows[0][0] ?? "")) rows.shift();

  return rows.map(([name = "", phone = "", email = "", role = "", amount = ""]) => {
    const row: ImportRow = { name, phone };
    if (email) row.email = email;
    if (role) row.role = ROLE_WORDS[role.toLowerCase()] ?? role;
    // An amount that cannot be read becomes 0, which the server refuses with its own message.
    if (amount) row.contributionPaise = parseRupees(amount) ?? 0;
    return row;
  });
}
