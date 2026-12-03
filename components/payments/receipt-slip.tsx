import { brand } from "@/lib/brand";

export interface SlipLabels {
  heading: string;
  number: string;
  date: string;
  member: string;
  amount: string;
  method: string;
  reference: string;
  periods: string;
  recordedBy: string;
  verifiedBy: string;
  footer: string;
}

export interface SlipData {
  receiptNo: string;
  /** Already formatted: DD-MM-YYYY. */
  date: string;
  member: string;
  /** Already formatted: ₹1,500. */
  amount: string;
  method: string;
  reference: string | null;
  /** Lines like "Dec 2026 ₹1,000". */
  periods: string[];
  recordedBy: string;
  verifiedBy: string | null;
}

/** "Amount · राशि": every label in both languages, so the image reads for anyone it is shared with. */
const both = (en: string, hi: string) => (en === hi ? en : `${en} · ${hi}`);

const edge =
  "h-2 w-full bg-[radial-gradient(circle_at_6px_0,transparent_4px,var(--line)_4.5px)] bg-[length:12px_8px]";

/**
 * The receipt, drawn off-screen and turned into a JPG in the browser (no server work, no PDF).
 * White, 360 px wide, perforated top and bottom edges drawn in CSS. Only data and labels come in;
 * it formats nothing itself.
 */
export function ReceiptSlip({ data, en, hi }: { data: SlipData; en: SlipLabels; hi: SlipLabels }) {
  const rows: [string, string][] = [
    [both(en.date, hi.date), data.date],
    [both(en.member, hi.member), data.member],
    [both(en.method, hi.method), data.method],
    ...(data.reference
      ? ([[both(en.reference, hi.reference), data.reference]] as [string, string][])
      : []),
    [both(en.periods, hi.periods), data.periods.join("\n")],
    [both(en.recordedBy, hi.recordedBy), data.recordedBy],
    ...(data.verifiedBy
      ? ([[both(en.verifiedBy, hi.verifiedBy), data.verifiedBy]] as [string, string][])
      : []),
  ];
  return (
    <div
      data-testid="receipt-slip"
      style={{ width: 360, backgroundColor: brand.colors.bg, color: brand.colors.ink }}
      className="font-sans"
    >
      <div className={edge} aria-hidden="true" />
      <div className="space-y-3 px-5 py-4">
        <div className="flex flex-col items-center gap-2 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn into a JPG, needs a plain img */}
          <img src={brand.logo} alt="" width={64} height={64} style={{ width: 64, height: 64 }} />
          <p className="text-meta font-medium">{brand.name}</p>
          <p className="font-serif text-lead">{both(en.heading, hi.heading)}</p>
          <p className="font-serif text-title">
            {both(en.number, hi.number)}
            <br />
            {data.receiptNo}
          </p>
        </div>
        <div className="h-px w-full bg-line" aria-hidden="true" />
        <p className="text-center text-meta">{both(en.amount, hi.amount)}</p>
        <p className="text-center font-serif text-display">{data.amount}</p>
        <dl className="space-y-2 text-meta">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="whitespace-pre-line text-right font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="h-px w-full bg-line" aria-hidden="true" />
        <p className="text-center text-meta">{both(en.footer, hi.footer)}</p>
      </div>
      <div className={`${edge} rotate-180`} aria-hidden="true" />
    </div>
  );
}
