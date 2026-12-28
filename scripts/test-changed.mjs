import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { posix } from "node:path";
import { parseArgs } from "node:util";

const skill = "tests/skill.test.mjs";
const instructions = "skills/shixu-planner/SKILL.md";
const guide = "public/api-guide.md";

function changedFiles(base) {
  const git = (command, ...args) =>
    execFileSync("git", [command, "-z", ...args, "--"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    })
      .split("\0")
      .filter(Boolean);
  try {
    if (!base || base.startsWith("-")) return null;
    // Keep the two diffs separate even when unstaged edits undo staged edits.
    const diff = ["diff", "--name-only", "--no-renames"];
    return new Set([
      ...git(...diff, "--cached", "--merge-base", base),
      ...git(...diff),
      ...git("ls-files", "--others", "--exclude-standard"),
    ]);
  } catch {
    return null;
  }
}

// Node tests use explicit file extensions, including in dynamic imports.
// Scan only their local dependency graph. Never execute application code here.
function importers(tests) {
  const ts = createRequire(import.meta.url)("typescript");
  const files = new Set(tests);
  const parents = new Map();
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const { importedFiles } = ts.preProcessFile(source, true, true);
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith(".") || !/\.[cm]?[jt]sx?$/.test(fileName))
        continue;
      const path = posix.join(posix.dirname(file), fileName);
      if (!parents.has(path)) parents.set(path, new Set());
      parents.get(path).add(file);
      files.add(path);
    }
  }
  return parents;
}

export function selectTests(changes) {
  const all = readdirSync("tests")
    .filter((name) => name.endsWith(".test.mjs"))
    .map((name) => "tests/" + name)
    .sort();
  if (!all.includes(skill)) throw Error("缺少 " + skill + "，无法核对助手回归");
  const full = (reason) => ({ tests: all, reason });
  if (!changes) return full("无法获取 Git 变更，请检查仓库与基准");
  const selected = new Set();
  const modules = new Set();
  for (const file of changes) {
    if (all.includes(file)) {
      selected.add(file);
      continue;
    }
    // Additional checks that read files directly or use the HTTP client.
    if (/^(skills\/shixu-planner|tests\/skill)\//.test(file)) {
      selected.add(skill);
      if (file === instructions) selected.add("tests/readme.test.mjs");
      continue;
    }
    if (
      file.startsWith("docs/") ||
      ["README.md", "AGENTS.md", "portable/docs.css", guide].includes(file)
    ) {
      if (file === guide) selected.add(skill);
      selected.add("tests/readme.test.mjs");
      selected.add("tests/product-copy.test.mjs");
      continue;
    }
    if (
      /^(src\/ui|app)\/.*\.(css|tsx)$/.test(file) ||
      file === "portable/main.jsx"
    ) {
      selected.add("tests/product-copy.test.mjs");
      continue;
    }
    if (file === "scripts/test-changed.mjs" || !/\.[cm]?[jt]s$/.test(file))
      return full("无法判断影响范围 " + file);
    if (file.startsWith("src/ui/")) selected.add("tests/product-copy.test.mjs");
    if (/^src\/(domain|server)\//.test(file)) selected.add(skill);
    if (file.startsWith("src/domain/"))
      selected.add("tests/architecture.test.mjs");
    modules.add(file);
  }
  if (modules.size) {
    let parents;
    try {
      parents = importers(all);
    } catch {
      return full("无法读取单测依赖");
    }
    for (const file of modules) {
      if (all.includes(file)) selected.add(file);
      else if (!parents.has(file) && !file.startsWith("src/ui/"))
        return full("无法判断影响范围 " + file);
      for (const parent of parents.get(file) ?? []) modules.add(parent);
    }
  }
  if ([...selected].some((file) => !all.includes(file)))
    return full("缺少关联测试");
  return { tests: [...selected].sort() };
}

if (process.argv[1] === import.meta.filename) {
  const start = performance.now();
  const { values } = parseArgs({
    options: {
      base: { type: "string", default: "HEAD" },
      list: { type: "boolean" },
    },
  });
  const changes = changedFiles(values.base);
  if (changes?.has(instructions))
    console.error("SKILL.md 已变更，请人工抽检助手行为。本命令不会调用模型。");
  if (
    changes &&
    [...changes].some((file) =>
      /^(src\/ui\/|app\/|portable\/main\.jsx|tests\/browser\/)/.test(file),
    )
  )
    console.error(
      "本命令仅运行 Node 单测，界面交互请另按 docs/acceptance.md 验收。",
    );
  const { tests, reason } = selectTests(changes);
  if (reason) console.error("全量回退 ·", reason);
  if (!tests.length) console.error("没有变更，跳过单测");
  else if (values.list) console.log(tests.join("\n"));
  else {
    console.error("运行", tests.length, "个单测文件");
    const result = spawnSync(
      process.execPath,
      ["--experimental-strip-types", "--test", "--test-reporter=dot", ...tests],
      { stdio: "inherit" },
    );
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    console.error(
      process.exitCode ? "单测失败" : "单测通过",
      "·",
      ((performance.now() - start) / 1000).toFixed(2),
      "秒",
    );
  }
}
