import { build } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
await build({
  configFile: false,
  define: { "process.env.NEXT_PUBLIC_PORTABLE": JSON.stringify("true") },
  root: path.resolve("portable"),
  plugins: [react()],
  publicDir: path.resolve("public"),
  css: { postcss: { plugins: [] } },
  build: { outDir: "web", emptyOutDir: true },
});
