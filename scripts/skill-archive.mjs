import { readFileSync, writeFileSync } from "node:fs";
import { zipSync } from "fflate";

// Keep local credentials, caches and any unrelated files out of both downloads.
export const skillFiles = [
  "skills/shixu-planner/SKILL.md",
  "skills/shixu-planner/agents/openai.yaml",
  "skills/shixu-planner/assets/icon.svg",
  "skills/shixu-planner/references/api.md",
  "skills/shixu-planner/scripts/client.py",
];

export function skillArchive() {
  const entries = {};
  for (const path of skillFiles)
    entries[path.slice("skills/".length)] = readFileSync(
      new URL("../" + path, import.meta.url),
    );
  return zipSync(entries, { mtime: new Date(2000, 0, 1) });
}

export function writeSkillArchive() {
  writeFileSync(new URL("../public/shixu-planner.zip", import.meta.url), skillArchive());
}
