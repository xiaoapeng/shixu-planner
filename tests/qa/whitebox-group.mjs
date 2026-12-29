// Delivery checks. Each invocation starts an empty loopback instance.
import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";

import { signIn } from "../session-client.mjs";

const engine = process.env.WB_ENGINE || "chromium";
const { [engine]: browserType } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
export async function withGroup(check) {
  const db = connect(":memory:");
  assert.equal((await db.one("PRAGMA database_list")).file, "");
  const server = makeServer(db);
  let browser;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port;
    browser = await browserType.launch({
      executablePath:
        engine === "chromium" ? process.env.CHROME_PATH : undefined,
    });
    const page = await browser.newPage({
      ...(process.env.WB_MOBILE === "1"
        ? {
            viewport: { width: 390, height: 844 },
            isMobile: engine !== "firefox",
            hasTouch: true,
            deviceScaleFactor: 2,
          }
        : { viewport: { width: 1280, height: 800 } }),
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page, server);
    async function api(op, params) {
      const response = await page.request.post(url + "/api/plan", {
        headers: { origin: url, "x-shixu": "1" },
        data: {
          op,
          dualDelivery: true,
          resources: true,
          planning: true,
          featureTree: true,
          dependencyTree: true,
          ...params,
        },
      });
      const value = await response.json();
      assert.ok(response.ok(), value.error);
      return value;
    }
    const { id: group } = await api("create", { name: "测试组" });
    const read = () => api("read", { group });
    async function seed(data) {
      const { revision } = await read();
      await api("save", {
        group,
        revision,
        data,
        action: "交付验收样例",
        featureTree: true,
        planning: true,
        resources: true,
        dependencyTree: true,
        dualDelivery: true,
        phaseDependencies: true,
        phaseDeadlines: true,
      });
      assert.equal((await read()).revision, revision + 1);
    }
    await check({ group, read, seed, api, page, url, errors, server });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
    db.close();
  }
}
