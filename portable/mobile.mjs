import { createServer as http } from "node:http";
import { createServer as https } from "node:https";
import { X509Certificate } from "node:crypto";
import { access, guard, body, page } from "./access.mjs";
export { phoneRequest } from "./access.mjs";
import { execFileSync } from "node:child_process";
import { isIPv4 } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serveFile } from "./server.mjs";
import { planEvents } from "./events.mjs";
import { connect } from "./sqlite.mjs";
export function redirectTarget(ip, method, url, phonePort = 8789) {
  if (method !== "GET" || !/^\/(?:\?|$)/.test(url)) return null;
  return (
    "https://" +
    ip +
    ":" +
    phonePort +
    "/" +
    new URL(url, "http://localhost").search
  );
}
export function redirectServer(ip, phonePort = 8789) {
  return http((req, res) => {
    const location = redirectTarget(ip, req.method, req.url, phonePort);
    if (!location || req.headers.host !== ip + ":" + req.socket.localPort)
      return res.writeHead(403).end();
    res.writeHead(302, { location, "cache-control": "no-store" }).end();
  });
}
export function mobileServers(
  db,
  ip,
  phonePort = 8789,
  localPort = 8790,
  { events = planEvents(db), limits } = {},
) {
  if (
    !isIPv4(ip) ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.0\.1$)/.test(ip) ||
    (process.env.SHIXU_AUTH || "local") !== "local"
  )
    throw Error("仅支持本地独立模式和私有 IPv4 地址");
  let mobile = "https://" + ip + ":" + phonePort,
    local = "http://127.0.0.1:" + localPort;
  const pem = execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-days",
      "365",
      "-subj",
      "/CN=Shixu",
      "-addext",
      "subjectAltName=IP:" + ip,
      "-keyout",
      "-",
      "-out",
      "-",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const certificate = new X509Certificate(pem);
  const fingerprint = certificate.fingerprint256;
  const route = access(db, events, serveFile, { limits });
  const phone = https({ key: pem, cert: pem, minVersion: "TLSv1.2" });
  phone.once("listening", () => {
    mobile = "https://" + ip + ":" + phone.address().port;
    phone.on(
      "request",
      guard(mobile, (req, res, path) => route(req, res, path, mobile)),
    );
  });
  const control = http();
  control.once("listening", () => {
    local = "http://127.0.0.1:" + control.address().port;
    control.on(
      "request",
      guard(local, async (req, res, path) => {
        if (path !== "/") return res.writeHead(404).end();
        if (req.method === "POST") {
          const f = new URLSearchParams(await body(req, 1024));
          if (f.get("action") !== "stop") return res.writeHead(403).end();
          page(res, "<p>手机入口已关闭。本机服务继续运行。</p>");
          stop();
          return;
        }
        page(
          res,
          `<p>在可信 Wi-Fi 上打开</p><strong>${mobile}/</strong><p>请先核对手机上的自签名证书 SHA-256 指纹，再登录。无法核对或不一致时请停止连接。</p><small>${fingerprint}</small>
    <p>已有账号可直接登录。新用户可申请注册，等待管理员审批，也可凭邀请码注册。个人设备配对已停用。</p>
    <form method="post"><button class="stop" name="action" value="stop">关闭手机入口</button></form>`,
        );
      }),
    );
  });
  function stop() {
    events.stop();
    for (const server of [phone, control]) {
      server.close();
      server.closeIdleConnections();
    }
  }
  return {
    phone,
    control,
    stop,
    get local() {
      return local;
    },
    get mobile() {
      return mobile;
    },
    certificate,
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const db = connect(resolve(process.env.SHIXU_DB || "data/plans.sqlite"));
  const ip = process.argv[2];
  const { phone, control, local, mobile } = mobileServers(db, ip);
  const redirect = redirectServer(ip);
  control.once("close", () => redirect.close());
  redirect.listen(8787, ip);
  control.listen(8790, "127.0.0.1", () =>
    phone.listen(8789, ip, () =>
      console.log("电脑证书页", local, "手机入口", mobile),
    ),
  );
}
