import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  ChevronLeft,
  ChevronRight,
  TriangleAlert,
  ChartNoAxesCombined,
  Grid2X2,
  ListTree,
} from "lucide-react";
import { usePlan, Avatar, Unit } from "./common";
import { RestToggle, TimeRuler, ZoomButtons, useTimeline } from "./Timeline";
import { readZoom, restoreSpan, writeZoom } from "./zoomPreferences";
import {
  monthSpan,
  shiftSpan,
  loadStart,
  workload,
  ruler,
  type Span,
} from "../domain/timeline";
import { add, fmt, work, validDate, type Person } from "../domain/plan";
import { actionableConflict } from "../domain/conflictGroups";
import { today } from "../runtime";
import "./Staffing.css";

type Cells = ReturnType<typeof workload>[number]["cells"];
export function LoadWave({ cells, peak }: { cells: Cells; peak: number }) {
  const line = (key: "cap" | "value") =>
    cells
      .map((c, i) => (i ? "V" : "M0 ") + (peak - c[key]) + "H" + (i + 1))
      .join("");
  const booked = line("value");
  return (
    <svg
      className="loadWave"
      aria-hidden="true"
      viewBox={"0 0 " + cells.length + " " + peak}
      preserveAspectRatio="none"
    >
      <path d={booked + "V" + peak + "H0Z"} fill="#dce9ff" />
      <path d={booked} fill="none" stroke="#3e74dc" strokeWidth="1.8" />
      {cells.map(
        (c, i) =>
          c.over > 0 && (
            <rect
              key={c.d}
              x={i}
              y={peak - c.value}
              width={1}
              height={c.over}
              fill="#ff927c"
            />
          ),
      )}
      <path
        d={line("cap")}
        fill="none"
        stroke="#168274"
        strokeDasharray="4 3"
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function Workload() {
  const { s, m, amount, open, showRest } = usePlan();
  const [display, setDisplay] = useState<"波形" | "热力" | "人员">("波形");
  const [expanded, expand] = useState<string[]>([]);
  const revealMemberRef = useRef<string | null>(null);
  const people = display === "人员";
  const heat = display !== "波形";
  const [preferred] = useState(() => readZoom(s.me.id, "workload"));
  const [mode, view] = useState<"双周" | "月" | "自定义">(
    typeof preferred === "number" ? "自定义" : preferred ?? "双周",
  );
  const [span, setSpan] = useState<Span>(() => {
    const start = loadStart(m.cells.values(), today());
    if (preferred === "月") return monthSpan(start);
    if (typeof preferred === "number")
      return restoreSpan(start, preferred, showRest ? null : s.data.calendar, 62);
    return shiftSpan({ first: start, count: 14 }, 0);
  });
  const { first, count } = span;
  function choose(d: string, preset?: "双周" | "月") {
    if (!validDate(d)) return;
    if (preset) writeZoom(s.me.id, "workload", preset);
    const v = preset ?? mode;
    view(v);
    setSpan(
      v === "月"
        ? monthSpan(d)
        : shiftSpan({ first: d, count: v === "双周" ? 14 : count }, 0),
    );
  }
  const previous =
    mode === "月" ? monthSpan(first, -1) : shiftSpan(span, -count);
  const next = mode === "月" ? monthSpan(first, 1) : shiftSpan(span, count);
  const scroll = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(960);
  const axis = useTimeline(
    scroll,
    "workload",
    span,
    (next, restored) => {
      view(restored ? mode : next.count === 14 ? "双周" : "自定义");
      setSpan(next);
    },
    Math.min(62, Math.max(31, Math.floor(width / 12))),
  );
  const rulerBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const obs = new ResizeObserver(([entry]) =>
      resize(entry.contentRect.width),
    );
    obs.observe(rulerBox.current!);
    return () => obs.disconnect();
  }, []);
  const dates = axis.win.dates;
  const layout = useMemo(() => ruler(span, width, dates), [span, width, dates]);
  const rows = useMemo(
    () => workload(s.data, m, span, dates),
    [s.data, m, span, dates],
  );
  const capacitySum = rows.reduce((n, r) => n + r.cap, 0),
    sum = rows.reduce((n, r) => n + r.sum, 0);
  const peak = rows.reduce(
    (top, r) => Math.max(top, ...r.cells.map((c) => Math.max(c.value, c.cap))),
    1,
  );
  const overloaded = rows.reduce(
    (n, r) => n + r.cells.filter((c) => c.over).length,
    0,
  );
  const monthly = mode === "月";
  const end = add(first, count - 1);
  const labels = width / dates.length >= 29;
  return (
    <>
      <header className="wrap loadHeader">
        <div className="flex">
          <button className="btn" onClick={() => choose(today())}>
            今天
          </button>
          <div className="dates">
            <button
              className="icon tiny"
              aria-label="上一段人力"
              disabled={previous.first === first}
              onClick={() => setSpan(previous)}
            >
              <ChevronLeft />
            </button>
            <input
              className="short"
              aria-label={monthly ? "人力月份" : "人力开始日期"}
              type={monthly ? "month" : "date"}
              min={monthly ? "2000-01" : "2000-01-01"}
              max={monthly ? "2099-12" : "2099-12-31"}
              value={monthly ? first.slice(0, 7) : first}
              onChange={(e) => choose(e.target.value + (monthly ? "-01" : ""))}
            />
            <button
              className="icon tiny"
              aria-label="下一段人力"
              disabled={next.first === first}
              onClick={() => setSpan(next)}
            >
              <ChevronRight />
            </button>
          </div>
          <div className="segments">
            {(["双周", "月"] as const).map((v) => (
              <button
                key={v}
                className={mode === v ? "on" : ""}
                onClick={() => choose(first, v)}
              >
                {v}
              </button>
            ))}
          </div>
          <ZoomButtons {...axis} />
        </div>
        <div className="flex">
          <div className="segments">
            <button
              className={!heat ? "on" : ""}
              onClick={() => setDisplay("波形")}
            >
              <ChartNoAxesCombined />
              波形
            </button>
            <button
              className={display === "热力" ? "on" : ""}
              onClick={() => setDisplay("热力")}
            >
              <Grid2X2 />
              热力
            </button>
            <button
              className={people ? "on" : ""}
              onClick={() => setDisplay("人员")}
            >
              <ListTree />
              人员时间轴
            </button>
          </div>
          <button className="warning" onClick={() => open("allConflicts")}>
            <TriangleAlert />
            全组冲突 {m.conflicts.filter(actionableConflict).length} 人次
          </button>
          <Unit />
        </div>
      </header>
      <div className="summary">
        {[
          [monthly ? "本月可用" : "区间可用", amount(capacitySum)],
          [monthly ? "本月已安排" : "区间已安排", amount(sum)],
          [
            "整体负荷率",
            capacitySum ? fmt((sum / capacitySum) * 100) + "%" : "—",
          ],
          [monthly ? "本月超载" : "区间超载", overloaded + " 人次"],
        ].map(([label, value], i) => (
          <div key={label}>
            <small>{label}</small>
            <h2 className={i === 3 && overloaded ? "red" : ""}>{value}</h2>
          </div>
        ))}
      </div>
      <div className="loadLegend">
        <strong>
          {first} 至 {end}
        </strong>
        <RestToggle />
        {people && (
          <button
            className="plain blue"
            onClick={() =>
              expand(expanded.length ? [] : rows.map((r) => r.p.id))
            }
          >
            {expanded.length ? "全部收起" : "展开全部"}
          </button>
        )}
        <span className="push" />
        {heat ? (
          <>
            <span className="partKey">部分投入</span>
            <span className="bookedKey">满载</span>
          </>
        ) : (
          <>
            <span className="bookedKey">已安排</span>
            <span className="freeKey">可用上限</span>
          </>
        )}
        <span className="overKey">超载</span>
        <span>{heat ? "人日" : "纵轴 0 – " + peak + " 人日"}</span>
      </div>
      <div className={"loadScroll" + (heat ? " heatMode" : "")} ref={scroll}>
        <div className="loadRow loadDates">
          <div className="memberCell">
            <strong>成员 · {rows.length} 人</strong>
            <small>已安排 / 可用</small>
          </div>
          <div className="loadScale" ref={rulerBox}>
            <TimeRuler
              layout={layout}
              calendar={s.data.calendar}
              axis={axis}
              reset={() => choose(first, "月")}
            />
          </div>
        </div>
        {rows.map(({ p, cells, sum, cap }) => (
          <React.Fragment key={p.id}>
            <div className="loadRow">
              <button
                className="memberCell"
                aria-expanded={people ? expanded.includes(p.id) : undefined}
                onClick={() => {
                  if (!people) return open("person", p.id);
                  const collapse = expanded.includes(p.id);
                  revealMemberRef.current = collapse ? null : p.id;
                  expand(
                    collapse
                      ? expanded.filter((id) => id !== p.id)
                      : [...expanded, p.id],
                  );
                }}
              >
                <strong>
                  {people && (expanded.includes(p.id) ? "▾" : "▸")}
                  <Avatar p={p} size={22} />
                  <span className="ell" title={m.memberNames.get(p.id)}>
                    {p.name}
                  </span>
                  {m.memberNames.get(p.id) !== p.name && (
                    <small className="memberNumber" title={p.id}>
                      #{p.id}
                    </small>
                  )}
                </strong>
                <small>
                  {amount(sum)} / {amount(cap)}
                </small>
              </button>
              <div className="loadPlot" onPointerDown={axis.background}>
                {!heat && cells.length > 0 && (
                  <LoadWave cells={cells} peak={peak} />
                )}
                {cells.map(({ d, value, cap, cell, over }) => {
                  const title =
                    d +
                    " · " +
                    m.memberNames.get(p.id) +
                    " · 已安排 " +
                    value +
                    " / 可用 " +
                    cap +
                    " 人日" +
                    (over ? " · 超载 " + over + " 人日" : "");
                  const state = over
                    ? "over"
                    : value === cap && cap
                      ? "filled"
                      : value
                        ? "part"
                        : !cap
                          ? "zero"
                          : "";
                  return (
                    <div
                      key={d}
                      className={
                        "loadSlot" + (!work(d, s.data.calendar) ? " rest" : "")
                      }
                    >
                      <button
                        className={heat ? "load " + state : "loadHit " + state}
                        disabled={!cell}
                        title={title}
                        aria-label={title}
                        onClick={() => open("cell", p.id, "", d)}
                      >
                        {labels &&
                          String(value).length * 6.8 + 3 <=
                            width / dates.length &&
                          (heat ? (
                            value || "–"
                          ) : value > 0 ? (
                            <span
                              style={{ bottom: (value / peak) * 100 + "%" }}
                            >
                              {value}
                            </span>
                          ) : null)}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
            {people && expanded.includes(p.id) && (
              <PersonLanes
                person={p}
                cells={cells}
                width={width}
                axis={axis}
                revealMemberRef={revealMemberRef}
              />
            )}
          </React.Fragment>
        ))}
      </div>
      <p className="hint">
        {people &&
          "点击姓名可查看可用上限、剩余人力和跨项目任务。点击任务名称可查看或编辑投入，点击单日投入可前往该项目当天的排期。"}
        触屏可横向滑动或双指缩放。用鼠标拖动日期可平移时间轴，在日期栏使用滚轮，或按住
        Ctrl
        并滚动滚轮即可缩放。双击日期可查看整月。点击有投入的日期可查看跨项目明细。超载按成员逐日统计，同一人同一天计一次。
      </p>
    </>
  );
}

function PersonLanes({
  person,
  cells,
  width,
  axis,
  revealMemberRef,
}: {
  revealMemberRef: React.RefObject<string | null>;
  person: Person;
  cells: Cells;
  width: number;
  axis: ReturnType<typeof useTimeline>;
}) {
  const { s, m, p, manager, open, jump, project: selectProject } = usePlan();
  const calendar = s.data.calendar;
  const [selection, select] = useState<{ day: string }>();
  const selected = selection?.day;
  const picked = cells.find((c) => c.d === selected);
  const summary = useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    // Expand-all, panning, and live updates must not pull the page along.
    if (!selection && revealMemberRef.current !== person.id) return;
    revealMemberRef.current = null;
    summary.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selection, revealMemberRef, person.id]);
  const labels = (v: number | string) =>
    String(v).length * 7 + 4 <= width / cells.length ? v : "";
  const tasks = [
    ...new Set(cells.flatMap((c) => c.cell?.items.map((e) => e.item) ?? [])),
  ];
  const can = (id: string) => manager || s.me.projects.includes(id);
  const scheduled = [...m.items.values()].some(
    (i) => i.task.owner === person.id && i.start && !i.task.mode && !i.overhead,
  );
  return (
    <>
      <div
        ref={summary}
        style={{ scrollMarginBlock: "64px calc(8px + var(--dock, 0px))" }}
      >
        <div className="staffActions">
          <button
            className="plain blue"
            onClick={() => open("person", person.id)}
          >
            {manager ? "编辑成员与可用量" : "查看成员 · 只读"}
          </button>
          {scheduled && (
            <button
              className="plain blue"
              onClick={() => open("coordinate", person.id)}
            >
              协调排期
            </button>
          )}
          {!tasks.length && <span>所选时段暂无任务投入</span>}
        </div>
        {(["可用上限", "剩余可用"] as const).map((row, index) => (
          <div key={row} className="loadRow staffLane">
            <div className="memberCell">
              <strong>{row}</strong>
              <small>
                {index ? "已扣除各项目投入" : "「休」表示休假或不可用"}
              </small>
            </div>
            <div className="loadPlot" onPointerDown={axis.background}>
              {cells.map(({ d, cap, value, over }) => {
                const rest = !work(d, calendar);
                const amount = index ? fmt(cap - value) : cap;
                const state = rest
                  ? "rest"
                  : !cap && !index
                    ? "absent"
                    : index && over
                      ? "over"
                      : amount > 0
                        ? "free"
                        : "";
                const title =
                  d +
                  " · " +
                  m.memberNames.get(person.id) +
                  " · " +
                  (rest
                    ? "休息日"
                    : !cap && !index
                      ? "休假或不可用"
                      : row + " " + amount + " 人日");
                return (
                  <button
                    key={d}
                    className={"staffSlot " + state}
                    title={title}
                    aria-label={title}
                    aria-pressed={!rest && d === selected}
                    disabled={rest}
                    onClick={() => select({ day: d })}
                  >
                    {rest ? "" : labels(!cap && !index ? "休" : amount)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {picked && (
          <div className="staffActions" role="status">
            {picked.d} · {m.memberNames.get(person.id)} · 可用 {picked.cap} ·
            已安排 {picked.value} ·{" "}
            {picked.over
              ? "超载 " + picked.over
              : "剩余 " + fmt(picked.cap - picked.value)}{" "}
            人日
          </div>
        )}
      </div>
      {tasks.map(({ project, task, feature, overhead }) => {
        const state = !can(project.id)
          ? "只读"
          : overhead
            ? "调整公共投入"
            : task.actual
              ? "已完成"
              : task.locked
                ? "已锁定"
                : "编辑";
        const title = project.name + " · " + task.name + " · " + state;
        return (
          <div key={task.id} className="loadRow staffLane">
            <button
              className="memberCell"
              title={title}
              aria-label={title}
              onClick={() => {
                if (overhead) return open("overhead", task.id, project.id);
                // Edit against the correct project without unmounting this report.
                if (p.id !== project.id) selectProject(project.id);
                open("task", task.id, feature.id);
              }}
            >
              <strong className="ell">{task.name}</strong>
              <small className="ell">
                {state} · {project.name}
              </small>
            </button>
            <div className="loadPlot" onPointerDown={axis.background}>
              {cells.map(({ d, cell, over }) => {
                const load = cell?.items.find(
                  (e) => e.item.task.id === task.id,
                )?.load;
                const tip =
                  title +
                  " · " +
                  d +
                  " · " +
                  load +
                  " 人日" +
                  (over ? " · 当日超载" : "") +
                  " · 查看项目";
                return load ? (
                  <button
                    className={"staffSlot assigned" + (over ? " over" : "")}
                    title={tip}
                    aria-label={tip}
                    key={d}
                    onClick={() => jump(task.id, d)}
                  >
                    {labels(load)}
                  </button>
                ) : (
                  <span
                    key={d}
                    className={"staffSlot" + (work(d, calendar) ? "" : " rest")}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}
