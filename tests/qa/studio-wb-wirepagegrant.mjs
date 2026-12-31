import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = 41;
const taskId = (i) => (i ? "src" + String(i).padStart(3, "0") : "a");
await studio(
  (p) => {
    p.name = "项目";
    const base = p.rootTasks[0];
    const sources = Array.from({ length: total }, (_, i) => ({
      ...base,
      id: taskId(i),
      name: i < 2 ? "开发" : i === total - 1 ? "联调→验收" : "接口" + i,
      start: "2027-01-04",
      rate: 0.01,
      days: 0.01,
      owner: "p1",
    }));
    p.rootTasks = [
      ...sources,
      {
        ...base,
        id: "last",
        name: "上线",
        owner: "p2",
        start: "2027-01-06",
        predecessors: sources.map((t) => ({ id: t.id, type: "FS", lag: 0 })),
      },
    ];
  },
  async ({ page, read, api, group }) => {
    const mobile = process.env.WB_MOBILE === "1";
    const peer = await page
      .context()
      .browser()
      .newPage(
        mobile ? { viewport: { width: 390, height: 844 }, hasTouch: true } : {},
      );
    peer.setDefaultTimeout(7000);
    const url = new URL(page.url()).origin;
    const { code } = await api("invite", {
      group,
      revision: (await read()).revision,
    });
    const res = await peer.request.post(url + "/member", {
      headers: { origin: url },
      form: {
        mode: "register",
        code,
        name: "本地测试",
        password: crypto.randomUUID(),
      },
      maxRedirects: 0,
    });
    assert.equal(res.status(), 303);
    const admin = await read(),
      id = admin.members.find((m) => m.name === "本地测试").id,
      pid = admin.data.projects[0].id;
    const grant = async (allowed) =>
      api("grant", {
        group,
        id,
        revision: (await read()).revision,
        projects: allowed ? [pid] : [],
      });
    await grant(true);
    await peer.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
    await peer.goto(page.url());
    const dialog = peer.getByRole("dialog", {
      name: "沉浸排期",
      exact: true,
    });
    const btn = (name) => dialog.getByRole("button", { name, exact: true });

    if (mobile) {
      await peer.locator('button[aria-label="排期工具"]:visible').tap();
      await peer
        .getByRole("dialog", { name: "排期工具" })
        .getByRole("button", { name: "沉浸排期", exact: true })
        .tap();
    } else await peer.locator('button[aria-label="沉浸排期"]:visible').click();
    const original = await read();
    let writes = 0;
    peer.on("request", (req) => {
      if (req.url().endsWith("/api/plan") && req.postDataJSON()?.op === "save")
        writes++;
    });
    await btn("依赖 " + total).click();
    const pair = dialog.locator(".studioPair"),
      search = dialog.getByLabel("搜索依赖", { exact: true });
    await search.fill("src040");
    await pair.first().waitFor();
    assert.equal(await pair.count(), 1);
    assert.equal(await btn("解除依赖").isEnabled(), true);
    await grant(false);
    await peer.evaluate(() => window.dispatchEvent(new Event("focus")));
    await dialog.getByText(/只读/).first().waitFor();
    assert.equal(await search.inputValue(), "src040");
    assert.equal(await pair.count(), 1);
    assert.equal(await dialog.locator(".studioPair button:enabled").count(), 0);
    assert.equal(writes, 0);
    await grant(true);
    await peer.evaluate(() => window.dispatchEvent(new Event("focus")));
    await btn("核对新版本").waitFor();
    await dialog.getByText(/只读/).first().waitFor({ state: "hidden" });
    assert.equal(await dialog.locator(".studioPair button:enabled").count(), 0);
    await btn("关闭操作面板").click();
    await btn("核对新版本").click();
    assert.equal((await read()).revision, original.revision + 2);
    assert.deepEqual((await read()).data, original.data);
    await btn("重算并核对").click();
    await btn("依赖 " + total).click();
    await search.fill("src040");
    assert.equal(await pair.count(), 1);
    await btn("解除依赖").click();
    await btn("依赖 40").waitFor();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const after = await read();
    assert.equal(after.revision, original.revision + 3);
    assert.equal(writes, 1);
    assert.deepEqual(
      after.data.projects[0].rootTasks.at(-1).predecessors,
      original.data.projects[0].rootTasks.at(-1).predecessors.slice(0, -1),
    );
    console.log({ writes, initial: original.revision, final: after.revision });
    await peer.close();
  },
);
