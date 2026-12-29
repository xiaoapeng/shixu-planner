import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["正常", "改名", "日历"])
  await withGroup(async ({ page, seed, group, url, read }) => {
    const data = sample();
    data.calendar = {};
    await seed(data);
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "calendar" }),
    );
    const sat = page.locator('.month button[title^="2027-01-09"]');
    const title = await sat.getAttribute("title");
    await page.evaluate(() => {
      const original = File.prototype.text;
      File.prototype.text = async function () {
        const text = await original.call(this);
        await new Promise((resolve) => (window.finishRead = resolve));
        return text;
      };
    });
    const text =
      "date,type\n" +
      Array.from(
        { length: 365 },
        (_, i) =>
          new Date(Date.UTC(2027, 0, i + 1)).toISOString().slice(0, 10) +
          ",work",
      ).join("\n");
    await page.locator('input[accept=".csv"]').setInputFiles({
      name: "2027.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(text),
    });
    await page.waitForFunction(() => !!window.finishRead);
    if (mode !== "正常") {
      data.projects[0].name = "另一端新项目名";
      if (mode === "日历") data.calendar["2027-01-06"] = false;
      const res = page.waitForResponse(
        async (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "poll" &&
          (await r.text()).includes("另一端新项目名"),
        { timeout: 18000 },
      );
      await seed(data);
      await res;
      await page.waitForTimeout(300);
    }
    const before = await read();
    await page.evaluate(async () => {
      window.finishRead();
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
    });
    const dirty = await page.locator(".calendarPanel[data-draft]").count(),
      changed = title !== (await sat.getAttribute("title")),
      notice = await page
        .locator('.calendarPanel [role="alert"],.calendarPanel .error')
        .allTextContents();
    console.log(mode, { dirty, changed, notice });
    assert.equal((await read()).revision, before.revision);
    if (mode === "日历") {
      assert.ok(!dirty && !changed);
      assert.match(notice.join(""), /工作日历已更新/);
    } else assert.ok(dirty && changed && !notice.length);
  });
