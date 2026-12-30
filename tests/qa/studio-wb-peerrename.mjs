import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const mode of ["regular", "swap", "reuse"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[0], {
        start: p.from,
        owner: "p0",
        days: 0.4,
        rate: 0.4,
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[0], id: "ext", owner: "p2", days: 0.6, rate: 0.6 },
        ],
      });
    },
    async ({ rebase, row, page, btn, read, save, openStudio, dialog }) => {
      const remote = (await read()).data;
      if (mode === "swap")
        [remote.people[0].name, remote.people[2].name] = [
          remote.people[2].name,
          remote.people[0].name,
        ];
      if (mode === "reuse") {
        remote.people[2].name = remote.people[0].name;
        remote.people[0].name = "林晓（已转组）";
      }
      remote.projects[0].rootTasks[0].owner = "p2";
      await save(remote);
      await rebase();
      await page.reload();
      await openStudio();
      await row("a").locator(".studioName").click();
      assert.equal(
        await dialog
          .locator('.studioBalance [title^="2027-01-04"]')
          .getAttribute("title"),
        "2027-01-04 剩余 0 人日",
      );
      await btn("退出沉浸排期").click();
      await dialog.waitFor({ state: "hidden" });
      await btn("排期工具", page).click();
      await btn("查看历史版本", page).click();
      const article = page
        .locator(".versionDiff article")
        .filter({ hasText: "任务a" });
      const text = await article.innerText();
      console.log({ mode, text });
      assert.match(text, /负责人/);
      const lines = text
        .split("\n")
        .filter((t) => /^[原新]\s/.test(t))
        .map((t) => t.slice(1).trim());
      assert.equal(lines.length, 2);
      if (lines[0] === lines[1]) failures.push(mode);
      assert.equal((await read()).revision, 3);
    },
  );
assert.deepEqual(failures, []);
