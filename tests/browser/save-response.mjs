import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page, server);
  const dialog = page.getByRole("dialog");
  const title = dialog.locator('input[maxlength="80"]').first();
  const save = dialog.getByRole("button", { name: "保存", exact: true });
  const read = async () => {
    const response = await page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op: "read", group: "demo" },
    });
    assert.ok(response.ok());
    return response.json();
  };
  let loss, writes, offline, dropReplayRead, delayed;
  await page.route("**/api/plan", async (route) => {
    const body = route.request().postDataJSON();
    if (dropReplayRead && body.op === "read") {
      dropReplayRead = false;
      return route.abort();
    }
    if (offline && ["read", "poll"].includes(body.op)) return route.abort();
    if (body.op !== "save") return route.continue();
    if (++writes !== 1) {
      if (loss.startsWith("lostTwice") && writes === 2) {
        if (loss === "lostTwiceConcurrent") offline = true;
        dropReplayRead = true;
        return route.abort();
      }
      if (loss === "late" && writes === 2) {
        assert.notEqual(body.writeId, delayed.writeId);
        assert.equal((await route.fetch({ postData: delayed })).status(), 200);
        return route.continue();
      }
      if (loss !== "offline") return route.continue();
      // Lose the undo/redo acknowledgement and its first verification too.
      assert.equal((await route.fetch()).status(), 200);
      dropReplayRead = true;
      return route.abort();
    }
    if (loss === "before") return route.abort();
    if (loss === "late" || loss.startsWith("lostTwice")) {
      delayed = body;
      dropReplayRead = true;
      return route.abort();
    }
    if (loss === "otherTab") body.writeId = crypto.randomUUID();
    if (loss === "race")
      body.data.projects[0].features[0].tasks[0].name = "另一端的标题";
    const reply = await route.fetch({ postData: body });
    assert.equal(reply.status(), 200);
    if (loss.startsWith("offline")) offline = true;
    if (loss === "truncated")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: '{"data":',
      });
    return route.abort();
  });
  for (const failure of [
    "response",
    "truncated",
    "before",
    "otherTab",
    "late",
    "lostTwice",
    "lostTwiceConcurrent",
    "offline",
    "offlineEdit",
    "offlineRevert",
    "offlineConcurrent",
    "offlineConcurrentRevert",
    "offlineConcurrentDiscard",
    "race",
  ]) {
    for (const create of ["race", "otherTab"].includes(failure)
      ? [false]
      : [false, true]) {
      loss = failure;
      writes = 0;
      const initial = await read();
      await page.goto(origin + "/?group=demo&project=alpha&view=tree");
      if (create)
        await page
          .getByRole("button", { name: "新建特性", exact: true })
          .click();
      else await page.locator('[data-tree-id="at0"] .childName').click();
      const name = failure + (create ? "新建" : "编辑");
      const concurrent = failure.startsWith("offlineConcurrent");
      const jumped = failure === "lostTwiceConcurrent";
      const late = failure === "late" || failure.startsWith("lostTwice");
      const revert = failure.endsWith("Revert") || late;
      const edited = failure === "offlineEdit" || concurrent || revert;
      const field = create ? dialog.getByLabel("默认投入 / 日") : title;
      const original = await field.inputValue();
      await title.fill(" " + name + " ");
      if (create && revert) await field.fill("0.4");
      await save.click();
      if (failure === "otherTab") {
        await dialog.locator(".saveFailure").waitFor();
        assert.equal((await read()).revision, initial.revision + 1);
        assert.equal(
          await page.getByRole("button", { name: "撤销", exact: true }).count(),
          0,
        );
        continue;
      }
      if (late) {
        await dialog.locator(".saveFailure").waitFor();
        await field.fill(original);
        await save.click();
        if (failure.startsWith("lostTwice")) {
          await dialog
            .locator("button.primary:enabled")
            .filter({ hasText: "保存" })
            .waitFor();
          await dialog.locator(".saveFailure").waitFor();
          const result = await page.request.post(origin + "/api/plan", {
            headers: { origin, "x-shixu": "1" },
            data: delayed,
          });
          assert.equal(result.status(), 200);
          if (jumped) {
            const { data, revision } = await read();
            data.projects[0].name = "跳版更新" + name;
            const remote = await page.request.post(origin + "/api/plan", {
              headers: { origin, "x-shixu": "1" },
              data: {
                ...delayed,
                data,
                revision,
                writeId: crypto.randomUUID(),
                action: "更新项目名称",
              },
            });
            assert.equal(remote.status(), 200);
            offline = false;
          }
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        }
        await page
          .locator("[data-tree-id] .childName")
          .filter({ hasText: name })
          .first()
          .waitFor({ state: "attached" });
        if (jumped && create)
          await dialog
            .getByRole("button", { name: "核对已保存的特性" })
            .click();
        assert.equal(await field.inputValue(), original);
        assert.equal(await dialog.locator("[data-draft]").count(), 1);
        assert.equal(writes, 2);
        assert.equal(
          (await read()).revision,
          initial.revision + (jumped ? 2 : 1),
        );
        if (jumped) {
          assert.ok(await save.isDisabled());
          assert.equal(
            await page
              .getByRole("button", { name: "撤销", exact: true })
              .count(),
            0,
          );
          await dialog.getByRole("button", { name: /保留我的修改/ }).click();
        }
        await save.click();
      }
      if (failure.startsWith("offline")) {
        await dialog.locator(".saveFailure").waitFor();
        if (revert) await field.fill(original);
        else if (edited) await title.fill("继续编辑" + name);
        if (concurrent) {
          const { data, revision } = await read();
          data.projects[0].name = "异端项目" + name;
          const update = await page.request.post(origin + "/api/plan", {
            headers: { origin, "x-shixu": "1" },
            data: {
              op: "save",
              group: "demo",
              data,
              revision,
              featureTree: true,
              planning: true,
              resources: true,
              dependencyTree: true,
              dualDelivery: true,
              action: "另一端改名",
            },
          });
          assert.equal(update.status(), 200);
        }
        offline = false;
        if (create && !concurrent) await save.click();
        else
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        if (edited) {
          await page
            .locator("[data-tree-id] .childName")
            .filter({ hasText: name })
            .first()
            .waitFor({ state: "attached" });
          if (revert) {
            assert.equal(await field.inputValue(), original);
            assert.equal(await dialog.locator("[data-draft]").count(), 1);
          } else assert.equal(await title.inputValue(), "继续编辑" + name);
          assert.equal(writes, 1);
          if (failure === "offlineConcurrentDiscard") {
            await dialog
              .getByRole("button", { name: "关闭", exact: true })
              .click();
            await page.getByRole("button", { name: "放弃修改" }).click();
            await dialog.waitFor({ state: "hidden" });
            assert.equal(
              await page
                .getByRole("button", { name: "撤销", exact: true })
                .count(),
              0,
            );
            await page.keyboard.press("Control+z");
            assert.equal((await read()).revision, initial.revision + 2);
            assert.equal(writes, 1);
            continue;
          }
          if (concurrent && create) {
            assert.ok(await save.isDisabled());
            await dialog
              .getByRole("button", { name: "核对已保存的特性" })
              .click();
          }
          const keep = dialog.getByRole("button", {
            name: /保留我的修改/,
          });
          if (await keep.count()) await keep.click();
          await save.click();
        }
      }
      if (failure === "race") {
        await dialog
          .getByRole("button", { name: "名称 · 保留我的修改" })
          .waitFor();
        assert.equal(await title.inputValue(), " " + name + " ");
        assert.equal(
          (await read()).data.projects[0].features[0].tasks[0].name,
          "另一端的标题",
        );
        assert.equal(writes, 1);
        continue;
      }
      if (failure === "before") {
        await dialog.locator(".saveFailure").waitFor();
        assert.equal((await read()).revision, initial.revision);
        assert.equal(await title.inputValue(), " " + name + " ");
        await save.click();
      }
      await dialog.waitFor({ state: "hidden" });
      const stored = await read();
      assert.equal(
        stored.revision,
        initial.revision + (concurrent || jumped ? 3 : edited ? 2 : 1),
      );
      assert.equal(writes, late ? 3 : failure === "before" || edited ? 2 : 1);
      const project = stored.data.projects[0];
      if (jumped) assert.equal(project.name, "跳版更新" + name);
      if (concurrent) assert.equal(project.name, "异端项目" + name);
      const items = create ? project.rootTasks : project.features[0].tasks;
      if (revert) {
        if (create)
          assert.equal(
            items.find((t) => t.name === name).rate,
            Number(original),
          );
        else assert.equal(items[0].name, original);
        continue;
      }
      assert.deepEqual(
        items.filter((t) => t.name.endsWith(name)).map((t) => t.name),
        [edited ? "继续编辑" + name : name],
      );
      if (failure === "offline") {
        assert.match(
          await page.locator(".toast").innerText(),
          /已核对.*已保存/,
        );
        const history = (name) =>
          page.getByRole("button", { name, exact: true });
        assert.ok(await history("撤销").isVisible());
        await page.keyboard.press("Control+z");
        await history("重做").waitFor();
        assert.match(await page.locator(".toast").innerText(), /已核对.*撤销/);
        const restored = await read();
        assert.equal(restored.revision, stored.revision + 1);
        assert.deepEqual(restored.data, initial.data);
        await history("重做").click();
        await history("撤销").waitFor();
        assert.match(await page.locator(".toast").innerText(), /已核对.*重做/);
        assert.equal(writes, 3);
        assert.deepEqual((await read()).data, stored.data);
      }
    }
  }
  await page.unroute("**/api/plan");
  const { revision, me } = await read();
  const bound = await page.request.post(origin + "/api/plan", {
    headers: { origin, "x-shixu": "1" },
    data: {
      op: "bind",
      viewer: me.id,
      group: "demo",
      revision,
      account: me.id,
      person: "p2",
      dualDelivery: true,
    },
  });
  assert.equal(bound.status(), 200);
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (const op of ["logEffort", "progress"]) {
    const before = await read();
    await page.goto(origin + "/?group=demo&project=alpha&view=mine");
    await button("全部").click();
    await page
      .locator(".mineEntry")
      .filter({ hasText: "设备注册服务" })
      .click();
    let attempts = 0;
    await page.route("**/api/plan", async (route) => {
      if (route.request().postDataJSON().op !== op) return route.continue();
      attempts++;
      const reply = await route.fetch();
      assert.equal(reply.status(), 200);
      return op === "progress"
        ? route.abort()
        : route.fulfill({
            status: 200,
            contentType: "application/json",
            body: "{",
          });
    });
    if (op === "logEffort") {
      await dialog.locator(".workLedger summary").click();
      await dialog.getByLabel("实际人日").fill("0.65");
      await button("确认实际投入").click();
    } else {
      await button("确认开工").click();
      await dialog.getByLabel("反馈说明").fill("核对反馈");
      await button("保存反馈").click();
    }
    const warning = dialog.locator(".saveFailure");
    await warning.waitFor();
    assert.match(await warning.innerText(), /无法确认保存结果/);
    await button("载入最新记录").waitFor();
    if (op === "logEffort") await button("已核对，保留输入").click();
    else {
      await button("载入最新记录").click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: /放弃/ })
        .click();
    }
    await warning.waitFor({ state: "hidden" });
    const result = await read();
    assert.equal(attempts, 1);
    assert.equal(result.revision, before.revision + 1);
    if (op === "logEffort")
      assert.equal(result.work.ledger.find((x) => x.task === "et0").days, 0.65);
    else
      assert.equal(
        result.work.progress.find((x) => x.task === "et0").note,
        "核对反馈",
      );
    await page.unroute("**/api/plan");
  }
  // Hold the verification request at the network boundary. Move only
  // the browser clock and keep the route blocked until the UI recovers.
  await page.clock.install();
  for (const conflict of [false, true]) {
    const initial = await read();
    await page.goto(origin + "/?group=demo&project=alpha&view=tree");
    await page.locator('[data-tree-id="at0"] .childName').click();
    const name = conflict ? "版本冲突后保留" : "核对超时后同步";
    await title.fill(name);
    const gate = Promise.withResolvers();
    let attempts = 0;
    await page.route("**/api/plan", async (route) => {
      const body = route.request().postDataJSON();
      if (body.op === "read") {
        await gate.promise;
        // The browser may already have cancelled the route on timeout.
        return route.abort().catch((e) => {
          if (!e.message.includes("already handled")) throw e;
        });
      }
      if (body.op !== "save") return route.continue();
      attempts++;
      if (conflict) {
        body.data = initial.data;
        body.data.projects[0].name = "另一端更新了项目";
      }
      const result = await route.fetch({ postData: body });
      assert.equal(result.status(), 200);
      return conflict ? route.continue() : route.abort();
    });
    try {
      const waiting = page.waitForRequest(
        (r) => r.url().endsWith("/api/plan") && r.postDataJSON().op === "read",
      );
      await save.click();
      await waiting;
      assert.ok(await save.isDisabled());
      const refreshed = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON().op === "poll",
      );
      await page.clock.fastForward(15010);
      await refreshed;
      if (conflict) {
        await dialog
          .locator("button.primary:enabled")
          .filter({ hasText: "保存" })
          .waitFor();
        assert.equal(await title.inputValue(), name);
        assert.ok(
          await dialog
            .getByRole("button", { name: "关闭", exact: true })
            .isEnabled(),
        );
      } else await dialog.waitFor({ state: "hidden" });
      assert.equal((await read()).revision, initial.revision + 1);
      assert.equal(attempts, 1);
    } finally {
      gate.resolve();
      await page.unroute("**/api/plan");
    }
  }
  assert.deepEqual(errors, []);
  console.log("新建与编辑丢失应答、截断、未送达和异端写入通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
