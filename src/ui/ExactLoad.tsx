import { useState } from "react";
export function ExactLoad({
  label,
  value,
  change,
}: {
  label: string;
  value: number;
  change: (amount: number) => void;
}) {
  // Preserve incomplete numbers while typing. A preset, gesture or undo
  // that changes the underlying load supersedes any rejected input.
  const [draft, setDraft] = useState<{ text: string; invalidAt?: number }>();
  if (draft?.invalidAt !== undefined && draft.invalidAt !== value)
    setDraft(undefined);

  return (
    <input
      type="number"
      required
      min="0"
      max="1"
      step="0.01"
      aria-label={label}
      inputMode="decimal"
      value={draft?.text ?? value}
      onChange={(e) => {
        const input = e.currentTarget;
        setDraft({
          text: input.value,
          invalidAt: input.validity.valid ? undefined : value,
        });
        if (input.validity.valid) {
          change(+input.value);
        }
      }}
      onBlur={(e) => {
        if (e.currentTarget.validity.valid) setDraft(undefined);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (e.currentTarget.reportValidity()) e.currentTarget.blur();
        }
      }}
    />
  );
}
