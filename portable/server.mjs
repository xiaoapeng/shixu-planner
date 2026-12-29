import { webPath, compressibleAsset } from "./web-path.mjs";
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { endpoint } from "../src/server/service.ts";
import { connect } from "./sqlite.mjs";
import { planEvents } from "./events.mjs";
import { identity } from "./identity.mjs";
import { access, guard } from "./access.mjs";
const dir = fileURLToPath(new URL(webPath, import.meta.url));
const types = {
  ".js": "text/javascript",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8",
};
export function makeServer(
  db,
  { events = planEvents(db), limits, health, development = false } = {},
) {
  const route = access(db, events, serveFile, { limits, development });
  const server = createServer(async (req, res) => {
    try {
      if (
        (process.env.SHIXU_AUTH || "local") === "local" &&
        !/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(
          req.headers.host || "",
        )
      ) {
        res.writeHead(403).end();
        return;
      }
      const url = new URL(req.url, "http://localhost");
      const local = (process.env.SHIXU_AUTH || "local") === "local";
      if (local && health && url.pathname === "/healthz")
        return await health.handle(req, res);
      const tokenRequest =
        url.pathname === "/api/plan" &&
        req.method === "POST" &&
        (req.headers["x-shixu-token"] || req.headers.authorization);
      if (local && !tokenRequest) {
        const origin = "http://" + req.headers.host;
        return await guard(origin, (request, response, path) =>
          route(request, response, path, origin),
        )(req, res);
      }
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (url.pathname === "/api/events" && req.method === "GET") {
        const user = identity(req.headers);
        return await events.open(
          res,
          url.searchParams.get("group"),
          () => user,
        );
      }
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
          local ? db.scoped() : db,
          local ? null : identity(req.headers),
          local,
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      serveFile(res, url.pathname);
    } catch {
      res.writeHead(500).end("Request failed");
    }
  });
  const close = server.close.bind(server);
  server.close = (callback) => {
    events.stop();
    return close(callback);
  };
  return server;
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

function acceptsGzip(header = "") {
  return header.split(",").some((part) => {
    const m =
      /^gzip(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(
        part.trim(),
      );
    return m && Number(m[1] ?? 1) > 0;
  });
}
export function serveFile(res, pathname) {
  const path = pathname === "/" ? "index.html" : pathname.slice(1);
  if (path === "shixu-planner.zip") {
    const body = readFileSync(resolve(dir, path));
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="shixu-planner.zip"',
      "Cache-Control": "no-store",
    });
    return res.end(body);
  }
  if (
    !/^(index\.html|favicon\.svg|api-guide\.md|assets\/[\w.-]+)$/.test(path) ||
    !types[extname(path)]
  ) {
    res.writeHead(404).end();
    return;
  }
  let body;
  if (compressibleAsset.test(path)) {
    res.setHeader("Vary", "Accept-Encoding");
    if (acceptsGzip(res.req?.headers["accept-encoding"])) {
      try {
        body = readFileSync(resolve(dir, path + ".gz"));
        res.setHeader("Content-Encoding", "gzip");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  body ??= readFileSync(resolve(dir, path));
  res.setHeader("Content-Type", types[extname(path)]);
  res.end(body);
}
