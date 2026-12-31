import { useMemo, useState } from "react";
import { fmt, key, type Model } from "../domain/plan";
import { workLabels } from "../domain/workLabels";
import { Select } from "./common";

// The cells already account for reservations, released slots and overhead.
// A day freed entirely by the proposal has no entry in the next model.
export function ConflictDayReview({
  before,
  after,
  owner,
}: {
  before: Model;
  after: Model;
  owner: string;
}) {
  const rows = useMemo(
    () =>
      before.conflicts
        .filter((c) => c.person.id === owner)
        .map((c) => {
          const next = after.cells.get(key(owner, c.day));
          const used = next?.used ?? 0;
          return { c, next, used, excess: fmt(Math.max(0, used - c.limit)) };
        }),
    [before, after, owner],
  );
  const remaining = rows.filter((x) => x.excess > 0);
  const [picked, select] = useState("");
  const row = rows.find((x) => x.c.day === picked) ?? remaining[0] ?? rows[0];
  const labels = useMemo(
    () => (rows.length ? workLabels(before) : null),
    [before, rows],
  );
  if (!row || !labels) return null;
  const { c, next, used } = row;
  const entries = new Map(
    c.items.map(({ item, load }) => [item.task.id, { from: load, to: 0 }]),
  );
  for (const { item, load } of next?.items ?? []) {
    const id = item.task.id;
    const change = entries.get(id) ?? { from: 0, to: 0 };
    change.to = load;
    entries.set(id, change);
  }
  const changes = Array.from(entries).filter(([, v]) => v.from !== v.to);
  const retained = Array.from(entries).filter(([, v]) => v.from === v.to);
  function title(id: string) {
    const label = labels!.get(id)!;
    return label.repeated
      ? label.path
      : before.items.get(id)!.project.name + " / " + label.name;
  }
  return (
    <section className="coordDaily" aria-label="冲突日投入">
      <div className="coordDailyTitle">
        <strong>冲突日投入</strong>
        <span>已消除 {rows.length - remaining.length} 天</span>
        {!!remaining.length && (
          <span className="red">
            剩余 {remaining.length} 天 · 仍超出{" "}
            {fmt(remaining.reduce((s, x) => s + x.excess, 0))} 人日
          </span>
        )}
      </div>
      <div className="coordDaySelect">
        <Select
          aria-label="核对冲突日"
          value={c.day}
          onChange={(e) => select(e.target.value)}
        >
          {rows.map(({ c, excess }) => (
            <option key={c.day} value={c.day}>
              {c.day} · {excess ? "超出 " + excess + " 人日" : "已消除"}
            </option>
          ))}
        </Select>
        <span role="status">
          当日合计 {c.used} → {used} 人日 <small>可用 {c.limit} 人日</small>
        </span>
      </div>
      {changes.map(([id, v]) => (
        <div key={id} className="coordDayChange">
          <span>{title(id)}</span>
          <b>
            {v.from} → {v.to} 人日
          </b>
        </div>
      ))}
      {!!retained.length && (
        <details className="coordRetained" key={c.day} open={!changes.length}>
          <summary>投入不变 · {retained.length} 项</summary>
          {retained.map(([id, v]) => (
            <div key={id} className="coordDayChange">
              <span>{title(id)}</span>
              <b>{v.from} 人日</b>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
