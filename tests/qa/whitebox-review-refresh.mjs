import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const issue of (
  process.env.WB_REFRESH || "正常 仅反馈 延迟 失败 对比延迟 对比失败"
).split(" "))
  await withGroup(async ({ page, url, group, api, seed, read }) => {
    const data = sample();
    await seed(data);
    const start = await read();
    if (issue === "仅反馈")
      await api("bind", {
        group,
        revision: start.revision,
        account: start.me.id,
        person: "p2",
      });
    const before = await read();
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: "alpha" }),
    );
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("排期工具").click();
    await button("查看历史版本").click();
    const dlg = page.getByRole("dialog"),
      right = dlg.getByLabel("对比版本"),
      save = button("保存评审快照");
    await dlg.locator(".versionDiff").waitFor();
    await dlg.getByLabel("评审结论").fill("复核版本" + before.revision);
    const hold = Promise.withResolvers();
    let pending = 0,
      failing = true;
    await page.route("**/api/plan", async (r) => {
      const op = r.request().postDataJSON()?.op;
      if (op === (issue.startsWith("对比") ? "version" : "versions")) {
        pending++;
        if (issue.endsWith("延迟")) await hold.promise;
        if (failing && issue.endsWith("失败")) return r.abort();
      }
      await r.continue();
    });
    try {
      data.projects[0].features[0].tasks[0].name = "另一端新增内容";
      if (issue === "仅反馈")
        await api("progress", {
          group,
          revision: before.revision,
          task: "et0",
          status: "review",
          remaining: 0,
          note: "只修改反馈",
        });
      else await seed(data);
      const target = before.revision + 1;
      const update = button("已更新，核对 V" + target);
      await update.waitFor({ timeout: 18000 });
      assert.ok(await save.isDisabled());
      if (issue === "失败") await dlg.getByText(/版本列表加载失败/).waitFor();
      if (issue === "对比失败") await dlg.getByText(/对比失败/).waitFor();
      if (issue === "对比延迟") await dlg.getByText(/正在读取版本/).waitFor();
      if (issue === "正常")
        await dlg
          .locator(".versionDiff")
          .getByText(/另一端新增内容/)
          .first()
          .waitFor();
      if (issue === "仅反馈") await page.waitForTimeout(450);
      if (await update.isEnabled()) await update.click();
      console.log(
        issue,
        "target",
        target,
        "visible",
        await right.inputValue(),
        "enabled",
        await save.isEnabled(),
        "requests",
        pending,
      );
      if (issue === "仅反馈") {
        assert.equal(await right.inputValue(), String(start.revision));
        assert.ok(await save.isEnabled());
      }
      if (issue === "正常") {
        assert.equal(await right.inputValue(), String(target));
        return;
      }
      const blocked = await save.isDisabled();
      if (blocked) {
        failing = false;
        hold.resolve();
        if (issue.endsWith("失败"))
          await dlg.getByRole("button", { name: "重试", exact: true }).click();
        await dlg
          .locator(".versionDiff")
          .getByText(/另一端新增内容/)
          .first()
          .waitFor();
        await page.waitForFunction(
          () =>
            !document.querySelector(".versionSave button.primary")?.disabled,
        );
        assert.equal(await right.inputValue(), String(target));
        assert.equal(
          await dlg.getByLabel("评审结论").inputValue(),
          "复核版本" + before.revision,
        );
      }
      const visible = await right.inputValue();
      const done = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "snapshot",
      );
      await save.click();
      const res = await done;
      const out = await api("versions", { group });
      console.log(
        "saved",
        res.status(),
        out.versions[0].reason,
        out.versions[0].revision,
      );
      if (issue === "仅反馈") {
        assert.equal(out.versions[0].revision, target + 1);
        return;
      }
      if (!res.ok() || !blocked || visible !== String(target))
        process.exitCode = 1;
    } finally {
      hold.resolve();
    }
  });
