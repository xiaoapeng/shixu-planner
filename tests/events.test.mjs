import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { connect } from "../portable/sqlite.mjs";
import { planEvents } from "../portable/events.mjs";

class ResponseStream extends EventEmitter {
  chunks = [];
  writeHead(status, headers) {
    this.status = status;
    this.headers = headers;
    return this;
  }
  flushHeaders() {}
  write(text) {
    this.chunks.push(text);
    return true;
  }
  end() {
    this.closed = true;
    this.emit("close");
  }
}

test("独立版仅通知授权工作组，跨 SQLite 连接同步，失权或断开后清理", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"] });
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  const dir = mkdtempSync(join(tmpdir(), "shixu-events-"));
  const path = join(dir, "test.sqlite");
  const db = connect(path);
  const other = connect(path);
  const events = planEvents(db);
  t.after(() => {
    events.stop();
    db.close();
    other.close();
    rmSync(dir, { recursive: true });
  });
  for (const id of ["a", "b"])
    await db.write(
      "INSERT INTO teams (id,name,revision,data,members,history) VALUES (?,?,1,'{}',?,'[]')",
      id,
      id,
      JSON.stringify([{ id: "owner" }]),
    );
  const owner = () => ({ id: "owner" });
  const denied = new ResponseStream();
  await events.open(denied, "a", () => ({ id: "visitor" }));
  assert.equal(denied.status, 403);
  const stream = new ResponseStream();
  await events.open(stream, "a", owner);
  assert.equal(stream.status, 200);
  const bump = "UPDATE teams SET revision=revision+1 WHERE id=?";
  await other.write(bump, "b");
  await tick(200);
  assert.deepEqual(stream.chunks, []);
  await other.write(bump, "a");
  await tick(200);
  assert.deepEqual(stream.chunks, ["data: changed\n\n"]);
  await db.write(bump, "a");
  await setImmediate();
  assert.equal(stream.chunks.length, 2);
  const disconnected = new ResponseStream();
  await events.open(disconnected, "a", owner);
  disconnected.emit("close");
  await other.write(
    "UPDATE teams SET members='[]',revision=revision+1 WHERE id='a'",
  );
  await tick(200);
  assert.equal(stream.closed, true);
  assert.equal(stream.chunks.at(-1), "data: changed\n\n");
  assert.deepEqual(disconnected.chunks, []);
  let session = owner();
  const expired = new ResponseStream();
  await events.open(expired, "b", () => session);
  await tick(15000);
  assert.deepEqual(expired.chunks, [": ping\n\n"]);
  session = null;
  await tick(15000);
  assert.equal(expired.closed, true);
  assert.equal(expired.chunks.at(-1), "data: changed\n\n");
  const pending = new ResponseStream();
  await events.open(pending, "b", owner);
  events.stop();
  assert.equal(pending.closed, true);
});

test("统一服务只订阅一次数据库，关闭手机不会断开电脑或公网事件流", async (t) => {
  const db = connect();
  const subscribe = t.mock.method(db, "onCommit");
  const events = planEvents(db);
  t.after(() => {
    events.stop();
    db.close();
  });
  await db.write(
    "INSERT INTO teams (id,name,revision,data,members,history) VALUES ('demo','demo',1,'{}',?,'[]')",
    JSON.stringify([{ id: "owner" }]),
  );
  const desktop = events.channel(),
    mobile = events.channel(),
    publicSite = events.channel();
  const [a, b, c, pending] = Array.from(
    { length: 4 },
    () => new ResponseStream(),
  );
  const who = () => ({ id: "owner" });
  await Promise.all([
    desktop.open(a, "demo", who),
    mobile.open(b, "demo", who),
    publicSite.open(c, "demo", who),
  ]);
  assert.equal(subscribe.mock.callCount(), 1);
  const opening = mobile.open(pending, "demo", who);
  mobile.stop();
  await opening;
  assert.equal(pending.status, 403);
  assert.equal(b.closed, true);
  await db.write("UPDATE teams SET revision=revision+1 WHERE id='demo'");
  await setImmediate();
  assert.deepEqual(a.chunks, ["data: changed\n\n"]);
  assert.deepEqual(c.chunks, a.chunks);
  assert.deepEqual(b.chunks, []);
  events.stop();
  assert.ok(a.closed && c.closed);
});
