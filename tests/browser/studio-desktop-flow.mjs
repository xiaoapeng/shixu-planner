import assert from "node:assert/strict";
import {studio} from "../qa/studio-wb-fixture.mjs";

await studio((p)=>{
  p.rootTasks.push(...Array.from({length:96},(_,i)=>({...p.rootTasks[0],id:"t"+i,name:"任务"+i})));
  const a=p.rootTasks.shift();
  Object.assign(a,{name:"登录改造",owner:"p2",start:"2027-01-04",description:"**验收** 支持手机号登录"});
  p.features=[{id:"front",name:"客户端",description:"验收覆盖桌面端",color:0,tasks:[a]}];
  p.studio={order:["a",...p.rootTasks.map(t=>t.id)],batches:[["a"]],fixed:[]};
},async({dialog,page,btn,row,read})=>{
  const details=dialog.getByRole("region",{name:"特性详情"});
  const title=row("a").locator(".studioName");
  const start=dialog.getByLabel("批次起点");
  await btn("周").click();
  const range=()=>dialog.locator(".studioDays button").allTextContents();
  const before=await range();
  await title.getByText("登录改造").click();
  await details.waitFor();
  assert.match(await details.innerText(),/客户端/);
  assert.match(await details.innerText(),/支持手机号登录/);
  await page.keyboard.press("Escape");
  assert.equal(await details.count(),0);
  await title.press("Enter");
  await details.getByRole("button",{name:"调整日期"}).click();
  assert.ok(await start.evaluate(el=>document.activeElement===el));
  await start.fill("2027-01-08");
  await btn("整体平移").click();
  await title.click();
  assert.match(await details.innerText(),/2027-01-08/);
  await details.getByRole("button",{name:"更换负责人"}).click();
  const search=dialog.getByRole("searchbox");
  await search.fill("林晓");
  await dialog.locator(".studioAssignRow:enabled").waitFor();
  await search.press("ArrowDown");
  assert.equal(await dialog.locator(".studioAssignRow:focus").count(),1);
  await page.keyboard.press("Enter");
  await row("a").locator(".studioOwner").getByText("林晓").waitFor();
  assert.deepEqual(await range(),before);
  await btn("撤销").click();
  assert.equal(await start.inputValue(),"2027-01-08");
  await btn("撤销").click();
  assert.equal(await start.inputValue(),"2027-01-04");
  assert.ok(await btn("预览更改").isDisabled());
  assert.ok(await dialog.locator(".studioName").count()<60);
  await dialog.locator(".studioView").evaluate(el=>el.scrollTo({top:58*80}));
  await row("t80").locator(".studioName").click();
  assert.match(await details.innerText(),/任务80/);
  assert.equal((await read()).revision,2);
});
console.log("桌面大列表详情、改期、键盘选人、撤销和跨行浏览通过");

await studio(
  (project, data) => {
    Object.assign(project.rootTasks[0], {
      name: "支付接口联调",
      owner: "p0",
      start: "2027-01-29",
    });
    project.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    data.projects.push({
      id: "other",
      name: "外部支援",
      from: project.from,
      to: project.to,
      phases: [],
      marks: [],
      features: [],
      rootTasks: [
        { id: "ext", name: "系统巡检", owner: "p2", start: "2027-01-29", days: 2, rate: 0.5 },
      ],
    });
  },
  async ({ dialog, row, btn, page, read }) => {
    const title = row("a").locator(".studioName");
    const owner = row("a").locator(".studioOwner");
    const status = dialog.locator(".studioStatus");
    for (const keyboard of [false, true]) {
      if (keyboard) await btn("全局").click();
      await title.click();
      await btn("更换负责人").click();
      if (keyboard) {
        const search = dialog.getByRole("searchbox");
        await search.fill("周宁");
        await dialog.locator(".studioAssignRow:enabled").waitFor();
        await search.press("ArrowDown");
        assert.ok(await btn("分给周宁").evaluate((el) => el === document.activeElement));
        await page.keyboard.press("Enter");
      } else {
        await btn("分给周宁").click();
      }
      await owner.getByText("周宁").waitFor();
      await dialog.locator(".studioPanel").waitFor({ state: "hidden" });
      const message = await status.innerText();
      assert.ok(
        await owner.evaluate((el) => el === document.activeElement),
        `详情改派后焦点应回到本行负责人，当前焦点为 ${await page.evaluate(() => document.activeElement.tagName)}，底栏显示「${message}」`,
      );
      for (const value of ["周宁", "1/29", "2/1", "0.5"]) {
        assert.ok(message.includes(value), `跨月改派后底栏应包含「${value}」，实际为「${message}」`);
      }
      if (keyboard) {
        assert.equal(await btn("全局").getAttribute("aria-pressed"), "true");
      } else {
        // The first month only shows Friday. Reveal the second half on
        // Monday without changing the date field or the allocation.
        await btn("查看完工日").click();
        const bar = await row("a").locator(".studioBar").boundingBox();
        for (const day of ["2027-01-29", "2027-02-01"]) {
          const cell = await dialog.locator(`[data-studio-day="${day}"]`).boundingBox();
          assert.ok(cell && bar && cell.x + cell.width / 2 > bar.x &&
            cell.x + cell.width / 2 < bar.x + bar.width, `查看完工日后任务条应覆盖 ${day}`);
        }
        assert.equal(await dialog.getByLabel("批次起点").inputValue(), "2027-01-29");
      }
      await btn("撤销").click();
      await owner.getByText("林晓").waitFor();
    }
    assert.equal((await read()).revision, 2);
  },
);
console.log("桌面详情改派后焦点回到负责人，底栏可见跨月日期和每日投入");
