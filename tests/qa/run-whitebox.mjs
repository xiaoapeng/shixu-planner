// Isolate browser instances and databases. Timed soak, performance, upgrade,
// scheduling and coordination suites have separate entry points.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const suites = new Set(
  `
accept-sync calendar-history calendar-late calendar-offline calendar-read calendar-sync
calendar-undo-base child-sync complete-invalid confirm-author curve-external date-reset
decimal decimal-caret dependency-labels drag-close dual-sync effort-caret
estimate event-errors feedback feedback-equivalent feedback-space filters
forward free-preview frozen-choice hierarchy-continue hierarchy-unknown ime
invalid key-reading late-commit ledger-identical ledger-midnight ledger-stage
ledger-sync ledger-width load load-date markdown members
midnight-review mine-labels mode-cache multi-field offline-revert offline-undo
overhead overhead-scope paste-sync pending-review pending-snapshot pending-split
person-windows project-midnight rate-conflict redo-decimal release-conflict release-midnight
release-update release-withdraw reopen repair-limit repair-load repair-preset
restore-pending review-mixed review-refresh review-repeat risk-filter rotate
same-day-sync save-response split stalled-verify stream-poll summary-undo
switch-poll undo-history version-fields version-identities version-repair version-switch
work-response work-stall work-wakeup
`
    .trim()
    .split(/\s+/),
);
const engine = process.env.WB_ENGINE || "chromium";
if (!["chromium", "webkit", "firefox"].includes(engine))
  throw Error("未知浏览器 " + engine);
if (engine !== "chromium") suites.delete("ime");
const args = process.argv.slice(2);
const selected = args.length ? [...new Set(args)] : [...suites];
for (const name of selected)
  if (!suites.has(name)) throw Error(engine + " 不支持该用例 " + name);
const failures = [];
for (const name of selected) {
  console.log("▶", engine, name);
  const path = fileURLToPath(
    new URL("./whitebox-" + name + ".mjs", import.meta.url),
  );
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", path],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) failures.push(name);
}
console.log(
  engine,
  "通过",
  selected.length - failures.length,
  "/",
  selected.length,
);
if (failures.length) {
  console.error("失败", failures.join(" "));
  process.exitCode = 1;
}
