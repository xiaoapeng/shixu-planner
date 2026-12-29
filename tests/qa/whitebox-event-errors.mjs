import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const retry of [500, 3000])
  await withGroup(async ({ page, group, url, seed }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    p.rootTasks = [
      { id: "a", name: "同步前", days: 7, owner: "p0", start: "", rate: 1 },
    ];
    await seed(data);
    const events = [],
      polls = [];
    const at = Date.now();
    await page.route("**/api/events?*", async (route) => {
      events.push(Date.now() - at);
      if (events.length === 1)
        await route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: "retry: " + retry + "\n\n",
        });
      else await route.abort("connectionrefused");
    });
    page.on("request", (r) => {
      if (r.url().endsWith("/api/plan") && r.postDataJSON()?.op === "poll")
        polls.push(Date.now() - at);
    });
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
    );
    const title = page.locator('[data-tree-id="a"] .childName');
    await title.waitFor();
    await page.waitForTimeout(650);
    p.rootTasks[0].name = "同步后";
    await seed(data);
    try {
      await title.filter({ hasText: "同步后" }).waitFor({ timeout: 8000 });
    } catch {
      process.exitCode = 1;
    }
    console.log({ retry, events, polls, name: await title.innerText() });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await title.filter({ hasText: "同步后" }).waitFor();
    assert.match(await title.innerText(), /同步后/);
  });
