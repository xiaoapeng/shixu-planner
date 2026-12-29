import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../../portable/sqlite.mjs";
import { handle } from "../../src/server/service.ts";
import { d1Store } from "../../src/server/d1.ts";
const actor = { id: "owner", name: "甲" };
const other = { id: "other", name: "乙" };
const options = {
  featureTree: true,
  dualDelivery: true,
  planning: true,
  resources: true,
  phaseDependencies: true,
  phaseDeadlines: true,
  dependencyTree: true,
  workSummary: true,
};
const rounds = Number(process.env.WB_ROUNDS || 108);
for (const engine of (process.env.WB_ENGINES || "sqlite miniflare").split(
  " ",
)) {
  const dir = mkdtempSync(join(tmpdir(), "shixu-receipts-"));
  let db,
    close,
    restarts = 0;
  async function open() {
    if (engine === "sqlite") {
      db = connect(join(dir, "isolated.sqlite"));
      close = () => db.close();
      return;
    }
    const { Miniflare } = await import("miniflare");
    const mf = new Miniflare({
      host: "127.0.0.1",
      port: 0,
      modules: true,
      compatibilityDate: "2026-05-01",
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: ["DB"],
      d1Persist: dir,
    });
    close = () => mf.dispose();
    const d = await mf.getD1Database("DB");
    db = d1Store(d);
    if (!restarts) {
      const root = new URL("../../drizzle/", import.meta.url);
      for (const name of readdirSync(root)
        .filter((n) => n.endsWith(".sql"))
        .sort()) {
        const sql = readFileSync(new URL(name, root), "utf8")
          .split("--> statement-breakpoint")
          .map((q) => q.trim())
          .filter(Boolean);
        await d.batch(sql.map((q) => d.prepare(q)));
      }
    }
  }
  async function call(op, params = {}, user = actor) {
    const res = await handle(
      db,
      user,
      { group: "demo", ...options, op, ...params },
      "",
      "",
    );
    return { ...(await res.json()), status: res.status };
  }
  try {
    await open();
    const initial = await call("read");
    assert.equal(initial.status, 200, initial.error);
    await call("join", {}, other);
    let prev = await call("read"),
      wins = 0;
    for (let i = 0; i < rounds; i++) {
      const ids = [crypto.randomUUID(), crypto.randomUUID()];
      const op = i % 2 ? "snapshot" : "save",
        legacy = i % 5 === 0;
      const body = {
        revision: prev.revision,
        action: "同一动作",
        reason: "同一动作",
        ...(op === "save" ? { data: prev.data } : {}),
      };
      const candidates = await Promise.all(
        ids.map((writeId) =>
          call(op, {
            ...body,
            ...(legacy ? {} : { viewer: actor.id, writeId }),
          }),
        ),
      );
      assert.deepEqual(
        candidates.map((c) => c.status).sort(),
        [200, 409],
        JSON.stringify(candidates.map((c) => c.error)),
      );
      const winner = candidates.findIndex((c) => c.status === 200);
      wins += winner;
      if (i % 9 === 0 || i === rounds - 1) {
        await close();
        restarts++;
        await open();
      }
      const current = await call("read"),
        poll = await call("poll", { revision: prev.revision });
      assert.equal(current.revision, prev.revision + 1);
      assert.deepEqual(current.data, prev.data);
      assert.equal(
        current.history.length,
        Math.min(100, prev.history.length + 1),
      );
      const expected = legacy ? undefined : ids[winner];
      for (const value of [current, poll, candidates[winner]])
        assert.equal(value.confirmedWrite, expected);
      const second = await call("read", {}, other);
      assert.equal(second.status, 200);
      assert.equal(second.confirmedWrite, undefined);
      for (const list of [current.history, second.history])
        assert.ok(list.every((h) => !("confirmation" in h)));
      prev = current;
      if ((i + 1) % 25 === 0 || i === rounds - 1)
        console.log({
          engine,
          rounds: i + 1,
          restarts,
          wins,
          revision: prev.revision,
        });
    }
  } finally {
    try {
      await close?.();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
