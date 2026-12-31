// Run a studio script with a browser configured to a different local day.
// Only the synthetic browser context uses WB_ZONE. Node and the OS stay unchanged.
import assert from "node:assert/strict";
const engines = await import(process.env.WB_PLAYWRIGHT || "playwright");
const zoned = (engine) => ({
  async launch(options) {
    const browser = await engine.launch(options);
    return {
      close: () => browser.close(),
      async newPage(settings) {
        const timezoneId = process.env.WB_ZONE;
        assert.ok(timezoneId);
        const pixelRatio = Number(process.env.WB_PIXEL_RATIO);
        const page = await browser.newPage({
          ...settings,
          timezoneId,
          ...(pixelRatio > 0 ? { deviceScaleFactor: pixelRatio } : {}),
        });
        // Mobile WebKit scales its blank 980px layout before a page
        // supplies a viewport. Measure at the same scale as the planner.
        if (pixelRatio > 0 && settings.isMobile && engine === engines.webkit)
          await page.setContent(
            '<meta name="viewport" content="width=device-width, initial-scale=1">',
          );
        if (pixelRatio > 0)
          assert.ok(
            Math.abs(
              (await page.evaluate(() => window.devicePixelRatio)) - pixelRatio,
            ) < 1e-5,
          );
        const value = await page.evaluate(
          () => Intl.DateTimeFormat().resolvedOptions().timeZone,
        );
        assert.equal(value, timezoneId);
        return page;
      },
    };
  },
});
export const chromium = zoned(engines.chromium);
export const firefox = zoned(engines.firefox);
export const webkit = zoned(engines.webkit);
