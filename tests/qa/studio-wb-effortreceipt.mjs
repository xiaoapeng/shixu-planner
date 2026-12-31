import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fixed = process.env.STUDIO_RECEIPT_FIXED === "1";
const grouped = !fixed && process.env.STUDIO_RECEIPT_GROUP === "1";
for (const source of grouped
  ? ["match", "peer", "split"]
  : ["other", "mine", "next"]) {
  await studio(
    (p) => {
      p.rootTasks[0].owner = "p2";
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async (fixture) => {
      const { row, btn, dialog, page, save, read, rebase } = fixture;
      const switchBack = await useWriter(fixture);
      let pending;
      await page.route("**/api/plan", (route) => {
        const request = route.request();
        const data = request.postDataJSON();
        if (!pending && data.op === "save") {
          pending = { url: request.url(), data };
          return route.abort("failed");
        }
        return route.continue();
      });
      const edit = async (days) => {
        await row("a").locator(".studioName").click();
        await btn(grouped && days === 3 ? "管理批次" : "单项操作").click();
        await btn("改工作量").click();
        await dialog
          .getByRole("spinbutton", { name: /工作量（人日）/ })
          .fill(String(days));
        await btn("应用").click();
      };
      await edit(2);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator("[data-save-pending=true]").waitFor();
      await page.keyboard.press("Escape");
      await row("c").locator(".studioRank").press("ArrowDown");
      if (grouped) {
        await row("a").locator(".studioPick").click();
        await row("b")
          .locator(".studioPick")
          .click({ modifiers: ["Shift"] });
        await btn("分给周宁").click();
      }
      if (fixed) {
        await row("a").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("将本项设为固定投入").click();
        await dialog.getByLabel("固定开始日期").fill("2027-01-29");
        await dialog.getByLabel("固定结束日期").fill("2027-02-03");
        await dialog.getByLabel("每工作日投入（人日）").fill("0.5");
        await btn("应用固定投入").click();
      } else await edit(3);
      if (switchBack) await switchBack();
      if (source === "other") {
        const next = (await read()).data;
        next.projects[0].rootTasks[0].days = 2;
        next.projects[0].name += "异端";
        if (fixed) next.calendar["2027-02-01"] = false;
        await save(next);
      } else {
        const res = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(res.status(), 200);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await dialog
          .locator(".studioFlash")
          .filter({ hasText: "上次提交已保存" })
          .waitFor();
        if (source === "next" || grouped) {
          const next = (await read()).data;
          next.projects[0].name += "异端";
          if (fixed) next.calendar["2027-02-01"] = false;
          if (grouped) {
            const p = next.projects[0];
            p.rootTasks[0].days = 3;
            p.rootTasks[1].owner = "p2";
            if (source !== "split") p.studio.batches = [["a", "b"]];
            if (source === "peer") p.rootTasks[1].profile = [0.17, 0.23, 0.6];
          }
          await save(next);
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await dialog
            .locator(".studioFlash")
            .filter({ hasText: "当前为 V4" })
            .waitFor();
        }
      }
      await rebase();
      const state = await read();
      assert.equal(state.revision, source === "next" || grouped ? 4 : 3);
      assert.equal(state.data.projects[0].rootTasks[0].days, grouped ? 3 : 2);
      const warning = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ source, warning });
      if (source === "other") {
        assert.match(warning.join(" "), /第 3 步未完成.*中间步骤/);
        return;
      }
      if (grouped && source !== "match") {
        assert.match(warning.join(" "), /第 3 步未完成/);
        return;
      }
      assert.deepEqual(warning, []);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const final = await read();
      assert.equal(final.revision, state.revision + 1);
      const p = final.data.projects[0];
      assert.equal(p.name, state.data.projects[0].name);
      assert.deepEqual(p.studio.order, [..."abdc"]);
      if (fixed) {
        assert.deepEqual(p.studio.fixed, [
          { id: "a", from: "2027-01-29", to: "2027-02-03", rate: 0.5 },
        ]);
        assert.equal(p.rootTasks[0].days, source === "next" ? 1.5 : 2);
      } else assert.equal(p.rootTasks[0].days, 3);
      if (grouped) {
        assert.deepEqual(p.rootTasks, state.data.projects[0].rootTasks);
        assert.deepEqual(p.studio.batches, [["a", "b"]]);
      }
    },
  );
}

// Optional local bundle swap. Both clients use the same tab and isolated
// in-memory server. Only HTML and static assets come from the other build.
async function useWriter({ page, dialog, btn, row, openStudio }) {
  const writer = process.env.STUDIO_RECEIPT_WEB;
  if (!writer) return;
  const build = () =>
    page.evaluate(() =>
      document.querySelector('script[type="module"]').src.split("/").pop(),
    );
  const reading = await build();
  await btn("退出沉浸排期").click();
  await dialog.waitFor({ state: "hidden" });
  const origin = new URL(page.url()).origin;
  const handler = async (route) => {
    const u = new URL(route.request().url());
    if (
      u.origin === origin &&
      (u.pathname === "/" || /^\/assets\/[\w.-]+\.(css|js)$/.test(u.pathname))
    ) {
      return route.fulfill({
        path: writer + (u.pathname === "/" ? "/index.html" : u.pathname),
      });
    }
    return route.continue();
  };
  await page.route("**/*", handler);
  await page.reload();
  await openStudio();
  await row("a").waitFor();
  const writing = await build();
  assert.notEqual(reading, writing);
  return async () => {
    await btn("退出沉浸排期").click();
    await btn("保留并退出").click();
    await dialog.waitFor({ state: "hidden" });
    await page.unroute("**/*", handler);
    await page.reload();
    await openStudio();
    await dialog.locator("[data-save-pending=true]").waitFor();
    assert.equal(await build(), reading);
    console.log({ writing, reading });
  };
}
