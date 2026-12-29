import test from "node:test";
import assert from "node:assert/strict";
import { subscribePlan } from "../src/ui/sync.ts";

test("推送重连补读、断线轮询、切换回前台同步、卸载清理", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const streams = [];
  const ticks = [];
  let reads = 0;
  const doc = new EventTarget();
  const win = new EventTarget();
  const stop = subscribePlan(
    "demo",
    () => reads++,
    (live) => ticks.push(live),
    doc,
    win,
    (url) => {
      const stream = {
        url,
        close() {
          this.closed = true;
        },
      };
      streams.push(stream);
      return stream;
    },
  );
  const first = streams[0];
  assert.equal(first.url, "/api/events?group=demo");
  first.onopen();
  assert.equal(reads, 1);
  first.onmessage();
  assert.equal(reads, 2);
  t.mock.timers.tick(2500);
  assert.equal(reads, 2);
  first.onerror();
  t.mock.timers.tick(2500);
  assert.equal(reads, 3);
  first.onopen();
  assert.equal(reads, 4);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.ok(first.closed);
  t.mock.timers.tick(20000);
  assert.equal(reads, 4);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(reads, 5);
  assert.equal(streams.length, 2);
  streams[1].onopen();
  win.dispatchEvent(new Event("focus"));
  assert.equal(reads, 7);
  stop();
  assert.ok(streams[1].closed);
  win.dispatchEvent(new Event("focus"));
  t.mock.timers.tick(20000);
  assert.equal(reads, 7);
  assert.ok(ticks.includes(false));
});

test("连续重连失败不推迟轮询，后台暂停，重新打开事件流后恢复低频检查", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const doc = new EventTarget();
  const streams = [];
  const states = [];
  let reads = 0;
  const stop = subscribePlan(
    "demo",
    () => reads++,
    (live) => states.push(live),
    doc,
    new EventTarget(),
    () => {
      const stream = { close() {} };
      streams.push(stream);
      return stream;
    },
  );
  const [first] = streams;
  first.onopen();
  first.onerror();
  for (let i = 0; i < 10; i++) {
    t.mock.timers.tick(500);
    first.onerror();
  }
  assert.equal(reads, 3);
  assert.deepEqual(states, [false, true, false]);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(5000);
  assert.equal(reads, 3);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  first.onopen();
  t.mock.timers.tick(2500);
  assert.equal(reads, 5);
  streams[1].onopen();
  first.onerror();
  t.mock.timers.tick(14999);
  assert.equal(reads, 6);
  t.mock.timers.tick(1);
  assert.equal(reads, 7);
  stop();
  t.mock.timers.tick(15000);
  assert.equal(reads, 7);
});

test("没有事件通道时继续检查版本", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let reads = 0;
  const stop = subscribePlan(
    "demo",
    () => reads++,
    () => {},
    new EventTarget(),
    new EventTarget(),
  );
  t.mock.timers.tick(5000);
  assert.equal(reads, 2);
  stop();
});

test("慢速轮询按收包续期，跨块 UTF-8 正确，收到部分内容后挂起仍超时", async (t) => {
  const { pollPlan } = await import("../src/ui/api.ts");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  let stream;
  const headers = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async (_, { signal }) => {
    await headers.promise;
    return new Response(
      new ReadableStream({
        start(c) {
          stream = c;
          signal.addEventListener("abort", () => c.error(signal.reason), {
            once: true,
          });
        },
      }),
    );
  });
  const controller = new AbortController();
  const read = pollPlan({ group: "demo" }, controller);
  const payload = new TextEncoder().encode('{"text":"任务"}');
  t.mock.timers.tick(12000);
  headers.resolve();
  await settle();
  for (const part of [
    payload.slice(0, 10),
    payload.slice(10, 13),
    payload.slice(13),
  ]) {
    t.mock.timers.tick(12000);
    assert.equal(controller.signal.aborted, false);
    stream.enqueue(part);
    await settle();
  }
  stream.close();
  assert.deepEqual(await read, { text: "任务" });
  const next = new AbortController();
  const stalled = pollPlan({ group: "demo" }, next);
  await settle();
  t.mock.timers.tick(10000);
  stream.enqueue(payload.slice(0, 3));
  await settle();
  t.mock.timers.tick(14999);
  assert.equal(next.signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(next.signal.aborted, true);
  await assert.rejects(stalled, { name: "AbortError" });
  assert.equal(controller.signal.aborted, false);
});
