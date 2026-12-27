import test from "node:test";
import assert from "node:assert/strict";
import { trackDrag } from "../src/ui/drag.ts";

function fixture() {
  const button = new EventTarget();
  button.setPointerCapture = () => {};
  const emit = (type, x, detail = 1, y = 20) =>
    button.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), {
        clientX: x,
        clientY: y,
        pointerId: 1,
        detail,
      }),
    );
  const drops = [];
  button.addEventListener("pointerdown", (e) =>
    trackDrag(
      e,
      () => {},
      (x) => drops.push(x),
      () => {},
    ),
  );
  emit("pointerdown", 10);
  return { emit, drops };
}

test("拖动后延迟派发的点击不能打开编辑器，下次单击正常", async () => {
  const { emit, drops } = fixture();
  emit("pointermove", 40);
  emit("pointerup", 55);
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(emit("click", 55), false);
  emit("pointerdown", 55);
  emit("pointerup", 56);
  assert.equal(emit("click", 56), true);
  assert.deepEqual(drops, [55]);
});

test("拖回原位也不弹窗，键盘激活与下一次单击不受影响", () => {
  const { emit } = fixture();
  emit("pointermove", 60);
  emit("pointerup", 10);
  assert.equal(emit("click", 10), false);
  emit("pointerdown", 10);
  emit("pointerup", 50);
  assert.equal(emit("click", 0, 0), true);
  emit("pointerdown", 50);
  emit("pointerup", 10);
  emit("pointerdown", 10);
  emit("pointerup", 10);
  assert.equal(emit("click", 10), true);
});

test("仅上下拖动不改期也不弹窗", () => {
  const { emit, drops } = fixture();
  emit("pointermove", 11, 1, 50);
  emit("pointerup", 11, 1, 50);
  assert.equal(emit("click", 11), false);
  assert.deepEqual(drops, []);
});

test("触摸取消或失去捕获时不提交", () => {
  for (const event of ["pointercancel", "lostpointercapture"]) {
    const { emit, drops } = fixture();
    emit("pointermove", 55);
    emit(event, 55);
    emit("pointerup", 55);
    assert.deepEqual(drops, []);
  }
});
