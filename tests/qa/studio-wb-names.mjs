import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const trials = [];
for (const which of [0, 1])
  await studio(
    (p) => {
      const [a, b, c] = p.rootTasks;
      a.name = b.name = "开发";
      a.start = b.start = "2027-01-04";
      c.start = "2027-01-05";
      c.name = "验收";
      c.predecessors = [
        { id: "a", lag: 0 },
        { id: "b", lag: 0 },
      ];
    },
    async ({ btn, dialog, read }) => {
      await btn("依赖 2").click();
      const items = await dialog.locator(".studioPair").allInnerTexts();
      await dialog
        .getByRole("button", { name: "解除依赖", exact: true })
        .nth(which)
        .click();
      await btn("预览更改").click();
      const preview = await dialog.locator(".studioPanelBody").innerText();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const kept = (await read()).data.projects[0].rootTasks[2].predecessors[0]
        .id;
      console.log({ items, preview, kept });
      trials.push({ items, preview, kept });
    },
  );
assert.notEqual(trials[0].kept, trials[1].kept);
assert.notEqual(trials[0].items[0], trials[0].items[1]);
assert.notEqual(trials[0].preview, trials[1].preview);
