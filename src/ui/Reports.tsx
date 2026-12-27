import { confirmDiscard } from "./discard";
export { ProjectPeople } from "./ProjectPeople";
import { Workload } from "./Workload";
import { BindingAction, duplicateNames } from "./Binding";
import React, { useState } from "react";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  Download,
  Upload,
  Users,
  CalendarDays,
  Check,
  RotateCcw,
} from "lucide-react";
import { usePlan, useUndo, Avatar, download } from "./common";
import {
  week,
  add,
  diff,
  range,
  work,
  official,
  parseCalendar,
  type Calendar as Cal,
} from "../domain/plan";
import { today } from "../runtime";
export function People() {
  const { s, manager, open } = usePlan();
  const [pool, show] = useState(false);
  const rows = s.data.people;
  const duplicates = duplicateNames(rows);
  return (
    <>
      <div className="heading">
        <h1>人力管理</h1>
        <span className="status">{s.name}</span>
        <div className="right">
          {manager && (
            <button className="primary" onClick={() => open("person")}>
              <Plus />
              添加成员
            </button>
          )}
        </div>
      </div>
      <div className="subnav">
        <button className={!pool ? "active" : ""} onClick={() => show(false)}>
          <CalendarDays />
          人力负荷
        </button>
        <button className={pool ? "active" : ""} onClick={() => show(true)}>
          <Users />
          人力池
        </button>
      </div>
      <section className="panel report peopleReport">
        <div hidden={pool}>
          <Workload />
        </div>
        {pool && (
          <>
            <header>
              <h2>组内成员 · {rows.length}</h2>
            </header>
            <div className="tableWrap">
              <table>
                <thead>
                  <tr>
                    {[
                      "姓名",
                      "岗位",
                      "默认人力",
                      "特殊时段与可用人力",
                      "操作",
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <span className="flex">
                          <Avatar p={p} />
                          {p.name}
                        </span>
                        {duplicates.has(p.name) && <small>编号 {p.id}</small>}
                      </td>
                      <td>{p.role || "—"}</td>
                      <td data-label="默认人力">{p.rate}</td>
                      <td data-label="特殊时段与可用人力">
                        {p.windows.map((w) => (
                          <div key={w.from}>
                            {w.from} 至 {w.to} · {w.rate}
                          </div>
                        ))}
                        {!p.windows.length && "—"}
                      </td>
                      <td>
                        <div className="poolActions">
                          <button
                            className="plain blue"
                            onClick={() => open("person", p.id)}
                          >
                            {manager ? "编辑" : "查看"}
                          </button>
                          <BindingAction person={p.id} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {!rows.length && <p className="empty">暂无成员</p>}
      </section>
    </>
  );
}
export function Calendar({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const { s, manager, change, undo, undoable, modal } = usePlan();
  const [year, setYear] = useState("2027"),
    [month, setMonth] = useState(() =>
      today().startsWith("2027-") ? String(Number(today().slice(5, 7))) : "1",
    ),
    [draft, stage] = useState<Cal | null>(null),
    [error, setError] = useState("");
  const [base, lock] = useState(s.data.calendar);
  const cal = draft || s.data.calendar;
  const [previous, remember] = useState<Cal | null | undefined>(undefined);
  const [applying, setApplying] = useState(false);
  const touchedDay = React.useRef<HTMLButtonElement | null>(null);
  const actions = React.useRef<HTMLDivElement>(null);
  const importRequest = React.useRef(0);
  React.useLayoutEffect(() => {
    // Never apply a late file to a different year or a newer draft.
    importRequest.current++;
  }, [year, draft, applying, s.data.calendar, manager]);
  const dirty = draft !== null;
  React.useLayoutEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  function undoDraft() {
    if (previous === undefined) return;
    stage(previous);
    remember(undefined);
    setError("");
  }
  function clearDraft() {
    stage(null);
    remember(undefined);
    setError("");
  }
  useUndo(
    modal.kind || applying
      ? undefined
      : draft
        ? previous !== undefined
          ? undoDraft
          : undefined
        : undoable
          ? undo
          : undefined,
  );
  React.useLayoutEffect(() => {
    const day = touchedDay.current;
    touchedDay.current = null;
    if (!day || !actions.current) return;
    const overlap =
      day.getBoundingClientRect().bottom -
      actions.current.getBoundingClientRect().top;
    if (overlap > 0) window.scrollBy(0, overlap + 6);
  }, [draft]);
  async function applyCalendar() {
    if (applying || !manager || !draft) return;
    if (JSON.stringify(s.data.calendar) !== JSON.stringify(base))
      return setError(
        "工作日历已被修改。可先导出当前草稿，再放弃更改并核对最新日历。",
      );
    setApplying(true);
    try {
      if (
        await change("更新 " + year + " 年日历", (d) => {
          d.calendar = draft;
        })
      )
        clearDraft();
    } finally {
      setApplying(false);
    }
  }
  const start = year + "-01-01",
    days = range(diff(+year + 1 + "-01-01", start)).map((i) => add(start, i));
  function stageChanges(next: Cal) {
    const original = draft ? base : s.data.calendar;
    const dates = new Set([...Object.keys(next), ...Object.keys(original)]);
    if (Array.from(dates).some((d) => work(d, next) !== work(d, original)))
      stage(next);
    else clearDraft();
  }
  function replace(c: Cal) {
    remember(draft);
    if (!draft) lock(s.data.calendar);
    stageChanges({
      ...Object.fromEntries(
        Object.entries(s.data.calendar).filter(([d]) => !d.startsWith(year)),
      ),
      ...c,
    });
    setError("");
  }
  return (
    <>
      <div className="heading">
        <h1>工作日历</h1>
        <div className="right">
          <button
            className="btn"
            onClick={() =>
              download(
                "calendar-" + year + ".csv",
                "date,type\n" +
                  days
                    .map((d) => d + "," + (work(d, cal) ? "work" : "rest"))
                    .join("\n"),
              )
            }
          >
            <Download />
            导出模板
          </button>
          {manager && (
            <>
              <label className="btn">
                <Upload />
                导入年度 CSV
                <input
                  disabled={applying}
                  type="file"
                  hidden
                  accept=".csv"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    const request = ++importRequest.current;
                    if (f)
                      try {
                        const csv = await f.text();
                        if (request === importRequest.current)
                          replace(parseCalendar(csv, year));
                      } catch (err) {
                        if (request !== importRequest.current) return;
                        setError(
                          err instanceof Error ? err.message : "无法导入日历",
                        );
                      }
                  }}
                />
              </label>
            </>
          )}
        </div>
      </div>
      <section
        className="panel calendarPanel"
        data-draft={draft ? "true" : undefined}
      >
        <header className="wrap">
          <div className="flex">
            <button
              className="icon"
              disabled={!!draft || year === "2000"}
              aria-label="上一年"
              onClick={() => setYear(String(+year - 1))}
            >
              <ChevronLeft />
            </button>
            <h2>{year} 年</h2>
            <button
              className="icon"
              disabled={!!draft || year === "2099"}
              aria-label="下一年"
              onClick={() => setYear(String(+year + 1))}
            >
              <ChevronRight />
            </button>
            <select
              className="mobileOnly monthPicker"
              aria-label="查看月份"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            >
              {range(12).map((k) => (
                <option key={k} value={k + 1}>
                  {k + 1} 月
                </option>
              ))}
              <option value="all">全年</option>
            </select>
            <span>共 {days.filter((d) => work(d, cal)).length} 个工作日</span>
          </div>
          <div className="flex">
            {manager && (
              <button
                className="plain blue"
                disabled={applying}
                onClick={() => replace(year === "2027" ? official() : {})}
              >
                <RotateCcw />
                {year === "2027" ? "恢复法定安排" : "恢复双休"}
              </button>
            )}
          </div>
        </header>
        <p className="hint">
          {year === "2027" ? (
            <a
              href="https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm"
              target="_blank"
              rel="noreferrer"
            >
              2027 年内置安排依据国务院办公厅通知
            </a>
          ) : (
            "未单独指定的日期按周一至周五工作。"
          )}
          灰色为普通周末，红色为工作日调休，蓝色为周末补班。
          {manager &&
            "点击日期切换休班。应用后将重算全组排期和冲突。CSV 每天一行，首行 date,type，类型为 work 或 rest。"}
        </p>
        {error && !draft && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="months">
          {range(12).map((k) => {
            const list = days.filter((d) => +d.slice(5, 7) === k + 1);
            return (
              <div
                key={k}
                className={
                  month !== "all" && Number(month) !== k + 1
                    ? "otherMonth"
                    : undefined
                }
              >
                <div className="monthTitle">
                  <strong>{k + 1} 月</strong>
                  <small>
                    {list.filter((d) => work(d, cal)).length} 个工作日
                  </small>
                </div>
                <div className="month">
                  {[..."一二三四五六日"].map((t) => (
                    <small key={t}>{t}</small>
                  ))}
                  {range((week(list[0]) + 6) % 7).map((i) => (
                    <span key={i} />
                  ))}
                  {list.map((d) => (
                    <button
                      key={d}
                      disabled={!manager || applying}
                      title={d + (work(d, cal) ? " 工作日" : " 休息日")}
                      aria-label={d + (work(d, cal) ? " 工作日" : " 休息日")}
                      onClick={(event) => {
                        touchedDay.current = event.currentTarget;
                        remember(draft);
                        if (!draft) lock(s.data.calendar);
                        stageChanges({ ...cal, [d]: !work(d, cal) });
                      }}
                      className={
                        !work(d, cal)
                          ? week(d) % 6 === 0
                            ? "weekendDay"
                            : "restDay"
                          : week(d) % 6 === 0
                            ? "extraDay"
                            : ""
                      }
                    >
                      {+d.slice(8)}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      {draft && (
        <div className="calendarActions" ref={actions}>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="flex">
            <strong>日历未应用</strong>
            <button
              className="btn"
              onClick={undoDraft}
              disabled={applying || previous === undefined}
            >
              撤回上一步
            </button>
            <button
              className="plain"
              disabled={applying}
              onClick={async () => {
                if (await confirmDiscard("全部未应用的日历更改将丢失。"))
                  clearDraft();
              }}
            >
              放弃更改
            </button>
            {manager && (
              <button
                className="primary"
                disabled={applying}
                onClick={applyCalendar}
              >
                <Check />
                {applying ? "正在应用" : "应用更改"}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
