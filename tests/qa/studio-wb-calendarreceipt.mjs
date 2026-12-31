import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

await studio(
  (p) => {
    const [a, b, c] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-04", name: "开发" });
    for (const t of [b, c])
      Object.assign(t, {
        owner: "p0",
        name: "验收",
        start: "2027-01-05",
        days: 0.5,
        rate: 0.5,
      });
    b.predecessors = [{ id: "a", lag: 0 }];
    a.days = 2;
    b.start = c.start = "2027-01-06";
    p.rootTasks = [a, b, c];
    if (process.env.STUDIO_IMPACT_NO_CHARGE !== "1")
      p.overheads = [
        {
          id: "duty",
          name: "例会",
          owner: "p1",
          mode: "rate",
          scope: "custom",
          from: "2027-01-04",
          to: "2027-01-05",
          rate: 0.2,
        },
      ];
    p.marks = [b, c].map((t, color) => ({
      id: "m" + t.id,
      name: "上线",
      date: "2027-01-06",
      color,
    }));
    b.milestoneId = "mb";
    c.milestoneId = "mc";
  },
  async ({ btn, page, read, dialog }) => {
    page.setDefaultTimeout(16000);

    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("工作日历", page).click();
    await page.locator('.month button[title^="2027-01-05"]').click();
    await btn("应用更改", page).click();
    const panel = page.locator(".impact");
    await panel.waitFor();

    const choices = panel.locator(".impactCompare button");
    const titles = await choices.allInnerTexts();
    assert.equal(titles.length, 2);
    const submit = page.getByRole("button", { name: /保存并顺延/ });
    assert.ok(await submit.isDisabled());
    assert.deepEqual(await read(), initial);
    await choices.last().click();

    let request;
    await page.route("**/api/plan", (route) => {
      const req = route.request(),
        data = req.postDataJSON();
      if (!request && data.op === "save") {
        request = { url: req.url(), data };
        return route.abort("failed");
      }
      return route.continue();
    });
    await submit.click();
    await panel.waitFor({ state: "hidden" });
    const apply = btn("应用更改", page);
    await apply.waitFor();
    assert.deepEqual(await read(), initial);
    const undo = process.env.STUDIO_CALENDAR_UNDO === "1";
    const later = page.locator(
      undo
        ? '.month button[title^="2027-01-05"]'
        : '.month button[title^="2027-01-07"]',
    );
    if (undo) await page.keyboard.press("Control+z");
    else await later.click();
    assert.match(await later.getAttribute("title"), undo ? /工作日/ : /休息日/);
    const reply = await page.request.post(request.url, {
      headers: { origin: new URL(request.url).origin, "x-shixu": "1" },
      data: request.data,
    });
    assert.equal(reply.status(), 200);
    const v3 = await read();
    assert.equal(v3.revision, 3);
    assert.equal(v3.data.projects[0].rootTasks[1].start, "2027-01-07");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page
      .getByText(/上次修改已保存/)
      .first()
      .waitFor();

    assert.match(await later.getAttribute("title"), undo ? /工作日/ : /休息日/);
    const finalWrite = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await apply.click();
    assert.equal((await finalWrite).status(), 200);
    await page.waitForFunction(
      () =>
        !document.querySelector(".calendarPanel[data-draft]") ||
        document.querySelector(".calendarActions .error") ||
        document.querySelector(".impact"),
    );
    console.log(
      await page.locator(".calendarActions .error").allInnerTexts(),
      await page.locator(".impact").count(),
    );
    const final = await read();
    console.log(final.revision, final.data.calendar);
    assert.equal(final.revision, 4);
    if (undo) assert.deepEqual(final.data.calendar, initial.data.calendar);
    else {
      assert.equal(final.data.calendar["2027-01-07"], false);
      assert.equal(final.data.calendar["2027-01-05"], false);
    }
    assert.deepEqual(final.data.projects, v3.data.projects);
  },
  "2027-01-01",
);
