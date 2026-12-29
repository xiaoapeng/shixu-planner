import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { webPath } from "./web-path.mjs";

const web = fileURLToPath(new URL(webPath, import.meta.url));
const names = ["desktop", "phone", "redirect", "control", "ipv6"];

function hasAssets(dir) {
  try {
    const html = readFileSync(join(dir, "index.html"), "utf8");
    const files = Array.from(
      html.matchAll(/(?:src|href)=["']\/assets\/([\w.-]+\.(?:js|css))["']/g),
      (match) => match[1],
    );
    return (
      files.some((file) => file.endsWith(".js")) &&
      files.some((file) => file.endsWith(".css")) &&
      [
        ...files.map((file) => "assets/" + file),
        "api-guide.md",
        "shixu-planner.zip",
      ].every((file) => {
        const path = join(dir, file);
        accessSync(path, constants.R_OK);
        const info = statSync(path);
        return info.isFile() && info.size > 0;
      })
    );
  } catch {
    return false;
  }
}

async function hasDatabase(db) {
  try {
    // Check the real tables without loading any plan or credential into the report.
    const row = await db.one(
      "SELECT EXISTS(SELECT 1 FROM teams), EXISTS(SELECT 1 FROM security)",
    );
    return !!row;
  } catch {
    return false;
  }
}

export function createHealth(
  db,
  { service, limits, dir = web, slowMs = 1000 },
) {
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();
  let cpu = process.cpuUsage(),
    previous = performance.now();
  const metrics = {
    requests: 0,
    active: 0,
    slowRequests: 0,
    maxRequestMs: 0,
    cpuPercent: 0,
    eventLoopP99Ms: 0,
    eventLoopMaxMs: 0,
  };
  // Sample independently of probes. One fully busy core is 100%.
  const timer = setInterval(() => {
    const now = performance.now(),
      current = process.cpuUsage();
    const used = current.user - cpu.user + current.system - cpu.system;
    metrics.cpuPercent = Math.round(used / (now - previous)) / 10;
    metrics.eventLoopP99Ms = Math.round(lag.percentile(99) / 1e6);
    metrics.eventLoopMaxMs = Math.round(lag.max / 1e6);
    lag.reset();
    cpu = current;
    previous = now;
  }, 5000);
  timer.unref();

  function observe(server) {
    server.prependListener("request", (req, res) => {
      // Long-lived event streams and the watchdog itself distort latency counts.
      if (/^\/(healthz|api\/events)(?:\?|$)/.test(req.url)) return;
      const start = performance.now();
      metrics.active++;
      res.once("close", () => {
        const elapsed = performance.now() - start;
        metrics.active--;
        metrics.requests++;
        if (elapsed >= slowMs) metrics.slowRequests++;
        metrics.maxRequestMs = Math.max(
          metrics.maxRequestMs,
          Math.round(elapsed),
        );
      });
    });
  }

  async function handle(req, res) {
    res.setHeader("cache-control", "private, no-store");
    res.setHeader("x-content-type-options", "nosniff");
    const host = "127.0.0.1:" + req.socket.localPort;
    if (
      req.method !== "GET" ||
      req.url !== "/healthz" ||
      req.socket.localAddress !== "127.0.0.1" ||
      req.socket.remoteAddress !== "127.0.0.1" ||
      req.headers.host !== host ||
      (req.headers.origin !== undefined &&
        req.headers.origin !== "http://" + host)
    )
      return res.writeHead(403).end();

    const current = service();
    const listeners = Object.fromEntries(
      names.map((key) => [key, !!current[key]?.listening]),
    );
    const mobileStopped = !!current.mobileStopped;
    const database = await hasDatabase(db);
    const assets = hasAssets(dir);
    const ok = listeners.desktop && database && assets;
    const lan =
      mobileStopped ||
      (listeners.phone && listeners.redirect && listeners.control);
    const status = !ok
      ? "unhealthy"
      : lan && listeners.ipv6
        ? "ok"
        : "degraded";
    const release = process.env.SHIXU_RELEASE || "";
    res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ok,
        status,
        database,
        assets,
        listeners,
        mobileStopped,
        release: /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(release)
          ? release
          : "development",
        metrics: {
          ...metrics,
          uptimeSec: Math.floor(process.uptime()),
          rssBytes: process.memoryUsage.rss(),
          loginActive: limits.active,
          loginQueued: limits.queued ?? 0,
          loginBusy: limits.busy ?? 0,
          loginRateLimited: limits.rateLimited ?? 0,
        },
      }),
    );
  }

  return {
    observe,
    handle,
    stop() {
      clearInterval(timer);
      lag.disable();
    },
  };
}
