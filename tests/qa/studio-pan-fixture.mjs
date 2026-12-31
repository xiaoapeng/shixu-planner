export async function makePan(page, axis, touch) {
  const cdp = touch ? await page.context().newCDPSession(page) : null;
  const pan = async (sign) => {
    if (!cdp) return axis.press(sign === 1 ? "ArrowRight" : "ArrowLeft");
    const point = await axis.evaluate((e) => ({
      x: e.closest(".studioView").getBoundingClientRect().right - 70,
      y: e.getBoundingClientRect().bottom - 10,
      step: Math.max(10, Number(e.dataset.cell)),
    }));
    for (const type of ["touchStart", "touchMove", "touchEnd"]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd"
            ? []
            : [
                {
                  x: point.x - (type === "touchMove" ? sign * point.step : 0),
                  y: point.y,
                  id: 1,
                },
              ],
      });
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
    }
  };
  return pan;
}
