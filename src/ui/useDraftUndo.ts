import { useEffect, useRef, useState, type RefObject } from "react";
import { useUndo } from "./common";

type Options<T> = {
  initialPast?: T[];
  enabled: boolean;
  canRestore?: (snapshot: T) => boolean;
  scope: string | number;
  root?: RefObject<HTMLElement | null>;
};
type History<T> = { scope: Options<T>["scope"]; past: T[]; future: T[] };
const append = <T>(entries: T[], value: T) => [...entries.slice(-29), value];

// Values are immutable draft snapshots. Nothing here persists a plan, invokes a
// remote action or moves history between different revisions.
export function useDraftUndo<T>(
  value: T,
  restore: (value: T) => void,
  { enabled, canRestore, scope, root, initialPast }: Options<T>,
) {
  const initial = (): History<T> => ({
    scope,
    past: initialPast?.slice(-30) ?? [],
    future: [],
  });
  const [history, set] = useState<History<T>>(initial);
  const group = useRef<{
    field: Element;
    slider?: { value: T; history: History<T> };
  } | null>(null);
  const pointer = useRef<HTMLInputElement | null>(null);
  if (history.scope !== scope) set(initial());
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
  function record(separate = false, matchesNext?: (initial: T) => boolean) {
    const el = pointer.current ?? document.activeElement;
    const field =
      !separate &&
      el?.matches(
        "input:not([type=checkbox],[type=radio],[type=button]),textarea",
      )
        ? el
        : null;
    const grouped = field && group.current?.field === field;
    if (!grouped) group.current = field ? { field } : null;
    // A slider can cross its starting value repeatedly in one gesture.
    // Keep its original history, including redo and the oldest undo entry.
    if (matchesNext && group.current?.field.matches("input[type=range]")) {
      if (group.current.slider?.history.scope !== scope)
        group.current.slider = { value, history };
      const start = group.current.slider;
      set(
        matchesNext(start.value)
          ? start.history
          : {
              scope,
              past: append(start.history.past, start.value),
              future: [],
            },
      );
      return;
    }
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
  const available = (stack: T[]) =>
    enabled &&
    stack.length > 0 &&
    (!canRestore || canRestore(stack[stack.length - 1]));
  const canUndo = available(past);
  const canRedo = available(future);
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
    past: past as readonly T[],
    previous: past.at(-1),
  };
}
