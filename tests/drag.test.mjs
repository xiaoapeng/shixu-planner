import test from "node:test";
import assert from "node:assert/strict";
import { trackDrag } from "../src/ui/drag.ts";

function fixture() {
  const button = new EventTarget();
  const doc = new EventTarget();
  doc.defaultView = new EventTarget();
  button.ownerDocument = doc;
  let captured = false;
  button.setPointerCapture = () => (captured = true);
  button.hasPointerCapture = () => captured;
  button.releasePointerCapture = () => (captured = false);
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
  return { emit, drops, doc, button };
}

test("窗口失焦或页面隐藏会取消捕获，迟到的松手不能保存", () => {
  for (const event of ["blur", "visibilitychange"]) {
    const { emit, drops, doc, button } = fixture();
    emit("pointermove", 55);
    (event === "blur" ? doc.defaultView : doc).dispatchEvent(new Event(event));
    assert.equal(button.hasPointerCapture(), false);
    emit("pointerup", 55);
    assert.deepEqual(drops, []);
    emit("pointerdown", 10);
    emit("pointerup", 65);
    assert.deepEqual(drops, [65]);
  }
});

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

test("日期尺移除时可在捕获前或平移中取消，后续指针事件不再触发移动和落位", () => {
  for (const started of [false, true]) {
    const doc = new EventTarget();
    const ruler = new EventTarget();
    ruler.ownerDocument = doc;
    let captured = false;
    ruler.setPointerCapture = () => (captured = true);
    ruler.hasPointerCapture = () => captured;
    ruler.releasePointerCapture = () => (captured = false);
    const log = [];
    const send = (type, x) =>
      doc.dispatchEvent(
        Object.assign(new Event(type), {
          pointerId: 1,
          clientX: x,
          clientY: 20,
        }),
      );
    const cancel = trackDrag(
      { currentTarget: ruler, pointerId: 1, clientX: 0, clientY: 20 },
      (x) => log.push(x),
      () => log.push("drop"),
      () => log.push("stop"),
      true,
    );
    if (started) send("pointermove", 40);
    assert.equal(captured, started);
    assert.equal(cancel(), started);
    assert.equal(cancel(), false);
    send("pointermove", 80);
    send("pointerup", 96);
    assert.equal(captured, false);
    assert.deepEqual(log, started ? [40, "stop"] : ["stop"]);
  }
});
