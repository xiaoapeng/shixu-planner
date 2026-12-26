// Create a portable source distribution without user data or deployment identity.
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
const staging = "outputs/source";
mkdirSync(staging + "/.openai", { recursive: true });
writeFileSync(
  staging + "/.openai/hosting.json",
  JSON.stringify({ d1: "DB", r2: null }),
);
const files = [
  "README.md",
  "AGENTS.md",
  ".gitignore",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "cloudflare-env.d.ts",
  "next.config.ts",
  "vite.config.ts",
  "postcss.config.mjs",
  "eslint.config.mjs",
  "drizzle.config.ts",
  "db",
  "drizzle",
  "src",
  "public",
  "docs",
  "scripts",
  "worker",
  "lib",
  "vendor",
  "portable",
  "tests",
  "skills/shixu-planner/SKILL.md",
  "skills/shixu-planner/agents/openai.yaml",
  "skills/shixu-planner/assets/icon.svg",
  "skills/shixu-planner/references/api.md",
  "skills/shixu-planner/scripts/client.py",
  "app",
];
const out = "outputs/shixu-source.tar.gz";
execFileSync("tar", [
  "-czf",
  out,
  "--exclude=portable/web",
  "--exclude=app/qa",
  "--exclude=archive.generated.ts",
  "--exclude=.env*",
  "--exclude=*.sqlite*",
  "--exclude=*.pem",
  "--exclude=*.token",
  "--exclude=__pycache__",
  "--exclude=.venv",
  "--exclude=*.pyc",
  "--exclude=*.key",
  "--exclude=.dev.vars*",
  ...files,
  "-C",
  staging,
  ".openai/hosting.json",
]);
const payload = readFileSync(out);
writeFileSync(
  "app/api/source/archive.generated.ts",
  'export const source: string = "' + payload.toString("base64") + '"\n',
);
console.log(out, payload.length);
