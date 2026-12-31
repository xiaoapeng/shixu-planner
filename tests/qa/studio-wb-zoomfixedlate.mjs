import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const lost = [];
const later = process.env.STUDIO_FIXED_LATE_CALENDAR === "1";
const missed = later && process.env.STUDIO_FIXED_MISS_RECEIPT === "1";
const invalid = process.env.STUDIO_FIXED_LATE_INPUT;
for (const source of ["receipt", "tail", "remote"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[0].owner = "p2";
      p.rootTasks[1].owner = "p0";
      if (later)
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p0",
              start: "2027-01-29",
              days: 1.2,
              profile: [0.4, 0.4, 0.4],
            },
          ],
        });
      p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
    },
    async ({ row, btn, dialog, page, save, read }) => {
      let pending,
        holdReads = false;
      const gate = Promise.withResolvers();
      const refresh = () =>
        page.evaluate(() => window.dispatchEvent(new Event("focus")));
      if (source !== "remote") {
        await page.route("**/api/plan", (route) => {
          const data = route.request().postDataJSON();
          if (data.op === "save" && !pending) {
            pending = { url: route.request().url(), data };
            return route.abort("failed");
          }
          if (holdReads) return gate.promise.then(() => route.continue());
          return route.continue();
        });
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill("2027-01-18");
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.locator("[data-save-pending=true]").waitFor();
        await page.keyboard.press("Escape");
      }
      if (source !== "receipt")
        await row("c").locator(".studioRank").press("ArrowDown");
      const enter = async () => {
        await row("b").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("将本项设为固定投入").click();
      };
      await enter();
      const fields = [
        "固定开始日期",
        "固定结束日期",
        "每工作日投入（人日）",
      ].map((name) => dialog.getByLabel(name));
      const expected = ["2027-01-29", "2027-02-03", "0.23"];
      if (invalid === "start") expected[0] = "";
      if (invalid === "end") expected[1] = "";
      if (invalid === "rate") expected[2] = "0.237";
      if (invalid === "empty") expected[2] = "";
      for (const [i, field] of fields.entries()) await field.fill(expected[i]);
      await fields[2].blur();
      const values = () => Promise.all(fields.map((f) => f.inputValue()));
      assert.deepEqual(await values(), expected);
      assert.equal(await btn("应用固定投入").isEnabled(), !invalid);
      if (pending) {
        holdReads = missed;
        const r = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(r.status(), 200);
        if (later && !missed) {
          await refresh();
          await dialog
            .locator(".studioFlash")
            .filter({ hasText: "上次提交已保存" })
            .waitFor();
        }
      }
      let other;
      if (!pending || later) {
        const data = (await read()).data;
        if (later) {
          data.calendar["2027-02-01"] = false;
          other = data.projects[1];
          other.rootTasks[0].profile = [0.11, 0.86, 0.23];
        }
        data.calendar["2027-01-30"] = true;
        await save(data);
      }
      holdReads = false;
      gate.resolve();
      await refresh();
      if (pending && later && !missed)
        await dialog
          .locator(".studioFlash")
          .filter({ hasText: "当前为 V4" })
          .waitFor();
      await page.waitForFunction(
        () =>
          !document.querySelector(".planningStudio[open]") ||
          document
            .querySelector(".planningStudio")
            ?.innerText.includes("核对新版本"),
      );
      const remained = await dialog.isVisible(),
        open = await fields[0].isVisible();
      if (remained && !open && (await btn("核对新版本").isVisible())) {
        await btn("核对新版本").click();
        await btn("重算并核对").click();
        if (pending && missed) {
          const alert = dialog.locator(".studioPanel.rebase [role=alert]");
          await alert.waitFor();
          assert.match(await alert.innerText(), /第 1 步未完成/);
          const blocked = await read();
          assert.equal(blocked.revision, 4);
          assert.equal(blocked.data.projects[0].rootTasks[1].start, "");
          assert.deepEqual(blocked.data.projects[1], other);
          console.log({ source, missed, blocked: blocked.revision });
          return;
        }
        await fields[0].waitFor();
      }
      const recovered = (await fields[0].isVisible()) ? await values() : [];
      const latest = await read();
      assert.equal(latest.revision, later && pending ? 4 : 3);
      assert.equal(latest.data.projects[0].rootTasks[1].start, "");
      const result = { source, remained, open, recovered };
      console.log(JSON.stringify(result));
      if (recovered.join() !== expected.join()) lost.push(result);
      else {
        assert.equal(await btn("应用固定投入").isEnabled(), !invalid);
        if (invalid) return;
        if (later)
          assert.match(
            await dialog.locator(".studioForm").innerText(),
            /2027-01-30 超出 0[.]09 人日/,
          );
        await btn("应用固定投入").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const final = await read(),
          p = final.data.projects[0];
        assert.equal(final.revision, latest.revision + 1);
        if (later) {
          assert.deepEqual(final.data.projects[1], other);
          const slots = schedule(p.rootTasks[1], final.data.calendar).slots.map(
            (s) => [s.day, s.load],
          );
          console.log({ source, revision: final.revision, slots });
          assert.deepEqual(
            slots,
            ["2027-01-29", "2027-01-30", "2027-02-02", "2027-02-03"].map(
              (day) => [day, 0.23],
            ),
          );
        }
        assert.deepEqual(p.studio.fixed, [
          { id: "b", from: expected[0], to: expected[1], rate: 0.23 },
        ]);
        assert.equal(
          p.rootTasks[1].days,
          !later && source === "remote" ? 1.15 : 0.92,
        );
        assert.equal(p.rootTasks[0].start, pending ? "2027-01-18" : "");
        assert.deepEqual(p.studio.order, [
          ...(source === "receipt" ? "abcd" : "abdc"),
        ]);
      }
    },
  );
assert.deepEqual(lost, []);
