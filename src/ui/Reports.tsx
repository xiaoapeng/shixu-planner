import { historyKeys } from "./shortcuts";
import { confirmDiscard } from "./discard";
export { ProjectPeople } from "./ProjectPeople";
import { GapReport } from "./GapReport";
import { Workload } from "./Workload";
import { BindingAction, duplicateNames } from "./Binding";
import React, { useState } from "react";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  Download,
  Users,
  CalendarDays,
  ChartNoAxesColumn,
  Check,
  RotateCcw,
} from "lucide-react";
import { FileButton, usePlan, useUndo, Avatar, download } from "./common";
import { useDraftUndo } from "./useDraftUndo";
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
  const [section, show] = useState<"load" | "pool" | "gap">("load");
  const pool = section === "pool";
  const rows = s.data.people;
  const duplicates = duplicateNames(rows);
  return (
    <>
      <div className="heading">
        <h1>人力管理</h1>
        <span className="status">{s.name}</span>
        <div className="right">
          {manager && section !== "gap" && (
            <button className="primary" onClick={() => open("person")}>
              <Plus />
              添加成员
            </button>
          )}
        </div>
      </div>
      <div className="subnav peopleSections">
        <button
          className={section === "load" ? "active" : ""}
          onClick={() => show("load")}
        >
          <CalendarDays />
          人力负荷
        </button>
        <button
          className={section === "gap" ? "active" : ""}
          onClick={() => show("gap")}
        >
          <ChartNoAxesColumn />
          人力缺口
        </button>
        <button className={pool ? "active" : ""} onClick={() => show("pool")}>
          <Users />
          人力池
        </button>
      </div>
      {section === "gap" && <GapReport key={s.id} />}
      <section className="panel report peopleReport" hidden={section === "gap"}>
        <div hidden={section !== "load"}>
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
function sameCalendar(a: Cal, b: Cal) {
  if (a === b) return true;
  const dates = Object.keys(a);
  return (
    dates.length === Object.keys(b).length && dates.every((d) => a[d] === b[d])
  );
}
function differsInWorkdays(a: Cal, b: Cal) {
  return Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).some(
    (d) => work(d, a) !== work(d, b),
  );
}

export function Calendar({
  onDirty,
  discardRef,
}: {
  onDirty: (dirty: boolean) => void;
  discardRef: React.Ref<() => void>;
}) {
  const { s, manager, change, undo, undoable, redo, modal } = usePlan();
  const [year, setYear] = useState("2027"),
    [month, setMonth] = useState(() =>
      today().startsWith("2027-") ? String(Number(today().slice(5, 7))) : "1",
    ),
    [edit, stage] = useState<{ draft: Cal; base: Cal } | null>(null),
    [error, setError] = useState("");
  const draft = edit?.draft ?? null;
  const cal = draft || s.data.calendar;
  const pending = React.useRef<typeof edit>(null);
  const currentEdit = React.useRef(edit);
  React.useLayoutEffect(() => {
    currentEdit.current = edit;
  }, [edit]);
  React.useLayoutEffect(
    () => () => {
      pending.current = null;
    },
    [],
  );
  const [applying, setApplying] = useState(false);
  const touchedDay = React.useRef<HTMLButtonElement | null>(null);
  const actions = React.useRef<HTMLDivElement>(null);
  const importRequest = React.useRef(0);
  React.useLayoutEffect(() => {
    // Never apply a late file to a different year or a newer draft.
    importRequest.current++;
  }, [year, draft, applying, s.id, s.me.id, manager]);
  const dirty = draft !== null;
  React.useLayoutEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const history = useDraftUndo(
    { edit, year, month },
    (snapshot) => {
      // A restored draft must still be checked against its own source calendar.
      // With an unknown save result, undoing back to the original calendar
      // is an explicit edit, even if the server has not been heard from yet.
      const submitted = pending.current;
      stage(
        snapshot.edit ??
          (submitted && { base: submitted.base, draft: submitted.base }),
      );
      // A clean calendar may have been browsed between edits. Only jump to
      // a different year when restoring an actual draft for that year.
      if (snapshot.edit) {
        setYear(snapshot.year);
        setMonth(snapshot.month);
      }
      setError("");
    },
    {
      enabled: manager && !applying && !modal.kind,
      scope: JSON.stringify([s.id, s.me.id, s.revision]),
    },
  );
  function clearDraft() {
    importRequest.current++;
    pending.current = null;
    stage(null);
    history.clear();
    setError("");
  }
  React.useImperativeHandle(discardRef, () => clearDraft);
  const savedShortcuts =
    !modal.kind && !applying && !draft && !history.canUndo && !history.canRedo;
  useUndo(
    savedShortcuts && undoable ? undo : undefined,
    savedShortcuts ? redo : undefined,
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
    if (applying || !manager || !edit) return;
    if (!sameCalendar(s.data.calendar, edit.base))
      return setError(
        "工作日历已被修改。可先导出当前草稿，再放弃更改并核对最新日历。",
      );
    setApplying(true);
    // Several retries of the same draft can still be awaiting confirmation.
    // Discarding the draft invalidates the entire set.
    const session = pending.current ?? edit;
    try {
      if (
        await change(
          "更新 " + year + " 年日历",
          (d) => {
            d.calendar = edit.draft;
          },
          false,
          undefined,
          {
            pending() {
              pending.current = session;
            },
            retry() {
              pending.current = null;
            },
            reconcile(confirmed) {
              const latest = currentEdit.current;
              if (pending.current !== session || !latest) return true;
              pending.current = null;
              // An undo may have restored a stale draft from another calendar.
              // Never give it a newer base just because this write matched.
              if (!confirmed || !sameCalendar(latest.base, edit.base)) {
                setError("工作组已更新，请核对最新日历和当前草稿。");
                return false;
              }
              if (!differsInWorkdays(latest.draft, edit.draft)) {
                clearDraft();
                return true;
              }
              stage({ base: edit.draft, draft: latest.draft });
              setError("");
              return false;
            },
          },
        )
      )
        clearDraft();
    } finally {
      setApplying(false);
    }
  }
  const start = year + "-01-01",
    days = range(diff(+year + 1 + "-01-01", start)).map((i) => add(start, i));
  function stageChanges(next: Cal) {
    const original = edit?.base ?? s.data.calendar;
    if (!differsInWorkdays(next, cal)) return;
    history.record(true);
    // A manual return to the saved values is itself an undoable edit.
    stage(
      pending.current || differsInWorkdays(next, original)
        ? { draft: next, base: original }
        : null,
    );
    setError("");
  }
  function replace(c: Cal) {
    stageChanges({
      ...Object.fromEntries(
        Object.entries(s.data.calendar).filter(([d]) => !d.startsWith(year)),
      ),
      ...c,
    });
    setError("");
  }
  // Read into the latest undo history even if an unrelated change advanced
  // the group revision while File.text() was pending.
  const importTarget = React.useRef({ calendar: s.data.calendar, replace });
  React.useLayoutEffect(() => {
    importTarget.current = { calendar: s.data.calendar, replace };
  });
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
            <FileButton
              className="btn"
              label="导入年度 CSV"
              disabled={applying}
              accept=".csv"
              onFile={async (f) => {
                const request = ++importRequest.current;
                try {
                  const csv = await f.text();
                  if (request !== importRequest.current) return;
                  const target = importTarget.current;
                  if (!sameCalendar(target.calendar, s.data.calendar))
                    return setError(
                      "读取文件期间工作日历已更新，未导入本次文件。请核对最新日历后重新选择文件。",
                    );
                  target.replace(parseCalendar(csv, year));
                } catch (err) {
                  if (request !== importRequest.current) return;
                  setError(err instanceof Error ? err.message : "无法导入日历");
                }
              }}
            />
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
              2027 年默认日历依据国务院办公厅通知。
            </a>
          ) : (
            "默认工作日为周一至周五。"
          )}
          灰色表示普通周末，红色表示周一至周五的休息日，蓝色表示周末补班。
          {manager &&
            "点击日期可切换工作日和休息日。应用更改后，系统将重新计算工作组内所有项目的排期和冲突。CSV 首行为 date,type，之后每天一行，类型为 work（工作日）或 rest（休息日）。"}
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
      {(draft || history.canUndo || history.canRedo) && (
        <div className="calendarActions" ref={actions}>
          {error && draft && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="flex">
            <strong>{draft ? "日历更改尚未应用" : "与已保存日历一致"}</strong>
            <button
              className="btn"
              aria-label="撤销上一步"
              title={"撤销上一步（" + historyKeys.undoLabel + "）"}
              aria-keyshortcuts={historyKeys.undo}
              onClick={history.undo}
              disabled={!history.canUndo}
            >
              撤销
            </button>
            <button
              className="btn"
              aria-label="重做上一步"
              title={"重做上一步（" + historyKeys.redoLabel + "）"}
              aria-keyshortcuts={historyKeys.redo}
              onClick={history.redo}
              disabled={!history.canRedo}
            >
              重做
            </button>
            {draft && (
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
            )}
            {draft && manager && (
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
