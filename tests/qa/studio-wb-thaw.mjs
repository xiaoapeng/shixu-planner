import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const end = "2099-12-31",
  prior = "2099-12-30";
for (const useCalendar of [false, true])
  for (const hint of [undefined, end, ""]) {
    await studio(
      (p, data) => {
        p.from = "2099-12-01";
        p.to = end;
        Object.assign(p.rootTasks[0], { days: 0.01, owner: "p2" });
        data.calendar = { [end]: true };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [],
          overheads: [
            {
              id: "ext",
              name: "值守",
              scope: "project",
              mode: "rate",
              rate: 0.99,
              owner: "p2",
            },
          ],
        });
      },
      async ({ row, dialog, btn, read, save, rebase, page, openStudio }) => {
        const focus = () => row("a").locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        const submit = btn("确认落位");
        await focus();
        if (hint !== undefined) await field.fill(hint);
        await row("c").locator(".studioRank").press("ArrowDown");
        for (const closed of [true, false]) {
          const data = (await read()).data;
          data.projects[0].freezeUntil = closed && !useCalendar ? end : prior;
          data.calendar[end] = !closed || !useCalendar;
          await save(data);
          await rebase();
          await focus();
          const value = await field.inputValue();
          console.log({ closed, useCalendar, hint, value });
          assert.equal(await submit.isEnabled(), !closed && hint !== "");
          if (closed) {
            assert.match(await dialog.innerText(), /此后没有可排期的工作日/);
            await row("b").locator(".studioPick").click();
            await btn("分给周宁")
              .getByText(/可先分人/)
              .waitFor();
            assert.ok(await btn("设为固定投入").isDisabled());
            await page.keyboard.press("Escape");
          } else assert.equal(value, hint ?? end);
        }
        if (hint === "") await field.fill(end);
        await submit.click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await focus();
        const latest = await read();
        assert.equal(latest.revision, 5);
        assert.equal(latest.data.projects[0].rootTasks[0].start, end);
        assert.equal(
          await dialog
            .locator('.studioBalance [title^="' + end + '"]')
            .getAttribute("title"),
          end + " 剩余 0 人日",
        );
      },
    );
  }
