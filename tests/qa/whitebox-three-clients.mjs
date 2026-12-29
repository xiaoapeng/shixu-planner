import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
await withGroup(async ({ page, seed, read, group, url, errors }) => {
  const data = sample(),
    p = data.projects[0],
    count = Number(process.env.WB_ROUNDS || 8);
  data.projects = [p];
  p.features = [];
  p.rootTasks = Array.from({ length: count }, (_, i) => ({
    id: "t" + i,
    name: "初始" + i,
    rate: 1,
    start: "",
    owner: "p0",
    days: 3,
  }));
  await seed(data);
  let rev = (await read()).revision;
  const open = async (mobile) =>
    page
      .context()
      .browser()
      .newPage({
        storageState: await page.context().storageState(),
        ...(mobile
          ? {
              isMobile: process.env.WB_ENGINE !== "firefox",
              hasTouch: true,
              viewport: { width: 390, height: 844 },
            }
          : {}),
      });
  const b = await open(false),
    observer = await open(true),
    clients = [page, b, observer];
  const title = (a) =>
    a.getByRole("dialog").locator('input[maxlength="80"]').first();
  const rate = (a) =>
    a.getByRole("dialog").getByRole("spinbutton", { name: "默认投入 / 日" });
  const button = (a, name) =>
    a.getByRole("dialog").getByRole("button", { name, exact: true });
  const close = (a) =>
    a.getByRole("dialog").waitFor({ state: "hidden", timeout: 14000 });
  const polls = [0, 0, 0],
    posts = [0, 0, 0];
  let queue = [],
    armed = false,
    round = 0;
  await observer.addInitScript(() => {
    window.dropped = 0;
    const Native = window.EventSource;
    window.EventSource = class extends Native {
      constructor(url, options) {
        super(url, options);
        this.addEventListener("message", (e) => {
          e.stopImmediatePropagation();
          window.dropped++;
        });
      }
    };
  });
  await b.addInitScript(() => (window.EventSource = undefined));
  // Optional baseline assets for one writer. All API traffic and the third
  // client's UI still use the current, isolated loopback instance.
  const baseline = process.env.WB_BASELINE;
  const oldIndex = process.env.WB_OLD_TITLE === "1" ? 0 : 1;
  for (const [i, a] of clients.entries()) {
    if (baseline && i === oldIndex)
      await a.route(
        (u) =>
          u.origin === url &&
          (u.pathname === "/" || /^\/assets\/[\w.-]+$/.test(u.pathname)),
        (r) => {
          const path = new URL(r.request().url()).pathname;
          return r.fulfill({
            path: join(baseline, path === "/" ? "index.html" : path.slice(1)),
          });
        },
      );
    a.setDefaultTimeout(10000);
    if (i > 0) a.on("pageerror", (e) => errors.push(e.message));
    a.on("request", (r) => {
      if (r.url().endsWith("/api/plan")) {
        const op = r.postDataJSON()?.op;
        if (op === "poll") polls[i]++;
        if (op === "save") posts[i]++;
      }
    });
    if (i < 2)
      await a.route("**/api/plan", async (r) => {
        if (!armed || r.request().postDataJSON()?.op !== "save")
          return r.continue();
        queue.push({ i, r });
        if (queue.length === 2) {
          armed = false;
          const both = queue;
          queue = [];
          if (baseline)
            for (const item of both)
              assert.equal(
                Boolean(item.r.request().postDataJSON().writeId),
                item.i !== oldIndex,
              );
          both.sort((a, b) => a.i - b.i);
          if (round % 2) both.reverse();
          // Release the second write only once the first is committed.
          const committed = both[0].r.request().response();
          await both[0].r.continue();
          await committed;
          await both[1].r.continue();
        }
      });
  }
  await Promise.all(
    clients.map((a) =>
      a.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: p.id, view: "tree" }),
      ),
    ),
  );
  let wins = 0;
  for (let i = 0; i < count; i++) {
    const start = performance.now(),
      n = i;
    const row = (a) => a.locator('[data-tree-id="t' + n + '"] .childName');
    const local = "保留输入" + i,
      submitted = "同步确认" + i + " 🌿",
      value = [0.75, 0.4, 0.65, 0.35][i % 4];
    await observer.setViewportSize({
      width: [320, 390, 680, 681, 830, 831, 1280][i % 7],
      height: 856,
    });
    await Promise.all(clients.map((a) => row(a).click()));
    await title(observer).fill(local);
    await title(page).fill(submitted);
    await rate(b).fill(String(value));
    round = i;
    armed = true;
    const commit = (a) =>
      a.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "save",
        { timeout: 17000 },
      );
    const [left, right] = await Promise.all([
      commit(page),
      commit(b),
      button(page, "保存").click(),
      button(b, "保存").click(),
    ]);
    assert.deepEqual([left.status(), right.status()].sort(), [200, 409]);
    const first = left.status() === 200 ? page : b,
      second = first === page ? b : page;
    if (first === page) wins++;
    assert.equal(wins, Math.ceil((i + 1) / 2));
    await close(first);
    await second
      .getByRole("dialog")
      .getByText(/已合并最新计划/)
      .waitFor({ timeout: 20000 });
    assert.equal(await title(second).inputValue(), submitted);
    assert.equal(await rate(second).inputValue(), String(value));
    const [saved] = await Promise.all([
      commit(second),
      button(second, "保存").click(),
    ]);
    assert.equal(saved.status(), 200);
    await close(second);
    const after = await read();
    rev += 2;
    assert.equal(after.revision, rev);
    const out = after.data.projects[0].rootTasks[n];
    assert.equal(out.rate, value);
    assert.equal(out.name, submitted);
    const latest = observer
      .getByRole("dialog")
      .locator(".draftReview textarea")
      .last();
    await observer.waitForFunction(
      ({ submitted, value }) =>
        Array.from(
          document.querySelectorAll("dialog .draftReview textarea"),
        ).some((el) => el.value === submitted) &&
        document.querySelector(
          'dialog[open] input[aria-valuemax="1"][aria-valuemin="0.01"]',
        )?.value === String(value),
      { submitted, value },
      { timeout: 35500 },
    );
    assert.equal(await latest.inputValue(), submitted);
    assert.equal(await title(observer).inputValue(), local);
    await observer
      .getByRole("button", { name: /采用最新值/ })
      .first()
      .click();
    assert.equal(await title(observer).inputValue(), submitted);
    await button(observer, "取消").click();
    await close(observer);
    assert.deepEqual(errors, []);
    assert.equal(posts[2], 0);
    assert.equal(posts[0] + posts[1], (i + 1) * 3);
    console.log(
      JSON.stringify({
        i,
        n,
        rev,
        wins,
        ms: Math.round(performance.now() - start),
        polls,
        posts,
        dropped: await observer.evaluate(() => window.dropped),
      }),
    );
  }
  await b.close();
  await observer.close();
});
