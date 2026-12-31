import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const lock = process.env.STUDIO_CAL_FREEZE !== "1";
await studio(
  (p, data) => {
    p.rootTasks = p.rootTasks.slice(0, 1);
    const task = {
      id: "tq",
      name: "值班",
      owner: "p1",
      start: "2027-01-04",
      rate: 0.35,
      days: 1.05,
      ...(lock ? { locked: true } : {}),
    };
    data.projects.push({
      ...p,
      name: "支持",
      id: "q",
      ...(!lock ? { freezeUntil: "2027-01-05" } : {}),
      rootTasks: [task],
      studio: {
        order: ["tq"],
        batches: [],
        fixed: [{ id: "tq", from: "2027-01-04", to: "2027-01-06", rate: 0.35 }],
      },
    });
  },
  async ({ btn, page, dialog, read }) => {
    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("工作日历", page).click();
    const prompts = [],
      responses = [];
    page.on("dialog", async (d) => {
      prompts.push(d.message());
      console.log(d.message());
      await d.accept();
    });
    page.on("response", (r) => {
      if (
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save"
      )
        responses.push(r.status());
    });
    await page.locator('.month button[title^="2027-01-05"]').click();
    await btn("应用更改", page).click();
    const error = page.getByText(lock ? /已锁定/ : /已冻结至/).first();
    await error.waitFor({ timeout: 8000 });
    console.log(await error.innerText(), responses);
    assert.deepEqual(await read(), initial);
    assert.equal(await page.locator(".calendarPanel[data-draft]").count(), 1);
    assert.equal(
      prompts.some((t) => t.includes("确认同时保存")),
      false,
    );
  },
  "2027-01-01",
);
