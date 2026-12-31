import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
// Chromium CDP lets the final mouse-up carry a different coordinate without
// injecting another pointermove. Mobile uses a mouse in a touch viewport.
const start = "2027-01-29",
  sat = "2027-01-30",
  sun = "2027-01-31",
  tue = "2027-02-02",
  wed = "2027-02-03";
for (const handle of [false, true])
  for (const cancel of [false, true]) {
    await studio(
      (p, data) => {
        p.from = "2027-01-27";
        p.to = "2027-02-05";
        data.calendar = { [sat]: true, "2027-02-01": false };
        Object.assign(p.rootTasks[0], {
          owner: "p2",
          start,
          days: 0.45,
          profile: [0.16, 0, 0.29],
        });
      },
      async ({ page, btn, dialog, row, read }) => {
        if (process.env.WB_MOBILE === "1")
          await page.setViewportSize({ width: 768, height: 700 });
        await btn("全局").click();
        await dialog.getByLabel("休息日").check();
        const control = row("a").locator(
          handle ? ".studioHandle" : ".studioBar",
        );
        await control.waitFor();
        const getX = async (date) => {
          const r = await dialog
            .locator('[data-studio-day="' + date + '"]')
            .boundingBox();
          return r.x + r.width / 2;
        };
        const r = await control.boundingBox(),
          y = r.y + r.height / 2,
          x = handle ? r.x + r.width / 2 : await getX(sat);
        const dev = await page.context().newCDPSession(page);
        const send = (type, x) =>
          dev.send("Input.dispatchMouseEvent", {
            type,
            x,
            y,
            button: "left",
            buttons: type === "mouseReleased" ? 0 : 1,
            clickCount: 1,
          });
        await page.evaluate(() => {
          window.logRelease = [];
          for (const k of ["pointerdown", "pointermove", "pointerup"])
            document.addEventListener(
              k,
              (e) =>
                window.logRelease.push([
                  k,
                  e.clientX,
                  e.target.getAttribute("class"),
                ]),
              true,
            );
        });
        await send("mousePressed", x);
        await send("mouseMoved", await getX(wed));
        await dialog
          .locator("[data-gesture-active]")
          .waitFor({ timeout: 1500 });
        await send(
          "mouseReleased",
          await getX(cancel ? (handle ? start : sat) : sun),
        );
        const events = await page.evaluate(() => window.logRelease);
        console.log({ handle, cancel, events });
        assert.deepEqual(
          events.map(([type]) => type),
          ["pointerdown", "pointermove", "pointerup"],
        );
        assert.notEqual(events[1][1], events[2][1]);
        assert.equal((await read()).revision, 2);
        if (cancel) {
          assert.ok(await btn("预览更改").isDisabled());
          return;
        }
        await btn("撤销").click();
        assert.ok(await btn("预览更改").isDisabled());
        await btn("重做").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const saved = await read(),
          a = saved.data.projects[0].rootTasks[0];
        console.log(a);
        assert.equal(a.start, handle ? tue : sat);
        assert.deepEqual(a.profile, [0.16, 0, 0.29]);
        assert.equal(saved.revision, 3);
      },
    );
  }
