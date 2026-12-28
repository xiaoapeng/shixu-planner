import { webPath } from "./web-path.mjs";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { readFileSync } from "node:fs";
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
