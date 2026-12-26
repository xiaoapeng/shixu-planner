import React, { useState } from "react";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  Download,
  Upload,
  TriangleAlert,
  Users,
  CalendarDays,
  Settings2,
  Check,
  RotateCcw,
} from "lucide-react";
import { usePlan, Unit, Avatar, download } from "./common";
import {
  today,
  week,
  add,
  diff,
  md,
  capacity,
  fmt,
  range,
  key,
  work,
  official,
  parseCalendar,
  type Calendar as Cal,
} from "../domain/plan";
export function ProjectPeople() {
  const { p, m, s, amount, open, jump } = usePlan();
  const items = [...m.items.values()].filter((i) => i.project.id === p.id);
  const rows = [...s.data.people, undefined]
    .map((person) => {
      const tasks = items.filter((i) => i.task.owner === (person?.id || ""));
      const assigned = tasks.filter((t) => t.start && person);
      const sum = assigned.reduce((n, t) => n + t.task.days, 0);
      const peak = Math.max(
        0,
        ...assigned.flatMap((i) =>
          i.slots.map((slot) =>
            m.cells
              .get(key(person!.id, slot.day))!
              .items.filter((t) => t.item.project.id === p.id)
              .reduce((n, e) => n + e.load, 0),
          ),
        ),
      );
      return { person, tasks, sum, peak };
    })
    .filter((r) => r.tasks.length);
  const total = rows.reduce((n, r) => n + r.sum, 0);
  return (
    <section className="panel report">
      <header>
        <h2>项目人力</h2>
        <Unit />
      </header>
      <div className="summary">
        {[
          ["已投入成员", rows.filter((x) => x.sum > 0).length + " 人"],
          ["已排期投入", amount(total)],
          [
            "待落实工作量",
            amount(items.reduce((n, i) => n + i.task.days, 0) - total),
          ],
          [
            "冲突特性",
            items.filter((i) => m.errors.has(i.task.id)).length + " 项",
          ],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <h2>{v}</h2>
          </div>
        ))}
      </div>
      <div className="tableWrap">
        <table>
          <thead>
            <tr>
              {[
                "成员",
                "已排工作量",
                "投入占比",
                "单日峰值",
                "负责特性 · 每日投入",
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.person?.id || "-"}>
                <td>
                  <span className="flex">
                    <Avatar p={r.person} />
                    {r.person?.name || "未指派"}
                  </span>
                </td>
                <td>{amount(r.sum)}</td>
                <td>
                  <progress max={total || 1} value={r.sum} />{" "}
                  {total ? fmt((r.sum * 100) / total) : 0}%
                </td>
                <td>{fmt(r.peak)}</td>
                <td>
                  <div className="chips">
                    {r.tasks.map((i) => (
                      <button
                        key={i.task.id}
                        onClick={() => jump(i.task.id)}
                        className={"chip c" + i.feature.color}
                      >
                        {i.task.name} · {i.start ? i.task.rate : "未排期"}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="empty">添加特性后可查看人力投入</p>}
      <p className="hint">
        按已指派且已排期的 L3 统计，单日峰值仅合计本项目。1 人月 = 21.75 人天。
      </p>
    </section>
  );
}
export function People() {
  const { s, m, manager, amount, open } = usePlan();
  const [pool, show] = useState(false),
    [first, set] = useState(s.data.projects[0]?.from || today());
  const days = range(14).map((i) => add(first, i));
  const rows = s.data.people.map((p) => {
    const cells = days.map((d) => {
      const cell = m.cells.get(key(p.id, d));
      return {
        d,
        cap: work(d, s.data.calendar) ? capacity(p, d) : 0,
        value: cell?.used || 0,
        cell,
      };
    });
    return {
      p,
      cells,
      cap: cells.reduce((n, c) => n + c.cap, 0),
      sum: cells.reduce((n, c) => n + c.value, 0),
    };
  });
  const capacitySum = rows.reduce((n, r) => n + r.cap, 0),
    sum = rows.reduce((n, r) => n + r.sum, 0);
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
      <section className="panel report">
        {!pool ? (
          <>
            <header className="wrap">
              <div className="flex">
                <button className="btn" onClick={() => set(today())}>
                  今天
                </button>
                <button className="icon" onClick={() => set(add(first, -14))}>
                  <ChevronLeft />
                </button>
                <input
                  className="short"
                  type="date"
                  value={first}
                  onChange={(e) => {
                    if (e.target.value) set(e.target.value);
                  }}
                />{" "}
                至 {md(days[13])}
                <button className="icon" onClick={() => set(add(first, 14))}>
                  <ChevronRight />
                </button>
              </div>
              <div className="flex">
                <button
                  className="warning"
                  onClick={() => open("allConflicts")}
                >
                  <TriangleAlert />
                  全组冲突 {m.conflicts.length} 人次
                </button>
                <Unit />
              </div>
            </header>
            <div className="summary">
              {[
                ["人力池", rows.length + " 人"],
                ["区间可用总量", amount(capacitySum)],
                ["区间已安排", amount(sum)],
                [
                  "整体负荷率",
                  capacitySum ? fmt((sum / capacitySum) * 100) + "%" : "—",
                ],
              ].map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <h2>{v}</h2>
                </div>
              ))}
            </div>
            <div className="tableWrap">
              <table className="heat">
                <thead>
                  <tr>
                    <th>成员</th>
                    {days.map((d) => (
                      <th key={d}>
                        {md(d)}
                        <br />
                        {"日一二三四五六"[week(d)]}
                      </th>
                    ))}
                    <th>已用 / 可用</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ p, cells, sum, cap }) => (
                    <tr key={p.id}>
                      <td>
                        <button
                          className="plain"
                          onClick={() => open("person", p.id)}
                        >
                          <Avatar p={p} />
                          {p.name}
                        </button>
                      </td>
                      {cells.map(({ d, value, cap, cell }) => (
                        <td key={d}>
                          <button
                            title={d + " · " + value + " / " + cap + " 人天"}
                            disabled={!cell}
                            className={
                              "load " +
                              (value > cap
                                ? "over"
                                : value === cap && cap
                                  ? "filled"
                                  : value
                                    ? "part"
                                    : !cap
                                      ? "zero"
                                      : "")
                            }
                            onClick={() => open("cell", p.id, "", d)}
                          >
                            {value || "–"}
                          </button>
                        </td>
                      ))}
                      <td>
                        {amount(sum)} / {amount(cap)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint">
              每日格内为实际安排的人天。蓝色为满载，浅蓝为部分投入，红色为超载。点击有投入的日期查看所有关联特性。
            </p>
          </>
        ) : (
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
                  {rows.map(({ p }) => (
                    <tr key={p.id}>
                      <td>
                        <span className="flex">
                          <Avatar p={p} />
                          {p.name}
                        </span>
                      </td>
                      <td>{p.role || "—"}</td>
                      <td>{p.rate}</td>
                      <td>
                        {p.windows.map((w) => (
                          <div key={w.from}>
                            {w.from} 至 {w.to} · {w.rate}
                          </div>
                        ))}
                        {!p.windows.length && "—"}
                      </td>
                      <td>
                        <button
                          className="plain blue"
                          onClick={() => open("person", p.id)}
                        >
                          {manager ? "编辑" : "查看"}
                        </button>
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
export function Calendar() {
  const { s, manager, change, notify } = usePlan();
  const [year, setYear] = useState("2027"),
    [draft, stage] = useState<Cal | null>(null),
    [error, setError] = useState("");
  const [base, lock] = useState(s.revision);
  const cal = draft || s.data.calendar;
  const start = year + "-01-01",
    days = range(diff(+year + 1 + "-01-01", start)).map((i) => add(start, i));
  function replace(c: Cal) {
    lock(s.revision);
    stage({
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
                  type="file"
                  hidden
                  accept=".csv"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f)
                      try {
                        replace(parseCalendar(await f.text(), year));
                      } catch (err: any) {
                        setError(err.message);
                      }
                  }}
                />
              </label>
              <button
                disabled={!draft}
                className="primary"
                onClick={async () => {
                  if (s.revision !== base)
                    return setError("工作组已有修改，请先放弃并重新核对日历");
                  if (
                    await change("更新 " + year + " 年日历", (d) => {
                      d.calendar = cal;
                    })
                  ) {
                    stage(null);
                    setError("");
                  }
                }}
              >
                <Check />
                应用更改
              </button>
            </>
          )}
        </div>
      </div>
      <section className="panel calendarPanel">
        <header className="wrap">
          <div className="flex">
            <button
              className="icon"
              disabled={!!draft || year === "2000"}
              onClick={() => setYear(String(+year - 1))}
            >
              <ChevronLeft />
            </button>
            <h2>{year} 年</h2>
            <button
              className="icon"
              disabled={!!draft || year === "2099"}
              onClick={() => setYear(String(+year + 1))}
            >
              <ChevronRight />
            </button>
            <span>共 {days.filter((d) => work(d, cal)).length} 个工作日</span>
          </div>
          <div className="flex">
            {draft && (
              <button className="btn" onClick={() => stage(null)}>
                放弃更改
              </button>
            )}
            {manager && (
              <button
                className="plain blue"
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
          　红色休息，蓝色补班。
          {manager &&
            "点击日期切换休班。应用后将重算全组排期和冲突。CSV 每天一行，首行 date,type，类型为 work 或 rest。"}
        </p>
        {error && <p className="error">{error}</p>}
        <div className="months">
          {range(12).map((k) => {
            const list = days.filter((d) => +d.slice(5, 7) === k + 1);
            return (
              <div key={k}>
                <strong>{k + 1} 月</strong>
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
                      disabled={!manager}
                      title={d}
                      onClick={() => {
                        if (!draft) lock(s.revision);
                        stage({ ...cal, [d]: !work(d, cal) });
                      }}
                      className={
                        !work(d, cal)
                          ? "restDay"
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
    </>
  );
}
