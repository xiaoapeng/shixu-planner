import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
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
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page, server);
  await page.clock.setFixedTime(new Date("2027-01-04T03:00:00Z"));
  const url =
    "http://127.0.0.1:" +
    server.address().port +
    "/?group=demo&project=alpha&view=";
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  let scenario;
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const data = json.data;
    if (data?.projects) {
      for (const p of data.people.slice(0, 2))
        Object.assign(p, { name: "同名工程师", role: "开发" });
      if (scenario) {
        // The long-horizon cases use a weekend-only calendar.
        data.calendar = {};
        data.projects = data.projects.slice(0, 1);
        data.people = data.people.slice(0, 2);
        Object.assign(data.people[1], scenario.capacity);
        const p = data.projects[0];
        p.from = "2027-01-04";
        p.to = "2027-02-01";
        p.features = p.features.slice(0, 1);
        const base = { days: 1, rate: 1, start: "", owner: "" };
        p.features[0].tasks = [
          {
            ...base,
            id: "follow",
            name: "跟进",
            days: scenario.days,
            predecessors: scenario.type
              ? [{ id: "gate", type: scenario.type, lag: 0 }]
              : [],
          },
          { ...base, id: "gate", name: "前置", start: "2027-01-07" },
        ];
      }
    }
    await route.fulfill({ response, json });
  });
  async function checkNames(rows) {
    const matches = rows.filter({ hasText: "同名工程师" });
    await matches.first().waitFor({ state: "attached" });
    const labels = await matches.allTextContents();
    assert.equal(labels.length, 2);
    assert.ok(labels.some((x) => x.includes("p0")));
    assert.ok(labels.some((x) => x.includes("p1")));
  }
  await page.goto(url + "workload");
  await checkNames(page.locator("button.memberCell"));
  await page.goto(url + "effort");
  await button("月度波形").click();
  await button("按成员").click();
  await checkNames(page.locator(".waveDetails > div > span"));
  await button("公共投入").click();
  await button("添加公共投入").click();
  await checkNames(dialog.getByLabel("负责人").locator("option"));
  const windowAt = (day, rate) => [{ from: day, to: day, rate }];
  for (const example of [
    ...["FF", "SF"].map((type) => ({
      type,
      days: 2,
      capacity: { rate: 1, windows: windowAt("2027-01-07", 0) },
      end: "2027-01-08",
    })),
    {
      days: 1,
      capacity: { rate: 0, windows: windowAt("2042-01-06", 1) },
      end: "2042-01-06",
    },
    {
      days: 36,
      capacity: { rate: 0.01, windows: windowAt("2027-01-05", 0) },
      end: "2040-10-23",
    },
  ]) {
    scenario = example;
    await page.goto(url + "tree");
    await page.locator('[data-tree-id="follow"] .childName').click();
    await dialog.getByRole("button", { name: "自动排期", exact: true }).click();
    await dialog.getByLabel("最早开始日期").fill("2027-01-04");
    await dialog
      .getByLabel("目标交期")
      .fill(example.type ? "2027-01-07" : "2027-02-01");
    const row = dialog.locator(".staffRow").filter({ hasText: "编号 p1" });
    const detail = await row.innerText();
    if (example.type) {
      assert.match(detail, /空闲 3 人日/);
      assert.match(detail, /收尾日/);
      assert.doesNotMatch(detail, /均无可用人力/);
    }
    assert.ok(detail.includes("预计最早完成 " + example.end), detail);
  }
  assert.deepEqual(errors, []);
  console.log(
    "BB06、BB10、BB11 同名成员区分、FF/SF 收尾日解释及远期交付预估通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
