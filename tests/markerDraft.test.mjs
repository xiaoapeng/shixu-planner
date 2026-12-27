import { test } from "node:test";
import assert from "node:assert/strict";
import {
  suggestDate,
  markerError,
  readyMarkers,
} from "../src/ui/markerDraft.ts";
const item = (date, name = "阶段") => ({ date, name, id: date, color: 0 });
const p = {
  from: "2027-01-04",
  to: "2027-01-12",
  phases: [item("2027-01-04"), item("2027-01-11")],
  marks: [],
};
test("阶段建议日优先工作日，跳过已有起点，保留补班且不会越界", () => {
  assert.equal(suggestDate("phase", p, [], {}), "2027-01-05");
  assert.equal(suggestDate("phase", p, [item("2027-01-08")], {}), "2027-01-12");
  assert.equal(
    suggestDate("phase", p, [item("2027-01-08")], { "2027-01-09": true }),
    "2027-01-09",
  );
  assert.equal(suggestDate("phase", p, [item("2027-01-12")], {}), "");
  assert.equal(suggestDate("mark", p, [item("2027-01-12")], {}), "2027-01-13");
  assert.equal(suggestDate("mark", p, [item("2099-12-31")], {}), "");
});
test("阶段不能重叠或越界，允许不同里程碑同日和周期外，原始数据不变", () => {
  const a = item("2027-01-05", " A "),
    b = { ...item(a.date, "B"), id: "b" };
  assert.ok(markerError("phase", p, [a, b], b));
  assert.ok(markerError("phase", p, [], item(p.from)));
  assert.ok(markerError("phase", p, [], item("2027-01-13")));
  assert.equal(markerError("mark", p, [a, b], b), "");
  assert.equal(markerError("mark", p, [], item("2027-01-13")), "");
  assert.deepEqual(readyMarkers([a, item("2027-01-06", "")]), [
    item(a.date, "A"),
  ]);
  assert.equal(a.name, " A ");
});
test("多行名称和表格日期粘贴保留行序，错误行不静默跳过", async () => {
  const { parseMarkers } = await import("../src/ui/markerDraft.ts");
  assert.deepEqual(parseMarkers("开发\t2027/1/5\r\n联调\t2027-01-08\r\n"), [
    { name: "开发", date: "2027-01-05" },
    { name: "联调", date: "2027-01-08" },
  ]);
  assert.deepEqual(parseMarkers("开发\n联调"), [
    { name: "开发" },
    { name: "联调" },
  ]);
  assert.match(parseMarkers("开发\n联调\t2027-02-30"), /第 2 行/);
  assert.match(parseMarkers("开发\n\t2027-01-06"), /第 2 行/);
  assert.match(parseMarkers("开发\t2027-01-05\t备注"), /第 1 行/);
});
