import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const previews = [],
  shots = [],
  owners = [],
  names = [];
const accent = process.env.STUDIO_ACCENT === "1";
const visible = (s) => s.normalize("NFC").replace(/\u200b/gu, "");
for (const which of [0, 1])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[0], { start: p.from, days: 0.4, rate: 0.4 });
      const user = data.people[0];
      data.people = [
        { ...user, name: accent ? "Café" : "周宁" },
        { ...user, id: "p2", name: accent ? "Cafe\u0301" : "周\u200b宁" },
      ];
    },
    async ({ row, btn, dialog, read }) => {
      await row("a").locator(".studioPick").click();
      const choices = dialog.getByRole("button", { name: /^分给/ });
      await choices.nth(1).getByText("保留原排期").waitFor();
      const aria = await choices.evaluateAll((nodes) =>
        nodes.map((n) => n.getAttribute("aria-label")),
      );
      console.log(aria);
      names.push(new Set(aria.map(visible)).size);
      await choices.nth(which).click();
      await btn("预览更改").click();
      const panel = dialog.locator(".studioPanelBody");
      previews.push(visible(await panel.innerText()));
      shots.push(await panel.screenshot({ animations: "disabled" }));
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const state = await read();
      assert.equal(state.revision, 3);
      owners.push(state.data.projects[0].rootTasks[0].owner);
    },
  );
console.log({ owners, names, equal: shots[0].equals(shots[1]) });
assert.notEqual(owners[0], owners[1]);
assert.deepEqual(names, [2, 2]);
assert.notEqual(previews[0], previews[1]);
