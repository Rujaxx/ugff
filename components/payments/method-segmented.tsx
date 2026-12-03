"use client";

/** Cash / UPI / Bank as three big radio buttons side by side. */
export function MethodSegmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-body font-medium">{label}</legend>
      <div role="radiogroup" aria-label={label} className="flex gap-2">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            onClick={() => onChange(option.value)}
            className={`min-h-12 flex-1 rounded-card border text-body ${
              option.value === value ? "border-accent bg-accent-soft font-medium" : "border-line"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
