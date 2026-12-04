import { describe, expect, it } from "vitest";
import { parseMemberList } from "@/lib/member-import";

describe("parsing a pasted member list", () => {
  it("reads commas, skips the header and blank lines, and turns rupees into paise", () => {
    expect(
      parseMemberList(
        'Name,Phone,Email,Role,Contribution\r\n\r\nAsha,98765 43210,a@x.in,Cashier,"1,500"\nRavi,9876500001\n',
      ),
    ).toEqual([
      {
        name: "Asha",
        phone: "98765 43210",
        email: "a@x.in",
        role: "cashier",
        contributionPaise: 150000,
      },
      { name: "Ravi", phone: "9876500001" },
    ]);
  });

  it("reads a tab-separated paste and keeps what it cannot read for the server to refuse", () => {
    expect(parseMemberList("Meera\t9876500002\t\tTreasurer\tabc")).toEqual([
      { name: "Meera", phone: "9876500002", role: "Treasurer", contributionPaise: 0 },
    ]);
  });
});
