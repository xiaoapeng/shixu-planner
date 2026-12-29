import test from "node:test";
import assert from "node:assert/strict";
import {
  confirmPlanWrite,
  matchesSave,
  pendingSaveMatcher,
  readForConfirmation,
  UnconfirmedSave,
} from "../src/ui/planSave.ts";
import { api } from "../src/ui/api.ts";
import { sample } from "../src/domain/sample.ts";
import { validate } from "../src/server/validate.ts";

const before = { id: "team", me: { id: "viewer" }, revision: 10 };
const data = sample();
const task = data.projects[0].features[0].tasks[0];
task.name = "  联调验证 ";
task.kind = " 研发 ";
task.description = "保留换行  \n";
task.role = undefined;
const action = "编辑执行项 · 联调验证";
const writeId = crypto.randomUUID();
const latest = {
  ...before,
  confirmedWrite: writeId,
  revision: 11,
  history: [{ action }],
  data: validate(data),
};
const check = (state) => matchesSave(before, state, data, action, writeId);

test("重复补读同版计划复用相同正文，权限和反馈始终取最新值", async (t) => {
  const start = {
    ...latest,
    admin: true,
    work: { person: "p2" },
    baselines: { alpha: {} },
  };
  let server = { ...start, admin: false, work: { person: "p1" } };
  t.mock.method(globalThis, "fetch", () => Response.json(server));
  let current = start;
  for (let n = 0; n < 10; n++) {
    current = await readForConfirmation(current);
    assert.ok(current.data === start.data);
    assert.ok(current.baselines === start.baselines);
    assert.equal(current.admin, false);
    assert.equal(current.work.person, "p1");
  }
  for (const patch of [{ revision: 12 }, { me: { id: "other" } }]) {
    server = { ...start, ...patch };
    assert.ok((await readForConfirmation(start)).data !== start.data);
  }
  server = JSON.parse(JSON.stringify(start));
  server.data.projects[0].name += "还原";
  assert.deepEqual((await readForConfirmation(start)).data, server.data);
});

test("同版的多次断网提交独立核对，保留提交时内容并拒绝相同编号的不同结果", () => {
  const base = { ...before, data: sample() };
  for (const description of ["", "第一笔🚀", "第二笔🚁", "第二笔🚁\n"]) {
    const draft = structuredClone(data);
    const t = draft.projects[0].features[0].tasks[0];
    t.description = description;
    const id = crypto.randomUUID();
    const match = pendingSaveMatcher(base, draft, action, id);
    const saved = {
      ...latest,
      confirmedWrite: id,
      data: structuredClone(draft),
    };
    t.description += "后续编辑";
    assert.ok(match(saved));
    assert.ok(!match({ ...saved, confirmedWrite: writeId }));
    assert.ok(!match({ ...saved, data: draft }));
    assert.ok(!match({ ...saved, revision: 12 }));
  }
});

test("小计划保存与方案发布按上传进度续时，重复字节数不续时，已知拒绝保留原状态", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  const requests = [];
  class Upload {
    static HEADERS_RECEIVED = 2;
    upload = {};
    open() {}
    setRequestHeader() {}
    send(body) {
      assert.ok(Buffer.byteLength(body) < 128 * 1024);
      sent.push(JSON.parse(body).op);
      requests.push(this);
    }
    abort() {
      this.aborted = true;
      this.onabort();
      this.onloadend();
    }
  }
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "XMLHttpRequest",
  );
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "XMLHttpRequest", original);
    else delete globalThis.XMLHttpRequest;
  });
  globalThis.XMLHttpRequest = Upload;
  t.mock.method(globalThis, "fetch", () => new Promise(() => {}));
  for (const op of ["save", "publish"]) {
    const result = api(op, {
      data,
      viewer: before.me.id,
      writeId,
      action,
      reason: action,
    });
    const xhr = requests.shift();
    assert.ok(xhr, op);
    for (const loaded of [100, 200, 300]) {
      t.mock.timers.tick(8000);
      assert.ok(!xhr.aborted);
      xhr.upload.onprogress({ loaded });
    }
    if (op === "publish") {
      xhr.status = 409;
      xhr.readyState = Upload.HEADERS_RECEIVED;
      xhr.onreadystatechange();
    }
    t.mock.timers.tick(8000);
    xhr.upload.onprogress({ loaded: 300 });
    t.mock.timers.tick(7000);
    assert.ok(xhr.aborted);
    await assert.rejects(
      result,
      op === "publish" ? { status: 409 } : { name: "AbortError" },
    );
  }
  assert.deepEqual(sent, ["save", "publish"]);
});

test("任务执行和权限绑定操作回执挂起时结束等待，任何写入只发一次", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  let signal;
  t.mock.method(globalThis, "fetch", (_, init) => {
    calls.push(JSON.parse(init.body).op);
    signal = init.signal;
    return new Promise((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });
  });
  const actions = [
    "progress",
    "logEffort",
    "transition",
    "accept",
    "verifyEffort",
    "bind",
  ];
  for (const op of actions) {
    const request = api(op, { group: "demo" });
    t.mock.timers.tick(14999);
    assert.equal(signal?.aborted, false);
    t.mock.timers.tick(1);
    await assert.rejects(request, { name: "AbortError" });
  }
  assert.deepEqual(calls, actions);
});

test("保存回执停传后只读回一次，不重发写入，明确拒绝仍按原状态处理", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  let status, signal;
  t.mock.method(globalThis, "fetch", (_, init) => {
    const op = JSON.parse(init.body).op;
    calls.push(op);
    if (op === "read") return Response.json(latest);
    signal = init.signal;
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"data":'));
          signal?.addEventListener("abort", () => c.error(signal.reason), {
            once: true,
          });
        },
      }),
      { status },
    );
  });
  for (status of [200, 409, 403]) {
    calls.length = 0;
    const result = confirmPlanWrite(
      api("save", { data, action, viewer: before.me.id, writeId }),
      before,
      data,
      action,
      writeId,
    );
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(15000);
    assert.equal(signal?.aborted, true);
    if (status === 200) {
      assert.ok(check(await result));
      assert.deepEqual(calls, ["save", "read"]);
    } else {
      await assert.rejects(result, { status });
      assert.deepEqual(calls, ["save"]);
    }
  }
});

test("保存补读只限制停传时长，超时不重发写入，慢速到达的完整计划仍可核对", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const calls = [];
  let signal, stream;
  t.mock.method(globalThis, "fetch", (_, init) => {
    signal = init.signal;
    calls.push(JSON.parse(init.body).op);
    if (calls.length === 1)
      return new Promise((_, reject) =>
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      );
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
  const waiting = readForConfirmation(before);
  t.mock.timers.tick(15000);
  assert.equal(signal?.aborted, true);
  await assert.rejects(waiting, UnconfirmedSave);
  const partial = readForConfirmation(before);
  await settle();
  const bytes = new TextEncoder().encode(JSON.stringify(latest));
  stream.enqueue(bytes.slice(0, 100));
  await settle();
  t.mock.timers.tick(10000);
  stream.enqueue(new Uint8Array());
  await settle();
  t.mock.timers.tick(5000);
  assert.equal(signal.aborted, true);
  await assert.rejects(partial, UnconfirmedSave);
  const slow = readForConfirmation(before);
  await settle();
  for (const chunk of [
    bytes.slice(0, 100),
    bytes.slice(100, 200),
    bytes.slice(200),
  ]) {
    t.mock.timers.tick(8500);
    stream.enqueue(chunk);
    await settle();
  }
  stream.close();
  assert.ok(check(await slow));
  t.mock.timers.tick(16000);
  assert.equal(signal.aborted, false);
  assert.deepEqual(calls, ["read", "read", "read"]);
});

test("保存回读允许服务端调整字段顺序、去掉名称两端空格和省略可选字段", () => {
  assert.ok(check(latest));
});
test("保存回读不跨用户、工作组、操作或版本确认", () => {
  for (const patch of [
    { confirmedWrite: undefined },
    { confirmedWrite: crypto.randomUUID() },
    { me: { id: "other" } },
    { id: "other" },
    { revision: 10 },
    { revision: 12 },
    { history: [] },
    { history: [{ action: "另一笔变更" }] },
  ])
    assert.equal(check({ ...latest, ...patch }), false);
});
test("同名同版本仍需核对节点编号、描述原文、顺序与其他项目", () => {
  for (const change of [
    (d, t) => (t.id = "another"),
    (d, t) => (t.description = t.description.trim()),
    (d) => d.projects[0].features[0].tasks.reverse(),
    (d) => (d.projects[1].name += "改"),
  ]) {
    const other = structuredClone(latest);
    change(other.data, other.data.projects[0].features[0].tasks[0]);
    assert.equal(check(other), false);
  }
});
