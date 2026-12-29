import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const span of ["root", "nested"])
  await withGroup(async ({ seed, api, read, page, group, url }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    p.rootTasks = ["front", "back"].map((id) => ({
      id,
      name: "交付验收",
      owner: "p0",
      days: 1,
      rate: 0.5,
      start: "2027-01-04",
    }));
    const tasks = p.rootTasks;
    if (span === "nested") {
      p.features = tasks.flatMap((task, i) => [
        {
          id: "base" + i,
          name: i ? "支付" : "登录",
          color: 0,
          tasks: [],
          owner: "",
        },
        {
          id: "inner" + i,
          name: "公共接口",
          parentId: "base" + i,
          color: 0,
          tasks: [task],
          owner: "",
        },
      ]);
      p.rootTasks = [];
    }
    await seed(data);
    const { me, revision } = await read();
    await api("bind", { group, account: me.id, person: "p0", revision });
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "mine" }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("全部").click();
    const rows = page.locator(".mineEntry").filter({ hasText: "交付验收" });
    await rows.nth(1).waitFor();
    const labels = await rows.allInnerTexts(),
      detail = [];
    for (const row of await rows.all()) {
      await row.click();
      const dlg = page.getByRole("dialog");
      await dlg.locator(".workLedger summary").click();
      detail.push(await dlg.innerText());
      await btn("关闭详情").click();
    }
    tasks.forEach((t) => (t.days = 1.5));
    await seed(data);
    await page.locator(".executionUpdates summary").click({ timeout: 18000 });
    const lines = await page.locator(".executionUpdates li").allTextContents();
    console.log({ labels, identical: detail[0] === detail[1], lines });
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "review" }),
    );
    const costRows = page.locator(".rvRow").filter({ hasText: "交付验收" });
    await costRows.nth(1).waitFor();
    const summaries = await costRows.locator("summary").allInnerTexts(),
      ledgers = [];
    for (const row of await costRows.all()) {
      await row.locator("summary").click();
      await row.getByRole("button", { name: "登记实际投入" }).click();
      const dlg = page.getByRole("dialog");
      await dlg.locator(".workLedger[open]").waitFor();
      ledgers.push(await dlg.innerText());
      await dlg.getByRole("button", { name: "关闭", exact: true }).click();
    }
    console.log({ summaries, identicalLedger: ledgers[0] === ledgers[1] });
    for (const list of [summaries, ledgers, labels, detail, lines]) {
      for (const needle of span === "root"
        ? ["front", "back"]
        : ["支付", "登录"])
        assert.ok(
          list.some((t) => t.includes(needle)),
          span + " 缺少 " + needle,
        );
    }
    assert.equal(new Set(summaries).size, 2);
    assert.equal(new Set(ledgers).size, 2);
    assert.equal(new Set(labels).size, 2);
    assert.equal(new Set(detail).size, 2);
    assert.equal(new Set(lines).size, 2);
  });
