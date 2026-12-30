import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const end = "2099-12-31",
  prior = "2099-12-30";
const failures = [];
for (const freeze of [prior, end])
  for (const remote of [false, true])
    await studio(
      (p, data) => {
        p.from = "2099-12-01";
        p.to = end;
        p.freezeUntil = remote ? prior : freeze;
        Object.assign(p.rootTasks[0], { owner: "p2", days: 0.01 });
        data.calendar = { [end]: true };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "ext",
              owner: "p2",
              start: end,
              days: 0.99,
              rate: 0.99,
            },
          ],
        });
      },
      async ({ row, dialog, btn, save, read, rebase }) => {
        if (remote) {
          await row("c").locator(".studioRank").press("ArrowDown");
          const data = (await read()).data;
          data.projects[0].freezeUntil = freeze;
          data.projects[1].name += "改名";
          await save(data);
          await rebase();
        }
        const initial = await read();
        await row("a").locator(".studioName").click();
        const input = await dialog.getByLabel("批次起点").inputValue();
        const submit = btn("确认落位");
        console.log({
          freeze,
          remote,
          input,
          enabled: await submit.isEnabled(),
          status: (await dialog.innerText())
            .split("\n")
            .filter((x) => /冻结|范围|未填|无法/.test(x)),
        });
        if (freeze === prior) {
          assert.equal(input, end);
          await submit.click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          assert.equal((await read()).data.projects[0].rootTasks[0].start, end);
        } else {
          if ((input && input <= freeze) || (await submit.isEnabled()))
            failures.push({ remote, input });
          if (await submit.isEnabled()) await submit.click();
          assert.deepEqual(await read(), initial);
          await row("b").locator(".studioPick").click();
          const pick = btn("分给周宁");
          await pick.getByText(/预计|可先分人|无法分配/).waitFor();
          const pickText = await dialog.locator(".studioPanelBody").innerText();
          console.log({ pickText: pickText.slice(0, 145) });
          if (
            pickText.includes("2026-12-30") ||
            pickText.includes("预计 12/30")
          )
            failures.push("candidate");
        }
      },
    );
assert.deepEqual(failures, []);
