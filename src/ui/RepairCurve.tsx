import { historyKeys } from "./shortcuts";
import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Undo2 } from "lucide-react";
import {
  add,
  availability,
  fmt,
  MAX_WORKDAYS,
  md,
  workingDays,
  type Task,
} from "../domain/plan";
import { reserved } from "../domain/delivery";
import { zoomCells } from "../domain/timeline";
import { usePlan } from "./common";
import { useAxisGestures } from "./Timeline";
import { readZoom, writeZoom } from "./zoomPreferences";
import { curveActions, ExactLoad } from "./ExactLoad";
import { checkDecimals } from "./DecimalInput";
import { balanceRepairs, evenRepairs, repairBalance } from "./deliveryDraft";

type Props = {
  task: Task;
  release: string;
  split: boolean;
  can: boolean;
  update: (task: Task) => void;
  request?: { index: number; profile?: number[] };
  undo?: () => void;
};
type Drag = {
  index: number;
  value: number;
  id: number;
  y: number;
  height: number;
  source: Task;
  revision: number;
};
export function RepairCurve({
  task,
  release,
  split,
  can,
  update,
  request,
  undo,
}: Props) {
  const { s, m } = usePlan();
  const d = task.delivery!;
  // A waiting day may be outside the stored repair curve. Pad the view
  // only, so merely inspecting that date cannot dirty the draft.
  const profile = (d.profile ?? []).slice();
  if (request && request.profile === d.profile)
    while (profile.length <= request.index) profile.push(0);
  const [selected, select] = useState(request?.index ?? 0);
  const [seen, mark] = useState(request);
  const [drag, preview] = useState<Drag>();
  const [limit, resize] = useState(7);
  const [size, zoom] = useState(() => readZoom(s.me.id, "repair") ?? 7);
  const [origin, move] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const count = Math.min(limit, size);
  const length = Math.max(1, profile.length);
  const index = Math.min(selected, length - 1);
  const offset = Math.max(
    0,
    Math.min(
      length - count,
      index < origin || index >= origin + count
        ? Math.floor(index / count) * count
        : origin,
    ),
  );
  if (seen !== request) {
    mark(request);
    if (request) select(request.index);
  }
  useLayoutEffect(() => {
    if (!request) return;
    panel.current?.scrollIntoView({ block: "center" });
    current.current?.focus({ preventScroll: true });
  }, [request]);
  useLayoutEffect(() => {
    const obs = new ResizeObserver(([entry]) =>
      resize(
        Math.max(3, Math.min(10, Math.floor(entry.contentRect.width / 45))),
      ),
    );
    obs.observe(panel.current!);
    return () => obs.disconnect();
  }, []);
  function pan(first: number, columns = count) {
    if (!checkDecimals(panel.current)) return;
    const start = Math.max(0, Math.min(length - columns, first));
    move(start);
    select(Math.max(start, Math.min(index, start + columns - 1)));
  }
  const axis = useAxisGestures(
    panel,
    count,
    (n) => pan(offset + n),
    (direction, ratio, scale) => {
      const next = zoomCells(count, direction, ratio, limit, 3, scale);
      const nextSize = next.count === count ? size : next.count;
      writeZoom(s.me.id, "repair", nextSize);
      zoom(nextSize);
      pan(offset + next.delta, next.count);
    },
  );
  if (drag && (drag.source !== task || drag.revision !== s.revision || !can))
    preview(undefined);
  function commit(values: number[], focus = index, budget = d.repair) {
    if (!can) return;
    select(focus);
    if (
      d.repair === budget &&
      values.length === profile.length &&
      values.every((x, i) => x === profile[i])
    )
      return;
    const after = {
      ...task,
      days: split ? fmt(task.days - d.repair + budget) : task.days,
      delivery: { ...d, profile: values, repair: budget },
    };
    update(after);
  }
  function change(i: number, value: number) {
    const next = profile.slice();
    if (!next.length && !value) return;
    next[i] = fmt(Math.max(0, Math.min(1, value)));
    commit(next, i);
  }
  // Native touch listeners outlive the initial render. A changed schedule,
  // revision or edit permission invalidates the gesture before pointer-up.
  const live = useRef({ task, revision: s.revision, can });
  useLayoutEffect(() => {
    live.current = { task, revision: s.revision, can };
  });
  function finish(g: Drag, y: number) {
    preview(undefined);
    if (
      !live.current.can ||
      live.current.task !== g.source ||
      live.current.revision !== g.revision
    )
      return;
    change(g.index, dragValue(g, y));
  }
  const days: string[] = [];
  if (release)
    for (const day of workingDays(add(release, 1), s.data.calendar)) {
      days.push(day);
      if (days.length >= offset + count) break;
    }
  const label = (i: number) => days[i] || "第" + (i + 1) + "工作日";
  const amount = (i: number) =>
    drag?.index === i ? drag.value : (profile[i] ?? 0);
  const diff = fmt(
    repairBalance(d) - (drag ? drag.value - (profile[drag.index] ?? 0) : 0),
  );
  const sum = fmt(d.repair - diff);
  const eligible = d.repair >= 0 && d.repair < task.days && d.repair <= 3000;
  const balanced =
    diff && eligible && !drag ? balanceRepairs(profile, d.repair, index) : null;
  const extra = balanced ? balanced.length - profile.length : 0;
  const spread = eligible ? evenRepairs(d.repair, length) : [];
  const free = (i: number) =>
    days[i] && task.owner && !task.actual && reserved(task, release, days[i])
      ? availability(task, m, days[i]).free
      : undefined;
  const left = free(index);
  const canAdopt = split
    ? fmt(sum + task.days - d.repair) <= 3000
    : sum < task.days;
  const visible = Math.min(count, length - offset);
  return (
    <div
      className="repairCurve"
      {...curveActions}
      data-gesture-active={!!drag}
      ref={panel}
    >
      <div className="repairHead">
        <strong>修复波形</strong>
        <span>
          {sum} / {d.repair} 人日
        </span>
        {can && (
          <button
            type="button"
            className="plain"
            aria-label="撤销修复调整"
            aria-keyshortcuts={historyKeys.undo}
            disabled={!undo || !!drag}
            onClick={undo}
          >
            <Undo2 size={15} />
            撤销
          </button>
        )}
      </div>
      {length > count && (
        <div className="repairPager">
          <button
            type="button"
            className="icon tiny"
            aria-label="上一段修复工作日"
            disabled={!offset}
            onClick={() => pan(offset - count)}
          >
            <ChevronLeft />
          </button>
          <span>
            {offset + 1}–{offset + visible} / {length} 工作日
          </span>
          <button
            type="button"
            className="icon tiny"
            aria-label="下一段修复工作日"
            disabled={offset + count >= length}
            onClick={() => pan(offset + count)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      <div
        className="repairDays"
        data-axis-track=""
        data-touch-axis=""
        style={{
          gridTemplateColumns:
            "repeat(" + Math.max(3, visible) + ", minmax(0,1fr))",
        }}
      >
        {Array.from({ length: visible }, (_, n) => {
          const i = offset + n,
            v = amount(i),
            available = free(i);
          const hot = available !== undefined && v > available;
          return (
            <div
              key={i}
              className={
                "repairDayBox" +
                (i === index ? " chosen" : "") +
                (hot ? " hot" : "") +
                (drag?.index === i ? " moving" : "")
              }
            >
              <span>{v}</span>
              <button
                type="button"
                role="slider"
                ref={i === index ? current : null}
                aria-label={label(i) + " 修复投入"}
                aria-readonly={!can}
                aria-valuemin={0}
                aria-valuemax={1}
                aria-valuenow={v}
                aria-valuetext={v + " 人日" + (hot ? "，超出可用量" : "")}
                aria-orientation="vertical"
                onFocus={() => select(i)}
                onClick={() => select(i)}
                onKeyDown={(e) => {
                  if (!can) return;
                  const step = e.shiftKey ? 0.01 : 0.05;
                  if (e.key === "Escape" && drag) {
                    e.preventDefault();
                    preview(undefined);
                    return;
                  }
                  if (drag) return;
                  if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
                    e.preventDefault();
                    change(
                      i,
                      e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? 1
                          : v + (e.key === "ArrowUp" ? step : -step),
                    );
                  }
                }}
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0) return;
                  if (!can) {
                    if (e.pointerType === "touch") axis.touch(e);
                    return;
                  }
                  const g = {
                    index: i,
                    id: e.pointerId,
                    y: e.clientY,
                    height: e.currentTarget.getBoundingClientRect().height,
                    source: task,
                    revision: s.revision,
                    value: v,
                  };
                  if (e.pointerType === "touch") {
                    axis.touch(e, {
                      vertical: true,
                      hold: () => {
                        select(i);
                        preview(g);
                      },
                      move: (_, y) => preview({ ...g, value: dragValue(g, y) }),
                      drop: (_, y) => finish(g, y),
                      stop: () => preview(undefined),
                    });
                  } else {
                    select(i);
                    e.currentTarget.setPointerCapture(e.pointerId);
                    preview(g);
                  }
                }}
                onPointerMove={(e) => {
                  if (e.pointerType !== "touch" && drag?.id === e.pointerId)
                    preview({ ...drag, value: dragValue(drag, e.clientY) });
                }}
                onPointerUp={(e) => {
                  if (e.pointerType !== "touch" && drag?.id === e.pointerId)
                    finish(drag, e.clientY);
                }}
                onPointerCancel={() => preview(undefined)}
                onLostPointerCapture={(e) => {
                  if (e.pointerType !== "touch") preview(undefined);
                }}
              >
                <i style={{ height: v * 100 + "%" }} />
                {available !== undefined && (
                  <b style={{ bottom: available * 100 + "%" }} />
                )}
              </button>
              <button
                className="repairDate"
                type="button"
                onClick={() => select(i)}
              >
                {days[i] ? md(days[i]) : "第" + (i + 1) + "天"}
              </button>
            </div>
          );
        })}
      </div>
      {can && (
        <>
          <div className="repairControls">
            <strong>{label(index)}</strong>
            <ExactLoad
              key={label(index)}
              repairDay={label(index)}
              label="当日修复投入"
              value={amount(index)}
              change={(v) => change(index, v)}
            />
          </div>
          {left !== undefined && (
            <span className="repairCapacity">
              绿色虚线表示当日余量 · 可用 {left} 人日{" "}
              {amount(index) > left && (
                <b>超出 {fmt(amount(index) - left)} 人日</b>
              )}
            </span>
          )}
          <div className="repairActions">
            <button
              type="button"
              disabled={!eligible}
              onClick={() => commit(spread)}
            >
              均摊预留
              {spread.length > length
                ? "（+" + (spread.length - length) + "天）"
                : ""}
            </button>
            <button
              type="button"
              disabled={length >= MAX_WORKDAYS}
              onClick={() => commit([...profile, 0], profile.length)}
            >
              增加一天
            </button>
            <button
              type="button"
              title="删除选中日，后续投入前移一个工作日"
              disabled={length <= 1}
              onClick={() =>
                commit(
                  profile.filter((_, i) => i !== index),
                  Math.min(index, length - 2),
                )
              }
            >
              移除选中日
            </button>
          </div>
          {diff !== 0 && (
            <div className="repairFix" role="status">
              <strong>
                {diff > 0 ? "待分配" : "超出预留"} {Math.abs(diff)} 人日
              </strong>
              {balanced && (
                <button type="button" onClick={() => commit(balanced)}>
                  分摊差额{extra ? "（+" + extra + "天）" : ""}
                </button>
              )}
              {!drag && (
                <span>
                  {balanced
                    ? "保留选中日和暂停日的投入，将差额分摊至其余工作日。"
                    : amount(index) > d.repair
                      ? "选中日的投入超过修复预留，请减少当日投入或均摊预留。"
                      : "请调整每日投入或均摊预留。"}
                </span>
              )}
              {!drag && canAdopt && (
                <button
                  type="button"
                  className="plain"
                  onClick={() => commit(profile, index, sum)}
                >
                  将预留改为 {sum} 人日
                  {split ? "，同步调整总量" : "，保持总量不变"}
                </button>
              )}
            </div>
          )}
          <p className="repairHint">
            {drag
              ? "上下拖动可预览，松开后更新草稿。"
              : "上下拖动橙色柱可调整投入，触屏操作请先长按。移除选中日后，后续投入将前移一个工作日。"}
          </p>
        </>
      )}
    </div>
  );
}

function dragValue(g: Drag, y: number) {
  const initial = g.source.delivery?.profile?.[g.index] ?? 0;
  if (Math.abs(g.y - y) < 4) return initial;
  return Math.max(
    0,
    Math.min(1, Math.round((initial + (g.y - y) / g.height) * 20) / 20),
  );
}
