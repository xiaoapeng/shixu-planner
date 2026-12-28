import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { handle } from "../../src/server/service.ts";

const python = ["python3", "python"].find(
  (name) =>
    spawnSync(name, [
      "-I",
      "-c",
      "import sys; sys.exit(sys.version_info < (3, 7))",
    ]).status === 0,
);
const owner = { id: "owner", name: "组管理员" };
const editor = { id: "editor", name: "项目编辑" };

export async function replay(t) {
  assert.ok(python, "Skill 回归需要 Python 3.7 或更高版本，请安装后重新运行");
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2027-01-04T00:00:00Z"),
  });
  const db = connect(":memory:");
  const server = makeServer(db);
  t.after(() => {
    server.close();
    db.close();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  // Only fixture bootstrap uses the service directly. Count client successes below.
  await handle(db, owner, { op: "list" }, "");
  async function issue(user, scope, session = "") {
    const response = await handle(
      db,
      user,
      { op: "mint", scope, name: "隔离回放", days: 1 },
      session,
    );
    const { key } = await response.json();
    assert.ok(key);
    return key;
  }
  const writer = await issue(owner, "write");
  const dir = mkdtempSync(join(tmpdir(), "shixu-skill-"));
  const output = join(dir, "reader.token");
  const runner = fileURLToPath(new URL("./client_runner.py", import.meta.url));
  const client = spawn(python, ["-I", "-B", "-X", "utf8", runner], {
    cwd: new URL("../../skills/shixu-planner/", import.meta.url),
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      SHIXU_URL: "http://127.0.0.1:" + server.address().port,
      NO_PROXY: "*",
    },
    timeout: 30000,
    stdio: ["pipe", "pipe", "inherit"],
  });
  t.after(() => {
    client.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(client, "spawn");
  const replies = createInterface({ input: client.stdout });
  const lines = replies[Symbol.asyncIterator]();
  const passed = new Set();
  function as(token) {
    return async (body, { error, saveTo } = {}) => {
      client.stdin.write(
        JSON.stringify({ body, token, output: saveTo }) + "\n",
      );
      const line = await lines.next();
      assert.ok(!line.done, body.op + " 客户端异常退出或超时");
      const response = JSON.parse(line.value);
      if (error) {
        assert.match(response.error ?? "", error, body.op);
        return;
      }
      assert.ok(!response.error, body.op + " " + response.error);
      assert.ok(response.data);
      passed.add(body.op);
      return response.data;
    };
  }
  async function accounts() {
    const auth = await handle(
      db,
      owner,
      { op: "unlock", password: crypto.randomUUID() },
      "",
    );
    const session = auth.headers.get("set-cookie").split(";")[0].slice(3);
    return {
      admin: as(await issue(owner, "admin", session)),
      other: as(await issue(editor, "write")),
      id: editor.id,
    };
  }
  // Drop the reply only after the endpoint has completed its transaction.
  function dropNextReply() {
    server.prependOnceListener("request", (_req, res) => {
      res.end = () => res.destroy();
    });
  }
  return { query: as(writer), accounts, passed, as, output, dropNextReply };
}
