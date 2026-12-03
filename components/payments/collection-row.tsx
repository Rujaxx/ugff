import { AlertCircle, ChevronRight } from "lucide-react";

/** One member on the collection sheet: a checkbox, name, amount and a small line below. */
export function CollectionRow({
  name,
  amount,
  meta,
  warning,
  checked,
  disabled,
  muted,
  onToggle,
  onEdit,
  editLabel,
}: {
  name: string;
  amount: string;
  meta: string;
  /** A short warning (reference needed, used twice) shown in the warn colour. */
  warning?: string | null;
  checked: boolean;
  disabled: boolean;
  /** Fully paid: greyed out. */
  muted: boolean;
  onToggle: () => void;
  onEdit: () => void;
  editLabel: string;
}) {
  return (
    <li
      data-testid="collect-row"
      className={`flex items-center gap-1 pl-2 ${muted ? "opacity-50" : ""}`}
    >
      <label className="flex min-h-14 flex-1 items-center gap-3 py-2">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          className="size-6 shrink-0 accent-accent"
          aria-label={name}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-body font-medium">{name}</span>
            <span className="font-serif text-lead">{amount}</span>
          </span>
          <span className="block text-meta text-ink-muted">{meta}</span>
          {warning ? (
            <span className="flex items-center gap-1 text-meta text-warn">
              <AlertCircle size={14} aria-hidden="true" />
              {warning}
            </span>
          ) : null}
        </span>
      </label>
      <button
        type="button"
        onClick={onEdit}
        disabled={muted}
        aria-label={editLabel}
        className="inline-flex size-12 shrink-0 items-center justify-center"
      >
        <ChevronRight size={20} aria-hidden="true" />
      </button>
    </li>
  );
}
