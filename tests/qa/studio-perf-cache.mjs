import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const n = Number(process.env.STUDIO_ROWS || 500);
const width = Number(process.env.STUDIO_ID_LENGTH || 4);
assert.ok(n >= 2 && n <= 500 && width >= 4 && width <= 40);
const ids = Array.from({ length: n }, (_, i) =>
  i ? "t" + String(i).padStart(width - 1, "0") : "a",
);
await studio(
  (p) => {
    p.rootTasks = ids.map((id, i) => ({
      id,
      name: "执行" + i,
      owner: "p2",
      days: 0.01,
      rate: 0.01,
      start: "2027-01-0" + (4 + Math.floor(i / 100)),
    }));
    p.studio = { order: ids, batches: [ids], fixed: [] };
  },
  async ({ row, page, dialog, read, btn, openStudio }) => {
    const initial = await read();
    const handle = row("a").locator(".studioHandle");
    const status = async () =>
      (await dialog.innerText()).split("\n").slice(0, 3).at(-1);
    const size = () =>
      page.evaluate(() =>
        Object.keys(sessionStorage)
          .filter((k) => k.startsWith("sx-studio-"))
          .map((k) => sessionStorage.getItem(k).length),
      );
    const report = [];
    await handle.focus();
    let first = 0;
    for (let i = 1; i <= 501; i++) {
      const key = i === 1 || i % 2 === 0 ? "ArrowRight" : "ArrowLeft";
      const t = performance.now();
      await page.keyboard.press(key);
      const dt = performance.now() - t;
      const message = await status();
      if (
        i === 1 ||
        i % 50 === 0 ||
        i === 499 ||
        i === 500 ||
        message.includes("仅当前页面")
      ) {
        const storage = await size();
        report.push({ step: i, ms: Math.round(dt), storage, message });
        if (message.includes("仅当前页面")) {
          assert.deepEqual(storage, []);
          first = i;
          break;
        }
        assert.equal(storage.length, 1);
      }
    }
    console.log(n, width, first, JSON.stringify(report));
    assert.ok(first > 1 && first <= 501);
    await btn("撤销").click();
    assert.match(await status(), /本标签页已暂存/);
    console.log("last draft", await size());
    const last = await row("a").locator(".studioBar").getAttribute("title");
    await btn("退出沉浸排期").click();
    await btn("保留并退出").click();
    const t = performance.now();
    await openStudio();
    await row("a").waitFor();
    console.log("reopen ms", Math.round(performance.now() - t));
    assert.equal(
      await row("a").locator(".studioBar").getAttribute("title"),
      last,
    );
    assert.equal((await read()).revision, initial.revision);
  },
);
