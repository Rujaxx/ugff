"use client";

/** An on/off switch, 44 px tall to tap, announced as a switch with its label and state. */
export function Switch({
  id,
  label,
  hint,
  checked,
  onChange,
  stateText,
  disabled,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Visible "On" / "Off" text, so the state is not shown by colour alone. */
  stateText: string;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1">
      <div className="flex min-h-12 items-center justify-between gap-3">
        <label htmlFor={id} className="text-body font-medium">
          {label}
        </label>
        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-describedby={hint ? `${id}-hint` : undefined}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          className={`flex h-11 min-w-20 shrink-0 items-center justify-center gap-2 rounded-card border px-3 text-meta font-medium ${
            checked ? "border-accent bg-accent text-on-accent" : "border-line bg-surface"
          }`}
        >
          {stateText}
        </button>
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="text-meta text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
