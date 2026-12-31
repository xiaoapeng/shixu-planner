import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { studio } from "../qa/studio-wb-fixture.mjs";

const day = "2027-01-04";
const next = "2027-01-05";
const before = Date.parse(day + "T23:59:40+08:00");
for (const choice of ["采用推荐人选和日期", "应用日期到草稿", "手动填写日期"]) {
  for (const inFlight of [false, true]) {
    test(choice + (inFlight ? "，提交途中跨日" : "，保存前跨日"), async (t) => {
      mock.timers.enable({ apis: ["Date"], now: before });
      t.after(() => mock.timers.reset());
      await studio(
        (project) => {
          project.rootTasks = project.rootTasks.slice(0, 1);
        },
        async ({ page, btn, read }) => {
          await page.clock.setFixedTime(new Date(before));
          await btn("退出沉浸排期").click();
          await btn("特性树", page).click();
          await page.locator('[data-tree-id="a"] .childName').click();
          const initial = await read();
          const editor = page.locator("dialog[open]");
          const start = editor.getByLabel("开始日期（选填）");
          const owner = editor.getByLabel("负责人");
          const save = btn("保存", editor);
          const manual = choice === "手动填写日期";
          const assign = choice === "采用推荐人选和日期";
          async function apply(date, action) {
            await btn("自动排期", editor).click();
            await editor.getByLabel("最早开始日期").fill(date);
            await btn(action, editor).click();
            await btn("投入排期", editor).click();
            assert.equal(await start.inputValue(), date);
          }
          if (manual) await start.fill(day);
          else await apply(day, choice);
          const person = await owner.inputValue();
          assert.equal(Boolean(person), assign);

          // Move both clocks either before clicking or once the first save is on the wire.
          const writes = [];
          async function midnight() {
            mock.timers.setTime(before + 23000);
            await page.clock.setFixedTime(new Date(Date.now()));
          }
          await page.route("**/api/plan", async (route) => {
            const body = route.request().postDataJSON();
            if (body.op === "save") {
              writes.push(body.studioDay);
              if (inFlight && writes.length === 1) await midnight();
            }
            await route.continue();
          });
          async function submit() {
            const reply = page.waitForResponse(
              (r) =>
                r.url().endsWith("/api/plan") &&
                r.request().postDataJSON()?.op === "save",
            );
            await save.click();
            const response = await reply;
            await response.finished();
            return response.status();
          }
          if (!inFlight) await midnight();
          if (!manual) {
            const status = inFlight ? await submit() : await save.click();
            await page.waitForFunction(
              () =>
                !document.querySelector("dialog[open]") ||
                /日期已更新|日期已变|重新试排|重新计算/.test(
                  document.body.innerText,
                ),
            );
            const unchanged = await read();
            if (inFlight) assert.equal(status, 409);
            assert.equal(unchanged.revision, initial.revision);
            assert.deepEqual(unchanged.data, initial.data);
            assert.deepEqual(writes, inFlight ? [day] : []);
            assert.ok(await editor.isVisible());
            await btn("投入排期", editor).click();
            assert.equal(await start.inputValue(), day);
            assert.equal(await owner.inputValue(), person);

            await apply(next, assign ? "应用负责人排期" : choice);
            assert.deepEqual(writes, inFlight ? [day] : []);
          }
          assert.equal(await submit(), 200);
          await editor.waitFor({ state: "hidden" });
          assert.deepEqual(
            writes,
            manual ? [undefined] : inFlight ? [day, next] : [next],
          );
          const saved = await read();
          assert.equal(saved.revision, initial.revision + 1);
          const task = saved.data.projects[0].rootTasks[0];
          assert.equal(task.start, manual ? day : next);
          assert.equal(task.owner, person);
        },
        day,
      );
    });
  }
}

for (const manual of [false, true]) {
  test(
    manual
      ? "撤销自动建议再手填，允许跨日补录"
      : "重做草稿还原计算日，次日可重新采用相同的建议日期",
    async (t) => {
      mock.timers.enable({ apis: ["Date"], now: before });
      t.after(() => mock.timers.reset());
      await studio(
        (p) => {
          p.rootTasks = p.rootTasks.slice(0, 1);
        },
        async ({ page, btn, read }) => {
          await page.clock.setFixedTime(new Date(before));
          await btn("退出沉浸排期").click();
          await btn("特性树", page).click();
          await page.locator('[data-tree-id="a"] .childName').click();
          const editor = page.locator("dialog[open]");
          const start = editor.getByLabel("开始日期（选填）");
          const writes = [];
          await page.route("**/api/plan", async (route) => {
            const body = route.request().postDataJSON();
            if (body.op === "save") writes.push(body.studioDay);
            await route.continue();
          });
          const click = (name) => btn(name, editor).click();
          const future = "2027-01-08";
          await click("自动排期");
          await editor.getByLabel("最早开始日期").fill(future);
          await click("应用日期到草稿");
          await click("撤销草稿修改");
          if (manual) {
            await click("投入排期");
            await start.fill(day);
          } else {
            await click("重做草稿修改");
            await click("投入排期");
            assert.equal(await start.inputValue(), future);
            await editor.getByPlaceholder(/名称/).first().fill("保留说明");
          }
          mock.timers.setTime(before + 23000);
          await page.clock.setFixedTime(new Date(Date.now()));
          await click("保存");
          if (!manual) {
            await editor
              .getByText(/日期已更新/)
              .first()
              .waitFor();
            assert.equal((await read()).revision, 2);
            assert.deepEqual(writes, []);
            await click("应用日期到草稿");
            await click("保存");
          }
          await editor.waitFor({ state: "hidden" });
          const saved = await read();
          assert.equal(saved.revision, 3);
          assert.deepEqual(writes, [manual ? undefined : next]);
          const task = saved.data.projects[0].rootTasks[0];
          assert.equal(task.start, manual ? day : future);
          if (!manual) assert.equal(task.name, "保留说明");
        },
        day,
      );
    },
  );
}

for (const scenario of [
  "仅改名",
  "先跨日再核对",
  "同日再排",
  "撤销再排",
  "其他请求",
]) {
  test(
    "迟到的单项排期回执只解除对应建议的跨日限制 · " + scenario,
    async (t) => {
      mock.timers.enable({ apis: ["Date"], now: before });
      t.after(() => mock.timers.reset());
      await studio(
        (p) => {
          p.rootTasks = p.rootTasks.slice(0, 1);
        },
        async ({ page, btn, read }) => {
          await page.clock.setFixedTime(new Date(before));
          await btn("退出沉浸排期").click();
          await btn("特性树", page).click();
          await page.locator('[data-tree-id="a"] .childName').click();
          const editor = page.locator("dialog[open]");
          const click = (action) => btn(action, editor).click();
          const name = editor.getByPlaceholder(/名称/).first();
          const writes = [];
          let submitted;
          await page.route("**/api/plan", async (route) => {
            const request = route.request();
            const body = request.postDataJSON();
            if (body.op === "save") {
              writes.push(body.studioDay);
              if (!submitted) {
                submitted = { url: request.url(), body };
                return route.abort("failed");
              }
            }
            return route.continue();
          });
          const apply = async (when) => {
            await click("自动排期");
            await editor.getByLabel("最早开始日期").fill(when);
            await click("应用日期到草稿");
            await click("投入排期");
          };
          await apply(day);
          await click("保存");
          await page
            .getByText(/尚未确认保存|无法确认保存结果/)
            .first()
            .waitFor();
          assert.equal((await read()).revision, 2);
          await name.fill("接口联调");
          if (scenario === "同日再排" || scenario === "撤销再排") {
            await apply("2027-01-08");
            if (scenario === "撤销再排") await click("撤销草稿修改");
          }
          if (scenario === "先跨日再核对") {
            await page.clock.setFixedTime(new Date(before + 23000));
            await click("保存");
            await editor
              .getByText(/日期已更新/)
              .first()
              .waitFor();
            assert.deepEqual(writes, [day]);
          }
          const { url, body } = submitted;
          const other = scenario === "其他请求";
          const late = await page.request.post(url, {
            data: other ? { ...body, writeId: crypto.randomUUID() } : body,
            headers: { origin: new URL(url).origin, "x-shixu": "1" },
          });
          assert.equal(late.status(), 200);
          const confirmed = await read();
          assert.equal(confirmed.revision, 3);
          assert.equal(confirmed.data.projects[0].rootTasks[0].start, day);
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await page
            .getByText(
              other ? /工作组已更新，请核对/ : /上次修改已保存，请核对后续编辑/,
            )
            .first()
            .waitFor();
          assert.equal(await name.inputValue(), "接口联调");
          mock.timers.setTime(before + 23000);
          await page.clock.setFixedTime(new Date(Date.now()));
          if (scenario === "先跨日再核对")
            await editor
              .getByText(/日期已更新/)
              .first()
              .waitFor({ state: "hidden" });
          await click("保存");
          if (scenario === "同日再排" || other) {
            await editor
              .getByText(/日期已更新/)
              .first()
              .waitFor();
            assert.deepEqual(writes, [day]);
            assert.deepEqual(await read(), confirmed);
            return;
          }
          await editor.waitFor({ state: "hidden" });
          assert.deepEqual(writes, [day, undefined]);
          const saved = await read();
          assert.equal(saved.revision, 4);
          const expected = structuredClone(confirmed.data);
          expected.projects[0].rootTasks[0].name = "接口联调";
          assert.deepEqual(saved.data, expected);
        },
        day,
      );
    },
  );
}
