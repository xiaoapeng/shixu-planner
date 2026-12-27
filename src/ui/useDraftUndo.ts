import { useEffect, useRef, useState, type RefObject } from "react";
import { useUndo } from "./common";

type Options = {
  enabled: boolean;
  scope: string | number;
  root?: RefObject<HTMLElement | null>;
};
type History<T> = { scope: Options["scope"]; past: T[]; future: T[] };
const append = <T>(entries: T[], value: T) => [...entries.slice(-29), value];

// Values are immutable draft snapshots. Nothing here persists a plan, invokes a
// remote action or moves history between different revisions.
export function useDraftUndo<T>(
  value: T,
  restore: (value: T) => void,
  { enabled, scope, root }: Options,
) {
  const [history, set] = useState<History<T>>({ scope, past: [], future: [] });
  const group = useRef<Element | null>(null);
  const pointer = useRef<HTMLInputElement | null>(null);
  if (history.scope !== scope) set({ scope, past: [], future: [] });
  useEffect(() => {
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    function stop() {
      group.current = null;
      pointer.current = null;
    }
    window.addEventListener(
      "pointerdown",
      (e) => {
        stop();
        if (e.target instanceof HTMLInputElement && e.target.type === "range")
          pointer.current = e.target;
      },
      options,
    );
    window.addEventListener(
      "pointerup",
      () => {
        pointer.current = null;
      },
      options,
    );
    window.addEventListener("pointercancel", stop, options);
    window.addEventListener(
      "focusout",
      () => {
        group.current = null;
      },
      options,
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (
          e.target instanceof HTMLInputElement &&
          e.target.type === "range" &&
          !e.repeat
        )
          group.current = null;
      },
      options,
    );
    return () => events.abort();
  }, []);
  function record(separate = false) {
    const el = pointer.current ?? document.activeElement;
    const field =
      !separate &&
      el?.matches(
        "input:not([type=checkbox],[type=radio],[type=button]),textarea",
      )
        ? el
        : null;
    const grouped = field && field === group.current;
    group.current = field;
    set((h) => ({
      scope,
      past: grouped && h.past.length ? h.past : append(h.past, value),
      future: [],
    }));
  }
  function clear() {
    group.current = null;
    set({ scope, past: [], future: [] });
  }
  const { past, future } = history;
  const canUndo = enabled && past.length > 0;
  const canRedo = enabled && future.length > 0;
  function undo() {
    if (pointer.current || !canUndo) return;
    group.current = null;
    set({ scope, past: past.slice(0, -1), future: append(future, value) });
    restore(past[past.length - 1]);
  }
  function redo() {
    if (pointer.current || !canRedo) return;
    group.current = null;
    set({ scope, past: append(past, value), future: future.slice(0, -1) });
    restore(future[future.length - 1]);
  }
  useUndo(canUndo ? undo : undefined, canRedo ? redo : undefined, root);
  return {
    record,
    clear,
    canUndo,
    canRedo,
    undo,
    redo,
    previous: past.at(-1),
  };
}
