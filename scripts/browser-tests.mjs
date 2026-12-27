// Run each suite in a fresh process. Some suites share fixed loopback ports.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const directory = new URL("../tests/browser/", import.meta.url);
// These touch and layout helpers run inside the collaboration suite.
const helpers = new Set(["touch.mjs", "mobile-layout.mjs"]);
const suites = readdirSync(directory)
  .filter((name) => name.endsWith(".mjs") && !helpers.has(name))
  .sort();
if (!suites.length) throw Error("未找到浏览器验收脚本");
suites.push("../qa/handoff.mjs");
const failed = [];
for (const name of suites) {
  console.log("\n▶", name);
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", fileURLToPath(new URL(name, directory))],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) failed.push(name);
}
console.log("通过", suites.length - failed.length, "/", suites.length);
if (failed.length) {
  console.error("失败", failed.join(", "));
  process.exitCode = 1;
}
