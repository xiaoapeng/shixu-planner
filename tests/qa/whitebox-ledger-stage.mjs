import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["pending", "manual", "default"])
  await withGroup(async ({ group, seed, api, read, page, url }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    const base = {
      id: "a",
      name: "接口联调",
      owner: "p0",
      rate: 1,
      days: 3,
      start: "2026-12-21",
    };
    p.rootTasks = [
      {
        ...base,
        delivery: {
          strategy: "parallel",
          repair: 2,
          testDays: 2,
          unit: "work",
        },
      },
      { ...base, id: "b", name: "对照项", start: "2027-01-11" },
    ];
    await seed(data);
    const s = await read();
    await api("bind", {
      group,
      revision: s.revision,
      person: "p0",
      account: s.me.id,
    });
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view: "mine" }),
    );
    await page.getByRole("button", { name: "全部", exact: true }).click();
    const row = page.locator(".mineEntry").filter({ hasText: "接口联调" });
    await row.filter({ hasText: "开发准出 2026-12-21" }).waitFor();
    await row.click();
    const dlg = page.getByRole("dialog");
    await dlg.waitFor();
    const stage = dlg.getByLabel("投入阶段");
    const value = dlg.getByLabel("实际人日");
    if (mode !== "default") {
      await dlg.locator(".workLedger > summary").click();
      if (mode === "manual") {
        await stage.selectOption("repair");
        await stage.selectOption("development");
      } else await value.fill("0.65");
    }
    await api("transition", {
      group,
      task: "a",
      revision: (await read()).revision,
      step: "release",
      day: "2026-12-22",
    });
    await dlg.getByText(/工作组已更新/).waitFor({ timeout: 18000 });
    const show = async () => {
      await dlg.locator(".workLedger > summary").click();
      return dlg.getByLabel("投入阶段").inputValue();
    };
    const first = mode === "default" ? await show() : await stage.inputValue();
    if (mode === "pending") {
      assert.equal(await value.inputValue(), "0.65");
      await dlg.getByRole("button", { name: "已核对，保留输入" }).click();
    } else await value.fill("0.65");
    await dlg
      .getByRole("button", { name: "确认实际投入", exact: true })
      .click();
    await dlg
      .getByRole("button", { name: "取消输入" })
      .waitFor({ state: "hidden" });
    const saved = (await read()).work.ledger.find((e) => e.task === "a");
    await dlg.getByRole("button", { name: "关闭详情" }).click();
    await row.click();
    const reopened = await show();
    console.log(mode, first, saved.stage, reopened);
    assert.equal(reopened, "repair");
    assert.equal(saved.stage, first);
    if (mode !== "default") {
      assert.equal(first, "development");
      return;
    }
    assert.equal(
      first,
      reopened,
      "异端已准出后首次展开应与重新打开的默认阶段一致",
    );
  });
