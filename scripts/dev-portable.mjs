// Always local: never inherit the operator's live database, URL, port or web build.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

process.env.SHIXU_STAGE = "development";
process.env.SHIXU_AUTH = "local";
const directory = resolve("work/development");
mkdirSync(directory, { recursive: true, mode: 0o700 });
process.env.SHIXU_DB = resolve(directory, "plans.sqlite");
await import("../portable/build.mjs");
const { connect } = await import("../portable/sqlite.mjs");
const { makeServer } = await import("../portable/server.mjs");
const db = connect(process.env.SHIXU_DB);
makeServer(db, { development: true }).listen(18787, "127.0.0.1", () =>
  console.log("时序开发环境 http://127.0.0.1:18787"),
);
