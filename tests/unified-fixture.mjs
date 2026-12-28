import { execFileSync } from "node:child_process";

export function testConfig() {
  const ip = "127.0.0.1";
  const hostname = "planner.test";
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
      "1",
      "-subj",
      "/CN=" + hostname,
      "-addext",
      "subjectAltName=DNS:" + hostname,
      "-keyout",
      "-",
      "-out",
      "-",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const ports = { desktop: 0, phone: 0, control: 0, redirect: 0, ipv6: 0 };
  return { ip, address: "::1", hostname, cert: pem, key: pem, ports };
}
