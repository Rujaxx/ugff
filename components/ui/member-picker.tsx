"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { inputClass } from "@/components/ui/field";

/**
 * Choose one member from a short list: a search box and big tap targets. A radio group, so it
 * works with the keyboard and screen readers, and fits a 360 px screen with no side scrolling.
 */
export function MemberPicker({
  id,
  label,
  searchLabel,
  emptyLabel,
  members,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  searchLabel: string;
  emptyLabel: string;
  members: { id: string; name: string }[];
  value: string | null;
  onChange: (id: string) => void;
  error?: string | null;
}) {
  const [query, setQuery] = useState("");
  const shown = members.filter((m) => m.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <fieldset className="space-y-1.5" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="text-body font-medium">{label}</legend>
      <input
        type="search"
        aria-label={searchLabel}
        placeholder={searchLabel}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className={inputClass}
      />
      <div
        role="radiogroup"
        aria-label={label}
        aria-invalid={error ? true : undefined}
        id={id}
        className="max-h-56 divide-y divide-line overflow-y-auto rounded-card border border-line"
      >
        {shown.length === 0 ? (
          <p className="px-4 py-3 text-body text-ink-muted">{emptyLabel}</p>
        ) : (
          shown.map((m) => {
            const selected = m.id === value;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange(m.id)}
                className={`flex min-h-12 w-full items-center justify-between gap-2 px-4 text-left text-body ${
                  selected ? "bg-accent-soft font-medium" : ""
                }`}
              >
                {m.name}
                {selected ? <Check size={18} aria-hidden="true" /> : null}
              </button>
            );
          })
        )}
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-meta text-bad">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
