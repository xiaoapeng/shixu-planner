import { suppressClick } from "./drag.ts";

export type TouchEdit = {
  vertical?: boolean;
  hold: () => void;
  move: (x: number, y: number) => void;
  drop: (x: number, y: number) => void;
  stop: () => void;
};

type View = {
  columns: number;
  pan: (steps: number) => void;
  zoom: (
    dir: number,
    anchor: number,
    magnification: number,
    pivotX: number,
  ) => void;
};

const holdMs = 480;
const slop = 8;
const cancelDistance = 52;
type Point = Pick<PointerEvent, "clientX" | "clientY">;

// One owner per touch sequence. A second finger irrevocably ends editing.
// Use a stable capture target: panning can remove the bar under the finger.
export function startTouch(
  root: HTMLElement,
  down: PointerEvent,
  view: () => View,
  edit?: TouchEdit,
  takeOverDrag?: () => void,
) {
  const { pointerId, clientX: x, clientY: y } = down;
  const target = down.target as Element;
  const ruler = () =>
    root
      .querySelector(".timeRuler,.wavePlot,[data-touch-axis]")
      ?.getBoundingClientRect();
  const panWidth = ruler()?.width ?? 0;
  if (!panWidth) return () => false;
  const controller = new AbortController();
  const options = { signal: controller.signal, capture: true };
  let mode: "pending" | "pan" | "held" | "edit" | "pinch" | "cancelled" =
    "pending";
  let first = down;
  let second: PointerEvent | undefined;
  const initial = view();
  let pinchView = initial;
  let distance = 0,
    anchor = 0,
    pivotX = 0,
    offset = 0;
  let editing = false;
  let contact: number | undefined;
  let lastMove: Point | undefined;
  const movement = (e: Point) => {
    const dx = Math.abs(e.clientX - x),
      dy = Math.abs(e.clientY - y);
    return edit?.vertical
      ? { along: dy, across: dx }
      : { along: dx, across: dy };
  };
  const timer = edit
    ? window.setTimeout(() => {
        if (mode !== "pending" || !target.isConnected || !root.isConnected)
          return;
        mode = "held";
        editing = true;
        root.setPointerCapture(pointerId);
        edit.hold();
      }, holdMs)
    : undefined;

  function stopEdit() {
    clearTimeout(timer);
    if (editing) edit?.stop();
    editing = false;
  }
  function finish() {
    if (controller.signal.aborted) return;
    controller.abort();
    stopEdit();
    if (mode !== "pending") suppressClick(root);
  }
  function cancel() {
    if (controller.signal.aborted) return false;
    const active = mode !== "pending";
    mode = "cancelled";
    finish();
    return active;
  }
  const gap = () =>
    Math.hypot(
      first.clientX - second!.clientX,
      first.clientY - second!.clientY,
    );
  function join(e: PointerEvent) {
    if (e.pointerType !== "touch" || e.pointerId === pointerId) return;
    stopEdit();
    // A control with its own single-finger drag (e.g. a studio bar)
    // must drop its preview and capture before the second finger zooms.
    takeOverDrag?.();
    if (second || !root.contains(e.target as Node)) return cancel();
    // Dragging to an edge may have scrolled the ruler since the first
    // contact. Measure it once at takeover and keep this pivot for the pinch.
    const rect = ruler();
    if (!rect?.width) return cancel();
    mode = "pinch";
    second = e;
    pinchView = view();
    distance = Math.max(12, gap());
    pivotX = (first.clientX + e.clientX) / 2;
    anchor = Math.min(1, Math.max(0, (pivotX - rect.left) / rect.width));
    root.setPointerCapture(pointerId);
    root.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (e.pointerId === pointerId) first = e;
    else if (e.pointerId === second?.pointerId) second = e;
    else return;
    if (mode === "pinch") {
      const scale = Math.max(12, gap()) / distance;
      pinchView.zoom(scale >= 1 ? 1 : -1, anchor, scale, pivotX);
      return;
    }
    if (takeOverDrag) return;
    const dx = e.clientX - x,
      dy = e.clientY - y;
    if (mode === "pending") {
      if (Math.hypot(dx, dy) < slop) return;
      clearTimeout(timer);
      if (Math.abs(dy) >= Math.abs(dx)) return cancel();
      mode = "pan";
      root.setPointerCapture(pointerId);
    }
    if (mode === "pan") {
      const delta = Math.round((-dx * initial.columns) / panWidth);
      if (delta !== offset) initial.pan(delta);
      offset = delta;
    } else if (editing) moveEdit(e);
  }
  function moveEdit(e: Point) {
    const { along, across } = movement(e);
    if (across > cancelDistance) return cancel();
    if (mode === "held" && along < slop) return;
    if (lastMove?.clientX === e.clientX && lastMove.clientY === e.clientY)
      return;
    mode = "edit";
    lastMove = e;
    edit?.move(e.clientX, e.clientY);
  }
  function end(e: PointerEvent) {
    if (e.pointerId !== pointerId && e.pointerId !== second?.pointerId) return;
    if (e.type !== "pointerup") return cancel();
    release(e);
  }
  function release(e: Point) {
    if (mode === "pending" && Math.hypot(e.clientX - x, e.clientY - y) >= slop)
      return cancel();
    const { along, across } = movement(e);
    const commit =
      mode === "edit" &&
      across <= cancelDistance &&
      along >= slop &&
      root.isConnected;
    finish();
    if (commit) edit?.drop(e.clientX, e.clientY);
  }
  // Some mobile browsers keep delivering TouchEvents after pointer moves
  // stop. Both streams belong to one gesture and finish() removes both.
  // Touch.identifier and PointerEvent.pointerId are different namespaces.
  function nativeTouch(e: TouchEvent) {
    if (mode === "pinch") {
      if (e.type === "touchmove" && e.cancelable) e.preventDefault();
      return;
    }
    if (!edit) return;
    if (e.touches.length > 1) return cancel();
    if (e.type === "touchstart") {
      contact = e.touches[0].identifier;
      return;
    }
    const point = e.changedTouches[0];
    if (!point || (contact !== undefined && point.identifier !== contact))
      return;
    if (e.type === "touchcancel") return cancel();
    if (e.type === "touchend") return release(point);
    if (!editing) {
      if (Math.hypot(point.clientX - x, point.clientY - y) >= slop)
        clearTimeout(timer);
      return;
    }
    if (e.cancelable) e.preventDefault();
    moveEdit(point);
  }
  window.addEventListener("pointerdown", join, options);
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerup", end, options);
  window.addEventListener("pointercancel", end, options);
  root.addEventListener(
    "lostpointercapture",
    (e) => {
      if (
        e.target !== root ||
        (e.pointerId !== pointerId && e.pointerId !== second?.pointerId)
      )
        return;
      // Chrome releases pointer capture just before delivering touchend.
      // Allow that same input turn to finish, never commit on capture loss.
      if (editing && contact !== undefined) {
        window.setTimeout(() => {
          if (!controller.signal.aborted) cancel();
        }, 0);
      } else cancel();
    },
    options,
  );
  // Replacing or hiding a focused placement button also emits blur.
  // Only losing the window itself should cancel the gesture.
  window.addEventListener("blur", cancel, { signal: controller.signal });
  document.addEventListener("visibilitychange", cancel, options);
  root.addEventListener("contextmenu", (e) => e.preventDefault(), options);
  root.addEventListener("touchstart", nativeTouch, options);
  root.addEventListener("touchmove", nativeTouch, {
    ...options,
    passive: false,
  });
  root.addEventListener("touchend", nativeTouch, options);
  root.addEventListener("touchcancel", nativeTouch, options);
  return cancel;
}
