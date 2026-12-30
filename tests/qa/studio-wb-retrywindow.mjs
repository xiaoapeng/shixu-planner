import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  mon = "2027-02-01",
  tue = "2027-02-02";
for (const reload of [true, false])
  for (const lost of [true, false, "offline", "park"])
    await studio(
      (p, data) => {
        p.from = fri;
        p.studio = { order: [..."abcd"], fixed: [], batches: [] };
        p.rootTasks[0].owner = p.rootTasks[2].owner = "p2";
        p.rootTasks[0].days = 0.85;
        p.rootTasks[2].days = 0.75;
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "ext",
              start: fri,
              owner: "p2",
              days: 0.9,
              profile: [0.4, 0.5],
            },
          ],
        });
      },
      async ({ row, page, btn, dialog, read, openStudio }) => {
        const initial = await read();
        let pending,
          second = false,
          block = false;
        const ops = [];
        await page.route("**/api/plan", async (route) => {
          const req = route.request(),
            body = req.postDataJSON();
          ops.push(body.op);
          if (block) return route.abort("failed");
          if (body.op === "save") {
            if (!pending) {
              pending = body;
              return route.abort("failed");
            }
            if (!second) {
              second = true;
              const r = await page.request.post(req.url(), {
                headers: { origin: new URL(req.url()).origin, "x-shixu": "1" },
                data: pending,
              });
              assert.equal(r.status(), 200);
              block = typeof lost === "string";
              if (lost) return route.abort("failed");
            }
          }
          return route.continue();
        });
        const place = async (id) => {
          await row(id).locator(".studioName").click();
          await dialog.getByLabel("批次起点").fill(fri);
          await btn("确认落位").click();
        };
        const submit = async () => {
          await btn("预览更改").click();
          await btn("确认保存").click();
        };
        await place("a");
        await submit();
        await dialog.locator("[data-save-pending=true]").waitFor();
        await page.keyboard.press("Escape");
        if (reload) {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await page.reload();
          await openStudio();
          await row("a").waitFor();
        }
        await place("c");
        ops.length = 0;
        await submit();
        if (typeof lost === "string") {
          await dialog
            .locator(".studioPanelBody .studioWarn")
            .first()
            .waitFor();
          await dialog.locator(".studioShell[aria-busy=false]").waitFor();
          assert.ok(block);
          await page.keyboard.press("Escape");
          if (lost === "park") {
            await btn("退出沉浸排期").click();
            await btn("保留并退出").click();
            await openStudio();
            await row("c").waitFor();
          }
          block = false;
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        }
        await btn("核对新版本").waitFor();
        await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
        console.log({
          reload,
          lost,
          ops,
          warning: (await dialog.innerText())
            .split("\n")
            .filter((x) => /已保存|未确认|核对新版本/.test(x))
            .slice(-3),
        });
        assert.deepEqual(ops.filter((x) => x !== "poll").slice(0, 3), [
          "read",
          "save",
          "read",
        ]);
        const result = await read();
        assert.equal(result.revision, 3);
        assert.equal(result.data.projects[0].rootTasks[2].start, "");
        await btn("核对新版本").click();
        await btn("重算并核对").click();
        await btn("撤销").click();
        assert.ok(await btn("撤销").isDisabled());
        assert.ok(await btn("预览更改").isDisabled());
        await btn("重做").click();
        await submit();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        const latest = await read();
        assert.equal(latest.revision, 4);
        assert.deepEqual(latest.data.projects[1], initial.data.projects[1]);
        const [a, , c] = latest.data.projects[0].rootTasks;
        assert.deepEqual(a, result.data.projects[0].rootTasks[0]);
        assert.deepEqual(schedule(a, {}).slots, [
          { day: fri, load: 0.6 },
          { day: mon, load: 0.25 },
        ]);
        assert.deepEqual(schedule(c, {}).slots, [
          { day: mon, load: 0.25 },
          { day: tue, load: 0.5 },
        ]);
      },
    );
