// Intercept the final send of a single local response selected by Playwright.
// Both browser transports retain their native timeout and progress events.
export function delayResponse(server, mode) {
  const hit = Promise.withResolvers();
  const state = { aborted: false, parts: 0 };
  server.prependListener("request", (req, res) => {
    if (!req.headers["x-test-stall"]) return;
    const end = res.end.bind(res);
    res.end = (payload) => {
      const bytes = Buffer.from(payload ?? "");
      let offset = 0;
      function push(index) {
        if (!res.destroyed && !res.writableEnded) {
          res.write(bytes.subarray(offset, index));
          offset = index;
          state.parts++;
        }
      }
      function finish() {
        if (!res.destroyed && !res.writableEnded) {
          state.parts++;
          end(bytes.subarray(offset));
        }
      }
      res.on("close", () => {
        if (!res.writableEnded) state.aborted = true;
      });
      if (mode !== "headers") push(100);
      if (mode === "slow") {
        setTimeout(() => push(200), 8000).unref();
        setTimeout(finish, 16500).unref();
      }
      hit.resolve({ status: res.statusCode, finish });
      return res;
    };
  });
  return {
    state,
    wait: (page) =>
      Promise.race([
        hit.promise,
        page.waitForTimeout(10000).then(() => {
          throw Error("未拦截到预期响应");
        }),
      ]),
  };
}
export function delayRoute(route) {
  return route.continue({
    headers: { ...route.request().headers(), "x-test-stall": "yes" },
  });
}
