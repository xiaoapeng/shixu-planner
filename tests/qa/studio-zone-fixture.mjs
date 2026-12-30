// Run a studio script with a browser configured to a different local day.
// Only the synthetic browser context uses WB_ZONE. Node and the OS stay unchanged.
import assert from "node:assert/strict";
const { chromium: engine } = await import(
  process.env.WB_PLAYWRIGHT || "playwright"
);
export const chromium = {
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
};
