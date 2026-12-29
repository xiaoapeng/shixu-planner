import { webPath, compressibleAsset } from "./web-path.mjs";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { renderDocs } from "./docs.mjs";
import { writeSkillArchive } from "../scripts/skill-archive.mjs";
writeSkillArchive();
await build({
  configFile: false,
  define: { "process.env.NEXT_PUBLIC_PORTABLE": JSON.stringify("true") },
  root: path.resolve("portable"),
  plugins: [
    react(),
    {
      name: "shixu-docs",
      generateBundle() {
        const pages = renderDocs();
        pages.set(
          "docs.css",
          readFileSync(new URL("./docs.css", import.meta.url)),
        );
        for (const [name, source] of pages) {
          this.emitFile({ type: "asset", fileName: "assets/" + name, source });
        }
      },
    },
  ],
  publicDir: path.resolve("public"),
  css: { postcss: { plugins: [] } },
  build: {
    outDir: webPath,
    emptyOutDir: true,
  },
});

// Compress once at build time, including the standalone worker chunk.
const assets = new URL(webPath + "assets/", import.meta.url);
for (const name of readdirSync(assets)) {
  if (!compressibleAsset.test("assets/" + name)) continue;
  const bytes = readFileSync(new URL(name, assets));
  writeFileSync(new URL(name + ".gz", assets), gzipSync(bytes, { level: 9 }));
}
