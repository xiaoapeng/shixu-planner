import { mock } from "node:test";
import { today } from "../../src/runtime.ts";
import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
export async function studio(setup, check, fixtureDay = "2026-12-30") {
  const useFixtureDay = today() !== fixtureDay;
  if (useFixtureDay)
    mock.timers.enable({
      apis: ["Date"],
      now: Date.parse(fixtureDay + "T04:00:00Z"),
    });
  try {
    return await withGroup(async ({ group, api, read, page, url }) => {
      const data = sample(),
        p = data.projects[0];
      data.projects = [p];
      data.calendar = {};
      p.features = [];
      p.from = "2027-01-01";
      p.to = "2027-03-31";
      p.marks = [];
      p.phases = [];
      p.rootTasks = ["a", "b", "c", "d"].map((id) => ({
        id,
        name: "任务" + id,
        owner: "",
        start: "",
        days: 1,
        rate: 1,
      }));
      const save = async (data, { restoreDeleted = false } = {}) =>
        api("save", {
          data,
          group,
          revision: (await read()).revision,
          action: "隔离测试",
          ...(restoreDeleted ? { restoreDeleted: true } : {}),
          phaseDependencies: true,
          phaseDeadlines: true,
          studio: true,
        });
      setup(p, data);
      await save(data);
      await page.clock.setFixedTime(new Date(fixtureDay + "T04:00:00Z"));
      await page.goto(
        url + "/?" + new URLSearchParams({ group, project: p.id }),
      );
      const dialog = page.getByRole("dialog", {
        name: "沉浸排期",
        exact: true,
      });
      const btn = (name, scope = dialog) =>
        scope.getByRole("button", { name, exact: true });
      const row = (id) => dialog.locator('[data-studio-task="' + id + '"]');
      const openStudio = async () => {
        if (process.env.WB_MOBILE === "1") {
          await page.locator('button[aria-label="排期工具"]:visible').tap();
          await btn(
            "沉浸排期",
            page.getByRole("dialog", { name: "排期工具" }),
          ).tap();
          return;
        }
        await page.locator('button[aria-label="沉浸排期"]:visible').click();
      };
      await openStudio();
      await row("a").waitFor();
      const order = () =>
        dialog
          .locator("[data-studio-task]")
          .evaluateAll((rows) => rows.map((r) => r.dataset.studioTask));
      const rebase = async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await btn("核对新版本").click();
        await btn("重算并核对").click();
      };
      await check({
        api,
        group,
        openStudio,
        dialog,
        btn,
        row,
        page,
        order,
        read,
        save,
        rebase,
      });
    });
  } finally {
    if (useFixtureDay) mock.timers.reset();
  }
}
