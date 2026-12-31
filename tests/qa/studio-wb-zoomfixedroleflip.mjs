import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const accepted = !!process.env.STUDIO_ROLE_ACCEPT;
const pending = accepted || !!process.env.STUDIO_ROLE_PENDING;
const commit = !!process.env.STUDIO_ROLE_COMMIT;
const prompt = process.env.STUDIO_ROLE_PROMPT;
const second = process.env.STUDIO_ROLE_SECOND ? 1 : 0;
const later = !!process.env.STUDIO_ROLE_LATER;
for (const branch of accepted || prompt || second || later
  ? ["removeProject"]
  : ["grant", "removeTask", "removeProject"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        studio: undefined,
        name: "其他",
        rootTasks: [{ ...p.rootTasks[0], id: "ext" }],
      });
      if (second) data.projects.reverse();
    },
    async ({ page, read, save, api, group }) => {
      const mobile = process.env.WB_MOBILE === "1";
      const peer = await page
        .context()
        .browser()
        .newPage(
          mobile
            ? { viewport: { width: 390, height: 844 }, hasTouch: true }
            : {},
        );
      peer.setDefaultTimeout(7000);
      const url = new URL(page.url()).origin;
      const { code } = await api("invite", {
        group,
        revision: (await read()).revision,
      });
      const res = await peer.request.post(url + "/member", {
        headers: { origin: url },
        form: {
          mode: "register",
          code,
          name: "本地测试",
          password: crypto.randomUUID(),
        },
        maxRedirects: 0,
      });
      assert.equal(res.status(), 303);
      const admin = await read(),
        id = admin.members.find((m) => m.name === "本地测试").id,
        pid = admin.data.projects[second].id;
      const grant = async (allowed) =>
        api("grant", {
          group,
          id,
          revision: (await read()).revision,
          projects: allowed ? [pid] : [],
        });
      await grant(true);
      await peer.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
      await peer.goto(page.url());
      const dialog = peer.getByRole("dialog", {
        name: "沉浸排期",
        exact: true,
      });
      const btn = (name) => dialog.getByRole("button", { name, exact: true });
      const row = (id) => dialog.locator('[data-studio-task="' + id + '"]');
      if (mobile) {
        await peer.locator('button[aria-label="排期工具"]:visible').tap();
        await peer
          .getByRole("dialog", { name: "排期工具" })
          .getByRole("button", { name: "沉浸排期", exact: true })
          .tap();
      } else
        await peer.locator('button[aria-label="沉浸排期"]:visible').click();
      await row("c").locator(".studioRank").press("ArrowDown");
      let sent;
      if (pending) {
        let dropped = false;
        await peer.route("**/api/plan", async (route) => {
          if (dropped || route.request().postDataJSON().op !== "save")
            return route.continue();
          sent = route.request().postDataJSON();
          dropped = true;
          await route.abort("failed");
        });
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.locator("[data-save-pending=true]").waitFor();
        await peer.keyboard.press("Escape");
      }
      await row("b").locator(".studioName").click();
      await btn("单项操作").click();
      await btn("将本项设为固定投入").click();
      const fields = [
        "固定投入负责人",
        "固定开始日期",
        "固定结束日期",
        "每工作日投入（人日）",
      ].map((name) => dialog.getByLabel(name));
      const expected = ["p2", "2027-01-29", "2027-02-03", "0.23"];
      await fields[0].selectOption(expected[0]);
      for (let i = 1; i < 4; i++) await fields[i].fill(expected[i]);
      const refresh = async () => {
        await peer.evaluate(() => window.dispatchEvent(new Event("focus")));
      };
      if (accepted) {
        const response = await peer.request.post(url + "/api/plan", {
          headers: { origin: url, "x-shixu": "1" },
          data: sent,
        });
        assert.equal(response.status(), 200);
      }
      const before = await read();
      assert.deepEqual(before.data.projects[second].studio.order, [
        ...(accepted ? "abdc" : "abcd"),
      ]);
      if (branch === "grant") await grant(false);
      else {
        const reduced = structuredClone(before.data);
        if (branch === "removeTask") {
          reduced.projects[second].rootTasks.splice(1, 1);
          reduced.projects[second].studio = {
            order: [..."acd"],
            fixed: [],
            batches: [],
          };
        } else reduced.projects.splice(second, 1);
        await save(reduced);
      }
      await refresh();
      if (branch === "removeProject")
        await peer.getByText(/项目已更改，请返回时间轴/).waitFor();
      else await btn("核对新版本").waitFor();
      const visible = peer.locator("dialog[open]").last();
      const during = (await visible.innerText())
        .split("\n")
        .filter((x) => /只读|页面|项目已更改|0.23/.test(x));
      console.log(
        branch,
        "during",
        during,
        await visible.locator("[data-draft]").count(),
      );
      const promptBox = peer.getByRole("alertdialog");
      if (prompt) {
        assert.equal(await visible.locator("[data-draft]").count(), 1);
        assert.equal(await visible.getByRole("button").count(), 1);
        await peer.keyboard.press("Escape");
        await promptBox.waitFor();
        assert.equal((await read()).revision, before.revision + 1);
        if (prompt === "cancel")
          await promptBox.getByRole("button", { name: "继续编辑" }).click();
      }
      if (branch === "grant") {
        assert.equal(await btn("核对新版本").isEnabled(), false);
        await grant(true);
      } else
        await save(before.data, { restoreDeleted: branch === "removeProject" });
      if (later) {
        before.data.calendar["2027-01-30"] = true;
        await save(before.data);
      }
      await refresh();
      if (branch === "removeProject") {
        await peer
          .getByText(/项目已更改，请返回时间轴/)
          .waitFor({ state: "hidden" });
        await row("a").waitFor();
        if (prompt === "wait") {
          await promptBox.getByRole("button", { name: "继续编辑" }).click();
        }
        if (later || pending) assert.ok(await btn("核对新版本").isVisible());
      }
      if (branch !== "removeProject" || (await btn("核对新版本").isVisible())) {
        await btn("核对新版本").click();
        await btn("重算并核对").click();
      }
      const resumed = await fields[0].isVisible();
      const actual = resumed
        ? await Promise.all(fields.map((f) => f.inputValue()))
        : null;
      const html = (await visible.innerText())
        .split("\n")
        .filter((x) =>
          /只读|页面|项目已更改|0.23|工作组 V|已暂存|未套用/.test(x),
        );
      if (resumed) {
        if (commit) await btn("应用固定投入").click();
        else await peer.keyboard.press("Escape");
      }
      const latest = await read();
      assert.equal(latest.revision, before.revision + (later ? 3 : 2));
      assert.deepEqual(latest.data, before.data);
      assert.deepEqual(latest.members.find((m) => m.id === id).projects, [pid]);
      const order = await dialog
        .locator("[data-studio-task]")
        .evaluateAll((rows) => rows.map((r) => r.dataset.studioTask).join(""));
      const out = {
        branch,
        resumed,
        actual,
        html,
        rev: latest.revision,
        order,
        undo: await btn("撤销").isEnabled(),
        preview: await btn("预览更改").isEnabled(),
      };
      console.log(JSON.stringify(out));
      results.push(out);
      if (resumed && commit) {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const final = await read(),
          project = final.data.projects[second];
        assert.equal(final.revision, before.revision + (later ? 4 : 3));
        assert.equal(project.id, pid);
        assert.deepEqual(project.studio.order, [..."abdc"]);
        assert.deepEqual(project.studio.fixed, [
          { id: "b", from: expected[1], to: expected[2], rate: 0.23 },
        ]);
        assert.equal(project.rootTasks[1].days, later ? 1.15 : 0.92);
        assert.equal(project.rootTasks[1].owner, "p2");
        assert.deepEqual(
          final.data.projects[1 - second],
          before.data.projects[1 - second],
        );
      }
      await peer.close();
    },
  );
for (const r of results) {
  assert.deepEqual(r.actual, ["p2", "2027-01-29", "2027-02-03", "0.23"]);
  assert.equal(r.order, "abdc");
  assert.equal(r.undo, !accepted || commit);
  assert.equal(r.preview, !accepted || commit);
}
