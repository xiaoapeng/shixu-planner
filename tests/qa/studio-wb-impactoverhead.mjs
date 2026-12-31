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
    page.setDefaultTimeout(12000);

    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("工作日历", page).click();
    await page.locator('.month button[title^="2027-01-05"]').click();
    const panel = page.locator(".impact");
    let fail;
    const crashed = new Promise((_, reject) => {
      fail = reject;
      page.once("pageerror", reject);
    });
    try {
      await Promise.race([
        crashed,
        btn("应用更改", page)
          .click()
          .then(() => panel.waitFor()),
      ]);
    } catch (error) {
      assert.deepEqual(await read(), initial);
      throw error;
    } finally {
      page.off("pageerror", fail);
    }
    const summary = await panel.locator(".impactSummary").innerText();
    console.log(summary);
    if (initial.data.projects[0].overheads?.length)
      assert.match(summary, /公共投入.*例会.*2027-01-05 → 2027-01-04/);
    const choices = panel.locator(".impactCompare button");
    const titles = await choices.allInnerTexts();
    console.log(titles);
    assert.equal(titles.length, 2);
    const submit = page.getByRole("button", { name: /保存并顺延/ });
    assert.ok(await submit.isDisabled());
    assert.deepEqual(await read(), initial);
    await choices.last().click();
    const ack = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await submit.click();
    assert.equal((await ack).status(), 200);
    await panel.waitFor({ state: "hidden" });
    const latest = await read();
    console.log(
      latest.revision,
      latest.data.projects[0].rootTasks.map((t) => t.start),
    );
    assert.equal(latest.revision, 3);
    assert.equal(latest.data.calendar["2027-01-05"], false);
    assert.equal(latest.data.projects[0].rootTasks[1].start, "2027-01-07");
    assert.equal(latest.data.projects[0].rootTasks[2].start, "2027-01-06");
    assert.deepEqual(
      latest.data.projects[0].overheads,
      initial.data.projects[0].overheads,
    );
    assert.ok(titles.every((t) => t.includes("b")));
  },
  "2027-01-01",
);
