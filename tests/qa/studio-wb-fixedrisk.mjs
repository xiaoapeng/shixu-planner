import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const start = "2027-01-04",
  to = "2027-01-06";
for (const remote of [false, true])
  await studio(
    (p, data) => {
      p.from = start;
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[3],
            id: "ext",
            owner: "p2",
            start,
            days: 0.9,
            profile: remote ? [0.3, 0.3, 0.3] : [0.2, 0.55, 0.15],
          },
        ],
        overheads: [
          {
            id: "charge",
            name: "支持",
            scope: "project",
            mode: "rate",
            owner: "p2",
            rate: 0.35,
          },
        ],
      });
    },
    async ({ page, row, btn, dialog, read, save, rebase, openStudio }) => {
      await row("a").locator(".studioPick").click();
      await btn("设为固定投入").click();
      await dialog.getByLabel("固定投入负责人").selectOption("p2");
      await dialog.getByLabel("固定结束日期").fill(to);
      const input = dialog.getByLabel("每工作日投入（人日）");
      await input.fill("0.2");
      await input.blur();
      const form = await dialog.locator(".studioForm").innerText();
      assert.equal(form.includes("超出 0.1 人日"), !remote);
      await btn("应用固定投入").click();
      if (remote) {
        const data = (await read()).data;
        data.projects[1].rootTasks[0].profile = [0.2, 0.55, 0.15];
        await save(data);
        await rebase();
      }
      const before = await read();
      const risk = dialog.getByRole("button", { name: /^\d+ 项需核对$/ });
      const check = async () => {
        assert.equal(await risk.innerText(), "1 项需核对");
        await risk.click();
        const text = await dialog.locator(".studioPanelBody").innerText();
        console.log({ remote, text });
        assert.match(text, /2027-01-05 超出 0\.1 人日/);
        await page.keyboard.press("Escape");
      };
      await check();
      await btn("预览更改").click();
      assert.match(
        await dialog.locator(".studioPanelBody").innerText(),
        /2027-01-05 超出 0\.1 人日/,
      );
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      await check();
      const after = await read();
      assert.equal(after.revision, before.revision + 1);
      assert.deepEqual(after.data.projects[1], before.data.projects[1]);
      assert.equal(after.data.projects[0].rootTasks[0].days, 0.6);
    },
  );
