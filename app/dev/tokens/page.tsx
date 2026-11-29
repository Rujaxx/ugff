import Image from "next/image";
import { Check, CircleAlert, Clock, Info } from "lucide-react";
import { brand, type BrandColor } from "@/lib/brand";

// TEMPORARY: design-token reference page for development.
// Remove this folder (app/dev) before the first release (tracked in TASKS.md, T1.2).

const swatches: { name: BrandColor; token: string }[] = [
  { name: "bg", token: "bg-page" },
  { name: "surface", token: "bg-surface" },
  { name: "surface2", token: "bg-surface-2" },
  { name: "line", token: "bg-line" },
  { name: "ink", token: "bg-ink" },
  { name: "inkMuted", token: "bg-ink-muted" },
  { name: "accent", token: "bg-accent" },
  { name: "accentSoft", token: "bg-accent-soft" },
  { name: "ok", token: "bg-ok" },
  { name: "warn", token: "bg-warn" },
  { name: "bad", token: "bg-bad" },
  { name: "info", token: "bg-info" },
];

const sizes = [
  ["text-meta", "14 meta"],
  ["text-body", "16 body"],
  ["text-lead", "18 lead"],
  ["text-title", "22 title"],
  ["text-money", "28 money"],
  ["text-display", "36 display"],
] as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-title">{title}</h2>
      <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
      {children}
    </section>
  );
}

export default function TokensPage() {
  return (
    <main className="mx-auto w-full max-w-3xl space-y-8 px-4 py-6">
      <header className="flex items-center gap-3">
        <Image src={brand.mark} alt="" width={28} height={30} priority />
        <h1 className="font-serif text-title">{brand.shortName} design tokens</h1>
      </header>

      <Section title="Colour">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {swatches.map(({ name, token }) => (
            <li key={name} className="rounded-card border border-line bg-page p-2">
              <div className={`h-12 rounded-card border border-line ${token}`} />
              <p className="mt-2 text-meta">{name}</p>
              <p className="text-meta text-ink-muted">{brand.colors[name]}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Type">
        <div className="space-y-2 rounded-card bg-surface p-4">
          {sizes.map(([cls, label]) => (
            <p key={cls} className={cls}>
              {label}: Asha paid for December
            </p>
          ))}
          <p className="money text-money">₹1,00,000 · ₹1,000 · ₹24,500</p>
          <p lang="hi" className="text-body">
            नमस्ते आशा। दिसंबर 2026 का अंशदान ₹1,000 है।
          </p>
          <p lang="hi" className="font-serif text-title">
            समूह का कुल कोष
          </p>
        </div>
      </Section>

      <Section title="Buttons">
        <div className="space-y-3">
          <button className="h-12 w-full rounded-card bg-accent px-5 font-medium text-on-accent">
            Primary action
          </button>
          <button className="h-12 w-full rounded-card border border-line bg-page px-5 font-medium text-accent">
            Secondary action
          </button>
          <button className="h-12 w-full rounded-card bg-bad px-5 font-medium text-on-accent">
            Danger action
          </button>
        </div>
      </Section>

      <Section title="Status badges">
        <ul className="flex flex-wrap gap-2">
          <li className="inline-flex h-6 items-center gap-1 rounded-full bg-surface px-2 text-meta text-ink-muted">
            <Check size={16} strokeWidth={1.75} aria-hidden="true" /> Paid
          </li>
          <li className="inline-flex h-6 items-center gap-1 rounded-full bg-surface px-2 text-meta text-warn">
            <Clock size={16} strokeWidth={1.75} aria-hidden="true" /> Awaiting confirmation
          </li>
          <li className="inline-flex h-6 items-center gap-1 rounded-full bg-surface px-2 text-meta text-bad">
            <CircleAlert size={16} strokeWidth={1.75} aria-hidden="true" /> Overdue
          </li>
          <li className="inline-flex h-6 items-center gap-1 rounded-full bg-surface px-2 text-meta text-info">
            <Info size={16} strokeWidth={1.75} aria-hidden="true" /> Approved
          </li>
        </ul>
      </Section>

      <Section title="Field and focus">
        <label className="block space-y-1">
          <span className="text-meta">Phone number</span>
          <input
            inputMode="numeric"
            placeholder="98765 43210"
            className="h-12 w-full rounded-card border border-line bg-surface px-3 text-body"
          />
          <span className="text-meta text-ink-muted">
            Tab into the field to see the focus ring.
          </span>
        </label>
      </Section>
    </main>
  );
}
