import test from "node:test";
import { execFileSync } from "node:child_process";

test("发布目录隔离、备份恢复、回退和连续故障保护", () => {
  execFileSync("python3", ["-IB", "tests/production_test.py"], {
    timeout: 15000,
    stdio: ["ignore", "pipe", "pipe"],
  });
});
