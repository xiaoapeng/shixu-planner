import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const start = "2027-01-04",
  to = "2027-01-05";
for (const initial of ["", "p0"])
  await studio(
    (p, data) => {
      p.from = start;
      p.rootTasks[0].owner = initial;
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
            days: 0.8,
            profile: [0.55, 0.25],
          },
        ],
        overheads: [
          {
            id: "charge",
            owner: "p2",
            scope: "project",
            mode: "rate",
            rate: 0.35,
            name: "例会",
          },
        ],
      });
    },
    async ({ row, dialog, btn, read, page, save, rebase, openStudio }) => {
      const form = dialog.locator(".studioForm");
      const owner = dialog.getByLabel("固定投入负责人");
      await row("a").locator(".studioPick").click();
      const person = btn("分给周宁");
      await person.getByText(/预计/).waitFor();
      const label = await person.innerText();
      assert.match(label, /余 0.1 人日/);
      await btn("设为固定投入").click();
      await owner.selectOption("p2");
      await dialog.getByLabel("固定结束日期").fill(to);
      const amount = dialog.getByLabel("每工作日投入（人日）");
      await amount.fill("0.2");
      await amount.blur();
      const text = await form.innerText();
      console.log({ initial, label, text });
      assert.match(text, /1 个工作日超载，2027-01-04 超出 0.1 人日/);
      await owner.selectOption("p0");
      assert.doesNotMatch(await form.innerText(), /超载/);
      await owner.selectOption("p2");
      assert.match(await form.innerText(), /超出 0.1 人日/);
      await amount.fill("0.1");
      await amount.blur();
      assert.doesNotMatch(await form.innerText(), /超载/);
      await btn("应用固定投入").click();
      await btn("撤销").click();
      await btn("重做").click();
      const remote = (await read()).data;
      remote.projects[1].rootTasks[0].profile = [0.25, 0.55];
      await save(remote);
      await rebase();
      await row("a").locator(".studioFixed").click();
      await amount.fill("0.2");
      await amount.blur();
      assert.match(
        await form.innerText(),
        /1 个工作日超载，2027-01-05 超出 0.1 人日/,
      );
      await page.keyboard.press("Escape");
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const after = (await read()).data;
      assert.deepEqual(after.projects[1], remote.projects[1]);
      assert.deepEqual(after.projects[0].studio.fixed, [
        { id: "a", from: start, to, rate: 0.1 },
      ]);
      assert.equal(after.projects[0].rootTasks[0].days, 0.2);
    },
  );
