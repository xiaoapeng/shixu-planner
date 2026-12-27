import { suppressClick } from "./drag";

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
  zoom: (dir: number, anchor: number, magnification: number) => void;
};

const holdMs = 480;
const slop = 8;
const cancelDistance = 52;

// One owner per touch sequence. A second finger irrevocably ends editing.
// Use a stable capture target: panning can remove the bar under the finger.
export function startTouch(
  root: HTMLElement,
  down: PointerEvent,
  view: () => View,
  edit?: TouchEdit,
) {
  const { pointerId, clientX: x, clientY: y } = down;
  const target = down.target as Element;
  const axis = root.querySelector(".timeRuler,.wavePlot");
  if (!axis) return () => {};
  const { left, width } = axis.getBoundingClientRect();
  if (!width) return () => {};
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
    offset = 0;
  let editing = false;
  const movement = (e: PointerEvent) => {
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
    mode = "cancelled";
    finish();
  }
  const gap = () =>
    Math.hypot(
      first.clientX - second!.clientX,
      first.clientY - second!.clientY,
    );
  function join(e: PointerEvent) {
    if (e.pointerType !== "touch" || e.pointerId === pointerId) return;
    stopEdit();
    if (second || !root.contains(e.target as Node)) return cancel();
    mode = "pinch";
    second = e;
    pinchView = view();
    distance = Math.max(12, gap());
    anchor = Math.min(
      1,
      Math.max(0, ((first.clientX + e.clientX) / 2 - left) / width),
    );
    root.setPointerCapture(pointerId);
    root.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (e.pointerId === pointerId) first = e;
    else if (e.pointerId === second?.pointerId) second = e;
    else return;
    if (mode === "pinch") {
      const scale = Math.max(12, gap()) / distance;
      pinchView.zoom(scale >= 1 ? 1 : -1, anchor, scale);
      return;
    }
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
      const delta = Math.round((-dx * initial.columns) / width);
      if (delta !== offset) initial.pan(delta);
      offset = delta;
    } else if (mode === "held" || mode === "edit") {
      const { along, across } = movement(e);
      if (across > cancelDistance) return cancel();
      if (mode === "held" && along < slop) return;
      mode = "edit";
      edit?.move(e.clientX, e.clientY);
    }
  }
  function end(e: PointerEvent) {
    if (e.pointerId !== pointerId && e.pointerId !== second?.pointerId) return;
    if (e.type !== "pointerup") return cancel();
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
  window.addEventListener("pointerdown", join, options);
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerup", end, options);
  window.addEventListener("pointercancel", end, options);
  root.addEventListener(
    "lostpointercapture",
    (e) => {
      if (e.target === root) end(e);
    },
    options,
  );
  window.addEventListener("blur", cancel, options);
  document.addEventListener("visibilitychange", cancel, options);
  root.addEventListener("contextmenu", (e) => e.preventDefault(), options);
  root.addEventListener(
    "touchmove",
    (e) => {
      if (e.cancelable && (editing || mode === "pinch")) e.preventDefault();
    },
    { ...options, passive: false },
  );
  return cancel;
}
