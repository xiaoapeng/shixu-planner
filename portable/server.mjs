import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { endpoint } from "../src/server/service.ts";
import { connect } from "./sqlite.mjs";
import { identity } from "./identity.mjs";
const dir = fileURLToPath(new URL("web/", import.meta.url));
const types = {
  ".js": "text/javascript",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8",
};
export function makeServer(db) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (url.pathname === "/api/plan" && req.method === "POST") {
        let length = 0;
        const chunks = [];
        for await (const buf of req) {
          length += buf.length;
          if (length > 3000000) {
            res.writeHead(413).end();
            return;
          }
          chunks.push(buf);
        }
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers))
          if (typeof v === "string") headers.set(k, v);
        if (process.env.SHIXU_AUTH === "proxy") url.protocol = "https:";
        const response = await endpoint(
          new Request(url, {
            method: "POST",
            headers,
            body: Buffer.concat(chunks),
          }),
          db,
          identity(req.headers),
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      const path = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (
        !/^(index\.html|favicon\.svg|api-guide\.md|assets\/[\w.-]+)$/.test(
          path,
        ) ||
        !types[extname(path)]
      ) {
        res.writeHead(404).end();
        return;
      }
      const body = readFileSync(resolve(dir, path));
      res.setHeader("Content-Type", types[extname(path)]);
      res.end(body);
    } catch {
      res.writeHead(500).end("Request failed");
    }
  });
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const filename = resolve(process.env.SHIXU_DB || "data/plans.sqlite");
  mkdirSync(dirname(filename), { recursive: true });
  const port = Number(process.env.PORT || 8787);
  makeServer(connect(filename)).listen(port, "127.0.0.1", () =>
    console.log("时序 http://127.0.0.1:" + port),
  );
}
