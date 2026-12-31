import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const profile = true;
for (const attempts of [2, 1])
  await studio(
    (p) => {
      p.to = "2028-12-31";
      p.rootTasks = Array.from({ length: 300 }, (_, i) => ({
        id: i ? "t" + i : "a",
        name: "执行" + i,
        start: "",
        days: 2.55,
        rate: 0.01,
        owner: "p6",
        ...(profile ? { profile: Array(255).fill(0.01) } : {}),
      }));
      const ids = p.rootTasks.map((t) => t.id);
      p.studio = { order: ids, batches: [ids], fixed: [] };
    },
    async ({ row, page, dialog, btn, read, openStudio }) => {
      const initial = await read();
      const size = () =>
        page.evaluate(() =>
          Object.keys(sessionStorage)
            .filter((k) => k.startsWith("sx-studio-"))
            .map((k) => sessionStorage.getItem(k).length),
        );
      const first = row("a");
      for (let i = 0; i < 12; i++) {
        await first.locator(".studioOwner").click();
        const person = btn(i % 2 ? "分给周宁" : "分给林晓");
        await person.click();
        await person.waitFor({ state: "hidden" });
        console.log({ profile, step: i + 1, size: await size() });
      }
      const sent = [];
      await page.route("**/api/plan", async (route) => {
        const data = route.request().postDataJSON();
        if (data.op === "save") {
          sent.push({ url: route.request().url(), data });
          return route.abort("failed");
        }
        return route.continue();
      });
      for (let i = 0; i < attempts; i++) {
        await btn("预览更改").click();
        // A previous failed attempt can leave its warning in the panel.
        // Wait for this save and for the panel to allow dismissal again.
        const request = page.waitForRequest(
          (r) =>
            r.url().endsWith("/api/plan") &&
            r.method() === "POST" &&
            r.postDataJSON().op === "save",
        );
        await btn("确认保存").click();
        await request;
        await dialog.locator(".studioPanelBody .studioWarn").waitFor();
        await dialog.locator('[aria-label="关闭操作面板"]:enabled').waitFor();
        assert.equal(sent.length, i + 1);
        await page.keyboard.press("Escape");
        await dialog.locator(".studioPanel").waitFor({ state: "hidden" });
        console.log({ attempts, i, stored: await size() });
      }
      assert.equal(sent.length, attempts);
      const pending = sent.at(-1);
      await btn("撤销").click();
      const after = await size();
      const message = (await dialog.innerText()).slice(0, 100);
      console.log({ after, message });
      assert.equal((await read()).revision, initial.revision);
      await btn("退出沉浸排期").click();
      assert.equal(await btn("保留并退出").isVisible(), !!after.length);
      if (!after.length) assert.match(message, /仅当前页面/);
      else {
        await btn("保留并退出").click();
        await page.reload();
        await openStudio();
        await first.waitFor();
        assert.match((await dialog.innerText()).slice(0, 100), /保存待核对/);
        assert.equal((await read()).revision, initial.revision);
      }
      const response = await page.request.post(pending.url, {
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
        data: pending.data,
      });
      assert.equal(response.status(), 200);
      const result = await read();
      assert.equal(result.revision, initial.revision + 1);
      const tasks = result.data.projects[0].rootTasks;
      assert.equal(tasks.length, 300);
      tasks.forEach((t, i) => {
        assert.equal(t.owner, "p2");
        assert.deepEqual(
          t.profile,
          initial.data.projects[0].rootTasks[i].profile,
        );
      });
    },
  );
