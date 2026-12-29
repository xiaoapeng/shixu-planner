import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { d1Store } from "../../src/server/d1.ts";
import { endpoint } from "../../src/server/service.ts";

for (const version of [4, 5, 6, 7])
  test("托管中间版本不应无提示报错 000" + version, async (t) => {
    let store, execute;
    if (process.env.WB_D1 === "miniflare") {
      const { Miniflare } = await import("miniflare");
      const mf = new Miniflare({
        host: "127.0.0.1",
        port: 0,
        modules: true,
        compatibilityDate: "2026-05-01",
        script: 'export default {fetch(){return new Response("ok")}}',
        d1Databases: ["DB"],
        d1Persist: false,
      });

      t.after(() => mf.dispose());
      const db = await mf.getD1Database("DB");
      store = d1Store(db);
      execute = async (statements) =>
        db.batch(statements.map((q) => db.prepare(q)));
    } else {
      const sqlite = new DatabaseSync(":memory:");
      t.after(() => sqlite.close());
      execute = async (statements) => {
        for (const q of statements) sqlite.prepare(q).run();
      };
      store = d1Store({
        prepare(sql) {
          const statement = sqlite.prepare(sql);
          return {
            bind: (...args) => ({
              first: async () => statement.get(...args) ?? null,
              all: async () => ({ results: statement.all(...args) }),
              run: async () => ({ meta: statement.run(...args) }),
            }),
          };
        },
      });
    }
    const dir = new URL("../../drizzle/", import.meta.url);
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    async function migrate(start, end) {
      for (const file of files.slice(start, end + 1))
        await execute(
          readFileSync(new URL(file, dir), "utf8")
            .split("--> statement-breakpoint")
            .map((q) => q.trim())
            .filter(Boolean),
        );
    }
    await migrate(0, version);
    const actor = { id: "demo", name: "丙" };
    async function call(op, params = {}) {
      const request = new Request("https://example.invalid/api/plan", {
        method: "POST",
        headers: { "x-shixu": "1" },
        body: JSON.stringify({ op, group: "demo", ...params }),
      });
      const response = await endpoint(request, store, actor);
      return { ...(await response.json()), status: response.status };
    }

    const base = await call("read");
    assert.equal(base.status, 200);
    const options = {
      workSummary: true,
      featureTree: true,
      dualDelivery: true,
      resources: true,
      planning: true,
      dependencyTree: true,
      phaseDeadlines: true,
      phaseDependencies: true,
    };
    const current = await call("read", options);
    const data = structuredClone(base.data);
    (data.projects[0].rootTasks ??= []).push({
      id: "newitem",
      name: "新增",
      days: 1,
      start: "",
      rate: 1,
      owner: "",
    });
    const submission = {
      ...options,
      data,
      revision: base.revision,
      action: "新增执行项",
    };
    const saved = await call("save", submission);
    const after = await call("read");
    console.log(
      version,
      current.status,
      current.error,
      saved.status,
      saved.error,
      after.revision,
    );
    if (saved.status !== 200) {
      assert.equal(after.revision, base.revision);
      assert.deepEqual(after.data, base.data);
    }
    for (const result of [current, saved]) {
      if (result.status === 200) continue;
      assert.ok(version < 6);
      assert.ok([409, 503].includes(result.status));
      assert.match(result.error, /升级|迁移/);
    }

    await migrate(version + 1, 7);
    if (saved.status !== 200)
      assert.equal((await call("save", submission)).status, 200);
    const recovered = await call("read", options);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.revision, base.revision + 1);
    assert.deepEqual(recovered.data, data);
    assert.equal((await call("save", submission)).status, 409);
    const identity = (node) =>
      store.one(
        "SELECT node FROM work_identities WHERE team=? AND project=? AND node=?",
        "demo",
        data.projects[0].id,
        node,
      );
    assert.equal((await identity("newitem"))?.node, "newitem");
    const next = structuredClone(data);
    next.projects[0].rootTasks.push({
      ...next.projects[0].rootTasks.at(-1),
      id: "afterupgrade",
    });
    assert.equal(
      (
        await call("save", {
          ...submission,
          revision: recovered.revision,
          data: next,
        })
      ).status,
      200,
    );
    assert.equal((await identity("afterupgrade"))?.node, "afterupgrade");
    assert.equal((await identity("newitem"))?.node, "newitem");
  });
