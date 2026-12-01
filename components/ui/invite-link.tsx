"use client";

import { Check, Copy } from "lucide-react";
import { useRef, useState } from "react";
import { inputClass } from "@/components/ui/field";

/** The one-time invite link, read-only, with a Copy button and when it stops working. */
export function InviteLink({
  url,
  labels,
}: {
  url: string;
  labels: {
    link: string;
    copy: string;
    copied: string;
    copyFailed: string;
    /** Already filled in with the date. */
    expires: string;
  };
}) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    input.current?.select();
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor="invite-link" className="block text-body font-medium">
        {labels.link}
      </label>
      <input
        id="invite-link"
        ref={input}
        readOnly
        value={url}
        onFocus={(event) => event.currentTarget.select()}
        className={inputClass}
        dir="ltr"
      />
      <button
        type="button"
        onClick={copy}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-card border border-line text-body font-medium"
      >
        {state === "copied" ? (
          <Check size={18} aria-hidden="true" />
        ) : (
          <Copy size={18} aria-hidden="true" />
        )}
        {state === "copied" ? labels.copied : labels.copy}
      </button>
      <p role="status" className="text-meta text-ink-muted">
        {state === "failed" ? labels.copyFailed : labels.expires}
      </p>
    </div>
  );
}
