import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const external = Number(process.env.STUDIO_TRACE_EXTERNAL || 0);
assert.ok([0, 33, 34, 35].includes(external));
const offset = process.env.STUDIO_TRACE_OFFSET === "1" ? 2 : 0;
const receipt = process.env.STUDIO_TRACE_RECEIPT === "1";
const revision = receipt ? 4 : 3;
const saved = process.env.STUDIO_TRACE_SAVED === "1";
const lost = process.env.STUDIO_TRACE_LOST === "1";
await studio(
  (p) => {
    p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
    p.rootTasks.push({ ...p.rootTasks[3], id: "e", name: "任务e" });
    p.studio = { order: [..."abcde"], batches: [], fixed: [] };
  },
  async ({ row, btn, read, save, rebase, order, dialog, page, openStudio }) => {
    if (offset) {
      const first = row("d").locator(".studioRank");
      await first.press("ArrowDown");
      await first.press("ArrowUp");
      assert.deepEqual(await order(), [..."abcde"]);
    }
    const checkVersion = async () => {
      await rebase();
      if (fork) {
        const text = await dialog.locator(".studioPanel.receipt").innerText();
        assert.match(text, /上次提交已写入 V3，当前为 V4/);
        assert.match(
          text,
          new RegExp("第 " + (offset + 1) + " 步 · 改工作量为 2 人日"),
        );
        await btn("按 V4 重算后续草稿").click();
      }
    };
    const fork = receipt && process.env.STUDIO_TRACE_FORK === "1";
    let pending;
    if (receipt) {
      await page.route("**/api/plan", (route) => {
        const req = route.request();
        if (!pending && req.postDataJSON()?.op === "save") {
          pending = { url: req.url(), data: req.postDataJSON() };
          return route.abort("failed");
        }
        return route.continue();
      });
      await row("a").locator(".studioName").click();
      await btn("单项操作").click();
      await btn("改工作量").click();
      await dialog
        .getByRole("spinbutton", { name: /工作量（人日）/ })
        .fill("2");
      await btn("应用").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator("[data-save-pending=true]").waitFor();
      await page.keyboard.press("Escape");
      if (fork) await btn("撤销").click();
    }
    await row("a").locator(".studioPick").click();
    await row("b")
      .locator(".studioPick")
      .click({ modifiers: ["Shift"] });
    await btn("分给林晓").click();
    const rank = (id) => row(id).locator(".studioRank");
    const touch = process.env.STUDIO_TRACE_TOUCH === "1";
    const drag = async (from, to, cancel = false) => {
      const client = await page.context().newCDPSession(page);
      await rank(to).scrollIntoViewIfNeeded();
      const a = await rank(from).boundingBox(),
        b = await rank(to).boundingBox();
      const move = (type, fraction) =>
        client.send("Input.dispatchTouchEvent", {
          type: "touch" + type,
          touchPoints:
            fraction === undefined
              ? []
              : [
                  {
                    x: a.x + a.width / 2,
                    y: a.y + a.height / 2 + fraction * (b.y - a.y),
                    id: 1,
                  },
                ],
        });
      await move("Start", 0);
      for (let i = 1; i <= 6; i++) await move("Move", i / 6);
      await move(cancel ? "Cancel" : "End");
      await client.detach();
    };
    if (touch) {
      await drag("a", "b", true);
      assert.deepEqual(await order(), [..."abcde"]);
      await drag("a", "b");
      assert.deepEqual(await order(), [..."bacde"]);
    } else await rank("a").press("ArrowDown");
    await row("a").locator(".studioOwner").click();
    await btn("分给周宁").click();
    const date =
      process.env.STUDIO_TRACE_START ?? (external ? "2027-02-26" : undefined);
    const input = dialog.getByLabel("批次起点");
    if (date !== undefined) {
      await row("a").locator(".studioName").click();
      await input.fill(date);
      assert.equal(await input.inputValue(), date);
    }
    if (touch) await drag("c", lost ? "e" : "d");
    else if (lost) {
      await rank("e").scrollIntoViewIfNeeded();
      const a = await rank("c").boundingBox(),
        b = await rank("e").boundingBox();
      await page.mouse.move(a.x + 9, a.y + 9);
      await page.mouse.down();
      await page.mouse.move(b.x + 9, b.y + 9, { steps: 10 });
      await page.mouse.up();
    } else await rank("c").press("ArrowDown");
    const before = lost ? [..."badec"] : [..."badce"];
    assert.deepEqual(await order(), before);
    const restore = async () => {
      await btn("退出沉浸排期").click();
      if (process.env.STUDIO_TRACE_RESTORE === "stale") {
        await btn("继续编辑").waitFor();
        assert.equal(await btn("保留并退出").count(), 0);
        assert.match(
          await dialog.locator(".studioPanelBody").innerText(),
          /无法自动恢复/,
        );
        await btn("继续编辑").click();
        assert.deepEqual(await order(), before);
        return;
      }
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      await dialog.getByText(/已恢复本标签页的试排草稿/).waitFor();
      assert.deepEqual(await order(), before);
    };
    if (process.env.STUDIO_TRACE_RESTORE === "before") await restore();
    if (receipt) {
      const response = await page.request.post(pending.url, {
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
        data: pending.data,
      });
      assert.equal(response.status(), 200);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await dialog
        .locator(".studioFlash")
        .filter({ hasText: "上次提交已保存" })
        .waitFor();
    }
    const { data } = await read(),
      p = data.projects[0];
    p.studio.order = [..."abced"];
    if (saved) p.studio.batches = [["a", "b"]];
    if (receipt) assert.equal(p.rootTasks[0].days, 2);
    if (process.env.STUDIO_TRACE_REVERT === "1" && receipt)
      p.rootTasks[0].days = 1;
    if (external) {
      data.projects.push({
        ...p,
        id: "q",
        name: "外项目",
        studio: undefined,
        rootTasks: [0.66, external / 100].map((days, i) => ({
          ...p.rootTasks[0],
          id: "x" + i,
          start: i ? "2027-03-01" : "2027-02-26",
          days,
          rate: days,
        })),
      });
      delete data.projects[1].studio;
    }
    await save(data);
    if (receipt) {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await dialog
        .locator(".studioFlash")
        .filter({ hasText: "当前为 V4" })
        .waitFor();
    }
    await checkVersion();
    const alerts = await dialog
      .locator(".studioPanel [role=alert]")
      .allInnerTexts();
    const alert = alerts.join(" ");
    if (receipt) assert.match(alert, /上次提交已写入 V3，当前为 V4/);
    console.log({ saved, lost, alert });
    const localDays = receipt && !fork ? 2 : 1;
    const assignmentMismatch = saved && p.rootTasks[0].days !== localDays;
    if (assignmentMismatch)
      assert.match(
        alert,
        new RegExp("第 " + ((fork ? 1 : 2) + offset) + " 步未完成.*改派结果"),
      );
    else
      assert.match(
        alert,
        new RegExp(
          "第 " +
            ((receipt && !fork ? 5 : 4) + offset) +
            " 步未完成.*任务c.*任务" +
            (lost ? "d" : "e") +
            ".*优先级调整相互冲突",
        ),
      );
    assert.deepEqual(await order(), before);
    assert.equal((await read()).revision, revision);
    assert.deepEqual((await read()).data, data);
    await page.keyboard.press("Escape");
    if (process.env.STUDIO_TRACE_RESTORE === "stale") await restore();
    await btn("撤销").click();
    assert.deepEqual(await order(), [..."bacde"]);
    if (assignmentMismatch) {
      for (let n = 0; n < 3; n++) await btn("撤销").click();
      assert.deepEqual(await order(), [..."abcde"]);
      // A locally abandoned submission does not lock earlier neutral edits.
      // Reload restores only the active commands after the neutral prefix.
      if (fork && offset && process.env.STUDIO_TRACE_RESTORE !== "before") {
        await btn("撤销").click();
        assert.deepEqual(await order(), [..."abced"]);
        await btn("撤销").click();
        assert.deepEqual(await order(), [..."abcde"]);
      }
      assert.equal(await btn("撤销").isDisabled(), true);
      await checkVersion();
      assert.deepEqual(await order(), [..."abced"]);
      assert.equal(await btn("预览更改").isDisabled(), true);
      assert.deepEqual((await read()).data, data);
      assert.equal((await read()).revision, 4);
      return;
    }
    await checkVersion();
    assert.deepEqual(await order(), [..."baced"]);
    const check = async (label) => {
      await row("a").locator(".studioName").click();
      console.log(label, await input.inputValue());
      assert.equal(await input.inputValue(), date);
    };
    if (date !== undefined) {
      await check("rebased");
      await btn("撤销").click();
      if (saved) await check("AB");
      await btn("重做").click();
      await check("BA");
    }
    if (external) {
      if (!date) {
        assert.equal(await btn("确认落位").isDisabled(), true);
        await input.fill("2027-02-26");
      }
      await btn("确认落位").click();
    }
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    p.studio.batches = [["b", "a"]];
    p.studio.order = [..."baced"];
    const result = await read();
    assert.equal(result.revision, revision + 1);
    if (external) {
      const [a, b] = p.rootTasks;
      b.start = "2027-02-26";
      b.profile = external === 35 ? [0.34, 0.65] : [0.34];
      a.start = external === 33 ? "2027-03-01" : "2027-03-02";
      if (external !== 34) a.profile = [external === 33 ? 0.01 : 0.99];
      await page.reload();
      await openStudio();
      const titles = (id) =>
        row(id)
          .locator(".studioBar span[title]")
          .evaluateAll((nodes) => nodes.map((n) => n.title));
      await btn("下月").click();
      assert.deepEqual(await titles("b"), ["2027-02-26 · 0.34 人日"]);
      await btn("下月").click();
      const days =
        external === 33 ? [0.01, 0.99] : external === 34 ? [1] : [0.99, 0.01];
      if (a.days === 2) days.splice(1, 0, 1);
      const end = "2027-03-0" + (days.length + (external !== 33 ? 1 : 0));
      assert.deepEqual(
        await titles("a"),
        days.map(
          (v, i) =>
            "2027-03-0" +
            (1 + i + (external !== 33 ? 1 : 0)) +
            " · " +
            v +
            " 人日",
        ),
      );
      assert.deepEqual(
        await titles("b"),
        external === 35
          ? ["2027-03-01 · 0.65 人日", "2027-03-02 · 0.01 人日"]
          : ["2027-03-01 · 0.66 人日"],
      );
      await btn("全局").click();
      for (const t of [a, b]) {
        const last =
          t === a ? end : external === 35 ? "2027-03-02" : "2027-03-01";
        assert.equal(
          await row(t.id).locator(".studioBar").getAttribute("title"),
          t.name + " · " + t.days + " 人日 · " + t.start + " 至 " + last,
        );
      }
    }
    assert.deepEqual(result.data, data);
  },
);
