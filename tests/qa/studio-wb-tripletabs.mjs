import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const extra = process.env.STUDIO_TRIPLE_EXTRA === "1";
const order = [...(process.env.STUDIO_TRIPLE_ORDER || "012")].map(Number);
assert.deepEqual(order.slice().sort(), [0, 1, 2]);
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02";
const work = [fri, extra ? sat : mon, extra ? mon : tue];
const effort = [73, 68, 94];
await studio(
  (p, data) => {
    p.from = fri;
    Object.assign(p.rootTasks[0], { owner: "p2", days: 0.73 });
    data.calendar = { [sat]: extra };
    data.people.find((x) => x.id === "p2").windows = [
      { from: fri, to: fri, rate: 0.8 },
      { from: work[1], to: work[1], rate: 0.63 },
    ];
    for (const i of [1, 2])
      data.projects.push({
        ...p,
        id: "q" + i,
        name: "外项" + i,
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext" + i,
            name: "值守" + i,
            days: effort[i] / 100,
          },
        ],
      });
  },
  async ({ page, read, openStudio }) => {
    let sends = 0;
    const tabs = [page],
      editors = [],
      statuses = [];
    for (const i of [0, 1, 2]) {
      if (i) {
        const ready = page.context().waitForEvent("page", { timeout: 5000 });
        await page.evaluate(() =>
          window.open("about:blank", "_blank", "noopener"),
        );
        const other = await ready;
        tabs.push(other);
        other.setDefaultTimeout(7500);
        await other.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
        const link = new URL(page.url());
        link.searchParams.set("project", "q" + i);
        await other.goto(link.href);
        if (process.env.WB_MOBILE === "1")
          await other
            .getByRole("button", { name: "排期工具", exact: true })
            .tap();
        await other
          .getByRole("button", { name: "沉浸排期", exact: true })
          .click();
      }
      const tab = tabs[i],
        dialog = tab.getByRole("dialog", { name: "沉浸排期", exact: true });
      const btn = (name) => dialog.getByRole("button", { name, exact: true });
      tab.on("request", (r) => {
        if (
          r.url().endsWith("/api/plan") &&
          r.method() === "POST" &&
          r.postDataJSON()?.op === "save"
        )
          sends++;
      });
      await dialog
        .locator("[data-studio-task]")
        .first()
        .locator(".studioName")
        .click();
      await dialog.getByLabel("批次起点").fill(fri);
      await btn("确认落位").click();
      await btn("预览更改").click();
      editors.push({ tab, dialog, btn });
    }
    const refresh = async ({ tab, btn }) => {
      await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
      await btn("核对新版本").click();
      await btn("重算并核对").click();
      await btn("预览更改").click();
    };
    const offline = process.env.STUDIO_TRIPLE_OFFLINE === "1";
    const lost = offline || process.env.STUDIO_TRIPLE_LOST === "1";
    const lag = lost || process.env.STUDIO_TRIPLE_LATE === "1",
      releaseResponse = Promise.withResolvers();
    const delivered = Promise.withResolvers();
    for (let turn = 0; turn < 3; turn++) {
      const current = order.slice(turn).map((i) => editors[i]);
      // Let every contender send the same revision before delivering the requests in order.
      const gates = await Promise.all(
        current.map(async ({ tab, btn }, position) => {
          const delay = lag && turn === 0 && position === 0;
          const committed = Promise.withResolvers();
          const gate = Promise.withResolvers();
          const handle = async (route) => {
            if (route.request().postDataJSON()?.op === "save") {
              await gate.promise;
              if (delay) {
                const result = await route.fetch().catch((e) => {
                  committed.reject(e);
                  return null;
                });
                if (!result) return;
                committed.resolve(result.status());
                await releaseResponse.promise;
                if (lost) await route.abort("failed");
                else await route.fulfill({ response: result });
                return;
              }
            }
            await route.continue();
          };
          await tab.route("**/api/plan", handle);
          const sent = tab.waitForRequest(
            (r) =>
              r.url().endsWith("/api/plan") &&
              r.method() === "POST" &&
              r.postDataJSON()?.op === "save",
          );
          await btn("确认保存").click();
          assert.equal((await sent).postDataJSON().revision, turn + 2);
          return async () => {
            const watch = () =>
              delay && lost
                ? tab.waitForEvent("requestfailed", {
                    predicate: (r) =>
                      r.url().endsWith("/api/plan") &&
                      r.postDataJSON()?.op === "save",
                  })
                : tab.waitForResponse(
                    (r) =>
                      r.url().endsWith("/api/plan") &&
                      r.request().postDataJSON()?.op === "save",
                  );
            if (delay) {
              gate.resolve();
              statuses.push(await committed.promise);
              delivered.resolve({ watch, handle, tab });
              return;
            }
            const result = watch();
            gate.resolve();
            statuses.push((await result).status());
            await tab.unroute("**/api/plan", handle);
          };
        }),
      );
      assert.equal((await read()).revision, turn + 2);
      for (const release of gates) await release();
      if (!lag || turn > 0)
        await current[0].dialog.waitFor({ state: "hidden" });
      assert.equal((await read()).revision, 3 + turn);
      console.log({ turn, statuses });
      for (const editor of current.slice(1)) await refresh(editor);
    }
    assert.deepEqual(statuses, [200, 409, 409, 200, 409, 200]);
    if (lag) {
      const { tab, watch, handle } = await delivered.promise;
      const first = editors[order[0]];
      const block = async (route) =>
        ["read", "poll"].includes(route.request().postDataJSON()?.op)
          ? route.abort("failed")
          : route.fallback();
      if (offline) await tab.route("**/api/plan", block);
      else await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
      const result = watch();
      releaseResponse.resolve();
      if (lost) {
        await result;
        await tab.unroute("**/api/plan", handle);
        if (offline) {
          await first.dialog.locator("[data-save-pending=true]").waitFor();
          await tab.unroute("**/api/plan", block);
          if (await first.dialog.locator(".studioScrim").isVisible())
            await tab.keyboard.press("Escape");
          await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
        }
        await first.btn("核对新版本").click();
        const content = first.dialog.locator(".studioPanelBody");
        assert.match(
          await content.innerText(),
          offline ? /工作组已更新/ : /未能确认本次保存/,
        );
        await first.btn("重算并核对").click();
        await content
          .getByText(/第 1 步未完成/)
          .first()
          .waitFor();
        assert.equal((await read()).revision, 5);
        await first.btn("放弃草稿并刷新").click();
        await first.dialog
          .getByText("已加载最新计划", { exact: true })
          .first()
          .waitFor();
        assert.ok(await first.btn("预览更改").isDisabled());
      } else {
        assert.equal((await result).status(), 200);
        await tab.unroute("**/api/plan", handle);
        await first.dialog.waitFor({ state: "hidden" });
        await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
        if (process.env.WB_MOBILE === "1")
          await tab
            .getByRole("button", { name: "排期工具", exact: true })
            .tap();
        await tab
          .getByRole("button", { name: "沉浸排期", exact: true })
          .click();
      }
      await first.dialog
        .locator("[data-studio-task]")
        .first()
        .locator(".studioName")
        .click();
      for (const month of ["2027-01", "2027-02"]) {
        await first.dialog.getByLabel("排期月份").fill(month);
        for (const [j, day] of work.entries()) {
          if (!day.startsWith(month)) continue;
          const title = day + " 剩余 " + (j === 2 ? "0.08" : "0") + " 人日";
          await first.dialog
            .locator('.studioBalance div[title="' + title + '"]')
            .waitFor();
        }
        assert.ok(!(await first.btn("核对新版本").isVisible()));
      }
    }
    for (const tab of tabs.slice(1)) await tab.close();
    await page.reload();
    await openStudio();
    const result = await read();
    assert.equal(result.revision, 5);
    assert.equal(sends, 6);
    const free = [80, 63, 100];
    for (const i of order) {
      let need = effort[i];
      const expected = [];
      for (const [k, day] of work.entries()) {
        const take = Math.min(need, free[k]);
        if (take) expected.push({ day, load: take / 100 });
        free[k] -= take;
        need -= take;
      }
      assert.equal(need, 0);
      const slots = schedule(
        result.data.projects[i].rootTasks[0],
        result.data.calendar,
      ).slots;
      console.log(i, slots);
      assert.deepEqual(slots, expected);
    }
    assert.deepEqual(free, [0, 0, 8]);
  },
);
