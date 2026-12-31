import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { captureIntent, recordResult, run } from "../../src/ui/studio/draft.ts";
import { remember, studioKey } from "../../src/ui/studio/storage.ts";
import { priorPlacement } from "../../src/ui/studio/assignment.ts";
const mode = process.env.STUDIO_CURSOR_MODE || "reload";
const steps = Number(process.env.STUDIO_CURSOR_STEPS || 220),
  undo = Number(process.env.STUDIO_CURSOR_UNDO || 7),
  day = "2026-12-30";
assert.ok(Number.isInteger(steps) && steps >= 180 && steps <= 500);
assert.ok(Number.isInteger(undo) && undo >= 1 && undo < 30);
const ids = Array.from({ length: 80 }, (_, i) => "t" + i);
const dates = ["2027-01-29", "2027-02-02", "2027-02-04"];
let encoded;
Object.defineProperty(globalThis, "sessionStorage", {
  value: {
    removeItem() {},
    setItem(k, v) {
      encoded = v;
    },
  },
});
await studio(
  (p) => {
    p.from = "2027-01-04";
    p.rootTasks[0].owner = "p0";
    p.rootTasks.push(
      ...ids.map((id) => ({
        id,
        name: id,
        start: "2027-01-18",
        owner: "p2",
        days: 0.01,
        rate: 0.01,
      })),
    );
    p.studio = { order: [..."abcd", ...ids], batches: [["a"], ids], fixed: [] };
  },
  async ({ page, read, openStudio, dialog, row, btn, rebase, save }) => {
    const { data, revision, id, me } = await read(),
      pid = data.projects[0].id,
      key = studioKey(me.id, id, pid);
    const navigation = { month: "2027-01" },
      actions = [],
      past = [];
    let plan = data,
      placement;
    const at = (n) => dates[(n - 2) % 3];
    for (let n = 1; n <= steps; n++) {
      const p = plan.projects[0],
        prior = p.rootTasks[4].start;
      const raw =
        n === 1
          ? { kind: "priority", id: "c", target: "d" }
          : { kind: "move", ids, start: at(n) };
      const cmd = captureIntent(raw, p.studio, p);
      if (n > steps - 30)
        past.push({ actions: actions.slice(), project: p, placement });
      plan = run(plan, pid, day, cmd);
      actions.push(recordResult(cmd, plan.projects[0]));
      if (n > 1)
        placement = {
          navigation,
          month: prior.slice(0, 7),
          id: ids[0],
          step: n,
          previous: priorPlacement(placement, { start: prior, end: prior }),
        };
    }
    assert.ok(
      remember(
        key,
        { day, pid, revision, data },
        actions,
        [],
        0,
        { navigation, past, placement },
        {},
      ),
    );
    console.log({ mode, length: encoded.length });
    assert.ok(encoded.length >= 256 * 1024);
    await page.evaluate(
      ([key, text]) => sessionStorage.setItem(key, text),
      [key, encoded],
    );
    const reload = async () => {
      await page.reload();
      await openStudio();
      await row("a").waitFor();
    };
    await reload();
    const cursor = () =>
      page.evaluate((key) => {
        const main = JSON.parse(sessionStorage.getItem(key)),
          hint = JSON.parse(sessionStorage.getItem(key + ":hints"));
        return [
          main?.format,
          main?.commands?.length,
          hint?.count,
          hint?.undoFrom,
          hint?.token === main?.hintToken,
        ];
      }, key);
    const check = async (n) =>
      assert.deepEqual(await cursor(), [4, steps, n, steps - 30, true]);
    const choose = async (id) => {
      const name = row(id).locator(".studioName");
      if (process.env.WB_MOBILE === "1") {
        await name.tap();
        // On a narrow screen the inspector can cover the next task name.
        await btn("关闭特性详情").tap();
      } else await name.click();
    };
    const field = dialog.getByLabel("批次起点");
    const verify = async (n) => {
      await choose("t0");
      assert.equal(await field.inputValue(), at(n));
    };
    await verify(steps);
    await btn("撤销").click();
    await check(steps - 1);
    await verify(steps - 1);
    await btn("重做").click();
    await check(steps);
    await verify(steps);
    for (let i = 0; i < undo; i++) await btn("撤销").click();
    let n = steps - undo;
    if (mode === "quota") {
      await page.evaluate(() => {
        let filled = 0;
        for (let delta = 2 ** 22; delta > 0; delta = Math.floor(delta / 2)) {
          try {
            sessionStorage.setItem(
              "wb-cursor-fill",
              "x".repeat(filled + delta),
            );
            filled += delta;
          } catch (e) {
            if (e.name !== "QuotaExceededError") throw e;
          }
        }
      });
    }
    await choose("a");
    await field.fill("2027-02-16");
    await btn("全局").click();
    if (mode === "quota") {
      const stored = await page.evaluate((key) => {
        sessionStorage.removeItem("wb-cursor-fill");
        const main = JSON.parse(sessionStorage.getItem(key));
        return [
          main?.actions?.length,
          main?.undoFrom,
          main?.hints?.starts,
          sessionStorage.getItem(key + ":hints"),
        ];
      }, key);
      assert.deepEqual(stored, [n, steps - 30, [["a", "2027-02-16"]], null]);
    } else await check(n);
    if (mode === "missing" || mode === "old") {
      await page.evaluate(
        ({ mode, key }) => {
          const side = key + ":hints";
          if (mode === "missing") sessionStorage.removeItem(side);
          else {
            const h = JSON.parse(sessionStorage.getItem(side));
            h.token = "unused";
            sessionStorage.setItem(side, JSON.stringify(h));
          }
        },
        { key, mode },
      );
      await reload();
      assert.ok(await btn("撤销").isDisabled());
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, 2);
      return;
    }
    if (mode === "branch") {
      assert.ok(await btn("重做").isEnabled());
      await row("b").locator(".studioPick").click();
      await btn("分给林晓").click();
      assert.ok(await btn("重做").isDisabled());
      await btn("撤销").click();
      assert.deepEqual(await cursor(), [4, n + 1, n, steps - 30, true]);
      await btn("重做").click();
      await btn("撤销").click();
      await choose("a");
      await field.fill("");
      await field.fill("2027-02-16");
      assert.deepEqual(await cursor(), [4, n + 1, n, steps - 30, true]);
    }
    let pending;
    if (mode === "pending" || mode === "diverge") {
      await page.route("**/api/plan", (route) => {
        const data = route.request().postDataJSON();
        if (data.op === "save" && !pending) {
          pending = { url: route.request().url(), data };
          return route.abort("failed");
        }
        return route.continue();
      });
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator("[data-save-pending=true]").waitFor();
      await page.keyboard.press("Escape");
    }
    if (mode === "keep") {
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
    }
    await reload();
    await verify(n);
    await choose("a");
    assert.equal(await field.inputValue(), "2027-02-16");
    assert.ok(await btn("重做").isDisabled());
    if (mode === "boundary") {
      while (n > steps - 30) {
        await btn("撤销").click();
        n--;
      }
      await check(n);
      await reload();
      await verify(n);
      assert.ok(await btn("撤销").isDisabled());
    } else if (mode === "remote") {
      const data = (await read()).data;
      data.calendar["2027-02-06"] = true;
      await save(data);
      await rebase();
      await verify(n);
    }
    if (mode === "diverge") {
      await btn("撤销").click();
      await verify(n - 1);
    }
    await choose("a");
    assert.equal(await field.inputValue(), "2027-02-16");
    await btn("确认落位").click();
    if (mode === "diverge") {
      await reload();
      await verify(n - 1);
      assert.equal((await read()).revision, 2);
    }
    if (pending) {
      const response = await page.request.post(pending.url, {
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
        data: pending.data,
      });
      assert.equal(response.status(), 200);
      const initial = await read();
      assert.equal(initial.revision, 3);
      assert.equal(initial.data.projects[0].rootTasks[0].start, "");
      assert.ok(
        initial.data.projects[0].rootTasks
          .slice(4)
          .every((t) => t.start === at(n)),
      );
      await rebase();
      if (mode === "diverge") {
        await btn("保留已保存的操作并重算").click();
        await verify(n);
        await btn("撤销").click();
        assert.ok(await btn("撤销").isDisabled());
        await btn("重做").click();
      }
    }
    assert.ok(await btn("重做").isDisabled());
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read(),
      p = latest.data.projects[0];
    assert.equal(latest.revision, pending || mode === "remote" ? 4 : 3);
    assert.equal(p.rootTasks[0].start, "2027-02-16");
    assert.equal(p.rootTasks[1].owner, "");
    assert.deepEqual(p.studio.order.slice(0, 4), [..."abdc"]);
    assert.ok(p.rootTasks.slice(4).every((t) => t.start === at(n)));
    console.log({ n, actual: p.rootTasks[4].start, revision: latest.revision });
  },
);
