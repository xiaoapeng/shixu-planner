import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
import { analyze } from "../../src/domain/plan.ts";
const start = "2027-01-29",
  failures = [];
for (const mode of ["one", "batch", "multi", "reverse"])
  for (const amount of [0.6, 0.61]) {
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        for (const t of p.rootTasks.slice(0, 2))
          Object.assign(t, { owner: "p0", start, rate: 0.2, days: 0.2 });
        if (mode === "batch")
          p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            {
              ...p.rootTasks[2],
              id: "ext",
              start,
              owner: "p2",
              rate: amount,
              days: amount,
            },
          ],
        });
      },
      async ({ btn, dialog, row, read, page, openStudio }) => {
        const before = await read();
        if (mode === "batch") await row("a").locator(".studioOwner").click();
        else {
          const [a, b] = mode === "reverse" ? ["b", "a"] : ["a", "b"];
          await row(a).locator(".studioPick").click();
          if (mode !== "one")
            await row(b)
              .locator(".studioPick")
              .click({ modifiers: ["Shift"] });
        }
        const person = btn("分给周宁");
        const refit = amount > 0.6 && mode !== "one";
        await person.getByText(refit ? "按余量改派" : "保留原排期").waitFor();
        const date = (await dialog.locator(".studioPanelBody").innerText())
          .split("\n")
          .find((x) => x.includes("首个投入日"));
        const label = await person.innerText();
        console.log({ mode, amount, date, label });
        if (
          !date?.includes(start) ||
          !label.includes(amount === 0.6 ? "余 0.4 人日" : "余 0.39 人日")
        )
          failures.push({ mode, amount });
        assert.ok(await person.isEnabled());
        if (refit) assert.match(label, /2\/1 完成/);
        await person.click();
        await btn("预览更改").click();
        assert.equal((await read()).revision, 2);
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const latest = await read();
        assert.equal(latest.revision, before.revision + 1);
        assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
        const [a, b] = latest.data.projects[0].rootTasks;
        assert.deepEqual(
          [a.start, b.start, a.owner, b.owner],
          [start, start, "p2", mode === "one" ? "p0" : "p2"],
        );
        const model = analyze(latest.data);
        assert.deepEqual(model.conflicts, []);
        assert.deepEqual(model.items.get("a").slots, [
          { day: start, load: 0.2 },
        ]);
        assert.deepEqual(
          model.items.get("b").slots,
          refit
            ? [
                { day: start, load: 0.19 },
                { day: "2027-02-01", load: 0.01 },
              ]
            : [{ day: start, load: 0.2 }],
        );
      },
    );
  }
assert.deepEqual(failures, []);
