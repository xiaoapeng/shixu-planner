import assert from "node:assert/strict";
import { analyze, key, schedule } from "../../src/domain/plan.ts";
import { studio } from "../qa/studio-wb-fixture.mjs";

// The target member is already booked for half of each day in another
// project. The alternative has room for the original daily work pattern.
for (const [start, end, refit, changed] of [
  ["2027-01-04", "2027-01-05", true],
  ["2027-01-29", "2027-02-01", true],
  ["2027-01-04", "2027-01-06", false],
  ["2027-01-04", "2027-01-07", true, true],
]) {
  const owner = refit ? "p0" : "p1";
  const name = refit ? "林晓" : "陈宇";
  const taskName = "交付接口";
  await studio(
    (project, data) => {
      project.from = "2027-01-04";
      const skills = [{ name: "接口设计", level: 3 }];
      for (const person of data.people.slice(0, 3)) person.skills = skills;
      project.rootTasks = [
        {
          id: "a",
          name: taskName,
          start,
          owner: "p2",
          rate: 1,
          days: 1,
          skills,
          ...(!refit && { profile: [0.25, 0] }),
        },
      ];
      project.studio = { order: ["a"], batches: [["a"]], fixed: [] };
      data.projects.push({
        id: "other",
        name: "并行项目",
        from: start,
        to: "2027-02-28",
        marks: [],
        phases: [],
        features: [],
        rootTasks: [
          { id: "ext", name: "维护", start, owner: "p0", rate: 0.5, days: 2 },
        ],
      });
    },
    async ({ page, dialog, btn, read, row, openStudio, save, rebase }) => {
      const original = await read();
      const task = row("a");
      const ownerButton = task.locator(".studioOwner");
      const checkOwner = async (expected) => {
        assert.equal(await ownerButton.getAttribute("title"), expected);
        // The 390px layout shows only the avatar in the fixed column.
        if (process.env.WB_MOBILE === "1") {
          const avatar = ownerButton.locator(".avatar");
          assert.ok(await avatar.isVisible());
          assert.equal(await avatar.innerText(), Array.from(expected)[0]);
          assert.equal(await avatar.getAttribute("title"), expected);
        } else assert.ok((await ownerButton.innerText()).includes(expected));
      };
      const dates = () =>
        dialog.locator(".studioDays button").allTextContents();
      await btn("周").click();
      const before = await dates();
      assert.ok(before.length > 0);
      await ownerButton.click();
      const unqualified = btn("分给许然");
      await unqualified.getByText(/接口设计/).waitFor();
      assert.ok(await unqualified.isDisabled(), "余量充足也要满足技能要求");
      const candidate = btn("分给" + name);
      await candidate.getByText(/按余量改派|保留原排期|无法分配/).waitFor();
      const text = await candidate.innerText();
      assert.ok(await candidate.isEnabled(), text);
      if (refit) {
        assert.match(text, /按余量改派/);
        assert.match(text, /余 0\.5 人日/);
        assert.match(text, /0\.5 \+ 0\.5 人日/);
        assert.match(text, /晚\s*1\s*个?工作日/);
        assert.ok(text.includes(start === "2027-01-04" ? "1/5" : "2/1"), text);
      } else assert.match(text, /保留原排期/);
      await candidate.click();
      await candidate.waitFor({ state: "hidden" });
      await checkOwner(name);
      assert.deepEqual(await dates(), before, "改派不改变时间轴范围");
      await btn("撤销").click();
      await checkOwner("周宁");
      assert.ok(await btn("预览更改").isDisabled(), "改派与调期应为同一步");
      await btn("重做").click();
      await checkOwner(name);
      let base = original;
      if (changed) {
        // A peer books another quarter-day just before we save. Check that
        // the old estimate is no longer used, even after restoring the draft.
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await ownerButton.waitFor();
        await checkOwner(name);
        const data = structuredClone(original.data);
        Object.assign(data.projects[1].rootTasks[0], { days: 3, rate: 0.75 });
        await save(data);
        base = await read();
        assert.equal(base.revision, original.revision + 1);
        await rebase();
      }
      await btn("预览更改").click();
      const diff = await dialog
        .locator(".studioDiff")
        .filter({ hasText: taskName })
        .innerText();
      assert.ok(diff.includes("原 · 周宁"), diff);
      assert.ok(diff.includes("现 · " + name), diff);
      assert.ok(diff.includes(start + " – " + end + " · 1 人日"), diff);
      if (refit) assert.match(diff, /每日投入已调整/);
      assert.equal((await read()).revision, base.revision, "确认前禁止写入");
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await ownerButton.waitFor();
      await checkOwner(name);
      const latest = await read();
      assert.equal(latest.revision, base.revision + 1);
      assert.deepEqual(latest.data.projects[1], base.data.projects[1]);
      const saved = latest.data.projects[0].rootTasks[0];
      const model = analyze(latest.data);
      assert.equal(model.conflicts.length, 0);
      assert.equal(model.cells.has(key("p2", start)), false);
      assert.deepEqual(
        [saved.owner, saved.days, saved.start],
        [owner, 1, start],
      );
      if (refit) {
        const days = changed
          ? [start, "2027-01-05", "2027-01-06", end]
          : [start, end];
        assert.deepEqual(
          schedule(saved, latest.data.calendar).slots,
          days.map((day) => ({ day, load: changed ? 0.25 : 0.5 })),
        );
        for (const day of days)
          assert.equal(model.cells.get(key(owner, day)).used, 1);
      } else {
        assert.deepEqual(saved, {
          ...original.data.projects[0].rootTasks[0],
          owner,
        });
      }
    },
  );
}
console.log(
  "已排改派通过，跨项目半天余量、跨月周末、整步撤销重做、技能校验、保留暂停日和跨版重算",
);
