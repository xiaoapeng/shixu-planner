import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const blank of ["a", "c", "none"])
  for (const select of ["ac", "ca"])
    for (const full of [false, true])
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.rootTasks[0].owner = p.rootTasks[2].owner = "p2";
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              {
                ...p.rootTasks[3],
                id: "ext",
                owner: "p0",
                start: "2027-01-29",
                days: full ? 1 : 0.4,
                rate: full ? 1 : 0.4,
              },
            ],
          });
        },
        async ({ btn, row, dialog, read, page, openStudio }) => {
          const before = await read();
          const field = dialog.getByLabel("批次起点");
          const focus = (id) => row(id).locator(".studioName").click();
          const typed = {
            a: blank === "a" ? "" : "2027-01-29",
            c: blank === "c" ? "" : "2027-01-13",
          };
          for (const id of "ac") {
            await focus(id);
            await field.fill(typed[id]);
          }
          await row(select[0]).locator(".studioPick").click();
          await row(select[1])
            .locator(".studioPick")
            .click({ modifiers: ["Meta"] });
          const person = btn("分给林晓");
          await person.getByText(/预计|可先分人/).waitFor();
          const label = await person.innerText();
          await person.click();
          const got = {};
          for (const id of "ac") {
            await focus(id);
            got[id] = await field.inputValue();
            assert.equal(await btn("确认落位").isEnabled(), !!got[id]);
            if (got[id] && typed[id]) await btn("确认落位").click();
          }
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const after = await read();
          assert.deepEqual(after.data.projects[1], before.data.projects[1]);
          const [a, , c] = after.data.projects[0].rootTasks;
          const dates = [a.start, c.start];
          const ok =
            got.a === typed.a &&
            got.c === typed.c &&
            label.includes(blank === "none" ? "预计 2/1 完成" : "可先分人") &&
            a.start === (typed.a && full ? "2027-02-01" : typed.a) &&
            c.start === typed.c;
          console.log({ blank, select, full, got, label, dates, ok });
          if (!ok) failed.push({ blank, select, full });
        },
      );
assert.deepEqual(failed, []);
