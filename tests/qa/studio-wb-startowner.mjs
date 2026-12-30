import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const action of ["cancel", "same", "change"])
  await studio(
    (p, data) => {
      p.rootTasks[0].owner = "p2";
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        name: "外部值守",
        studio: undefined,
        rootTasks: ["p2", "p0"].map((owner, i) => ({
          ...p.rootTasks[1],
          id: "ext" + i,
          owner,
          start: "2027-01-29",
        })),
      });
    },
    async ({ dialog, btn, row, read }) => {
      await row("a").locator(".studioName").click();
      const date = dialog.getByLabel("批次起点");
      const wanted = "2027-01-29";
      await date.fill(wanted);
      assert.match(
        await row("a").locator(".studioOutside").innerText(),
        /2\/1/,
      );
      await row("a").locator(".studioOwner").click();
      const person = btn(action === "change" ? "分给林晓" : "分给周宁");
      await person.getByText(/预计/).waitFor();
      const estimate = await person.innerText();
      assert.ok(
        estimate.includes("预计 2/1 完成") && estimate.includes("余 0 人日"),
      );
      if (action === "cancel") await btn("关闭操作面板").click();
      else await person.click();
      const input = await date.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const saved = (await read()).data.projects[0].rootTasks[0].start;
      console.log({ action, estimate, input, saved });
      if (input !== wanted || saved !== "2027-02-01") failures.push(action);
    },
  );
assert.deepEqual(failures, []);
