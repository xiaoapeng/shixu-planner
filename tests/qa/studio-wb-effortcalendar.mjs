import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
for (const mode of ["raw", "invalid", "owner", "cancel"]) {
  await studio(
    (p, data) => {
      Object.assign(p.rootTasks[1], {
        owner: "p2",
        start: "2027-01-29",
        days: 0.5,
        rate: 0.5,
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            owner: "p2",
            start: "2027-01-30",
            days: 0.3,
            rate: 0.3,
          },
        ],
      });
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      const edit = async () => {
        await row("b").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("改工作量").click();
      };
      const field = dialog.getByRole("spinbutton", { name: /工作量（人日）/ });
      const result = dialog.locator(".studioEffortResult");
      await row("c").locator(".studioRank").press("ArrowDown");
      await edit();
      const value = mode === "invalid" ? "1.234" : "1.20";
      await field.fill(value);
      for (const sat of [true, false]) {
        const data = (await read()).data;
        data.calendar["2027-01-30"] = sat;
        data.calendar["2027-02-01"] = sat;
        const load = sat ? 0.64 : 0.26;
        Object.assign(data.projects[1].rootTasks[0], {
          days: load,
          rate: load,
        });
        if (!sat && mode === "owner")
          data.projects[0].rootTasks[1].owner = "p0";
        await save(data);
        await rebase();
        const current = await read();
        assert.equal(current.revision, sat ? 3 : 4);
        assert.deepEqual(current.data, data);
        if (!sat && mode === "owner") {
          await dialog.getByText(/未应用原工作量/).waitFor();
          assert.ok(await field.isHidden());
          await edit();
          assert.equal(await field.inputValue(), "0.5");
          return;
        }
        if (!sat && mode === "cancel") {
          await edit();
          assert.equal(await field.inputValue(), "0.5");
          return;
        }
        assert.equal(await field.inputValue(), value);
        if (mode === "invalid") {
          assert.ok(await btn("应用").isDisabled());
          if (sat) continue;
          await field.fill("1.20");
        }
        const summary = await result.innerText();
        console.log({ mode, sat, summary });
        if (sat) {
          assert.match(summary, /2027-01-30 超出 0\.14 人日/);
          assert.match(summary, /2027-02-01/);
          if (mode === "cancel") await btn("取消").click();
        } else {
          assert.doesNotMatch(summary, /超载/);
          assert.match(summary, /2027-02-03/);
        }
      }
      await btn("应用").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      assert.equal(revision, 5);
      assert.deepEqual(data.projects[0].studio.order, [..."abdc"]);
      assert.deepEqual(
        schedule(data.projects[0].rootTasks[1], data.calendar).slots.map(
          (s) => [s.day, s.load],
        ),
        [
          ["2027-01-29", 0.5],
          ["2027-02-02", 0.5],
          ["2027-02-03", 0.2],
        ],
      );
    },
  );
}
