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
