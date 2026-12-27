import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:"),
  server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const url = "http://127.0.0.1:" + server.address().port;
  const admin = await browser.newPage({
    viewport: { width: 1220, height: 840 },
    hasTouch: true,
  });
  const guest = await browser.newPage({
    viewport: { width: 320, height: 680 },
    hasTouch: true,
    isMobile: true,
  });
  const errors = [];
  for (const page of [admin, guest]) {
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(5000);
  }
  const button = (name, where = admin) =>
    where.getByRole("button", { name, exact: true });
  const request = (page, op, params = {}) =>
    page.evaluate(
      async ({ op, params }) => {
        const response = await fetch("/api/plan", {
          method: "POST",
          headers: { "content-type": "application/json", "x-shixu": "1" },
          body: JSON.stringify({ op, ...params }),
        });
        return { status: response.status, value: await response.json() };
      },
      { op, params },
    );
  const panel = admin.getByRole("dialog", { name: "管理员系统" });
  const fit = async () =>
    assert.ok(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  const capture = async (name) => {
    if (process.env.SHIXU_STAGE === "teamadmin")
      await admin.screenshot({
        path: "work/teamadmin-release/" + name + ".png",
      });
  };
  await signIn(admin, server);
  await admin.goto(url);
  await button("管理员系统").waitFor();
  const group = (await request(admin, "create", { name: "产品二组" })).value.id;
  const { code } = (await request(admin, "invite", { group, revision: 1 }))
    .value;
  const user = "鹿鸣_12";
  await guest.goto(url + "/register");
  await guest.locator("[name=name]").fill(user);
  await guest.locator("[name=password]").fill(crypto.randomUUID());
  await guest.locator("[name=code]").fill(code);
  await button("注册并加入工作组", guest).tap();
  await button("账号与数据 · " + user, guest).waitFor();
  assert.equal((await request(guest, "read", { group: "demo" })).status, 403);
  assert.equal((await request(guest, "adminDirectory")).status, 403);
  await button("管理员系统").click();
  await button("添加成员", panel).click();
  const form = panel.locator(".directoryForm");
  await form.waitFor();
  const account = form.getByLabel("选择账号");
  await account.selectOption({ index: 1 });
  assert.ok(await form.getByRole("radio", { name: /只读成员/ }).isChecked());
  await form.getByRole("radio", { name: /项目编辑/ }).check();
  await form.getByRole("checkbox", { name: /智能座舱/ }).check();
  await capture("add");
  await button("确认添加", form).click();
  await form.waitFor({ state: "hidden" });
  const joined = await request(guest, "read", { group: "demo" });
  assert.equal(joined.status, 200);
  assert.deepEqual(joined.value.me.projects, ["alpha"]);
  assert.equal(joined.value.me.manager, false);
  await guest.goto(url + "/?group=demo&project=alpha");
  await button("账号与数据 · " + user, guest).waitFor();
  const wrong = structuredClone(joined.value.data);
  wrong.projects[1].name = "禁止写入";
  assert.equal(
    (
      await request(guest, "save", {
        group: "demo",
        revision: joined.value.revision,
        data: wrong,
      })
    ).status,
    403,
  );
  console.log("已有账号直接入组、默认只读、指定项目编辑与越权拒绝通过");
  await button("本组成员", panel).click();
  await panel.getByLabel("搜索本组成员").fill("鹿鸣");
  const member = panel.locator(".grant").filter({ hasText: user });
  await member.waitFor();
  await capture("members");
  await admin.setViewportSize({ width: 320, height: 720 });
  await fit();
  await button("用户管理", panel).tap();
  await panel.getByLabel("搜索用户").fill("鹿鸣");
  const entry = panel.locator(".directoryRow").filter({ hasText: user });
  await entry.waitFor();
  assert.match(await entry.innerText(), /产品二组/);
  assert.match(await entry.innerText(), /产品研发组/);
  await fit();
  await capture("account");
  await button("工作组管理", panel).tap();
  const second = panel.locator(".directoryRow").filter({ hasText: "产品二组" });
  const draftName = panel.getByLabel("新工作组名称");
  await draftName.fill("保留草稿");
  await button("重命名", second).tap();
  assert.ok(await draftName.isHidden());
  await panel.getByLabel("工作组名称", { exact: true }).fill("平台二组");
  await button("保存名称", panel).tap();
  const renamed = panel
    .locator(".directoryRow")
    .filter({ hasText: "平台二组" });
  await renamed.waitFor();
  assert.equal(
    (await request(guest, "read", { group })).value.name,
    "平台二组",
  );
  await fit();
  await capture("groups");
  await button("管理权限", renamed).tap();
  await button("继续编辑").tap();
  assert.equal(await draftName.inputValue(), "保留草稿");
  await draftName.fill("");
  await button("管理权限", renamed).tap();
  await panel.locator(".grant").filter({ hasText: user }).waitFor();
  assert.equal(new URL(admin.url()).searchParams.get("group"), group);
  await fit();
  console.log("320px 搜索、跨组目录、改名保留原链接、切组管理通过");
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
