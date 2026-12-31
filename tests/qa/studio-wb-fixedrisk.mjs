import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const jump = process.env.STUDIO_FIXED_RISK_JUMP;
const start = jump ? "2027-01-29" : "2027-01-04",
  to = jump ? "2027-02-03" : "2027-01-06",
  peak = jump ? "2027-02-02" : "2027-01-05";
for (const remote of [false, true])
  await studio(
    (p, data) => {
      p.from = start;
      if (jump) data.calendar["2027-02-01"] = false;
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[3],
            id: "ext",
            owner: "p2",
            start,
            days: 0.9,
            profile: remote ? [0.3, 0.3, 0.3] : [0.2, 0.55, 0.15],
          },
        ],
        overheads: [
          {
            id: "charge",
            name: "支持",
            scope: "project",
            mode: "rate",
            owner: "p2",
            rate: 0.35,
          },
        ],
      });
    },
    async ({ page, row, btn, dialog, read, save, rebase, openStudio }) => {
      await row("a").locator(".studioPick").click();
      await btn("设为固定投入").click();
      await dialog.getByLabel("固定投入负责人").selectOption("p2");
      await dialog.getByLabel("固定结束日期").fill(to);
      const input = dialog.getByLabel("每工作日投入（人日）");
      await input.fill("0.2");
      await input.blur();
      const form = await dialog.locator(".studioForm").innerText();
      assert.equal(form.includes("超出 0.1 人日"), !remote);
      await btn("应用固定投入").click();
      if (remote) {
        const data = (await read()).data;
        data.projects[1].rootTasks[0].profile = [0.2, 0.55, 0.15];
        await save(data);
        await rebase();
      }
      const before = await read();
      const risk = dialog.getByRole("button", { name: /^\d+ 项需核对$/ });
      const check = async () => {
        assert.equal(await risk.innerText(), "1 项需核对");
        if (jump) {
          await row("b").locator(".studioName").click();
          await btn(jump).click();
        }
        await risk.click();
        const text = await dialog.locator(".studioPanelBody").innerText();
        console.log({ remote, text });
        assert.match(text, new RegExp(peak + " 超出 0[.]1 人日"));
        if (!jump) return page.keyboard.press("Escape");
        await dialog.locator(".studioListBtn").press("Enter");
        await page.waitForTimeout(150);
        const state = await dialog.evaluate((root, peak) => {
          const head = root
            .querySelector(".studioLabelHead")
            .getBoundingClientRect();
          const right = root
            .querySelector(".studioView")
            .getBoundingClientRect().right;
          const cell = root.querySelector(
            '.studioBalance [title^="' +
              peak +
              ' 剩余"],[data-studio-balance="' +
              peak +
              '"]',
          );
          const box = cell?.getBoundingClientRect();
          return {
            focus:
              document.activeElement.closest("[data-studio-task]")?.dataset
                .studioTask,
            title: cell?.title,
            x: box?.x,
            visible: !!box && box.right > head.right && box.left < right,
          };
        }, peak);
        console.log({ jump, state });
        assert.equal(state.focus, "a");
        assert.match(state.title, /(-0\.1|缺口 0\.1)/);
        assert.ok(state.visible);
      };
      await check();
      await btn("预览更改").click();
      assert.match(
        await dialog.locator(".studioPanelBody").innerText(),
        new RegExp(peak + " 超出 0[.]1 人日"),
      );
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      await check();
      const after = await read();
      assert.equal(after.revision, before.revision + 1);
      assert.deepEqual(after.data.projects[1], before.data.projects[1]);
      assert.equal(after.data.projects[0].rootTasks[0].days, 0.6);
    },
  );
