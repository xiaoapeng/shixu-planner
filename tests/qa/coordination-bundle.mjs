// Run after npm run build. Hosted builds can resolve import.meta.url to
// a local file URL even when the Worker asset itself was emitted correctly.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = "dist/client";
const scripts = readdirSync(root, { recursive: true }).filter((f) =>
  f.endsWith(".js"),
);
const worker = scripts.find((path) => /recommend\.worker-.*\.js$/.test(path));
assert.ok(worker, "客户端没有生成协调排期计算脚本");
const entry = scripts
  .map((path) => readFileSync(join(root, path), "utf8"))
  .find((js) => js.includes("/" + worker));
assert.ok(entry, "客户端没有引用计算脚本");
const index = entry.indexOf("/" + worker);
const snippet = entry.slice(index, index + worker.length + 64);
assert.ok(!snippet.includes("file:///"), "后台试排地址不能以本地文件为基准");
console.log("托管版协调排期脚本地址通过校验");
