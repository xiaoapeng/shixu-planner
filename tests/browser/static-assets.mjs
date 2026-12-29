import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import { gunzipSync } from "node:zlib";
import { adminCookie } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
const db = connect(":memory:");
const server = makeServer(db);
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const cookie = await adminCookie(server);
  function load(path, encoding) {
    return new Promise((resolve, reject) => {
      get(
        origin + path,
        { headers: { cookie, "accept-encoding": encoding } },
        (res) => {
          const parts = [];
          res.on("data", (b) => parts.push(b));
          res.on("error", reject);
          res.on("end", () =>
            resolve({
              body: Buffer.concat(parts),
              headers: res.headers,
              status: res.statusCode,
            }),
          );
        },
      ).on("error", reject);
    });
  }
  const home = await load("/", "gzip");
  assert.equal(home.headers["content-encoding"], undefined);
  const assets = Array.from(
    home.body.toString().matchAll(/"(\/assets\/[\w.-]+\.(?:js|css))"/g),
    (m) => m[1],
  );
  assert.ok(assets.length >= 2);
  let before = 0,
    after = 0;
  for (const file of assets) {
    const plain = await load(file, "gzip;q=0, identity");
    const zipped = await load(file, "br, gzip;q=0.9");
    assert.equal(plain.status, 200);
    assert.equal(zipped.status, 200);
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.equal(zipped.headers["content-encoding"], "gzip");
    assert.equal(zipped.headers.vary, "Accept-Encoding");
    assert.equal(zipped.headers["cache-control"], "no-store");
    assert.deepEqual(gunzipSync(zipped.body), plain.body);
    assert.equal((await load(file + ".gz", "gzip")).status, 404);
    before += plain.body.length;
    after += zipped.body.length;
  }
  for (const path of ["/shixu-planner.zip", "/api-guide.md"]) {
    const r = await load(path, "gzip");
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-encoding"], undefined);
  }
  assert.ok(after < before);
  console.log("首页脚本和样式传输字节", before, after);
} finally {
  server.closeAllConnections();
  server.close();
  db.close();
}
