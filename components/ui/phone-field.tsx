import { Field, inputClass } from "@/components/ui/field";

/** Indian mobile number: a fixed +91 chip and a 10-digit box. The value is kept as typed. */
export function PhoneField({
  id,
  label,
  hint,
  value,
  onChange,
  error,
  disabled,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  disabled?: boolean;
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <div className="flex gap-2">
        <span
          aria-hidden="true"
          className="flex min-h-12 items-center rounded-card border border-line bg-surface-2 px-3 text-body"
        >
          +91
        </span>
        <input
          id={id}
          name="phone"
          type="tel"
          inputMode="numeric"
          autoComplete="username"
          placeholder="98765 43210"
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          onChange={(event) => onChange(event.target.value)}
          className={inputClass}
        />
      </div>
    </Field>
  );
}
