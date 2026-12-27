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
) {
  const { currentTarget: el, pointerId, clientX } = down;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let moved = false,
    vertical = false;
  el.setPointerCapture(pointerId);
  const originY = down.clientY;
  const measure = (e: PointerEvent) => {
    moved ||= Math.abs(e.clientX - clientX) >= 4;
    vertical ||= Math.abs(e.clientY - originY) >= 4;
  };
  el.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId !== pointerId) return;
      measure(e);
      if (moved) move(e.clientX, e.clientY);
    },
    options,
  );
  const finish = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    controller.abort();
    stop();
    if (e.type !== "pointerup") return;
    measure(e);
    if (moved || vertical) suppressClick(el);
    if (moved) drop(e.clientX, e.clientY);
  };
  el.addEventListener("pointerup", finish, options);
  el.addEventListener("pointercancel", finish, options);
  el.addEventListener("lostpointercapture", finish, options);
}
