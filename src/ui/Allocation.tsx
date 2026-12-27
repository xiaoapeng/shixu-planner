import { baselineComparison } from "./Impact";
import React, { useState, useRef, useMemo, useEffect } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Undo2,
  WandSparkles,
  ChartNoAxesCombined,
} from "lucide-react";
import { useAxisGestures, ZoomButtons } from "./Timeline";
import { zoomCells, varianceLabel } from "../domain/timeline";
import { reserved } from "../domain/delivery";
import { draftRisk } from "../domain/dependencies";
import { usePlan, useUndo } from "./common";
import { draftChanges } from "./draft";
import {
  availability,
  workdayDelta,
  fitCapacity,
  overloads,
  nextAvailable,
  duration,
  trimProfile,
  fmt,
  md,
  diff,
  add,
  schedule,
  workingDays,
  today,
  MAX_WORKDAYS,
  type Task,
} from "../domain/plan";

type Props = {
  parent?: string;
  task: Task;
  plan: ReturnType<typeof schedule>;
  update: (task: Task) => void;
  can: boolean;
};

function ExactLoad({
  day,
  value,
  change,
}: {
  day: string;
  value: number;
  change: (amount: number, remember: boolean) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const changed = useRef(false);
  return (
    <input
      type="number"
      required
      min="0"
      max="1"
      step="0.01"
      aria-label={day + " 精确投入"}
      value={text ?? value}
      onChange={(e) => {
        const input = e.currentTarget;
        setText(input.value);
        if (input.validity.valid) {
          change(+input.value, !changed.current);
          changed.current = true;
        }
      }}
      onBlur={(e) => {
        changed.current = false;
        if (e.currentTarget.validity.valid) setText(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (e.currentTarget.reportValidity()) e.currentTarget.blur();
        }
      }}
    />
  );
}

export function Allocation({ task, plan, update, can, parent }: Props) {
  const { m, s, p } = usePlan();
  const cal = s.data.calendar;
  const who = m.people.get(task.owner);
  const { timeline, slots, start, end } = plan;
  const afterRelease = (day: string) =>
    !!task.delivery && !!plan.release && day > plan.release;
  const booked = (day: string) => reserved(task, plan.release, day);
  const risks = task.actual
    ? []
    : overloads(
        task,
        m,
        slots.filter((v) => booked(v.day)),
      );
  const existing = m.conflicts.filter(
    (c) =>
      c.person.id === task.owner && availability(task, m, c.day).excess > 0,
  );
  const [selected, select] = useState(() =>
    Math.max(
      0,
      timeline.findIndex((v) => v.day === risks[0]?.day),
    ),
  );
  const index = Math.min(selected, Math.max(0, timeline.length - 1));
  const [previous, remember] = useState<{
    profile: Task["profile"];
    after: Task;
    revision: number;
  } | null>(null);
  // Undo belongs to the allocation we produced. A merge, conflict resolution
  // or a replacement schedule must not revive a superseded profile.
  if (
    previous &&
    (previous.revision !== s.revision ||
      (previous.after !== task &&
        draftChanges(previous.after, task).includes("schedule")))
  )
    remember(null);
  const [limit, setLimit] = useState(10);
  const [size, setSize] = useState(10);
  const pageSize = Math.min(size, limit);
  const [origin, scrollToDay] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [touchLoad, setTouchLoad] = useState<{
    index: number;
    value: number;
  } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const obs = new ResizeObserver(([entry]) =>
      setLimit(
        Math.max(
          3,
          Math.min(14, Math.floor((entry.contentRect.width - 30) / 43)),
        ),
      ),
    );
    obs.observe(panel.current!);
    return () => obs.disconnect();
  }, []);
  const protect = [p.freezeUntil ?? "", add(today(), -1)].sort()[1];
  const risk = useMemo(
    () => draftRisk(s.data, p, task, parent),
    [s.data, p, task, parent],
  );
  const first = risk?.earliest ?? null;
  const fit = useMemo(() => {
    if (!can || !who || !start || first === null) return null;
    const proposed = fitCapacity(task, m, cal, {
      first: risk?.minStart ?? first,
      protect,
      finish: risk?.minFinish,
    });
    return proposed && proposed.end >= (risk?.minFinish ?? "")
      ? proposed
      : null;
  }, [task, m, cal, can, who, start, first, protect, risk]);
  const suggested =
    risks.length &&
    can &&
    first !== null &&
    !task.profile &&
    start > protect &&
    !m.items.get(task.id)?.slots.some((x) => x.day <= protect)
      ? nextAvailable({ ...task, start: first > start ? first : start }, m, cal)
      : "";
  const base = task.profile
    ? schedule({ ...task, profile: undefined }, cal)
    : plan;
  const postponed =
    suggested && schedule({ ...task, start: suggested }, cal).end;
  const oldEnd = m.items.get(task.id)?.end;
  const fitWarnings = fit
    ? baselineComparison(
        s,
        p,
        task,
        fit.end,
        task.delivery
          ? schedule({ ...task, profile: fit.profile }, cal).release
          : "",
      ).filter((x) => x.late)
    : [];
  const offset =
    index < origin || index >= origin + pageSize
      ? Math.floor(index / pageSize) * pageSize
      : origin;
  function moveTo(first: number, count: number) {
    const next = Math.max(
      0,
      Math.min(first, Math.max(0, timeline.length - count)),
    );
    scrollToDay(next);
    selectDay(Math.max(next, Math.min(next + count - 1, index)));
  }
  function zoom(dir: number, ratio: number, magnification?: number) {
    const next = zoomCells(pageSize, dir, ratio, limit, 3, magnification);
    setSize(next.count);
    moveTo(offset + next.delta, next.count);
  }
  const chart = useRef<HTMLDivElement>(null);
  const axis = useAxisGestures(
    chart,
    pageSize,
    (n) => moveTo(offset + n, pageSize),
    zoom,
    dragging,
  );
  function undoProfile() {
    if (!can || !previous) return;
    update({ ...task, profile: previous.profile });
    remember(null);
  }
  useUndo(can && previous && !dragging && !touchLoad ? undoProfile : undefined);
  const visible = timeline
    .slice(offset, offset + pageSize)
    .map(({ day, load }) => ({
      day,
      load,
      ...availability(task, m, day),
    }));
  const current = visible[index - offset];
  const after: string[] = [];
  if (end && visible.length < pageSize) {
    for (const day of workingDays(add(end, 1), cal)) {
      after.push(day);
      if (visible.length + after.length === pageSize) break;
    }
  }
  const equalFit =
    !!fit && JSON.stringify(fit.profile) === JSON.stringify(task.profile);
  const nextRisk = risks.find((v) => v.day > current?.day) ?? risks[0];
  const workdays = duration(task);

  function setProfile(profile: Task["profile"], savePrevious = true) {
    if (!can) return;
    const after = { ...task, profile };
    remember({
      profile: savePrevious || !previous ? task.profile : previous.profile,
      after,
      revision: s.revision,
    });
    update(after);
  }
  function adjust(i: number, value: number, savePrevious = true) {
    if (
      !can ||
      !timeline[i] ||
      afterRelease(timeline[i].day) ||
      !Number.isFinite(value)
    )
      return;
    const profile = [...(task.profile ?? [])];
    while (profile.length <= i) profile.push(null);
    const amount = fmt(Math.max(0, Math.min(1, value)));
    profile[i] = amount === task.rate ? null : amount;
    setProfile(trimProfile(profile), savePrevious);
  }
  const gesture = useRef<{
    id: number;
    revision: number;
    y: number;
    top: number;
    height: number;
    before: Task["profile"];
    changed: boolean;
  } | null>(null);
  // A long press keeps the pointer-down callbacks until release.
  const liveRevision = useRef(s.revision);
  React.useLayoutEffect(() => {
    liveRevision.current = s.revision;
  }, [s.revision]);
  function move(e: React.PointerEvent, i: number) {
    const g = gesture.current;
    if (
      !g ||
      g.revision !== s.revision ||
      g.id !== e.pointerId ||
      (!g.changed && Math.abs(g.y - e.clientY) < 3)
    )
      return;
    const value = Math.round((1 - (e.clientY - g.top) / g.height) * 20) / 20;
    adjust(i, value, !g.changed);
    g.changed = true;
  }
  function selectDay(i: number) {
    select(Math.max(0, Math.min(timeline.length - 1, i)));
  }
  const valid =
    (who || s.resources) &&
    start &&
    task.days >= (s.resources ? 0.01 : 0.5) &&
    task.rate >= 0.01 &&
    task.rate <= 1;
  const badge = task.actual
    ? "已完成"
    : !end
      ? "待排期"
      : !who
        ? "待分配"
        : risks.length
          ? "本项超载 " + risks.length + " 天"
          : "本项无冲突";
  return (
    <div className="allocation" ref={panel}>
      <div className="allocationStats" aria-live="polite">
        <div>
          <span>
            {task.delivery ? "开发准出" : task.actual ? "计划交期" : "预计完成"}
          </span>
          <strong>{(task.delivery ? plan.release : end) || "—"}</strong>
        </div>
        <div>
          <span>
            {task.delivery ? "研发有投入 / 全程工作日" : "投入天数 / 工期"}
          </span>
          <strong>
            {end
              ? slots.length + " / " + timeline.length
              : "— / " + (workdays || "—")}{" "}
            工作日
          </strong>
        </div>
        {task.delivery && (
          <div>
            <span>计划完整交付</span>
            <strong>{end || "—"}</strong>
          </div>
        )}
        {valid &&
          (nextRisk ? (
            <button
              type="button"
              className="loadStatus hot"
              title="定位下一处超载"
              onClick={() =>
                selectDay(timeline.findIndex((v) => v.day === nextRisk.day))
              }
            >
              {badge} ›
            </button>
          ) : (
            <span className={"loadStatus" + (who ? "" : " pendingOwner")}>
              {badge}
            </span>
          ))}
      </div>
      {!valid || !current ? (
        <div className="allocationEmpty">
          <ChartNoAxesCombined size={34} />
          <strong>每日投入预览</strong>
          <p>
            {!who
              ? s.resources
                ? "选择开始日期后即可编辑每日投入。指派负责人后核对余量和冲突。"
                : "选择负责人和开始日期后，可查看每天的余量。"
              : !task.start
                ? "选择开始日期后，可拖动调整投入或自动避让冲突。"
                : "请检查日期、工作量和默认投入。"}
          </p>
          {task.profile && <p>已保留逐日设置，重新排期后按工作日顺序应用。</p>}
        </div>
      ) : (
        <>
          <div className="allocationNotes">
            {!who && (
              <span className="pendingOwner">
                尚未指派 ·
                以下为拟投入，不占用成员人力。请在「人选与倒排」核对技能和可用人力。
              </span>
            )}
            {who && start < today() && (
              <span>包含过去日期，自动避让保留已投入工作</span>
            )}
            {p.freezeUntil && <span>项目冻结至 {p.freezeUntil}</span>}
            {first === null ? (
              <span>前置未排齐，交期需核对</span>
            ) : (
              first && <span>前置允许开工 {first}</span>
            )}
            {oldEnd && oldEnd !== end && end && (
              <span>
                较上次计划 {oldEnd} ·{" "}
                {varianceLabel({
                  baseline: oldEnd,
                  due: end,
                  actual: "",
                  delta: workdayDelta(oldEnd, end, cal),
                })}
              </span>
            )}
            {(task.delivery?.freeDevelopment || task.delivery?.freeRepair) && (
              <span>斜纹淡色为已释放的原计划投入，不再占用人力</span>
            )}
            {task.start !== start && <span>休息日顺延至 {start}</span>}
            {slots[0] && slots[0].day !== start && (
              <span>首次投入 {slots[0].day}</span>
            )}
            {end > p.to && (
              <span className="red">
                超出项目结束日 {p.to} 共 {diff(end, p.to)} 天
              </span>
            )}
            {start < p.from && (
              <span className="red">早于项目开始日 {p.from}</span>
            )}
            {!end && (
              <span className="red">
                无法在 {MAX_WORKDAYS} 个工作日或 2099 年底前排完
              </span>
            )}
          </div>
          <div className="waveTitle">
            <strong>每日投入</strong>
            {task.delivery && (
              <span className="dualKey">蓝色开发 · 橙色修复</span>
            )}
            <span>人天</span>
            {who && (
              <>
                <span className="freeKey">剩余可用</span>
                {!task.actual && <span className="overKey">超载</span>}
              </>
            )}
            <div className="push" />
            <ZoomButtons zoom={zoom} count={pageSize} limit={limit} />
            <button
              type="button"
              className="icon tiny"
              aria-label="上一段投入"
              disabled={!offset}
              onClick={() => moveTo(offset - pageSize, pageSize)}
            >
              <ChevronLeft />
            </button>
            <span>
              {offset + 1}–{offset + visible.length} / {timeline.length}
            </span>
            <button
              type="button"
              className="icon tiny"
              aria-label="下一段投入"
              disabled={offset + pageSize >= timeline.length}
              onClick={() => moveTo(offset + pageSize, pageSize)}
            >
              <ChevronRight />
            </button>
          </div>
          <div className="waveChart" ref={chart}>
            <div className="waveAxis">
              <span>1</span>
              <span>0.5</span>
              <span>0</span>
            </div>
            <div
              className="wavePlot"
              onPointerDown={(e) => {
                if (e.pointerType === "touch") axis.touch(e);
              }}
              style={{ gridTemplateColumns: "repeat(" + pageSize + ",1fr)" }}
            >
              {visible.map(({ day, load: planned, free, excess }, n) => {
                const i = offset + n;
                const repair = afterRelease(day);
                const editable = can && !repair;
                const load = touchLoad?.index === i ? touchLoad.value : planned;
                const hot = !task.actual && booked(day) && !!who && load > free;
                const gap = n && diff(day, visible[n - 1].day) > 1;
                return (
                  <div
                    key={i}
                    className={
                      "waveDay" +
                      (repair ? " repairDay" : "") +
                      (!booked(day) ? " freedDay" : "") +
                      (index === i ? " selected" : "") +
                      (hot
                        ? " hot"
                        : !task.actual && excess
                          ? " occupied"
                          : "") +
                      (gap ? " gap" : "")
                    }
                  >
                    <button
                      type="button"
                      role="slider"
                      aria-label={day + (repair ? " 修复预留" : " 投入")}
                      aria-valuemin={0}
                      aria-valuemax={1}
                      aria-valuenow={load}
                      aria-valuetext={
                        who
                          ? load + " 人天，剩余可用 " + free + " 人天"
                          : "拟投入 " + load + " 人天"
                      }
                      aria-readonly={!editable}
                      aria-orientation="vertical"
                      className="waveControl"
                      onFocus={() => select(i)}
                      onClick={() => select(i)}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || !e.isPrimary) return;
                        if (e.pointerType === "touch") {
                          if (!editable) return;
                          const { top, height } =
                            e.currentTarget.getBoundingClientRect();
                          const valueAt = (y: number) =>
                            Math.max(
                              0,
                              Math.min(
                                1,
                                Math.round((1 - (y - top) / height) * 20) / 20,
                              ),
                            );
                          axis.touch(e, {
                            vertical: true,
                            hold: () => {
                              select(i);
                              setTouchLoad({ index: i, value: load });
                            },
                            move: (_, y) =>
                              setTouchLoad({ index: i, value: valueAt(y) }),
                            drop: (_, y) => {
                              if (liveRevision.current !== s.revision) return;
                              const next = valueAt(y);
                              if (next !== planned) adjust(i, next);
                            },
                            stop: () => setTouchLoad(null),
                          });
                          return;
                        }
                        select(i);
                        if (!editable) return;
                        const { top, height } =
                          e.currentTarget.getBoundingClientRect();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setDragging(true);
                        gesture.current = {
                          id: e.pointerId,
                          revision: s.revision,
                          y: e.clientY,
                          top,
                          height,
                          before: task.profile,
                          changed: false,
                        };
                      }}
                      onPointerMove={(e) => move(e, i)}
                      onPointerUp={(e) => {
                        move(e, i);
                        setDragging(false);
                        gesture.current = null;
                      }}
                      onLostPointerCapture={() => {
                        if (
                          can &&
                          gesture.current?.changed &&
                          gesture.current.revision === s.revision
                        ) {
                          update({ ...task, profile: gesture.current.before });
                          remember(null);
                        }
                        setDragging(false);
                        gesture.current = null;
                      }}
                      onKeyDown={(e) => {
                        const v = {
                          ArrowUp: load + 0.05,
                          ArrowDown: load - 0.05,
                          Home: 0,
                          End: 1,
                        }[e.key];
                        if (v === undefined || !editable) return;
                        e.preventDefault();
                        adjust(i, v);
                      }}
                    >
                      <span
                        className="waveFill"
                        style={{ height: load * 100 + "%" }}
                      />
                      {hot && (
                        <span
                          className="waveExcess"
                          style={{
                            bottom: free * 100 + "%",
                            height: (load - free) * 100 + "%",
                          }}
                        />
                      )}
                      {who && (
                        <span
                          className="waveLimit"
                          style={{ bottom: free * 100 + "%" }}
                        />
                      )}
                      <span
                        className="wavePoint"
                        style={{ bottom: load * 100 + "%" }}
                      />
                      <span className="waveValue">{load}</span>
                    </button>
                  </div>
                );
              })}
              {after.map((day) => {
                const info = availability(task, m, day);
                return (
                  <div
                    className="waveDay futureDay"
                    key={day}
                    title={
                      who ? day + " · 完工后余量 " + info.free + " 人天" : day
                    }
                  >
                    {who && (
                      <span
                        className="waveLimit"
                        style={{ bottom: info.free * 100 + "%" }}
                      />
                    )}
                    <span className="waveValue">–</span>
                  </div>
                );
              })}
              <div
                className="waveDates"
                style={{ gridTemplateColumns: "repeat(" + pageSize + ",1fr)" }}
                title="拖动日期平移 · 滚轮缩放"
              >
                {[...visible.map((v) => v.day), ...after].map((day, n) => {
                  const v = visible[n];
                  return (
                    <button
                      key={n}
                      type="button"
                      className={
                        "waveDate" +
                        (!v
                          ? " future"
                          : !task.actual &&
                              booked(v.day) &&
                              who &&
                              v.load > v.free
                            ? " hot"
                            : !task.actual && v.excess
                              ? " occupied"
                              : "")
                      }
                      aria-disabled={!v}
                      tabIndex={v ? 0 : -1}
                      onPointerDown={(e) =>
                        axis.grab(
                          e,
                          e.currentTarget.parentElement!.getBoundingClientRect()
                            .width,
                        )
                      }
                      onClick={() => {
                        if (v) select(offset + n);
                      }}
                      aria-label={
                        v
                          ? "查看 " +
                            day +
                            (who ? " 占用" : " 拟投入") +
                            (!task.actual && v.excess ? "，其他特性已超载" : "")
                          : day + " 已完工"
                      }
                    >
                      {md(day)}
                    </button>
                  );
                })}
              </div>
              <svg
                viewBox={"0 0 " + pageSize * 100 + " 100"}
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path
                  d={visible
                    .map(
                      (v, i) =>
                        (i ? "V" : "M0 ") + (100 - v.load * 100) + "h100",
                    )
                    .join("")}
                />
              </svg>
            </div>
          </div>
          <div className="waveDetail">
            <div className="waveInput">
              <strong>{current.day}</strong>
              {!booked(current.day) && <span>已释放</span>}
              {can && !afterRelease(current.day) ? (
                <>
                  <ExactLoad
                    key={current.day}
                    day={current.day}
                    value={current.load}
                    change={(v, previous) => adjust(index, v, previous)}
                  />
                  <span>人天</span>
                  {who && (
                    <button
                      type="button"
                      className="plain blue"
                      onClick={() => adjust(index, current.free)}
                    >
                      用满余量
                    </button>
                  )}
                  <button
                    type="button"
                    className="plain blue"
                    onClick={() => adjust(index, 0)}
                  >
                    暂停一天
                  </button>
                </>
              ) : (
                <span>
                  {afterRelease(current.day)
                    ? current.load
                      ? "修复预留 "
                      : "等待验收 "
                    : ""}
                  {current.load} 人天 ·{" "}
                  {afterRelease(current.day) && can
                    ? "请在上方调整修复安排"
                    : "只读"}
                </span>
              )}
            </div>
            {who && (
              <p>
                {who.name} 可用 {current.limit} · 其他特性占用 {current.used} ·
                剩余 {current.free} 人天
                {!task.actual && current.excess > 0 && (
                  <b className="red">　其他特性已超出 {current.excess} 人天</b>
                )}
                {!task.actual &&
                  booked(current.day) &&
                  current.load > current.free && (
                    <b className="red">
                      　本项超出 {fmt(current.load - current.free)} 人天
                    </b>
                  )}
              </p>
            )}
            {current.others.map(({ item, load }) => (
              <div className="otherLoad" key={item.task.id}>
                <i className={"c" + item.feature.color} />
                {item.project.name} · {item.task.name}
                <b>{load} 人天</b>
              </div>
            ))}
          </div>
          {can &&
            !equalFit &&
            fitWarnings.map(({ text }) => (
              <small key={text} className="red">
                自动避让后 · {text}
              </small>
            ))}
          {can && (
            <div className="waveActions">
              {who && !task.actual && (
                <button
                  type="button"
                  className="btn fitBtn"
                  disabled={!fit || equalFit}
                  onClick={() => {
                    if (!fit) return;
                    setProfile(fit.profile);
                    select(
                      Math.max(
                        0,
                        fit.profile?.findIndex((v) => v !== null) ?? 0,
                      ),
                    );
                  }}
                >
                  <WandSparkles />
                  {equalFit ? "已是建议排期" : "自动避让"}
                  {fit && !equalFit && " · " + fit.end + " 完成"}
                </button>
              )}
              <button
                type="button"
                className="plain blue"
                disabled={!task.profile}
                onClick={() => {
                  setProfile(undefined);
                  select(0);
                }}
              >
                {task.delivery ? "恢复开发均匀投入" : "恢复均匀"}
                {task.profile && base.end && " · " + md(base.end)}
              </button>
              {previous && (
                <button
                  type="button"
                  className="plain"
                  onClick={undoProfile}
                  aria-keyshortcuts="Control+Z Meta+Z"
                >
                  <Undo2 />
                  撤回调整
                </button>
              )}
            </div>
          )}
          {can && (
            <p className="waveHint">
              {task.delivery &&
                "图中仅蓝色开发投入可以调整。要调整橙色部分，请选择自定义修复波形。"}
              {touchLoad && (
                <strong role="status">
                  已选中投入点 · 上下拖动，松手更新草稿。
                </strong>
              )}
              {task.actual
                ? "已完成，仅展示原计划投入。"
                : !who
                  ? "上下拖动调节，触屏请先长按。换人或改期保留投入顺序，保存后生效。"
                  : fit
                    ? "上下拖动调节，触屏请先长按。点日期可精确输入。横滑平移，双指或滚轮缩放。自动避让只重排本项，按默认投入封顶，保存后生效。"
                    : "按当前可用人力无法在排期范围内排完。可更换负责人、协调其他任务或调整默认投入。"}
            </p>
          )}
          {can &&
            suggested &&
            postponed &&
            postponed >= (risk?.minFinish ?? "") && (
              <button
                type="button"
                className="plain blue"
                onClick={() => update({ ...task, start: suggested })}
              >
                均匀顺延 · {md(suggested)} 开始，{md(postponed)} 完成
              </button>
            )}
          {!task.actual && who && !!existing.length && (
            <details className="otherRisks">
              <summary>
                即使移走本项，{who.name} 在全组仍有 {existing.length} 天超载
              </summary>
              <p>其他项目不会随本项调整。可在「人力管理 → 全组冲突」中协调。</p>
              {existing.map((c) => {
                const info = availability(task, m, c.day);
                return (
                  <p key={c.day}>
                    {c.day} · 超出 {info.excess} 人天
                    <br />
                    {info.others
                      .map(
                        ({ item, load }) =>
                          item.project.name +
                          " / " +
                          item.task.name +
                          " " +
                          load,
                      )
                      .join("，")}
                  </p>
                );
              })}
              {can && (
                <button
                  className="plain blue"
                  type="submit"
                  name="after"
                  value="coordinate"
                >
                  保存本项并预览其他冲突
                </button>
              )}
            </details>
          )}
        </>
      )}
    </div>
  );
}
