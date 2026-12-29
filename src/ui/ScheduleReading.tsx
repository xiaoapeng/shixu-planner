import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { forecastDue, type Item } from "../domain/plan";
import type { dateWindow } from "../domain/timeline";
import "./ScheduleReading.css";

type Reading = { row: HTMLElement; id?: string; pinned: boolean };

// Keep pointer movement local to the overlay, even on very large plans.
// Blank-space taps use the browser click after the pan gesture has settled.
// Never capture the pointer or replace an editor, drag or keyboard handler.
export function ScheduleReading({
  items,
  win,
  size,
}: {
  items: ReadonlyMap<string, Item>;
  win: ReturnType<typeof dateWindow>;
  size: number;
}) {
  const root = useRef<HTMLSpanElement>(null);
  const [reading, set] = useState<Reading>();
  useLayoutEffect(() => {
    const matrix = root.current!.closest<HTMLElement>(".matrix")!;
    const viewport = matrix.parentElement!;
    let keyboardTarget: Element | null = null;
    function select(target: EventTarget | null, pinned = false) {
      const el = target instanceof Element ? target : null;
      const row = el?.closest<HTMLElement>(".row.child[data-rel-row]");
      if (!row || !matrix.contains(row)) {
        set(undefined);
        return;
      }
      // In packed lanes the name represents several tasks. Only a specific
      // bar or its caption can identify the correct pair of dates.
      const id = el?.closest<HTMLElement>("[data-read-task]")?.dataset.readTask;
      set((prev) =>
        prev?.row === row && prev.id === id && prev.pinned === pinned
          ? pinned
            ? undefined
            : prev
          : { row, id, pinned },
      );
    }
    function hover(e: PointerEvent) {
      if (e.pointerType !== "mouse" || e.buttons) return;
      // Scrolling under a stationary mouse can synthesize pointerover.
      if (e.type === "pointerover" && keyboardTarget) return;
      if (e.type === "pointermove" && !keyboardTarget) return;
      keyboardTarget = null;
      select(e.target);
    }
    function focus(e: FocusEvent) {
      if (e.target instanceof Element && e.target.matches(":focus-visible")) {
        keyboardTarget = e.target;
        select(e.target);
      }
    }
    function clear() {
      keyboardTarget = null;
      set(undefined);
    }
    function scroll() {
      // A Tab-induced scroll can arrive after focusin. A wheel, touch or
      // scrollbar gesture relinquishes keyboard ownership before scrolling.
      if (keyboardTarget && keyboardTarget === document.activeElement) return;
      clear();
    }
    function releaseKeyboard() {
      keyboardTarget = null;
    }
    function leave(e: PointerEvent) {
      if (e.pointerType === "mouse") clear();
    }
    const blank = ".row.child > .lane";
    let contact: Element | null = null;
    function down(e: PointerEvent) {
      releaseKeyboard();
      // A touch event's target can already have been adjusted to a
      // nearby button. Only take over a physical hit on blank lane space.
      const touch = e.pointerType === "touch";
      const hit = touch
        ? document.elementFromPoint(e.clientX, e.clientY)
        : e.target;
      const lane =
        e.isPrimary &&
        hit instanceof Element &&
        matrix.contains(hit) &&
        hit.matches(blank)
          ? hit
          : null;
      contact = touch ? lane : null;
      if (!lane) clear();
    }
    function click(e: MouseEvent) {
      // Chrome can retarget a tap near the top of a lane to a clickable
      // milestone above it. Pan/pinch clicks are filtered by the viewport
      // before this listener runs. Never redirect keyboard activation.
      const lane = contact;
      contact = null;
      if (!e.detail) return;
      if (lane?.isConnected && lane !== e.target) {
        e.stopPropagation();
        e.preventDefault();
        select(lane, true);
      } else if (e.target instanceof Element && e.target.matches(blank)) {
        select(e.target, true);
      }
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") clear();
    }
    matrix.addEventListener("pointerover", hover);
    matrix.addEventListener("pointermove", hover);
    matrix.addEventListener("pointerleave", leave);
    matrix.addEventListener("focusin", focus);
    matrix.addEventListener("focusout", clear);
    matrix.addEventListener("click", click, true);
    viewport.addEventListener("scroll", scroll);
    viewport.addEventListener("wheel", releaseKeyboard, { passive: true });
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("blur", clear);
    return () => {
      matrix.removeEventListener("pointerover", hover);
      matrix.removeEventListener("pointermove", hover);
      matrix.removeEventListener("pointerleave", leave);
      matrix.removeEventListener("focusin", focus);
      matrix.removeEventListener("focusout", clear);
      matrix.removeEventListener("click", click, true);
      viewport.removeEventListener("scroll", scroll);
      viewport.removeEventListener("wheel", releaseKeyboard);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("blur", clear);
    };
  }, []);
  useLayoutEffect(() => {
    if (!reading) return;
    const { row } = reading;
    row.setAttribute("data-reading", "true");
    // A filter or a remote edit may remove a hovered row without a leave
    // event. Observe only while reading, and keep overlays out of the test.
    const matrix = root.current!.closest(".matrix")!;
    const observer = new MutationObserver(() => {
      if (!matrix.contains(row)) set(undefined);
    });
    observer.observe(matrix, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      row.removeAttribute("data-reading");
    };
  }, [reading]);
  const item = reading?.id ? items.get(reading.id) : undefined;
  const release =
    item?.task.delivery && (item.task.delivery.actual || item.release);
  const due = item && forecastDue(item.task, item.end);
  function band(day: string | undefined, gate: string) {
    if (!day || win.gapAt(day)) return null;
    const column = win.position(day);
    // Hidden holidays and off-screen deadlines have no corresponding column.
    if (win.dates[column] !== day) return null;
    return (
      <i
        className={"readingBand " + gate}
        data-day={day}
        style={{ left: column * size, width: size }}
      />
    );
  }
  const guides = (
    <>
      {release !== due && band(release, "releaseDay")}
      {band(due, release && release === due ? "bothDays" : "deliveryDay")}
    </>
  );
  const header = reading?.row.closest(".matrix")?.querySelector(".datesRow");
  return (
    <>
      <span aria-hidden="true" ref={root} className="readingGuides">
        {guides}
      </span>
      {header &&
        createPortal(
          <span aria-hidden="true" className="readingGuides">
            {guides}
          </span>,
          header,
        )}
    </>
  );
}
