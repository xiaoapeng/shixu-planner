// One independent installation. Bind each listener to its original interface;
// never infer access policy or the public hostname from a request.
import { once } from "node:events";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loginLimits } from "./access.mjs";
import { createHealth } from "./health.mjs";
import { planEvents } from "./events.mjs";
import { ipv6Server, tlsOptions } from "./ipv6.mjs";
import { mobileServers, redirectServer } from "./mobile.mjs";
import { makeServer } from "./server.mjs";
import { connect } from "./sqlite.mjs";

const loopback = "127.0.0.1";

function drain(server, sockets, drainMs) {
  return new Promise((done) => {
    // HTTP closeAllConnections does not cover unfinished TLS handshakes.
    const timeout = setTimeout(() => {
      for (const socket of sockets) socket.destroy();
    }, drainMs);
    timeout.unref();
    server.close(() => {
      clearTimeout(timeout);
      done();
    });
  });
}

// The caller owns the database. With no retry delay, startup is all-or-nothing.
export async function startUnified(db, options) {
  const {
    ip,
    address,
    hostname,
    ports = {},
    retryMs = 0,
    drainMs = 4000,
    credentials = () => ({ cert: options.cert, key: options.key }),
  } = options;
  if ((process.env.SHIXU_AUTH || "local") !== "local")
    throw Error("统一入口仅支持本地独立账号模式");

  const events = planEvents(db);
  const limits = loginLimits();
  const channel = () => ({ events: events.channel(), limits });
  const health = createHealth(db, { service: () => service, limits });
  const servers = new Map();
  function track(server) {
    health.observe(server);
    const sockets = new Set();
    servers.set(server, sockets);
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    server.once("close", () => servers.delete(server));
    return server;
  }
  const desktop = track(makeServer(db, { ...channel(), health }));
  const timers = new Set();
  const starting = new Set();
  let closing;
  const service = {
    desktop,
    close() {
      return (closing ??= shutdown());
    },
    reload() {
      const { cert, key } = credentials();
      if (!service.ipv6?.listening) throw Error("IPv6 尚未启动");
      service.ipv6.setSecureContext(tlsOptions(hostname, cert, key));
    },
  };

  async function shutdown() {
    for (const timer of timers) clearTimeout(timer);
    await Promise.allSettled(starting);
    health.stop();
    events.stop();
    await Promise.all(
      [...servers].map(([server, sockets]) => drain(server, sockets, drainMs)),
    );
  }

  async function startMobile() {
    const mobile = mobileServers(db, ip, ports.phone, ports.control, channel());
    const { phone, control, certificate } = mobile;
    track(phone);
    track(control);
    let redirect;
    try {
      phone.listen(ports.phone ?? 8789, ip);
      await once(phone, "listening");
      redirect = track(redirectServer(ip, phone.address().port));
      redirect.listen(ports.redirect ?? 8787, ip);
      await once(redirect, "listening");
      control.listen(ports.control ?? 8790, loopback);
      await once(control, "listening");
    } catch (error) {
      mobile.stop();
      redirect?.close();
      throw error;
    }
    control.once("close", () => {
      if (!closing) service.mobileStopped = true;
      if (redirect.listening) redirect.close();
    });
    Object.assign(service, { phone, control, redirect, certificate });
  }

  async function startPublic() {
    const { cert, key } = credentials();
    const ipv6 = ipv6Server(
      db,
      { address, hostname, cert, key, port: ports.ipv6 },
      channel(),
    );
    try {
      await once(ipv6, "listening");
    } catch (error) {
      ipv6.close();
      throw error;
    }
    track(ipv6);
    service.ipv6 = ipv6;
  }

  // Addresses may not have been assigned yet at login. Retry only the missing
  // listener group. A deliberate stop from the control page stays stopped.
  async function start(name, launch) {
    const task = launch();
    starting.add(task);
    try {
      await task;
      if (retryMs) console.log("时序入口已启动", name);
    } catch (error) {
      if (!retryMs) throw error;
      if (closing) return;
      console.error(
        "入口暂不可用，稍后重试",
        name,
        error.code || error.message,
      );
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!closing) void start(name, launch);
      }, retryMs);
      timers.add(timer);
    } finally {
      starting.delete(task);
    }
  }

  try {
    desktop.listen(ports.desktop ?? 8787, loopback);
    await once(desktop, "listening");
    await start("LAN", startMobile);
    await start("IPv6", startPublic);
    return service;
  } catch (error) {
    await service.close();
    throw error;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [, , ip, address, hostname, chainFile, keyFile] = process.argv;
  if (!ip || !address || !hostname || !chainFile || !keyFile)
    throw Error(
      "用法：unified.mjs <私有 IPv4> <IPv6 ULA> <域名> <证书链> <私钥>",
    );
  const filename = resolve(process.env.SHIXU_DB || "data/plans.sqlite");
  const existing = statSync(filename, { throwIfNoEntry: false });
  if (!existing?.isFile() || !existing.size)
    throw Error("请指定已有数据库。新站点请先通过本机工作台初始化");
  const instanceId = process.env.SHIXU_INSTANCE_ID;
  const db = connect(filename, {
    requireExisting: true,
    instanceId,
    allowLegacy: instanceId === undefined,
  });
  const service = await startUnified(db, {
    ip,
    address,
    hostname,
    retryMs: 30000,
    credentials: () => ({
      cert: readFileSync(chainFile),
      key: readFileSync(keyFile),
    }),
  });
  console.log("时序 http://127.0.0.1:8787");
  process.on("SIGHUP", () => {
    try {
      service.reload();
      console.log("IPv6 证书已更新");
    } catch {
      console.error("证书更新失败，原有服务保持不变");
    }
  });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    await service.close();
    db.close();
  }
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
