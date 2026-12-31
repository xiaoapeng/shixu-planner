import { owner } from "../../portable/factory.mjs";
import { handle } from "../../src/server/service.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { signIn } from "../session-client.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
const errors = [];
const original = Date.now;
Date.now = () => Date.parse("2026-12-31T03:00:00Z");
async function check(label, run, width = 1366, height = 768) {
  const db = connect(":memory:"),
    server = makeServer(db);
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: width < 681,
    hasTouch: width < 681,
  });
  page.setDefaultTimeout(3800);
  page.on("pageerror", (e) => errors.push(label + " " + e.message));
  const read = async () => {
    const r = await db.one("SELECT revision,data FROM teams WHERE id='demo'");
    return { rev: r.revision, data: JSON.parse(r.data) };
  };
  let url;
  const fixture = async (data) => {
    const r = await handle(
      db,
      owner,
      {
        op: "save",
        group: "demo",
        data,
        revision: (await read()).rev,
        viewer: owner.id,
        planning: true,
        featureTree: true,
        resources: true,
        dualDelivery: true,
        dependencyTree: true,
        phaseDeadlines: true,
        phaseDependencies: true,
        studio: true,
      },
      "",
    );
    assert.equal(r.status, 200, (await r.json()).error);
    url = url.replace("project=alpha", "project=" + data.projects[0].id);
  };
  const btn = (name) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    url =
      "http://127.0.0.1:" +
      server.address().port +
      "/?group=demo&project=alpha";
    await page.clock.setFixedTime(new Date(Date.now()));
    await signIn(page, server);
    const go = async (view = "") => {
      await page.goto(url + view);
      await page.locator(".top").waitFor();
    };
    await handle(db, owner, { op: "read", group: "demo" }, "");
    if (process.env.UX_ONLY && !label.includes(process.env.UX_ONLY)) return;
    await run({ page, read, btn, fixture, go });
    console.log("ok", label);
  } catch (e) {
    errors.push(label + " " + e.message);
    console.log("FAIL", label, e.message.slice(0, 360));
  } finally {
    await page.close();
    server.closeAllConnections();
    server.close();
    db.close();
  }
}
try {
  for (const useDate of [false, true])
    await check("UX-03 试算" + useDate, async ({ page, btn, read, go }) => {
      await go("&view=tree");
      await btn("新建特性").click();
      const dlg = page.locator("dialog[open]").first();
      await dlg.locator('input[maxlength="80"]').first().fill("接入监控");
      await btn("自动排期").click();
      const proposal = dlg.locator(".dateProposal b");
      const day = await proposal.first().innerText();
      const before = await read();
      assert.ok(await btn("保存为未排期").isVisible(), "明确保存未排期");
      const apply = btn(/采用.*并保存/);
      assert.ok((await apply.innerText()).includes(day));
      await (useDate ? apply : btn("保存为未排期")).click();
      await dlg.waitFor({ state: "hidden" });
      const after = await read();
      assert.equal(after.rev, before.rev + 1);
      const item = after.data.projects[0].rootTasks.find(
        (t) => t.name === "接入监控",
      );
      assert.equal(item.start, useDate ? day : "");
      assert.equal(item.owner, "");
      const row = page.locator('[data-tree-id="' + item.id + '"] .childName');
      await row.waitFor();
      await page.waitForFunction(
        (id) =>
          document.activeElement?.closest("[data-tree-id]")?.dataset.treeId ===
          id,
        item.id,
        { timeout: 1250 },
      );
      const box = await row.boundingBox();
      assert.ok(box.y > 0 && box.y + box.height <= page.viewportSize().height);
    });
  await check(
    "UX-05 短横屏",
    async ({ page, go }) => {
      await go();
      const footer = page.locator(".sheet footer");
      await footer.waitFor();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const box = await footer.boundingBox(),
        nav = await page.locator(".top nav").boundingBox();
      assert.ok(box.y + box.height <= nav.y + 1, JSON.stringify({ box, nav }));
      const unit = footer.locator("button").last();
      await unit.focus();
      assert.ok(
        await unit.evaluate((e) => {
          const r = e.getBoundingClientRect();
          return e.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          );
        }),
      );
    },
    568,
    320,
  );
  await check(
    "UX-05 竖屏可见行",
    async ({ page, go }) => {
      await go();
      for (const [width, height] of [
        [390, 844],
        [320, 660],
        [430, 844],
        [568, 320],
      ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => document.fonts.ready);
        const measure = () =>
          page.evaluate(() => {
            const rect = (sel) =>
              document.querySelector(sel).getBoundingClientRect();
            const first = rect(".row.child");
            const foot = rect(".sheet footer");
            return {
              w: innerWidth,
              foot: foot.bottom,
              nav: rect(".top nav").top,
              rows: (foot.y - first.y) / first.height,
              extra: document.body.scrollHeight - innerHeight,
            };
          });
        if (height < 500)
          await page.evaluate(() =>
            window.scrollTo(0, document.body.scrollHeight),
          );
        const size = await measure();
        assert.ok(
          size.foot <= size.nav + 1 && size.rows >= (height < 500 ? 1 : 2),
          JSON.stringify(size),
        );
      }
    },
    390,
    844,
  );
  await check("UX-10 同前缀任务", async ({ page, go, read, fixture }) => {
    const { data } = await read();
    data.projects[0].features[0].tasks[0].name = "低功耗温湿度标签接口包";
    data.projects[0].features[0].tasks[1].name = "低功耗温湿度标签模拟器";
    await fixture(data);
    await go();
    const text = page.locator(".groupItems .childName .planName .ell");
    await text.first().waitFor();
    const boxes = await text.evaluateAll((els) =>
      els
        .slice(0, 2)
        .map((el) => [
          el.clientWidth,
          el.scrollWidth,
          el.clientHeight,
          el.scrollHeight,
        ]),
    );
    assert.ok(
      boxes.every(([w, sw, h, sh]) => sw <= w + 1 && sh <= h + 1),
      JSON.stringify(boxes),
    );
  });
  await check(
    "UX-11 复盘总量和顶层明细",
    async ({ page, read, fixture, btn, go }) => {
      if (process.env.UX_PLAN)
        await fixture(JSON.parse(await readFile(process.env.UX_PLAN, "utf8")));
      await go();
      await btn("项目复盘").click();
      const review = page.locator(".retrospective");
      await review.getByText(/尚未设置基线/).waitFor();
      const summary = await review.locator(".rvCards").first().innerText();
      if (process.env.UX_PLAN) {
        assert.match(summary, /特性 766.45 ＋ 公共投入 19.44 人日/);
        assert.match(summary, /785.89 人日/);
      }
      const { rev, data } = await read();
      const p = data.projects[0];
      p.review = { original: rev };
      const task = p.features
        .flatMap((f) => f.tasks)
        .find(
          (t) =>
            t.days > 0 && !t.delivery && !t.actual && !t.mode && !t.profile,
        );
      assert.ok(task);
      task.days = Math.round((task.days + 1) * 100) / 100;
      await fixture(data);
      const after = await read();
      await page.reload();
      await review.getByText("按顶层特性汇总人力").click();
      const root = review
        .locator(".rvOverhead > .rvFeatureGrid:not(.rvCompareHead)")
        .first();
      await root.waitFor();
      assert.match(await root.innerText(), /\+0.046 人月/);
      assert.match(
        await review.locator(".rvManpowerSum").innerText(),
        /\+1 人日/,
      );
      assert.equal((await read()).rev, after.rev);
    },
  );
  await check("UX-11 缺口快捷入口", async ({ page, btn, go }) => {
    await go("&view=workload");
    await btn("人力缺口").click();
    const links = page.locator(".trendLinks");
    await links.waitFor();
    assert.ok((await links.boundingBox()).y < 660, "首屏能定位缺口");
    await btn(/最近缺口/).click();
    await page.locator(".trendSources").waitFor();
  });
  await check(
    "UX-12 逐日任务返回",
    async ({ page, btn, go }) => {
      await go("&view=workload");
      await btn(/全组冲突/).tap();
      const card = page.locator(".conflict").filter({ hasText: "周宁" });
      await card.getByText("逐日明细").tap();
      const select = card.getByLabel("冲突日期");
      await select.selectOption("2027-01-14");
      const entry = card.getByRole("button", { name: /设备注册服务/ });
      await entry.tap();
      await page.locator(".nodeTitle.highlight").waitFor();
      await page.locator('.stripe[data-conflict-date="2027-01-14"]').waitFor();
      await page.goBack();
      await select.waitFor();
      assert.equal(await select.inputValue(), "2027-01-14");
      await page.waitForFunction(
        () =>
          document.activeElement?.matches("button.listRow") &&
          document.activeElement.textContent.includes("设备注册服务"),
      );
    },
    390,
    844,
  );
  await check(
    "UX-01 日历改休标出同名固定投入，保护冲突不提交",
    async ({ page, go, btn, fixture, read }) => {
      const { data } = await read();
      const day = (n) => "2027-01-" + String(n).padStart(2, "0");
      data.calendar = {};
      data.projects = ["q", "r"].map((id, i) => {
        const fixed = [
          { id: id + "1", from: day(4 + i), to: day(4 + i), rate: 0.35 },
          {
            id: id + "2",
            from: day(11 + 7 * i),
            to: day(13 + 7 * i),
            rate: 0.35,
          },
        ];
        return {
          id,
          name: "支持",
          from: day(1),
          to: day(31),
          features: [],
          phases: [],
          marks: [],
          ...(i ? { freezeUntil: day(19) } : {}),
          rootTasks: fixed.map(({ id, from, rate }, index) => ({
            id,
            name: "值班",
            owner: "p1",
            start: from,
            rate,
            days: index ? 1.05 : 0.35,
            ...(!i && index ? { locked: true } : {}),
          })),
          studio: { order: fixed.map((item) => item.id), batches: [], fixed },
        };
      });
      // Closing the 12th would normally prompt for a dependency cascade.
      // Resolve the saved lock before offering either save option.
      const p = data.projects[0];
      const work = { start: day(11), owner: "p0", days: 2, rate: 1 };
      p.rootTasks.push(
        { ...work, id: "pre", name: "开发" },
        {
          ...work,
          id: "end",
          name: "验收",
          start: day(13),
          predecessors: [{ id: "pre", lag: 0 }],
        },
      );
      p.studio.order.push("pre", "end");
      await fixture(data);
      await go("&view=calendar");
      const before = await read();
      const prompts = [];
      let writes = 0;
      page.on("dialog", async (dialog) => {
        prompts.push(dialog.message());
        await dialog.accept();
      });
      page.on("request", (request) => {
        if (
          request.url().endsWith("/api/plan") &&
          request.postDataJSON()?.op === "save"
        )
          writes++;
      });
      const cell = (n) =>
        page.locator('.month button[title^="' + day(n) + '"]');
      for (const [n, project, task, reason] of [
        [4, "q", "q1", /固定投入区间内没有工作日/],
        [5, "r", "r1", /固定投入区间内没有工作日/],
        [12, "q", "q2", /已锁定/],
        [19, "r", "r2", /已冻结至 2027-01-19/],
      ]) {
        await cell(n).click();
        await btn("应用更改").click();
        const message = await page.getByText(reason).first().innerText();
        assert.ok(message.includes("支持 · 编号 " + project), message);
        assert.ok(message.includes("值班 · 编号 " + task), message);
        if (n <= 5) assert.ok(message.includes(day(n)), message);
        assert.equal(await page.locator(".impact").count(), 0);
        assert.equal(
          await page.locator(".calendarPanel[data-draft]").count(),
          1,
        );
        assert.deepEqual(prompts, []);
        assert.equal(writes, 0);
        assert.deepEqual(await read(), before);
        await cell(n).click();
      }
      // The last day of r2 is outside the freeze. Only that day's load changes.
      await cell(20).click();
      await btn("应用更改").click();
      await page
        .locator(".calendarPanel[data-draft]")
        .waitFor({ state: "hidden" });
      const after = await read();
      assert.deepEqual(prompts, []);
      assert.equal(writes, 1);
      assert.equal(after.rev, before.rev + 1);
      assert.equal(after.data.projects[1].rootTasks[1].days, 0.7);
      assert.deepEqual(after.data.projects[0], before.data.projects[0]);
    },
  );
  await check(
    "UX-01 日历两种顺延",
    async ({ page, go, btn, fixture, read }) => {
      const { data } = await read();
      const hardware = process.env.UX_PLAN;
      if (hardware) await fixture(JSON.parse(await readFile(hardware, "utf8")));
      else {
        const p = data.projects[0];
        data.projects = [p];
        data.calendar = {};
        p.features = [];
        p.phases = [];
        p.overheads = [
          {
            id: "sampleSupport",
            name: "样机交付",
            owner: "p1",
            mode: "rate",
            rate: 0.2,
            scope: "custom",
            from: "2027-03-15",
            to: "2027-03-16",
          },
          {
            id: "meeting",
            name: "例会",
            owner: "p1",
            mode: "rate",
            rate: 0.2,
            scope: "custom",
            from: "2027-03-15",
            to: "2027-03-17",
          },
          {
            id: "duty",
            name: "值守",
            owner: "p1",
            mode: "rate",
            rate: 0.1,
            scope: "custom",
            from: "2027-03-15",
            to: "2027-03-17",
          },
        ];
        p.from = "2027-01-01";
        p.to = "2027-03-18";
        p.marks = ["sampleA", "sampleB"].map((id, color) => ({
          id,
          color,
          name: "送样",
          date: "2027-03-18",
        }));
        const work = (id, start, days, owner = "p0") => ({
          id,
          name: id,
          start,
          rate: 1,
          days,
          owner,
        });
        p.rootTasks = [
          work("pre", "2027-03-15", 2, "p2"),
          {
            ...work("end", "2027-03-17", 1),
            name: "样机交付",
            milestoneId: "sampleB",
            predecessors: [{ id: "pre", lag: 0 }],
          },
          work("busy", "2027-03-18", 2),
        ];
        await fixture(data);
      }
      await go();
      await btn("工作日历").click();
      const day = page.locator('.month button[title^="2027-03-16"]');
      await day.click();
      const before = await read();
      await btn("应用更改").click();
      await page.locator(".impact").waitFor();
      const options = page.locator(".impactCompare button");
      assert.equal(await options.count(), 2);
      const text = await options.allInnerTexts();
      if (hardware) {
        assert.match(text[0], /网关量产交付包[\s\S]*2028-02-01/);
        assert.match(text[0], /115 工作日/);
        assert.match(text[0], /114 工作日/);
        assert.match(text[1], /2027-08-20/);
        assert.ok(await btn(/保存并顺延/).isDisabled(), "跨过里程碑需明确选择");
      } else {
        assert.match(text[0], /样机交付[\s\S]*2027-03-22/);
        assert.match(text[1], /2027-03-18/);
        const summary = await page.locator(".impactSummary").innerText();
        assert.match(
          summary,
          /公共投入.*样机交付.*2027-03-16.*2027-03-15.*0\.4 人日 → 0\.2 人日/,
        );
        assert.match(summary, /公共投入.*例会.*0\.6 人日 → 0\.4 人日/);
        const more = page.locator(".impactSummary summary");
        assert.equal(await more.innerText(), "查看其余 1 条变化");
        await more.click();
        assert.match(
          await page.locator(".impactSummary details").innerText(),
          /公共投入.*值守.*0\.3 人日 → 0\.2 人日/,
        );
        assert.match(
          await page.locator(".impactActions [role=status]").innerText(),
          /跨过「送样 · 2027-03-18（sampleB）」/,
        );
        assert.ok(await btn(/保存并顺延/).isDisabled());
      }
      await options.last().click();
      assert.ok(!(await page.getByLabel("顺延时避开全组人力冲突").isChecked()));
      assert.ok(await btn(/保存并顺延/).isEnabled());
      await page.getByText("仅保存原修改", { exact: true }).click();
      await page.getByLabel("顺延时避开全组人力冲突").check();
      assert.ok(await btn("保留风险并保存").isEnabled());
      await btn("返回调整").click();
      assert.deepEqual(await read(), before);
    },
  );
  assert.deepEqual(errors, []);
} finally {
  Date.now = original;
  await browser.close();
}
