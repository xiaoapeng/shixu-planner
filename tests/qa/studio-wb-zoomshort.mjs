import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failed = [];
for (const end of ["2027-01-06", "2027-01-08", "2027-01-12"]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.to = end;
      Object.assign(p.rootTasks[0], { owner: "p2", start: end });
    },
    async ({ btn, dialog, read }) => {
      const initial = await read();
      for (const rest of [false, true]) {
        await btn("下月").tap();
        await btn("上月").tap();
        await dialog.getByLabel("休息日").setChecked(rest);
        const axis = dialog.locator("[data-axis-ruler]");
        const info = () =>
          axis.evaluate((e) => {
            const v = e.closest(".studioView"),
              l = v
                .querySelector(".studioLabelHead")
                .getBoundingClientRect().right,
              r = v.getBoundingClientRect().right;
            return {
              first: e.dataset.first,
              last: e.dataset.last,
              cell: +e.dataset.cell,
              visible: [...e.querySelectorAll("[data-studio-day]")]
                .filter((day) => {
                  const b = day.getBoundingClientRect();
                  return b.right > l + 0.1 && b.x < r - 0.1;
                })
                .map((d) => d.dataset.studioDay),
            };
          });
        const before = await info();
        const minus = btn("缩小时间轴");
        if (await minus.isDisabled()) continue;
        await minus.tap();
        const after = await info();
        console.log(JSON.stringify({ end, rest, before, after }));
        if (
          after.cell > before.cell + 0.1 &&
          after.visible.length < before.visible.length
        )
          failed.push({ end, rest });
      }
      assert.equal((await read()).revision, initial.revision);
    },
    "2027-01-05",
  );
}
assert.deepEqual(failed, []);
