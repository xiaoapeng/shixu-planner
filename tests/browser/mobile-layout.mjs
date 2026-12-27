import assert from "node:assert/strict";

export async function mobileLayout(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const tap = (name) => button(name).tap();
  const fits = async (selector) => {
    const overflow = await page
      .locator(selector)
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, selector + " 横向溢出 " + overflow + "px");
  };
  for (const width of [390, 320, 430]) {
    await page.setViewportSize({ width, height: width === 320 ? 660 : 844 });
    await page.evaluate(() => document.fonts.ready);
    await fits("html");
    const nav = await page.locator(".top nav").boundingBox();
    const footer = await page.locator(".sheet footer").boundingBox();
    const first = await page.locator(".row.child").first().boundingBox();
    assert.ok(
      footer.y + footer.height <= nav.y + 1 &&
        first.y + first.height * 2 <= footer.y,
      "底栏不遮挡页脚，首屏可看到多项 L3",
    );
    await page.locator(".toolbar .warning").tap();
    await page.locator(".conflict").first().waitFor();
    await fits("dialog[open]");
    await tap("关闭");
    await tap("基线");
    await fits("dialog[open]");
    await page.locator("dialog header button").tap();
    await tap("筛选");
    await page.getByPlaceholder("名称、描述或成员").fill("登录与鉴权");
    await tap("完成筛选");
    assert.equal(await page.locator(".row.child").count(), 1);
    await tap("筛选");
    await tap("清除搜索");
    await tap("完成筛选");
    await tap("视图");
    await page.getByLabel("显示休息日").check();
    await page.getByLabel("显示休息日").uncheck();
    await tap("视图");
    await tap("全局");
    await fits(".toolbar");
    await tap("日");
    await page.locator(".childName").first().tap();
    await fits("dialog[open]");
    await page.locator("dialog").getByText("特性描述", { exact: true }).tap();
    await page.locator(".mdEditor .ProseMirror").first().waitFor();
    await tap("源码");
    await page.locator(".mdEditor textarea").first().waitFor();
    await fits("dialog[open]");
    await tap("返回表单");
    await tap("取消");
    await tap("全屏");
    assert.equal(await page.locator(".top nav").isVisible(), false);
    await tap("退出全屏");
    await tap("特性树");
    await fits(".tree");
    await page.locator(".treeDetail button.red").first().tap();
    await page.locator(".conflict").first().waitFor();
    await tap("关闭");
    await tap("项目人力");
    await fits(".tableWrap");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await tap("人力管理");
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    await tap("热力");
    await tap("月");
    await fits(".loadHeader");
    await fits(".loadScroll");
    await tap("人力池");
    await fits(".tableWrap");
    await tap("工作日历");
    await page.getByLabel("查看月份").selectOption("12");
    assert.equal(
      await page.locator(".months > div:visible strong").innerText(),
      "12 月",
    );
    await fits("html");
    await page.getByLabel("查看月份").selectOption("all");
    assert.equal(await page.locator(".months > div:visible").count(), 12);
    await tap("项目排期");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  console.log("phone navigation, views and narrow tables OK");
}
