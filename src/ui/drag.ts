// A touch click can arrive well after pointerup. A new press always starts clean.
export function suppressClick(el: HTMLElement) {
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  el.addEventListener("pointerdown", () => controller.abort(), options);
  el.addEventListener(
    "click",
    (event) => {
      controller.abort();
      if (!event.detail) return; // Keyboard activation
      event.preventDefault();
      event.stopPropagation();
    },
    options,
  );
}

export function trackDrag(
  down: {
    currentTarget: HTMLElement;
    pointerId: number;
    clientX: number;
    clientY: number;
  },
  move: (x: number, y: number) => void,
  drop: (x: number, y: number) => void,
  stop: () => void,
  deferCapture = false,
) {
  const { currentTarget: el, pointerId, clientX } = down;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let moved = false,
    vertical = false;
  if (!deferCapture) el.setPointerCapture(pointerId);
  const originY = down.clientY;
  const measure = (e: PointerEvent) => {
    moved ||= Math.abs(e.clientX - clientX) >= 4;
    vertical ||= Math.abs(e.clientY - originY) >= 4;
  };
  // Ruler buttons must still receive a normal click. Only capture the
  // stable parent once a drag is established, as ticks can then be replaced.
  function follow(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    measure(e);
    if (!moved) return;
    if (deferCapture && !el.hasPointerCapture(pointerId))
      el.setPointerCapture(pointerId);
    move(e.clientX, e.clientY);
  }
  const cancel = () => {
    if (controller.signal.aborted) return false;
    controller.abort();
    stop();
    if (moved || vertical) suppressClick(el);
    if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
    return moved;
  };
  const finish = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    measure(e);
    cancel();
    if (e.type !== "pointerup") return;
    if (moved) drop(e.clientX, e.clientY);
  };
  const doc = el.ownerDocument;
  doc.defaultView?.addEventListener("blur", cancel, options);
  doc.addEventListener("visibilitychange", cancel, options);
  if (deferCapture) {
    doc.addEventListener("pointermove", follow, options);
    doc.addEventListener("pointerup", finish, options);
    doc.addEventListener("pointercancel", finish, options);
  } else {
    el.addEventListener("pointermove", follow, options);
    el.addEventListener("pointerup", finish, options);
    el.addEventListener("pointercancel", finish, options);
  }
  el.addEventListener("lostpointercapture", finish, options);
  // Detached nodes no longer receive the capture-loss event themselves.
  doc.addEventListener("lostpointercapture", finish, options);
  return cancel;
}
