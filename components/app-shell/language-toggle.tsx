"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Locale } from "@/lib/i18n";

interface Props {
  current: Locale;
  label: string;
  options: { locale: Locale; name: string; switchLabel: string }[];
}

/** Saves the language (cookie, plus the member when signed in) and re-renders in it at once. */
export function LanguageToggle({ current, label, options }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function choose(language: Locale) {
    if (language === current || pending) return;
    setPending(true);
    try {
      const response = await fetch("/api/locale", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ language }),
      });
      if (response.ok) router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <div role="group" aria-label={label} className="flex gap-2">
      {options.map((option) => (
        <button
          key={option.locale}
          type="button"
          lang={option.locale}
          aria-pressed={option.locale === current}
          aria-label={option.switchLabel}
          disabled={pending}
          onClick={() => choose(option.locale)}
          className={`min-h-12 flex-1 rounded-card border px-4 text-body ${
            option.locale === current
              ? "border-accent bg-accent-soft font-medium"
              : "border-line bg-page"
          }`}
        >
          {option.name}
        </button>
      ))}
    </div>
  );
}
