import { checkDecimals, DecimalInput } from "./DecimalInput";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import type { Task } from "../domain/plan";

export type LostLoad = {
  label: string;
  text: string;
  repair: boolean;
  before: Task["profile"];
  preview: Task["profile"];
};
export const CurveDraft = createContext<{
  task: Task;
  recover: (input: LostLoad) => void;
} | null>(null);

// Both curves edit one date at a time. Switching dates destroys its input,
// so intercept the gesture before pointer capture or keyboard selection.
function guardAction(e: SyntheticEvent<HTMLElement>) {
  if (
    e.target instanceof HTMLInputElement ||
    (e.target instanceof Element && e.target.closest("[data-load-preset]")) ||
    checkDecimals(e.currentTarget)
  )
    return;
  e.preventDefault();
  e.stopPropagation();
}
export const curveActions = {
  onPointerDownCapture: guardAction,
  onClickCapture: guardAction,
  onKeyDownCapture(e: React.KeyboardEvent<HTMLElement>) {
    if (
      [
        "Home",
        "End",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
      ].includes(e.key)
    )
      guardAction(e);
  },
  onFocusCapture(e: React.FocusEvent<HTMLElement>) {
    // Tab can still leave the panel. Don't let focus alone select a new day.
    if (
      e.currentTarget.querySelector("input:invalid") &&
      e.target.matches('[role="slider"]')
    )
      e.stopPropagation();
  },
};

export function ExactLoad({
  label,
  repairDay,
  value,
  change,
  free,
}: {
  label: string;
  repairDay?: string;
  value: number;
  change: (amount: number) => void;
  free?: number;
}) {
  const [reset, setReset] = useState(0);
  const form = useContext(CurveDraft);
  const first = useRef<Task | null>(null);
  const pending = useRef<(() => void) | null>(null);
  // A remote edit may remove the date or replace its value in place. A
  // valid local edit clears pending before it updates the parent model.
  useLayoutEffect(
    () => () => {
      if (!pending.current) return;
      pending.current();
      pending.current = null;
      first.current = null;
    },
    [value],
  );
  function finish() {
    first.current = null;
    pending.current = null;
  }
  function apply(amount: number) {
    // A preset also replaces invalid text with the same numeric prefix.
    finish();
    setReset((n) => n + 1);
    change(amount);
  }
  return (
    <>
      <DecimalInput
        key={reset}
        onDraft={(text, valid) => {
          if (!form) return;
          first.current ??= form.task;
          const profile = (t: Task) =>
            repairDay ? t.delivery?.profile : t.profile;
          const before = profile(first.current);
          pending.current = valid
            ? null
            : () =>
                form.recover({
                  label: repairDay ? repairDay + " 修复投入" : label,
                  text,
                  repair: !!repairDay,
                  before,
                  preview: profile(form.task),
                });
        }}
        onFinish={finish}
        label={label}
        min={0}
        max={1}
        value={value}
        blurOnEnter
        onValue={(amount) => change(Number(amount))}
      />
      <span>人日</span>
      {repairDay ? (
        <div className="repairQuick" data-load-preset>
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={value === v}
              onClick={() => apply(v)}
            >
              {v || "暂停"}
            </button>
          ))}
        </div>
      ) : (
        <>
          {free !== undefined && (
            <button
              type="button"
              className="plain blue"
              data-load-preset
              onClick={() => apply(free)}
            >
              用满余量
            </button>
          )}
          <button
            type="button"
            className="plain blue"
            data-load-preset
            onClick={() => apply(0)}
          >
            暂停一天
          </button>
        </>
      )}
    </>
  );
}
