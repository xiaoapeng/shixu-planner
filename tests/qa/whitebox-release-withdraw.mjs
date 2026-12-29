import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const day = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
}).format(new Date());
for (const single of [false, true])
  await withGroup(async ({ seed, page, read, group, url, api }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    const job = {
      id: "a",
      name: "集成",
      days: 7,
      rate: 1,
      owner: "p0",
      start: day,
      delivery: { strategy: "after", repair: 2, testDays: 3, unit: "work" },
    };
    p.rootTasks = [job];
    await seed(data);
    const step = async (step) =>
      api("transition", {
        group,
        task: "a",
        step,
        day,
        revision: (await read()).revision,
      });
    await step("release");
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
    );
    await page.locator('[data-tree-id="a"] .childName').click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[maxlength="80"]').first().fill("本地标题");
    await dialog
      .getByRole("spinbutton", { name: "测试周期", exact: true })
      .fill("4");
    await step("withdraw");
    await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
    const current = dialog.locator(".draftReview textarea").last();
    await current.waitFor();
    if (single) {
      delete job.delivery;
      await seed(data);
      await page.waitForFunction(() => {
        return (
          document.querySelectorAll(".draftReview textarea").length === 2 &&
          !document
            .querySelectorAll(".draftReview textarea")[1]
            .value.includes("双阶段")
        );
      });
    }
    const keep = dialog.getByRole("button", { name: /保留我的修改/ }),
      latest = dialog.getByRole("button", { name: /采用最新值/ });
    console.log(single, await keep.count(), await current.inputValue());
    await ((await keep.isVisible()) ? keep : latest).click();
    page.on("dialog", async (d) => {
      console.log("确认", d.message());
      await d.accept();
    });
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    const out = await read(),
      saved = out.data.projects[0].rootTasks[0];
    console.log(
      saved.delivery,
      out.work.events.map((e) => e.action),
    );
    assert.equal(saved.name, "本地标题");
    assert.equal(saved.delivery?.testDays, 4);
    assert.equal(saved.delivery?.actual, undefined);
    assert.equal(out.work.events.length, 2);
  });
