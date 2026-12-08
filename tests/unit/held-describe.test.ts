import { describe, expect, it } from "vitest";
import { describeBody, humanize, type DescribeLabels } from "@/lib/held/describe";
import en from "@/messages/en/changes.json";
import hi from "@/messages/hi/changes.json";

const labels = (m: typeof en): DescribeLabels => ({
  fields: m.fields,
  yes: m.yes,
  no: m.no,
  installments: m.installments,
  items: m.items,
  target: m.target,
});

describe("held change wording", () => {
  it("turns a loan decision into plain lines", () => {
    const body = {
      decision: "approve",
      approvedPaise: 1_000_000,
      installments: [
        { dueDate: "2027-01-08", amountPaise: 158_300 },
        { dueDate: "2027-02-08", amountPaise: 158_300 },
        { dueDate: "2027-03-08", amountPaise: 158_300 },
        { dueDate: "2027-04-08", amountPaise: 158_300 },
        { dueDate: "2027-05-08", amountPaise: 158_300 },
        { dueDate: "2027-06-08", amountPaise: 158_500 },
      ],
    };
    const lines = describeBody(body, labels(en), new Map());
    expect(lines).toEqual([
      { label: "Decision", value: "Approve" },
      { label: "Approved amount", value: "₹10,000" },
      { label: "Installments", value: "6 installments of about ₹1,583" },
    ]);
    expect(lines.map((l) => l.value).join(" ")).not.toMatch(/amountPaise|dueDate|[{}]/);
  });

  it("names people, formats dates and hides secrets", () => {
    const id = "6f1d2c1e-3a4b-4c5d-8e9f-0a1b2c3d4e5f";
    const lines = describeBody(
      {
        memberId: id,
        paidOn: "2026-12-08",
        amountPaise: 50_000,
        password: "secret value",
        note: "",
      },
      labels(en),
      new Map([[id, "Asha Verma"]]),
    );
    expect(lines).toEqual([
      { label: "Member", value: "Asha Verma" },
      { label: "Date paid", value: "08-12-2026" },
      { label: "Amount", value: "₹500" },
    ]);
  });

  it("flattens settings and says Yes or No", () => {
    const lines = describeBody(
      { requireMemberConfirmation: false, loanMaxInstallments: 12 },
      labels(en),
      new Map(),
    );
    expect(lines).toEqual([
      { label: "Member confirmation", value: "No" },
      { label: "Most installments", value: "12" },
    ]);
  });

  it("makes a readable label for a key nobody listed", () => {
    expect(humanize("maturesOnDate")).toBe("Matures on date");
    expect(humanize("amountPaise")).toBe("Amount");
  });

  it("has the same words in Hindi", () => {
    expect(Object.keys(hi.fields).sort()).toEqual(Object.keys(en.fields).sort());
    expect(Object.keys(hi.target).sort()).toEqual(Object.keys(en.target).sort());
  });
});
