import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const mode = process.argv[2] || "same",
  N = +(process.argv[3] || 2500),
  end = process.argv[4] || "retry";
const sleep = (t) => new Promise((r) => setTimeout(r, t));
const start = Date.now(),
  log = (v) =>
    console.log(
      JSON.stringify({
        time: +((Date.now() - start) / 1000).toFixed(2),
        mode,
        N,
        ...v,
      }),
    );
await withGroup(async ({ page, group, url, read, seed }) => {
  const d = sample(),
    [p, q] = d.projects;
  d.projects = [p, q];
  d.calendar = {};
  for (const [i, pr] of [p, q].entries()) {
    pr.features = [];
    pr.rootTasks = Array.from({ length: i ? N - 5 : 5 }, (_, j) => ({
      id: "p" + i + "t" + j,
      name: "测试项目" + i + "-" + j,
      owner: "",
      days: 1,
      start: "",
      rate: 1,
      description:
        "核对合成样例，注明项目范围和交付日期，跟踪问题和反馈，确认验收记录。" +
        i +
        "-" +
        j,
    }));
  }
  await seed(d);
  log({
    bytes: Buffer.byteLength(JSON.stringify(d)),
    browser: page.context().browser().version(),
    end,
  });
  page.setDefaultTimeout(30000);
  const dev = await page.context().newCDPSession(page);
  await dev.send("HeapProfiler.enable");
  await page.addInitScript(() => {
    const list = {},
      total = {};
    function watch(k, obj) {
      if (!obj || typeof obj !== "object") return;
      let seq = (total[k] = (total[k] || 0) + 1);
      (list[k] ??= []).push({ seq, ref: new WeakRef(obj) });
    }
    const read = Response.prototype.json;
    function record(v) {
      if (v?.data?.projects?.length === 2 && v.me) {
        watch("state", v);
        watch("plan", v.data);
        watch("tail", v.data.projects[1].rootTasks.at(-1));
      }
      return v;
    }
    Response.prototype.json = async function (...args) {
      return record(await read.apply(this, args));
    };
    const parse = JSON.parse;
    JSON.parse = function (...args) {
      return record(parse.apply(this, args));
    };
    const clone = structuredClone;
    window.structuredClone = function (...args) {
      const obj = clone.apply(this, args);
      if (obj?.projects?.length === 2) {
        watch("clone", obj);
        watch("cloneTail", obj.projects[1].rootTasks.at(-1));
      }
      return obj;
    };
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (...args) {
      watch("xhr", this);
      return send.apply(this, args);
    };
    window.stats = () => {
      const live = {},
        ids = {};
      for (const k in list) {
        list[k] = list[k].filter((v) => v.ref.deref());
        live[k] = list[k].length;
        ids[k] = list[k]
          .map((v) => v.seq)
          .slice(0, 3)
          .concat(
            list[k].length > 3 ? list[k].slice(-2).map((v) => v.seq) : [],
          );
      }
      return {
        total,
        live,
        ids,
        dlg: document.querySelectorAll("dialog").length,
        dom: document.querySelectorAll("*").length,
      };
    };
  });
  let warming = true,
    restore = false,
    post = false,
    reads = 0,
    saves = 0,
    errors = 0,
    polls = 0;
  await page.route("**/api/plan", async (route) => {
    const op = route.request().postDataJSON()?.op;
    if (op === "save") {
      saves++;
      if (restore || mode === "ok") return route.continue();
      if (warming || mode === "reject")
        return route.fulfill({ status: 400, json: { error: "测试拒绝" } });
      post = true;
      return route.abort("failed");
    }
    if (op === "read") {
      reads++;
      if (post) {
        post = false;
        if (mode === "fail") {
          errors++;
          return route.abort("failed");
        }
      }
    }
    if (op === "poll") polls++;
    return route.continue();
  });
  const gc = async (label) => {
    await sleep(450);
    const pre = (await dev.send("Runtime.getHeapUsage")).usedSize;
    await dev.send("Runtime.discardConsoleEntries");
    await dev.send("HeapProfiler.collectGarbage");
    await sleep(100);
    await dev.send("HeapProfiler.collectGarbage");
    await sleep(80);
    const heap = await dev.send("Runtime.getHeapUsage"),
      dom = await dev.send("Memory.getDOMCounters");
    const listeners = (
      await dev.send("Runtime.evaluate", {
        includeCommandLineAPI: true,
        returnByValue: true,
        expression:
          "[window,document].map(t=>Object.values(getEventListeners(t)).reduce((n,l)=>n+l.length,0))",
      })
    ).result.value;
    const info = await page.evaluate(() => window.stats());
    log({
      label,
      saves,
      reads,
      errors,
      polls,
      before: Math.round(pre / 1024),
      kb: Math.round(heap.usedSize / 1024),
      nativeKB: Math.round(heap.embedderHeapUsedSize / 1024),
      ...dom,
      listeners,
      ...info,
    });
  };
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "tree" }),
  );
  const row = page.locator('[data-tree-id="p0t0"] .childName');
  const dlg = page.locator("dialog.planner"),
    title = dlg.locator('input[maxlength="80"]').first(),
    submit = dlg.getByRole("button", { name: "保存", exact: true });
  const open = async () => {
    await row.click();
    await title.waitFor();
  };
  await open();
  async function attempt(i) {
    const value = "重试标题" + String(i).padStart(3, "0");
    await title.fill(value);
    const sent = saves;
    await submit.click();
    if (restore || mode === "ok") {
      await dlg.waitFor({ state: "hidden" });
      await row.filter({ hasText: value }).waitFor();
      if (!restore) await open();
    } else {
      await dlg.locator(".saveFailure").waitFor();
      await page.waitForFunction(() => {
        const b = [...document.querySelectorAll("dialog button")].find(
          (e) => e.textContent === "保存",
        );
        return !!b && !b.disabled && !!document.querySelector(".saveFailure");
      });
      assert.equal(await title.inputValue(), value);
    }
    assert.equal(saves, sent + 1);
  }
  if (mode !== "ok") for (let j = 1; j <= 3; j++) await attempt(j + 70);
  warming = false;
  saves = reads = errors = polls = 0;
  for (let i = 0; i <= 60; i++) {
    if (i) await attempt(i);
    if ([0, 10, 30, 60].includes(i)) await gc(i);
  }
  const stored = await read();
  assert.equal(stored.revision, mode === "ok" ? 62 : 2);
  if (end === "retry") {
    restore = true;
    await attempt(61);
    assert.equal((await read()).revision, mode === "ok" ? 63 : 3);
  } else {
    await page.keyboard.press("Escape");
    if (mode !== "ok") await page.locator("dialog.discardPrompt .red").click();
    await dlg.waitFor({ state: "detached" });
  }
  await gc(end);
  await sleep(5200);
  await gc("settled");
});
