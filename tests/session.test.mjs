import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../portable/sqlite.mjs";
import { makeServer } from "../portable/server.mjs";
import { adminCookie } from "./session-client.mjs";
import { authenticate } from "../src/server/accounts.mjs";
import { fingerprint } from "../src/server/tokens.ts";
const minute = 60000,
  day = 1440 * minute;
for (const admin of [true, false])
  test(
    (admin ? "管理员" : "成员") +
      "仅有效会话可续期，校验身份、版本、期限和退出",
    async (t) => {
      const db = connect(),
        server = makeServer(db);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => {
        server.closeAllConnections();
        server.close();
        db.close();
      });
      const origin = "http://127.0.0.1:" + server.address().port;
      let cookie = await adminCookie(server),
        viewer = "standalone-owner",
        sid = "session-" + cookie.split("=")[1];
      const idle = admin ? 30 * minute : 7 * day,
        limit = admin ? 720 * minute : 30 * day;
      if (!admin) {
        const password = crypto.randomUUID(),
          name = "userA";
        await fetch(origin + "/api/plan", {
          method: "POST",
          headers: { origin, cookie, "x-shixu": "1" },
          body: JSON.stringify({ op: "list" }),
        });
        const invite = await fetch(origin + "/api/plan", {
          method: "POST",
          headers: { origin, cookie, "x-shixu": "1" },
          body: JSON.stringify({ op: "invite", group: "demo", revision: 1 }),
        });
        const { code, error } = await invite.json();
        assert.ok(code, error);
        const { key } = await authenticate(db, {
          name,
          password,
          repeat: password,
          code,
          mode: "register",
        });
        cookie = "sx-local-member=" + key;
        sid = "member-session-" + (await fingerprint(key));
        viewer = JSON.parse(
          (await db.one("SELECT value FROM security WHERE id=?", sid)).value,
        ).id;
      }
      const get = async () =>
        (await db.one("SELECT expiry FROM security WHERE id=?", sid))?.expiry;
      const issued = Number(cookie.split(".").at(-1));
      const expiry = await get();
      assert.ok(Math.abs(expiry - Date.now() - idle) < 10000);
      const renew = async (fields = {}, c = cookie) =>
        fetch(origin + "/member", {
          method: "POST",
          redirect: "manual",
          headers: { origin, cookie: c, "x-shixu-session": "renew" },
          body: new URLSearchParams({
            mode: "renew",
            viewer,
            expiry,
            ...fields,
          }),
        });
      assert.equal((await renew({}, "")).status, 401);
      assert.equal((await renew({ viewer: "other" })).status, 403);
      assert.equal((await renew({ expiry: "NaN" })).status, 400);
      assert.equal((await renew({ expiry: expiry - 1 })).status, 409);
      assert.equal(await get(), expiry);
      const short = Date.now() + 10000;
      await db.write("UPDATE security SET expiry=? WHERE id=?", short, sid);
      assert.equal((await renew({ expiry: short })).status, 200);
      assert.ok((await get()) > Date.now() + idle - 10000);
      const legacy = crypto.randomUUID(),
        oldId = admin
          ? "session-" + legacy
          : "member-session-" + (await fingerprint(legacy));
      const oldExpiry = Date.now() + 30000;
      await db.write(
        "INSERT INTO security SELECT ?,value,? FROM security WHERE id=?",
        oldId,
        oldExpiry,
        sid,
      );
      const oldCookie = cookie.split("=")[0] + "=" + legacy;
      assert.equal((await renew({ expiry: oldExpiry }, oldCookie)).status, 200);
      assert.equal(
        (await db.one("SELECT expiry FROM security WHERE id=?", oldId)).expiry,
        oldExpiry,
        "旧会话不推算签发时间",
      );
      const original = Date.now;
      try {
        Date.now = () => issued + limit - 10000;
        await db.write(
          "UPDATE security SET expiry=? WHERE id=?",
          Date.now() + 5000,
          sid,
        );
        assert.equal((await renew({ expiry: Date.now() + 5000 })).status, 200);
        assert.equal(await get(), issued + limit);
        Date.now = () => issued + limit;
        assert.equal((await renew({ expiry: issued + limit })).status, 401);
      } finally {
        Date.now = original;
      }
      await db.write("DELETE FROM security WHERE id=?", sid);
      assert.equal((await renew()).status, 401);
      assert.equal(await get(), undefined);
    },
  );
