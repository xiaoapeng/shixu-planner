import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "../qa/studio-wb-fixture.mjs";

// Cross midnight either while deciding or after the final click.
const day = "2027-01-04";
const before = Date.parse(day + "T23:59:40+08:00");
const failures = [];
for (const [mode, midnight, beforeClick] of [
  ["risk", true],
  ["cascade", true],
  ["risk", false],
  ["cascade", false],
  ["manual", true],
  ["keep", true],
  ["keep", true, true],
  ["cascade", true, true],
]) {
  const risk = mode === "risk";
  const reviewedDates = risk || mode === "cascade";
  mock.timers.enable({ apis: ["Date"], now: before });
  try {
    await studio(
      (project) => {
        project.rootTasks = project.rootTasks.slice(0, 2);
        const [a, b] = project.rootTasks;
        Object.assign(a, { start: day, owner: "p1", rate: 0.5 });
        Object.assign(b, { start: day, owner: "p2" });
        if (risk) {
          b.start = "2027-01-06";
          b.predecessors = [{ id: "a", lag: 0 }];
        }
      },
      async ({ page, btn, read }) => {
        await page.clock.setFixedTime(new Date(before));
        await btn("退出沉浸排期").click();
        const editor = page.locator("dialog[open]");
        let submit;
        if (risk) {
          await page.locator('button[aria-label="排期工具"]:visible').click();
          await btn("查看风险", page).click();
          await editor.locator(".riskOptions select").selectOption("a");
          await editor.locator("input[type=number]").fill("1");
          submit = btn("确认顺延 2 项", editor);
        } else {
          await btn("特性树", page).click();
          await page.locator('[data-tree-id="b"] .childName').click();
          if (mode === "manual") {
            await editor.getByLabel("开始日期（选填）").fill("2027-01-01");
            submit = btn("保存", editor);
          } else {
            await btn("依赖", editor).click();
            await editor.getByLabel("添加前置项").selectOption("a");
            await btn("保存", editor).click();
            const impact = page.locator(".impact");
            const move = mode === "cascade";
            await impact
              .getByText(move ? /同时顺延/ : /仅保存原修改/)
              .first()
              .click();
            submit = btn(move ? "保存并顺延 1 项" : "保留风险并保存", page);
          }
        }
        const initial = await read();
        let writes = 0;
        const advance = async () => {
          mock.timers.setTime(before + (midnight ? 23000 : 3000));
          await page.clock.setFixedTime(new Date(Date.now()));
        };
        await page.route("**/api/plan", async (route) => {
          if (
            route.request().postDataJSON().op === "save" &&
            ++writes === 1 &&
            !beforeClick
          )
            await advance();
          await route.continue();
        });
        if (beforeClick) {
          await advance();
          if (reviewedDates) {
            await submit.click();
            await editor
              .getByText(/日期已更新/)
              .first()
              .waitFor();
            await editor.getByText("前置依赖 · 1 项").waitFor();
            assert.equal(writes, 0);
            assert.deepEqual(await read(), initial);
            return;
          }
        }
        const reply = page.waitForResponse(
          (r) =>
            r.url().endsWith("/api/plan") &&
            r.request().postDataJSON()?.op === "save",
        );
        await submit.click();
        const response = await reply;
        await response.finished();
        const result = await read();
        if (midnight && reviewedDates) {
          assert.equal(response.status(), 409);
          assert.deepEqual(result.data, initial.data);
          assert.equal(result.revision, initial.revision);
          await page
            .getByText(/日期已更新/)
            .first()
            .waitFor();
          if (risk) {
            await btn("重新计算", editor).click();
            assert.equal(
              await editor.locator(".riskOptions select").inputValue(),
              "a",
            );
            assert.equal(
              await editor.locator("input[type=number]").inputValue(),
              "1",
            );
            assert.ok(await editor.locator("footer .primary").isDisabled());
          } else {
            await editor.getByText("前置依赖 · 1 项").waitFor();
          }
        } else {
          assert.equal(response.status(), 200);
          assert.equal(result.revision, initial.revision + 1);
          const [a, b] = result.data.projects[0].rootTasks;
          assert.equal(a.start, risk ? "2027-01-05" : day);
          assert.equal(
            b.start,
            {
              manual: "2027-01-01",
              keep: day,
              risk: "2027-01-07",
              cascade: "2027-01-06",
            }[mode],
          );
          if (mode !== "manual") assert.equal(b.predecessors[0].id, "a");
        }
        assert.equal(writes, 1);
        assert.equal(
          response.request().postDataJSON().studioDay,
          reviewedDates ? day : undefined,
        );
      },
      day,
    );
    console.log(
      "通过",
      mode,
      beforeClick ? "确认前跨日" : midnight ? "跨日" : "同日",
    );
  } catch (error) {
    failures.push({ mode, midnight, beforeClick, error });
  } finally {
    mock.timers.reset();
  }
}
assert.deepEqual(failures, []);
