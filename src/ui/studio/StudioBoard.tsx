import React, { useState, useLayoutEffect, useRef, useMemo } from "react";
import {
  ChevronDown,
  ChevronRight,
  GripVertical,
  ArrowUpDown,
  LockKeyhole,
  Pin,
  Plus,
} from "lucide-react";
import {
  md,
  work,
  shiftWorkingDays,
  workdayDelta,
  workingDays,
} from "../../domain/plan";
import { hitStudioDay, type StudioAxis } from "./StudioAxis";
import { scaleTicks } from "./scale";
import { intervalDay, rowGeometry, rowInterval } from "./studioWindow";
import {
  StudioDeadlines,
  StudioCalendar,
  StudioBalanceCells,
  studioMarks,
} from "./StudioScale";
import { studioRemaining } from "../../domain/studioCapacity";
import { releasedCapacityLabels } from "../taskLabels";
import { Avatar } from "../common";
import { suppressClick } from "../drag";
import { code, type Command, type Studio } from "./draft";
import { studioWires, deadlinePorts } from "./studioWires";
import { StudioLines, traceLink, type Box } from "./StudioLines";

export type BoardActions = {
  hasMoveStart: (first: string) => boolean;
  nudgeStart: (ids: string[]) => string;
  select: (id: string) => void;
  details: (id: string, keyboard: boolean) => void;
  seek: (id: string, day: string) => void;
  pick: (
    start: string,
    end: string,
    extend: boolean,
    add: boolean,
    final: boolean,
    tap?: boolean,
  ) => void;
  assign: (id: string) => void;
  apply: (cmd: Command, origin?: string) => void;
  setStart?: (day: string) => void;
  inspect: (pairs: ReadonlySet<string>) => void;
  fix: (id: string) => void;
  arm: (id: string) => void;
  link: (id: string, target: string) => void;
  preview: (cmd: Command | null) => void;
  cancelPick: () => void;
};
type Props = {
  ctx: Studio;
  view: Studio;
  focus: string;
  pickEntry?: string;
  selected: string[];
  collapsed: string[];
  toggleBatch: (id: string) => void;
  axis: StudioAxis;
  destination?: { day: string; row?: string };
  inert: boolean;
  enabled: boolean;
  connecting: boolean;
  source: string;
  start: string;
  ghost: boolean;
  onlyFocus: boolean;
  actions: BoardActions;
  cancelRef: React.MutableRefObject<null | (() => void)>;
};
const H = 58;
const colors = [
  "#265ed7",
  "#087969",
  "#8050ba",
  "#be6513",
  "#ad416c",
  "#217895",
];
function styleFor(n?: number, fixed = false) {
  return {
    "--tone": fixed ? "#a35c0a" : colors[(n ?? 0) % colors.length],
  } as React.CSSProperties;
}
type Gesture = "pick" | "rank" | "move" | "handle" | "link";
type Drag = {
  kind: Gesture;
  id: string;
  target: string;
  day: string;
};

// On the first move the arrows can still be above the rows until React
// commits the active gesture. Look through only the overlaid wire layer.
function dragHit(x: number, y: number) {
  const el = document.elementFromPoint(x, y);
  return el?.closest("[data-studio-edge]")
    ? document
        .elementsFromPoint(x, y)
        .find((hit) => !hit.closest(".studioWires"))
    : el;
}

function geometry(box: Pick<Box, "x" | "right">) {
  return { left: box.x, width: box.right - box.x };
}

// Native tab navigation can consider a control visible when only a few
// pixels peek out from behind the sticky task labels.
function revealColumn(
  viewport: HTMLElement,
  target: Element,
  size: StudioAxis["size"],
  keepVisibleBar = false,
) {
  const left = viewport.getBoundingClientRect().left + size.left;
  const width = size.width - size.left;
  const box = target.getBoundingClientRect();
  // A drill-down may place the end of a long bar under the pointer. When
  // the capacity row appears, don't reset that view to the bar's start.
  const centre = left + width / 2;
  if (
    keepVisibleBar &&
    box.width > width &&
    box.left <= centre &&
    box.right >= centre
  )
    return;
  if (box.left < left || box.width > width)
    viewport.scrollLeft += Math.floor(box.left - left);
  else if (box.right > left + width)
    viewport.scrollLeft += Math.ceil(box.right - left - width);
}

function rowBounds(el: HTMLElement) {
  const top =
    el.querySelector(".studioHead")!.getBoundingClientRect().bottom + 1;
  const bottom =
    (el.querySelector(".studioBalance")?.getBoundingClientRect().top ??
      el.getBoundingClientRect().bottom) - 1;
  return { top, bottom };
}

// Native focus scrolling does not account for the sticky date header
// and capacity row. Preserve both scroll axes when already visible.
export function focusStudioControl(
  button: HTMLElement,
  size?: StudioAxis["size"],
) {
  if (document.activeElement !== button) button.focus({ preventScroll: true });
  const el = button.closest<HTMLElement>(".studioView");
  if (!el || document.activeElement !== button) return;
  if (
    size &&
    button.closest(".studioCalendar, .studioTimeline, .studioBalance")
  )
    revealColumn(el, button, size, button.matches(".studioBar"));
  if (!button.closest(".studioRow")) return;
  const { top, bottom } = rowBounds(el);
  const rect = button.getBoundingClientRect();
  if (rect.top < top) el.scrollTop -= Math.ceil(top - rect.top);
  else if (rect.bottom > bottom)
    el.scrollTop += Math.ceil(rect.bottom - bottom);
}

function revealFocusedButton(viewport: HTMLElement, size: StudioAxis["size"]) {
  const button = document.activeElement;
  if (!(button instanceof HTMLButtonElement) || !viewport.contains(button))
    return;
  focusStudioControl(button, size);
}

function taskLabel(ctx: Studio, id: string, releaseNote: string) {
  const t = ctx.task(id),
    item = ctx.model.items.get(id)!;
  return [
    ctx.label(id),
    (ctx.released.has(id) ? "原计划 " : "") + t.days + " 人日",
    releaseNote,
    ...releasedCapacityLabels(t.delivery),
    item.start && item.start + " 至 " + item.end,
    ctx.blocked.get(id),
    ctx.issues.get(id)?.[0],
  ]
    .filter(Boolean)
    .join(" · ");
}
export function StudioBoard({
  ctx,
  view,
  focus,
  pickEntry,
  selected,
  collapsed,
  toggleBatch,
  axis,
  destination,
  inert,
  enabled,
  connecting,
  source,
  start,
  ghost,
  onlyFocus,
  actions,
  cancelRef,
}: Props) {
  const { viewport, size, cell, width, win, overview } = axis;
  const { dates: days, first, last } = win;
  const grid = useRef<HTMLDivElement>(null);
  const previewPath = useRef<SVGPathElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // WebKit reports a synthetic mouse click after a touch pointer-up.
  const tappedPick = useRef("");
  const pressRef = useRef<{
    holder: HTMLElement;
    takeOver: () => void;
  } | null>(null);
  useLayoutEffect(() => {
    // A wheel scroll can unmount a pressed button before the drag threshold.
    // Detached buttons receive neither pointerup nor lostpointercapture.
    const active = pressRef.current;
    if (active && (!enabled || !active.holder.isConnected))
      cancelRef.current?.();
  });
  // Toggling rest days can change which date is under the pointer even
  // when the month and the minimum width of each column stay the same.
  useLayoutEffect(() => {
    cancelRef.current?.();
  }, [cancelRef, size, cell, first, last, days.length]);
  // The month keeps its minimum column width in portrait. Follow the
  // focused date, task or label even if Escape just closed its detail.
  const scrolledAway = useRef(false);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    let height = el.clientHeight;
    // Don't drag the reader back to an old focus after they have deliberately
    // scrolled past it. Ignore scrolls from a resize still being measured.
    const scroll = () => {
      const button = document.activeElement;
      if (
        !(button instanceof HTMLButtonElement) ||
        !el.contains(button) ||
        el.clientWidth !== size.width + size.gutter
      )
        return;
      const rect = button.getBoundingClientRect();
      const x = el.getBoundingClientRect().left;
      const row = button.closest(".studioRow") && rowBounds(el);
      scrolledAway.current =
        (!!row &&
          (rect.bottom <= row.top ||
            rect.top >= row.bottom + Math.max(0, height - el.clientHeight))) ||
        (!!button.closest(".studioCalendar, .studioTimeline, .studioBalance") &&
          (rect.right <= x + size.left || rect.left >= x + size.width));
    };
    if (!scrolledAway.current) revealFocusedButton(el, size);
    // A shorter viewport can hide a deadline behind the sticky capacity
    // row without changing the measured width or the number of columns.
    const observer = new ResizeObserver(() => {
      const shorter = el.clientHeight < height;
      height = el.clientHeight;
      const button = document.activeElement;
      if (
        shorter &&
        !scrolledAway.current &&
        button instanceof HTMLButtonElement &&
        el.contains(button) &&
        button.closest(".studioRow")
      )
        focusStudioControl(button);
    });
    observer.observe(el);
    el.addEventListener("scroll", scroll, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", scroll);
    };
  }, [viewport, size]);
  // The workspace can outlive the grid when a project temporarily vanishes.
  // Drop the preview and release the global time range as on pointer cancel.
  useLayoutEffect(() => () => cancelRef.current?.(), [cancelRef]);
  const { layout, batches, ranks, fixed } = ctx;
  const rows = useMemo(
    () =>
      layout.order.filter((id) => {
        const group = batches.get(id);
        return !group || group[0] === id || !collapsed.includes(group[0]);
      }),
    [layout, batches, collapsed],
  );
  const reached = useRef<Props["destination"]>(undefined);
  useLayoutEffect(() => {
    if (!destination || destination === reached.current) return;
    const { day, row } = destination;
    const index = days.indexOf(day);
    if (day && index < 0) return;
    const el = viewport.current!;
    if (row) {
      // A long list can have placeholders outside the visible range. The
      // selected row is mounted even before scrolling to its new position.
      const target =
        el.querySelectorAll<HTMLElement>("[data-studio-task]")[
          rows.indexOf(row)
        ];
      if (target) {
        const top = el
          .querySelector(".studioHead")!
          .getBoundingClientRect().bottom;
        const bottom =
          el.querySelector(".studioBalance")?.getBoundingClientRect().top ??
          el.getBoundingClientRect().bottom;
        el.scrollBy({
          top: target.getBoundingClientRect().top - (top + bottom - H) / 2,
        });
        target
          .querySelector<HTMLElement>(".studioName")
          ?.focus({ preventScroll: true });
      }
    }
    el.scrollTo({
      left: index < 0 ? 0 : (index + 0.5) * cell - (size.width - size.left) / 2,
    });
    reached.current = destination;
  }, [destination, days, cell, size, rows, viewport]);
  const positions = useMemo(
    () => new Map(rows.map((id, i) => [id, i])),
    [rows],
  );
  // Folding a batch should not switch the entire board out of virtualization.
  const large = layout.order.length >= 56;
  const [windowRows, setWindowRows] = useState({ first: 0, last: 32 });
  const [cursor, setCursor] = useState("");
  const cursorIndex = positions.get(cursor) ?? -10;
  useLayoutEffect(() => {
    if (!large) return;
    const el = viewport.current!;
    const update = () => {
      const first = Math.floor(el.scrollTop / H / 8) * 8 - 12;
      const last = first + Math.ceil(el.clientHeight / H) + 32;
      setWindowRows((old) =>
        old.first === first && old.last === last ? old : { first, last },
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, [large, viewport]);
  const active = ctx.batches.get(focus) ?? [focus];
  const person = focus
    ? view.model.people.get(view.task(focus).owner)
    : undefined;
  const selectedSet = new Set(selected);
  const chosen = new Set(active);
  const available = useMemo(
    () =>
      person
        ? days.map((day) =>
            studioRemaining(view.model, person.id, day, view.data.calendar),
          )
        : [],
    [days, person, view.model, view.data.calendar],
  );
  const ticks = useMemo(
    () => (overview ? scaleTicks(days, cell, first, last) : []),
    [days, cell, first, last, overview],
  );
  // The toggle sits at the centre of the whole batch, not its first row.
  const foldAnchor = useRef<{ button: HTMLButtonElement; top: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const anchor = foldAnchor.current;
    foldAnchor.current = null;
    if (!anchor?.button.isConnected) return;
    const el = viewport.current!;
    const rect = anchor.button.getBoundingClientRect();
    const top = el.querySelector(".studioHead")!.getBoundingClientRect().bottom;
    const bottom =
      el.querySelector(".studioBalance")?.getBoundingClientRect().top ??
      el.getBoundingClientRect().bottom;
    el.scrollBy({
      top: rect.top - Math.max(top, Math.min(anchor.top, bottom - rect.height)),
    });
  }, [collapsed, viewport]);
  function fold(id: string, button: HTMLButtonElement) {
    foldAnchor.current = { button, top: button.getBoundingClientRect().top };
    toggleBatch(id);
    if (!connecting) actions.select(id);
  }
  // Viewport scrolling changes the mounted rows, never the wire geometry.
  const boxes = useMemo(() => {
    const map = new Map<string, Box>();
    rows.forEach((id, index) => {
      const batch = batches.get(id);
      const group = batch && collapsed.includes(batch[0]) ? batch : undefined;
      const item = group ? view.batchSummary(group) : view.model.items.get(id)!;
      const box = rowGeometry(
        win,
        item.start,
        item.end,
        cell,
        (index + 0.5) * H,
      );
      if (group) for (const member of group) map.set(member, box);
      else map.set(id, box);
    });
    return map;
  }, [rows, batches, collapsed, view, win, cell]);
  function press(
    e: React.PointerEvent<HTMLButtonElement>,
    kind: Gesture,
    id: string,
  ) {
    if (!enabled || e.button !== 0 || !e.isPrimary || pressRef.current) return;
    const el: HTMLButtonElement = e.currentTarget,
      viewportEl = viewport.current!,
      plane = grid.current!,
      pid = e.pointerId;
    const ids = ctx.batches.get(id) ?? [id],
      original = view.batchSummary(ids).start;
    const startX = e.clientX,
      startY = e.clientY;
    // CSS can round each flex cell by a fraction of a pixel. Hit the same
    // rendered day button that a click on the ruler would use, even after
    // horizontal auto-scrolling. A covered ruler falls back to the grid.
    const ruler = viewportEl.querySelector<HTMLElement>(".studioDays")!;
    function dateAt(clientX: number) {
      return (
        hitStudioDay(ruler, clientX) ??
        days[Math.floor((clientX - ruler.getBoundingClientRect().left) / cell)]
      );
    }
    const calendar = ctx.data.calendar;
    // Count crossed date columns, even when the entire window contains
    // only workdays. A Saturday grab and a Monday drop both snap to Monday.
    const grabDay = kind === "move" && original && dateAt(startX);
    const grabWorkday =
      grabDay && workingDays(grabDay, calendar, 1).next().value;
    const ctl = new AbortController(),
      opts = { signal: ctl.signal };
    // A preview can move beyond the visible month and replace the bar
    // with a date link. Keep ordinary clicks on the button, then transfer
    // capture to the stable grid as soon as an actual drag starts.
    const listener: HTMLElement =
      kind === "move" || kind === "handle" ? plane : el;
    const pointer = { holder: el as HTMLElement, takeOver };
    let moved = false,
      last = "",
      scrollFrame = 0,
      previewLeft = 0,
      previewTop = 0,
      pendingRow: Element | null = null,
      latest: PointerEvent | undefined;
    function takeOver() {
      stop();
      // Restore the selection from pointer-down. Its pending placement
      // can extend the global date range beneath the two fingers.
      if (
        moved &&
        focus &&
        focus !== id &&
        (kind === "move" || kind === "handle")
      )
        actions.select(focus);
    }
    pressRef.current = pointer;
    el.setPointerCapture(pid);
    const from = kind === "link" && boxes.get(id);
    let aimed: Element | null = null;
    const locate = (ev: PointerEvent, draw = false): Drag => {
      const r = plane.getBoundingClientRect(),
        v = viewportEl.getBoundingClientRect(),
        x = ev.clientX - r.left - size.left,
        y = ev.clientY - r.top;
      let target = "",
        day = "";
      if (kind === "rank" || kind === "pick") {
        // Keep edge scrolling available, but never commit outside a task row.
        const hit = dragHit(ev.clientX, ev.clientY)?.closest<HTMLElement>(
          "[data-studio-task]",
        );
        if (hit && plane.contains(hit)) target = hit.dataset.studioTask ?? "";
      } else if (kind === "link") {
        const under = dragHit(ev.clientX, ev.clientY);
        // After a large scroll the virtual row may still be a placeholder.
        // Only its mounted name and task bar accept a dependency.
        pendingRow = under?.matches(".studioPlaceholder") ? under : null;
        const hit = under?.closest<HTMLElement>("[data-studio-end]");
        target = hit?.dataset.studioEnd ?? "";
        if (target === id) target = "";
        if (draw) {
          // The native gesture owns just this highlight and the provisional
          // SVG d. React still owns task identity, virtualization and commits.
          const row = target && hit ? hit.closest(".studioRow") : null;
          if (aimed !== row) {
            aimed?.classList.remove("aim");
            aimed = row;
            aimed?.classList.add("aim");
          }
          if (from)
            previewPath.current?.setAttribute(
              "d",
              traceLink(
                from,
                Math.max(0, Math.min(x, width)),
                Math.max(0, Math.min(y, rows.length * H)),
              ),
            );
        }
      } else if (kind === "handle" || kind === "move") {
        if (
          ev.clientY >= v.top &&
          ev.clientY <= v.bottom &&
          ev.clientX >= v.left + size.left &&
          ev.clientX < v.left + size.width
        ) {
          const pointerDay = dateAt(ev.clientX);
          if (pointerDay) {
            if (kind === "handle" || !original) day = pointerDay;
            else if (grabWorkday) {
              const dest = workingDays(pointerDay, calendar, 1).next().value;
              if (dest && dest !== grabWorkday)
                day = shiftWorkingDays(
                  original,
                  workdayDelta(grabWorkday, dest, calendar),
                  calendar,
                );
            }
          }
        }
      }
      return { kind, id, target, day };
    };
    function preview(ev: PointerEvent) {
      previewLeft = viewportEl.scrollLeft;
      previewTop = viewportEl.scrollTop;
      const d = locate(ev, true),
        key =
          kind === "link"
            ? id
            : kind === "move" || kind === "handle"
              ? d.day
              : d.target;
      if (last === key) return;
      setDrag(d);
      if (kind === "pick" && d.target)
        actions.pick(id, d.target, e.shiftKey, e.metaKey || e.ctrlKey, false);
      if (kind === "move" || kind === "handle")
        actions.preview(d.day ? { kind: "move", ids, start: d.day } : null);
      last = key;
    }
    function autoScroll() {
      if (ctl.signal.aborted || !latest) return;
      const bounds = viewportEl.getBoundingClientRect(),
        { clientX: x, clientY: y } = latest;
      const dx =
        kind === "pick" || kind === "rank"
          ? 0
          : x > bounds.left + size.width - 32
            ? 14
            : x < bounds.left + size.left + 12
              ? -14
              : 0;
      const dy =
        kind === "move" || kind === "handle"
          ? 0
          : y > bounds.bottom - 60
            ? 12
            : y < bounds.top + 90
              ? -12
              : 0;
      if (dx || dy) viewportEl.scrollBy(dx, dy);
      // A wheel or trackpad can scroll the board between frames without
      // moving the pointer. Recheck when the viewport or link target changes.
      if (
        viewportEl.scrollLeft !== previewLeft ||
        viewportEl.scrollTop !== previewTop ||
        (pendingRow &&
          (!pendingRow.isConnected ||
            !pendingRow.matches(".studioPlaceholder")))
      )
        preview(latest);
      scrollFrame = requestAnimationFrame(autoScroll);
    }
    function finish(reason: "cancel" | "release") {
      ctl.abort();
      pressRef.current = null;
      if (kind === "link") {
        aimed?.classList.remove("aim");
        previewPath.current?.removeAttribute("d");
      }
      axis.releaseFit();
      cancelRef.current = null;
      cancelAnimationFrame(scrollFrame);
      const { holder } = pointer;
      // Esc can cancel a press before it crosses the drag threshold.
      // The browser may still dispatch a click when the pointer is released.
      if (moved || reason === "cancel") suppressClick(holder);
      if (holder.hasPointerCapture(pid)) holder.releasePointerCapture(pid);
      setDrag(null);
      actions.preview(null);
    }
    function stop() {
      finish("cancel");
      if (moved && kind === "pick") actions.cancelPick();
    }
    cancelRef.current = stop;
    listener.addEventListener(
      "pointermove",
      (ev) => {
        if (ev.pointerId !== pid) return;
        if (!moved) {
          const dx = ev.clientX - startX;
          const distance =
            kind === "move"
              ? Math.abs(dx)
              : Math.hypot(dx, ev.clientY - startY);
          if (distance < 5) return;
          moved = true;
          axis.holdFit();
          if (kind === "handle" || kind === "move") {
            pointer.holder = plane;
            plane.setPointerCapture(pid);
            actions.select(id);
          }
          scrollFrame = requestAnimationFrame(autoScroll);
        }
        latest = ev;
        preview(ev);
      },
      opts,
    );
    listener.addEventListener(
      "pointerup",
      (ev) => {
        if (ev.pointerId !== pid) return;
        const d = locate(ev);
        finish("release");
        if (!moved) return;
        if ((kind === "pick" || kind === "rank") && !d.target) {
          if (kind === "pick") actions.cancelPick();
          return;
        }
        if (kind === "pick")
          actions.pick(id, d.target, e.shiftKey, e.ctrlKey || e.metaKey, true);
        if (kind === "rank" && d.target !== id)
          actions.apply({ kind: "priority", id, target: d.target });
        if (kind === "link" && d.target) actions.link(id, d.target);
        if ((kind === "handle" || kind === "move") && d.day)
          actions.apply({ kind: "move", ids, start: d.day }, id);
      },
      opts,
    );
    listener.addEventListener(
      "pointercancel",
      (ev) => {
        if (ev.pointerId === pid) stop();
      },
      opts,
    );
    listener.addEventListener(
      "lostpointercapture",
      (ev) => {
        // Transferring capture also bubbles a loss event from the old button.
        if (ev.pointerId === pid && ev.target === pointer.holder) stop();
      },
      opts,
    );
    window.addEventListener("blur", stop, opts);
  }
  const following = useRef<{ id: string; kind: Gesture } | null>(null);
  useLayoutEffect(() => {
    const target = following.current;
    if (!target) return;
    // Automatic reveal or a longer project can shrink the columns after
    // one arrow press. Keep editing the same control in the daily view.
    if (overview && (target.kind === "handle" || target.kind === "move")) {
      const start = ctx.model.items.get(target.id)?.start;
      if (start) {
        axis.keepEditing(start);
        return;
      }
    }
    following.current = null;
    const el = viewport.current!;
    const index = positions.get(target.id);
    if (index === undefined) return;
    const row = el.querySelectorAll<HTMLElement>("[data-studio-task]")[index];
    const button = row?.querySelector<HTMLElement>(
      target.kind === "pick"
        ? ".studioPick,.studioName"
        : target.kind === "rank"
          ? ".studioRank"
          : target.kind === "handle"
            ? ".studioHandle"
            : ".studioBar",
    );
    if (!button) return;
    focusStudioControl(button);
    if (target.kind === "handle" || target.kind === "move") {
      const bar = row.querySelector(".studioBar");
      if (bar) revealColumn(el, bar, size);
    }
  });
  function keys(e: React.KeyboardEvent, id: string, kind: Gesture) {
    if (!enabled || connecting) return;
    const idx = positions.get(id)!;
    if (
      (kind === "rank" || kind === "pick") &&
      ["ArrowUp", "ArrowDown"].includes(e.key)
    ) {
      e.preventDefault();
      const step = e.key === "ArrowUp" ? -1 : 1;
      let dest = idx + step;
      if (kind === "pick") {
        while (dest >= 0 && dest < rows.length && fixed.has(rows[dest]))
          dest += step;
        if (
          e.shiftKey &&
          (batches.has(rows[dest]) || ctx.blocked.get(rows[dest]))
        )
          return;
      }
      const other = rows[dest];
      if (!other) return;
      if (kind === "rank") {
        following.current = { id, kind };
        actions.apply({ kind: "priority", id, target: other });
      } else {
        if (e.shiftKey) actions.pick(id, other, true, false, true);
        following.current = { id: other, kind };
        setCursor(other);
      }
    }
    if (
      (kind === "move" || kind === "handle") &&
      ["ArrowLeft", "ArrowRight"].includes(e.key)
    ) {
      const ids = ctx.batches.get(id) ?? [id],
        date = actions.nudgeStart(ids);
      e.preventDefault();
      if (!date) return;
      following.current = { id, kind };
      actions.apply(
        {
          kind: "move",
          ids,
          start: shiftWorkingDays(
            date,
            e.key === "ArrowLeft" ? -1 : 1,
            ctx.data.calendar,
          ),
        },
        id,
      );
    }
  }
  const cellStyle = { width };
  const wireFocus = source || focus;
  const wires = useMemo(
    () =>
      studioWires({
        edges: view.edges,
        boxes,
        days,
        first,
        last,
        position: win.position,
        width,
        focus: wireFocus,
        onlyFocus,
      }),
    [
      view.edges,
      boxes,
      days,
      first,
      last,
      win.position,
      width,
      wireFocus,
      onlyFocus,
    ],
  );
  const deadlineRows = useMemo(() => {
    if (!view.edges.length) return [];
    return layout.order.filter((id) => {
      const date = view.risks.get(id)?.deadlines[0]?.date;
      return date && date >= first && date <= last && !win.visible(date);
    });
  }, [view, layout, win, first, last]);
  const ports = useMemo(
    () => deadlinePorts(wires, boxes, deadlineRows),
    [wires, boxes, deadlineRows],
  );
  const marks = useMemo(
    () => studioMarks(ctx.project.marks, days, first, last),
    [ctx.project.marks, days, first, last],
  );
  // Most dates are empty, especially when zoomed out over several years.
  // Render only visible decorations, keeping the moving preview independent.
  const shades = useMemo(() => {
    const list = [];
    for (let i = 0; i < days.length; i++) {
      const date = days[i];
      const rest = cell >= 5 && !work(date, ctx.data.calendar);
      const monthEdge =
        !overview && i > 0 && date.slice(0, 7) !== days[i - 1].slice(0, 7);
      const milestone = marks.has(i);
      if (!rest && !monthEdge && !milestone) continue;
      list.push(
        <div
          key={date}
          className={[
            "studioShade",
            monthEdge && "monthEdge",
            milestone && "milestone",
            rest && "rest",
          ]
            .filter(Boolean)
            .join(" ")}
          style={{ left: size.left + i * cell, width: cell }}
        />,
      );
    }
    return list;
  }, [cell, ctx.data.calendar, days, marks, overview, size.left]);
  const folded = (id: string) =>
    batches.has(id) && collapsed.includes(batches.get(id)![0]);
  // Preserve searchable row names outside the viewport without creating
  // the same placeholder nodes on every pointermove.
  const placeholders = useMemo(
    () =>
      large
        ? rows.map((id) => (
            <div
              key={id}
              data-studio-task={id}
              className="studioRow studioPlaceholder"
            >
              {ctx.task(id).name}
            </div>
          ))
        : [],
    [large, rows, ctx],
  );
  const renderRow = (id: string, index: number) => {
    const batch = batches.get(id),
      folding = folded(id);
    // The current task can be hidden inside a folded batch. Keep its
    // representative row mounted even if a rebase moves it off screen.
    const current = id === focus || (folding && chosen.has(id));
    if (
      large &&
      index > 0 &&
      index < rows.length - 1 &&
      !current &&
      // Multi-select can leave both the active task and cursor elsewhere.
      id !== pickEntry &&
      id !== drag?.id &&
      Math.abs(index - cursorIndex) > 1 &&
      (index < windowRows.first || index > windowRows.last) &&
      !(
        batch?.[0] === id &&
        !folding &&
        index <= windowRows.last &&
        index + batch.length > windowRows.first
      )
    ) {
      return placeholders[index];
    }
    const task = view.task(id),
      item = view.model.items.get(id)!,
      parent = view.tree.byId.get(id)!.parentId;
    const owner = view.model.people.get(task.owner),
      fix = fixed.get(id),
      no = ctx.numbers.get(id);
    const members = folding ? batch! : [id];
    const summary = folding ? view.batchSummary(members) : undefined;
    const { start: from, end: to } = summary ?? item;
    const box = boxes.get(id)!;
    const b = box.outside ? null : box;
    const failure = members.flatMap((i) => view.issues.get(i) ?? [])[0],
      blocked = folding
        ? members.map((k) => ctx.blocked.get(k)).find(Boolean)
        : ctx.blocked.get(id);
    const dateLoads = view.dates.get(id)!;
    const released = view.released.get(id);
    const freed = folding
      ? members.reduce((sum, k) => sum + (view.released.get(k)?.cents ?? 0), 0)
      : released?.cents;
    const releaseNote = freed ? "已释放 " + freed / 100 + " 人日" : "";
    const deadlines = [
      ...new Set(
        members
          .map((k) => view.risks.get(k)?.deadlines[0]?.date)
          .filter((d): d is string => !!d),
      ),
    ].sort();
    const isGhost = ghost && chosen.has(id) && !!from;
    const preview =
      drag &&
      (drag.kind === "move" || drag.kind === "handle") &&
      (ctx.batches.get(drag.id) ?? [drag.id]).includes(id);
    const old =
      preview && folding ? ctx.batchSummary(members) : ctx.model.items.get(id)!;
    const before =
      preview && old.start && rowInterval(win, old.start, old.end, cell);
    const target = drag?.target === id,
      spot = selected.length ? selectedSet.has(id) : chosen.has(id);
    const draggable =
      enabled &&
      !overview &&
      !connecting &&
      !blocked &&
      !fix &&
      !!task.owner &&
      actions.hasMoveStart(batch?.[0] ?? id);
    const select = () => (connecting ? actions.arm(id) : actions.select(id));
    const pick = (e: React.MouseEvent) =>
      connecting
        ? actions.arm(id)
        : actions.pick(
            id,
            id,
            e.shiftKey,
            e.ctrlKey || e.metaKey,
            true,
            e.detail > 0 && tappedPick.current === id,
          );
    const name = folding
      ? code(no!) + " 批 · " + members.length + " 项"
      : ctx.label(id, true);
    const shortFailure = failure?.replace(
      /^.*? (20[0-9]{2}-[0-9]{2}-[0-9]{2}) 超出 /,
      (_, date) => md(date) + " 超出 ",
    );
    const total = summary && "共 " + summary.days + " 人日";
    const status = total
      ? [total, releaseNote, blocked || shortFailure]
          .filter(Boolean)
          .join(" · ")
      : blocked ||
        shortFailure ||
        (fix
          ? fix.rate + " 人日 / 工作日"
          : (parent ? ctx.label(parent) + " · " : "") +
            (task.mode
              ? task.mode === "wait"
                ? "等待"
                : task.mode === "event"
                  ? "事件"
                  : "待估算"
              : task.days + " 人日"));
    const description = summary
      ? [
          name,
          total,
          releaseNote,
          from ? from + " 至 " + to : "未排期",
          blocked,
          failure,
        ]
          .filter(Boolean)
          .join(" · ")
      : taskLabel(view, id, releaseNote);
    const text =
      deadlines.length &&
      !description.includes("阶段截止 " + deadlines.join("、"))
        ? description + " · 阶段截止 " + deadlines.join("、")
        : description;
    return (
      <div
        key={id}
        data-studio-task={id}
        inert={inert}
        style={styleFor(no, !!fix)}
        className={[
          "studioRow",
          spot && "chosen",
          target &&
            drag?.kind === "rank" &&
            (positions.get(drag.id)! < index ? "after" : "before"),
          failure && "problem",
          source === id && "linking",
          preview && "sliding",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div className="studioLabel">
          <div className="studioRail">
            {fix ? (
              <button
                className="studioFixed"
                disabled={!enabled || !!blocked}
                onClick={() => actions.fix(id)}
              >
                <Pin size={14} />
                固定<span>投入</span>
              </button>
            ) : batch ? (
              batch[0] === id && (
                <div
                  className="studioGroup"
                  style={{ height: (folding ? 1 : batch.length) * H }}
                >
                  <svg
                    width="100%"
                    height="100%"
                    preserveAspectRatio="none"
                    viewBox={"0 0 100 " + (folding ? 1 : batch.length) * H}
                    aria-hidden="true"
                  >
                    {membersForRail(batch, folding).map((v, k) => {
                      const center = ((folding ? 1 : batch.length) * H) / 2,
                        y = H * (k + 0.5);
                      return (
                        <g key={v}>
                          <path
                            d={
                              "M50 " +
                              center +
                              " C75 " +
                              center +
                              " 72 " +
                              y +
                              " 96 " +
                              y
                            }
                            fill="none"
                            stroke="currentColor"
                          />
                          <circle cx="96" cy={y} r="3" fill="currentColor" />
                        </g>
                      );
                    })}
                  </svg>
                  <div className="studioBlock">
                    <button
                      className={
                        draggable ? "studioHandle canMove" : "studioHandle"
                      }
                      disabled={!enabled || connecting}
                      aria-label={
                        (draggable ? "拖动 " : "选择 ") +
                        code(no!) +
                        " 批，" +
                        batch.length +
                        " 项"
                      }
                      onPointerDown={(e) => {
                        if (draggable) press(e, "handle", id);
                      }}
                      onClick={select}
                      onKeyDown={(e) => {
                        if (draggable) keys(e, id, "handle");
                      }}
                    >
                      <GripVertical size={14} />
                      {code(no!)}
                      <small>{batch.length}</small>
                    </button>
                    {batch.length > 1 && (
                      <button
                        aria-label={
                          (folding ? "展开" : "折叠") + code(no!) + "批"
                        }
                        onClick={(event) => fold(id, event.currentTarget)}
                      >
                        {folding ? (
                          <ChevronRight size={14} />
                        ) : (
                          <ChevronDown size={14} />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              )
            ) : blocked ? (
              <span className="studioLocked" title={blocked}>
                <LockKeyhole size={14} />
                受限
              </span>
            ) : (
              <div className={owner ? "studioSolo" : "studioPickOnly"}>
                <button
                  className="studioPick"
                  disabled={!enabled}
                  aria-label={"划选 " + name}
                  aria-pressed={selectedSet.has(id)}
                  onPointerDown={(e) => {
                    tappedPick.current = e.pointerType === "touch" ? id : "";
                    press(e, connecting ? "link" : "pick", id);
                  }}
                  onClick={pick}
                  onKeyDown={(e) => keys(e, id, "pick")}
                >
                  <span>{selectedSet.has(id) ? "✓" : ""}</span>
                  {!owner && "划选"}
                </button>
                {owner && (
                  <button
                    className={"studioHandle" + (draggable ? " canMove" : "")}
                    title={draggable ? "拖到日期上排期" : "选择任务"}
                    aria-label={(draggable ? "拖动 " : "选择 ") + name}
                    disabled={!enabled || connecting}
                    onPointerDown={(e) => {
                      if (draggable) press(e, "handle", id);
                    }}
                    onKeyDown={(e) => {
                      if (draggable) keys(e, id, "handle");
                    }}
                    onClick={select}
                  >
                    <GripVertical size={15} />
                  </button>
                )}
              </div>
            )}
          </div>
          <button
            className="studioRank"
            title="拖动或按上下方向键调整优先级"
            aria-label={"调整优先级 " + name}
            disabled={!enabled || connecting}
            onPointerDown={(e) => press(e, "rank", id)}
            onKeyDown={(e) => keys(e, id, "rank")}
            onClick={select}
          >
            <ArrowUpDown size={12} />
            {String(ranks.get(id)! + 1).padStart(2, "0")}
          </button>
          <button
            className="studioName"
            aria-current={current || undefined}
            data-studio-end={id}
            title={text}
            onClick={(e) => {
              if (connecting || folding) select();
              else actions.details(id, e.detail === 0);
            }}
            onPointerDown={(e) => {
              if (connecting && !folding) press(e, "link", id);
            }}
          >
            <strong>{name}</strong>
            <small>
              {!folding && releaseNote ? releaseNote + " · " : ""}
              {status}
            </small>
          </button>
          <button
            className="studioOwner"
            aria-label={"分人 " + name}
            disabled={!enabled || !!blocked}
            title={owner ? view.person(owner.id) : "选择负责人"}
            onClick={() => (fix ? actions.fix(id) : actions.assign(id))}
          >
            {owner ? (
              <>
                <Avatar p={owner} size={21} />
                <span>{view.person(owner.id)}</span>
              </>
            ) : (
              <>
                <Plus size={13} />
                分人
              </>
            )}
          </button>
        </div>
        <div style={cellStyle} className="studioTimeline" data-axis-track="">
          {before && <div className="studioOld" style={geometry(before)} />}
          {b ? (
            <div
              className="studioTrack"
              style={geometry(b)}
              data-studio-end={id}
            >
              <button
                className={[
                  "studioBar",
                  isGhost && "ghost",
                  !from && "emptyBar",
                  fix && "constant",
                  draggable && "canMove",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={text}
                aria-label={text}
                onDoubleClick={(e) => {
                  if (
                    !connecting &&
                    !folding &&
                    !overview &&
                    !fix &&
                    (from || task.owner)
                  ) {
                    e.stopPropagation();
                    actions.details(id, false);
                  }
                }}
                onClick={(e) => {
                  if (connecting) return actions.arm(id);
                  if (overview && from) {
                    actions.select(id);
                    const x = e.detail
                      ? b.x +
                        e.clientX -
                        e.currentTarget.getBoundingClientRect().left
                      : undefined;
                    axis.drill(intervalDay(win, from, to, cell, x));
                  } else if (!enabled || blocked) actions.select(id);
                  else if (fix) actions.fix(id);
                  else if (!from && !task.owner) actions.assign(id);
                  else actions.select(id);
                }}
                onPointerDown={(e) => {
                  if ((connecting && !folding) || draggable)
                    press(e, connecting ? "link" : "move", id);
                }}
                onKeyDown={(e) => {
                  if (draggable) keys(e, id, "move");
                }}
              >
                {!from ? (
                  owner ? (
                    "待落位"
                  ) : (
                    "未排期"
                  )
                ) : overview ? (
                  b.right - b.x > 45 && (
                    <b>
                      {md(from)}
                      {b.right - b.x > 84 && from !== to && " – " + md(to)}
                    </b>
                  )
                ) : fix || folding ? (
                  <b>
                    {b.right - b.x < 145
                      ? fix
                        ? fix.rate
                        : code(no!)
                      : (fix ? fix.rate + " 人日 / 工作日" : name) +
                        " · " +
                        md(from) +
                        " – " +
                        md(to)}
                  </b>
                ) : (
                  days
                    .filter((d) => d >= from && d <= to)
                    .map((d) => {
                      const n = dateLoads.get(d) ?? 0;
                      if (released?.days.has(d))
                        return (
                          <span
                            key={d}
                            className="released"
                            title={
                              d + " · 原计划 " + n + " 人日，已释放，不占用人力"
                            }
                          >
                            {n}
                          </span>
                        );
                      return (
                        <span
                          key={d}
                          title={d + " · " + n + " 人日"}
                          className={
                            (!n ? "pause " : "") +
                            (view.model.errors.get(id)?.some((c) => c.day === d)
                              ? "excess"
                              : "")
                          }
                          style={
                            { "--filled": n * 100 + "%" } as React.CSSProperties
                          }
                        >
                          {n || "·"}
                        </span>
                      );
                    })
                )}
              </button>
              {!overview && !folding && enabled && b.end && (
                <button
                  className="studioPin"
                  title="拖至后续任务，或点击后选择后续项"
                  aria-label={"连接前置 " + ctx.label(id, true)}
                  onPointerDown={(e) => press(e, "link", id)}
                  onClick={() => actions.arm(id)}
                />
              )}
            </div>
          ) : (
            <button
              title={text}
              className={"studioOutside " + (to < days[0] ? "prior" : "later")}
              onClick={() =>
                connecting
                  ? select()
                  : actions.seek(id, to < days[0] ? to : from)
              }
            >
              {to < days[0] ? "← " + md(to) : md(from) + " →"}
            </button>
          )}
          {deadlines.length > 0 && (
            <StudioDeadlines
              dates={deadlines}
              ports={ports.get(box)}
              days={days}
              cell={cell}
              first={first}
              last={last}
            />
          )}
        </div>
      </div>
    );
  };
  const rendered = rows.map(renderRow);
  const hint = drag?.day || (ghost ? start : "");
  return (
    <div
      className={
        "studioView" +
        (connecting ? " connectMode" : "") +
        (overview ? " studioOverview" : "")
      }
      onPointerDown={(e) => {
        const el = e.target as Element;
        if (e.pointerType === "touch") {
          if (
            pressRef.current ||
            el.closest(
              ".studioTimeline,.studioBalance,.studioWires,.studioCalendar",
            )
          )
            axis.touch(
              e,
              undefined,
              pressRef.current ? () => pressRef.current?.takeOver() : undefined,
            );
        } else if (el.matches(".studioTimeline")) axis.grab(e, width);
      }}
      ref={viewport}
      tabIndex={inert ? -1 : undefined}
      style={{ "--studio-gutter": size.gutter + "px" } as React.CSSProperties}
      data-slim-days={(!overview && cell < 40) || undefined}
      onClickCapture={(e) => {
        // A keyboard click can reach a button scrolled out of view without
        // a new focus event. Leave pointer clicks and manual scrolling alone.
        if (e.detail === 0 && e.target === document.activeElement)
          revealFocusedButton(e.currentTarget, size);
      }}
      onFocusCapture={(e) => {
        // Zoom can replace a focused bar with a date link while the reader
        // is scrolling through other rows. Only new navigation should
        // bring that task back into view on the next resize.
        if (scrolledAway.current && axis.replacingFocus.current === e.target)
          return;
        scrolledAway.current = false;
        if (
          e.target.matches(
            ":is(.studioCalendar, .studioTimeline) button:focus-visible",
          )
        )
          revealColumn(e.currentTarget, e.target, size);
        const id =
          e.target.closest<HTMLElement>("[data-studio-task]")?.dataset
            .studioTask;
        if (large && id) setCursor(id);
      }}
      data-gesture-active={drag ? "true" : undefined}
    >
      <div
        className="studioCanvas"
        style={
          {
            width: size.left + width,
            "--col": cell + "px",
            "--row": H + "px",
          } as React.CSSProperties
        }
      >
        <div className="studioHead" inert={inert}>
          <div className="studioLabelHead">
            <span>划选 / 批次</span>
            <span>优先级 · 执行项</span>
            <span>负责人</span>
            <div className="studioWindowLabel">
              {axis.rangeText}
              {overview && <small>点按日期或任务条放大</small>}
            </div>
          </div>
          <div
            className="studioCalendar"
            style={cellStyle}
            tabIndex={0}
            role="group"
            aria-label="日期轴，左右键平移，加减键缩放"
            title="拖动平移 · 滚轮或双指缩放 · 双击空白处查看全局"
            data-axis-ruler=""
            data-touch-axis=""
            data-first={first}
            data-last={last}
            data-cell={cell}
            onKeyDown={axis.keys}
            onDoubleClick={(e) => {
              if (!(e.target as Element).closest("button")) axis.preset("全局");
            }}
            onPointerDown={(e) => {
              if (e.pointerType !== "touch") axis.grab(e);
            }}
          >
            <StudioCalendar
              ticks={ticks}
              ctx={ctx}
              days={days}
              cell={cell}
              first={first}
              last={last}
              hint={hint}
              marks={marks}
              onStart={actions.setStart}
              onZoom={axis.drill}
            />
          </div>
        </div>
        <div ref={grid} className="studioGrid">
          {ticks.map(({ offset, count, date }, i) => (
            <div
              aria-hidden="true"
              key={date}
              className={"studioShade interval" + (i % 2 ? " alternate" : "")}
              style={{ left: size.left + offset * cell, width: count * cell }}
            />
          ))}
          {shades}
          {marks.has(days.length) && (
            <div
              className="studioShade milestone"
              style={{ right: 0, width: 1 }}
            />
          )}
          {hint && hint >= first && hint <= last && win.visible(hint) && (
            <div
              className="studioShade aim"
              style={{
                left: size.left + win.position(hint) * cell,
                width: cell,
              }}
            />
          )}
          {rendered}
          <div
            className="studioWires studioEdges"
            aria-hidden="true"
            data-axis-overlay=""
            style={{ left: size.left, width }}
          >
            <StudioLines
              ctx={view}
              lines={wires}
              folded={collapsed.length > 0}
              cell={cell}
              width={width}
              preview={previewPath}
              inspect={actions.inspect}
            />
          </div>
        </div>
        {person && (
          <div className="studioBalance" inert={inert}>
            <div className="studioLabelHead">
              <b>
                {view.person(person.id)} · {ghost ? "试排后余量" : "剩余人力"}
              </b>
              <small>
                {overview ? "区间最低余量 · 人日" : "人日 / 工作日"}
              </small>
            </div>
            <StudioBalanceCells
              ticks={ticks}
              days={days}
              cell={cell}
              first={first}
              last={last}
              available={available}
              onZoom={axis.drill}
              calendar={view.data.calendar}
            />
          </div>
        )}
      </div>
    </div>
  );
}
function membersForRail(group: string[], folded: boolean) {
  return folded ? group.slice(0, 1) : group;
}
