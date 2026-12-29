import { useLayoutEffect, useRef, useState } from "react";
import { composing } from "./shortcuts";

// Validate before an action can unmount or make the current draft read-only.
export function checkDecimals(root: Element | null) {
  const field = root?.querySelector<HTMLInputElement>(
    'input[inputmode="decimal"]:invalid',
  );
  return !field || field.reportValidity();
}

// A numeric model cannot represent an unfinished edit. Forms with history
// snapshot this text alongside the last usable number, never in the plan.
export type DecimalDraft = {
  invalidDraft?: string;
  onInvalidDraft: (text?: string) => void;
};
type Props = Partial<DecimalDraft> & {
  value: string | number;
  min: number;
  max: number;
  label?: string;
  placeholder?: string;
  readOnly?: boolean;
  optional?: boolean;
  blurOnEnter?: boolean;
  keepInvalid?: boolean;
  onDraft?: (text: string, valid: boolean) => void;
  onFinish?: () => void;
  onValue: (value: string) => void;
};

export function validDecimal(v: string, min: number, max: number) {
  return (
    /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(v) &&
    Number(v) >= min &&
    Number(v) <= max
  );
}

// Number inputs expose both "." and an empty field as "". Keep the exact
// keystrokes locally and only send canonical decimal values to calculations.
export function DecimalInput({
  value,
  min,
  max,
  label,
  placeholder,
  readOnly,
  optional,
  blurOnEnter,
  keepInvalid,
  onDraft,
  invalidDraft,
  onInvalidDraft,
  onFinish,
  onValue,
}: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ text: string; model: string }>();
  const model = String(value);
  if (draft && draft.model !== model) setDraft(undefined);
  const text = invalidDraft ?? (draft?.model === model ? draft.text : model);
  const ok = invalidDraft === undefined && validDecimal(text, min, max);
  const message =
    text && !ok ? `请输入 ${min} 至 ${max} 的数值，最多两位小数` : "";
  useLayoutEffect(() => {
    ref.current?.setCustomValidity(message);
  }, [message]);

  function normalize(input: HTMLInputElement) {
    const next = input.value.replace(/[，,。．]/g, ".");
    if (next === input.value) return false;
    // Each separator occupies one UTF-16 unit. Preserve the browser's
    // post-edit selection before React can move it to the end of the value.
    const { selectionStart, selectionEnd, selectionDirection } = input;
    input.value = next;
    input.setSelectionRange(
      selectionStart,
      selectionEnd,
      selectionDirection ?? "none",
    );
    return true;
  }

  function edit(next: string) {
    const accepted = validDecimal(next, min, max);
    onDraft?.(next, accepted);
    if (onInvalidDraft) {
      const invalid = accepted ? undefined : next;
      if (invalid !== invalidDraft) onInvalidDraft(invalid);
      if (!accepted) {
        setDraft(undefined);
        return;
      }
    }
    const canonical = accepted ? String(Number(next)) : keepInvalid ? next : "";
    // Editors with independent actions must also invalidate their own drafts.
    const propagate =
      accepted || keepInvalid || (!next && optional) || !ref.current?.form;
    setDraft({ text: next, model: propagate ? canonical : model });
    if (propagate && canonical !== model) onValue(canonical);
  }

  return (
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      role="spinbutton"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={ok ? Number(text) : undefined}
      aria-invalid={!!message}
      placeholder={placeholder}
      required={!optional}
      readOnly={readOnly}
      value={text}
      onChange={(e) => {
        if (!(e.nativeEvent as InputEvent).isComposing)
          normalize(e.currentTarget);
        edit(e.currentTarget.value);
      }}
      onCompositionEnd={(e) => {
        if (normalize(e.currentTarget)) edit(e.currentTarget.value);
      }}
      onBlur={() => {
        if (ok || (!text && optional)) {
          setDraft(undefined);
          onFinish?.();
        }
      }}
      onKeyDown={(e) => {
        if (readOnly || composing(e.nativeEvent)) return;
        if (e.key === "Enter" && blurOnEnter) {
          e.preventDefault();
          if (e.currentTarget.reportValidity()) e.currentTarget.blur();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const step = e.key === "ArrowUp" ? 1 : -1;
          const number = Math.round((Number(text) || 0) * 100) + step;
          edit(String(Math.max(min, Math.min(max, number / 100))));
        }
      }}
    />
  );
}
