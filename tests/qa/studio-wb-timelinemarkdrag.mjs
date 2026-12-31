import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 2);
    p.marks = p.rootTasks.map(({ id }, color) => ({
      name: "上线",
      id: "m" + id,
      color,
      date: color ? "2027-01-06" : "2027-01-05",
    }));
    for (const t of p.rootTasks)
      Object.assign(t, {
        owner: "p1",
        start: "2027-01-04",
        rate: 0.5,
        milestoneId: "m" + t.id,
      });
  },
  async ({ dialog, btn, read, page }) => {
    page.setDefaultTimeout(12000);
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    const buttons = page.locator("button[data-timeline-mark]:visible");
    await buttons.first().waitFor();

    const initial = await read();
    const first = buttons.first(),
      last = buttons.last();
    const dx = await buttons.evaluateAll(
      (nodes) =>
        parseFloat(nodes[1].style.left) - parseFloat(nodes[0].style.left),
    );
    await last.scrollIntoViewIfNeeded();
    const b = await last.boundingBox();
    console.log(dx, b);
    const x = b.x + 9,
      y = b.y + b.height / 2;
    const touch = process.env.STUDIO_MARK_TOUCH === "1";
    const dev = touch ? await page.context().newCDPSession(page) : null;
    const point = (type, x) =>
      dev.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }],
      });
    if (touch) {
      await point("touchStart", x);
      await page.waitForTimeout(540);
      for (let n = 1; n <= 8; n++) await point("touchMove", x - (dx * n) / 8);
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - dx, y, { steps: 8 });
    }
    await page.waitForFunction(() => document.querySelector(".mark.moving"));
    const titles = () =>
      buttons.evaluateAll((nodes) =>
        nodes.map((el) => el.getAttribute("aria-label")),
      );
    const moving = await titles();
    console.log(moving);
    assert.deepEqual(await read(), initial);
    const write = page.waitForResponse(
      (res) =>
        res.url().endsWith("/api/plan") &&
        res.request().postDataJSON()?.op === "save",
    );
    if (touch) await point("touchEnd", 0);
    else await page.mouse.up();
    assert.equal((await write).status(), 200);
    const saved = await read();
    console.log(saved.data.projects[0].marks);
    assert.equal(saved.revision, 3);
    assert.deepEqual(
      saved.data.projects[0].marks.map((m) => m.date),
      ["2027-01-05", "2027-01-05"],
    );
    assert.ok(moving[0].includes("ma") && moving[1].includes("mb"));
    await page.reload();
    await first.waitFor();
    assert.deepEqual(await titles(), moving);
    const finalWrite = page.waitForResponse(
      (res) =>
        res.url().endsWith("/api/plan") &&
        res.request().postDataJSON()?.op === "save",
    );
    await last.press("ArrowRight");
    assert.equal((await finalWrite).status(), 200);
    assert.deepEqual(
      (await read()).data.projects[0].marks,
      initial.data.projects[0].marks,
    );
    await page.waitForFunction(() =>
      document
        .querySelector('[data-timeline-mark="mb"]')
        ?.title.includes("01-06"),
    );
    console.log(await titles());
  },
);
