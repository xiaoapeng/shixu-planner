// Opt-in HTTPS for an IPv6 port forward. The router targets one stable ULA.
// Never expose the loopback workbench, HTTP redirect or certificate controls.
import { createServer } from "node:https";
import { isIPv6 } from "node:net";
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { guard, access } from "./access.mjs";
import { planEvents } from "./events.mjs";
import { serveFile } from "./server.mjs";
import { connect } from "./sqlite.mjs";

export function tlsOptions(hostname, cert, key) {
  if (
    !hostname ||
    hostname.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname)
  )
    throw Error("请指定完整的 HTTPS 域名");
  const leaf = new X509Certificate(cert);
  if (!leaf.checkHost(hostname, { subject: "never" }))
    throw Error("证书与访问域名不匹配");
  if (
    Date.parse(leaf.validFrom) > Date.now() ||
    Date.parse(leaf.validTo) <= Date.now()
  )
    throw Error("证书不在有效期内");
  return { cert, key, minVersion: "TLSv1.2" };
}

export function ipv6Server(
  db,
  { address, hostname, cert, key, port = 8789 },
  { events = planEvents(db), limits } = {},
) {
  if ((process.env.SHIXU_AUTH || "local") !== "local")
    throw Error("IPv6 入口仅支持独立账号模式");
  if (
    !isIPv6(address) ||
    !(address === "::1" || /^f[cd][0-9a-f]{2}:/i.test(address)) ||
    address.includes("%")
  )
    throw Error("请指定本机固定的 IPv6 ULA 地址");
  const route = access(db, events, serveFile, { allowSetup: false, limits });
  const server = createServer({
    ...tlsOptions(hostname, cert, key),
    headersTimeout: 15000,
    requestTimeout: 60000,
    handshakeTimeout: 10000,
  });
  server.once("close", () => events.stop());
  server.once("listening", () => {
    const origin = "https://" + hostname + ":" + server.address().port;
    const serve = (req, res, path) => route(req, res, path, origin);
    const main = guard(origin, serve);
    const landing = guard("https://" + hostname, serve);
    server.on("request", (req, res) => {
      // Some clients send the DNS name alone. Accept that spelling only
      // for the public login page over TLS with the configured SNI.
      if (
        req.method === "GET" &&
        req.url === "/" &&
        req.headers.host === hostname &&
        req.socket.servername === hostname &&
        !req.headers.cookie &&
        !req.headers.authorization
      )
        return landing(req, res);
      return main(req, res);
    });
  });
  return server.listen({ host: address, port, ipv6Only: true });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [, , address, hostname, chainFile, keyFile] = process.argv;
  if (!address || !hostname || !chainFile || !keyFile)
    throw Error("用法：ipv6.mjs <IPv6 ULA> <域名> <证书链> <私钥>");
  const credentials = () =>
    tlsOptions(hostname, readFileSync(chainFile), readFileSync(keyFile));
  const tls = credentials();
  const db = connect(resolve(process.env.SHIXU_DB || "data/plans.sqlite"));
  const server = ipv6Server(db, { address, hostname, ...tls });
  server.once("listening", () =>
    console.log("时序 IPv6 https://" + hostname + ":8789/"),
  );
  process.on("SIGHUP", () => {
    try {
      server.setSecureContext(credentials());
    } catch {
      console.error("证书更新失败，已保留当前证书");
    }
  });
}
