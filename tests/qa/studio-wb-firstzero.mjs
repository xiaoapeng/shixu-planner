import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { md, schedule } from "../../src/domain/plan.ts";
const chosen = "2027-01-27",
  fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02";
for (const early of [true, false])
  for (const load of [0.99, 1, 1.01])
    for (const extra of [true, false]) {
      const first = extra ? sat : mon;
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          p.freezeUntil = fri;
          Object.assign(p.rootTasks[0], { days: 0.41, owner: "p0" });
          data.calendar = { [sat]: extra };
          const rate = Number((load - 0.37).toFixed(2));
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            freezeUntil: undefined,
            overheads: [
              {
                id: "fee",
                name: "当日值守",
                owner: "p2",
                mode: "fixed",
                scope: "custom",
                from: sat,
                to: first,
                days: 0.37,
              },
            ],
            rootTasks: [
              {
                ...p.rootTasks[2],
                id: "ext",
                owner: "p2",
                start: sat,
                days: rate,
                rate,
              },
            ],
          });
        },
        async ({ row, btn, dialog, page, read, openStudio }) => {
          const focus = () => row("a").locator(".studioName").click();
          const input = dialog.getByLabel("批次起点");
          await focus();
          await input.fill(early ? chosen : sat);
          await row("a").locator(".studioOwner").click();
          const pick = btn("分给周宁");
          await pick.getByText(/预计/).waitFor();
          const header = (await dialog.locator(".studioPanelBody").innerText())
            .split("\n")
            .find((t) => t.includes("余量"));
          const label = await pick.innerText();
          console.log({ early, load, extra, header, label });
          assert.ok(header.includes(first));
          if (early) assert.ok(header.includes(fri));
          assert.ok(
            label.includes(
              load === 1
                ? "余 0 人日"
                : load < 1
                  ? "余 0.01 人日"
                  : "超出 0.01 人日",
            ),
          );
          assert.ok(label.includes("预计 " + md(extra ? mon : tue) + " 完成"));
          await pick.click();
          assert.equal(await input.inputValue(), early ? chosen : sat);
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await focus();
          const latest = await read();
          const slots = schedule(
            latest.data.projects[0].rootTasks[0],
            latest.data.calendar,
          ).slots;
          assert.deepEqual(slots, [
            ...(load < 1 ? [{ day: first, load: 0.01 }] : []),
            { day: extra ? mon : tue, load: load < 1 ? 0.4 : 0.41 },
          ]);
        },
      );
    }
