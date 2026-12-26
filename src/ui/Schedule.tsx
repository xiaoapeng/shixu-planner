import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Folder,
  TriangleAlert,
  SlidersHorizontal,
  Search,
  Expand,
  Shrink,
  CalendarDays,
  Rows3,
  Rows2,
  Undo2,
  Flag,
  Layers3,
  GripVertical,
  Check,
  X,
  ChevronsDownUp,
  ChevronsUpDown,
  UserRound,
  MoreHorizontal,
} from "lucide-react";
import { usePlan, Avatar, Unit, type Filter, type Scale } from "./common";
import {
  add,
  diff,
  range,
  work,
  week,
  md,
  today,
  fmt,
  completion,
  pack,
  schedule,
  bounds,
  key,
  type Item,
  type Feature,
  type Task,
} from "../domain/plan";
const filters: Filter[] = ["全部特性", "未排期", "未指派", "人力冲突"];
type Drag = {
  id: string;
  start: string;
  end: string;
  x: number;
  y: number;
  errors: number;
};
export function Schedule() {
  const {
    p,
    s,
    m,
    edit,
    view,
    amount,
    open,
    change,
    jump,
    anchor,
    setAnchor,
    scale,
    setScale,
    query,
    setQuery,
    filter,
    setFilter,
    full,
    toggleFull,
    focus,
    clearFocus,
    notify,
    undo,
    undoable,
  } = usePlan();
  const [fold, foldSet] = useState<string[]>([]),
    [compact, stack] = useState(
      () => localStorage.getItem("sx-compact") === "true",
    ),
    [menu, pop] = useState(""),
    [drag, preview] = useState<Drag | null>(null),
    [w, width] = useState(1100);
  useEffect(() => {
    localStorage.setItem("sx-compact", String(compact));
  }, [compact]);
  const scroll = useRef<HTMLDivElement>(null),
    left = useRef<HTMLDivElement>(null);
  const tree = view === "特性树";
  const { start, end } = useMemo(() => bounds(p, m), [p, m]);
  const first =
    scale === "全局"
      ? start
      : scale === "月"
        ? (anchor || start).slice(0, 8) + "01"
        : anchor || start;
  const count =
    scale === "日"
      ? 21
      : scale === "全局"
        ? diff(end, start) + 1
        : new Date(
            Date.UTC(+first.slice(0, 4), +first.slice(5, 7), 0),
          ).getUTCDate();
  const days = useMemo(
    () => range(count).map((i) => add(first, i)),
    [first, count],
  );
  const size = Math.max(
      scale === "日" ? 42 : scale === "月" ? 26 : 0,
      w / count,
    ),
    total = size * count;
  const cal = s.data.calendar,
    now = today(),
    right = days.at(-1)!;
  const x = (d: string) => diff(d, first) * size;
  const list = p.features.flatMap((f) =>
    f.tasks.map((t) => m.items.get(t.id)!),
  );
  const conflict = list.filter((i) => m.errors.has(i.task.id));
  const pending = list.filter((i) => !i.start);
  const match = (i: Item) =>
    [true, !i.start, !i.task.owner, m.errors.has(i.task.id)][
      filters.indexOf(filter)
    ] &&
    [i.task.name, i.feature.name, m.people.get(i.task.owner)?.name]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const visible = p.features
    .map((f) => ({
      f,
      items: f.tasks.map((t) => m.items.get(t.id)!).filter(match),
    }))
    .filter((r) => r.items.length || (!query && filter === filters[0]));
  const update = (task: Task, d: string) => {
    const item = m.items.get(task.id)!;
    if (!edit) return;
    if (!task.owner) {
      open("task", task.id, item.feature.id, d);
      return;
    }
    if (d === item.start) return;
    const result = schedule({ ...task, start: d }, cal);
    const n = conflicts(task, result.slots);
    change("排期 · " + task.name, (data) => {
      data.projects
        .find((a) => a.id === p.id)!
        .features.find((f) => f.id === item.feature.id)!
        .tasks.find((t) => t.id === task.id)!.start = result.start;
    }).then((ok) => {
      if (ok && n)
        notify(
          "已保存 · " +
            m.people.get(task.owner)?.name +
            " 有 " +
            n +
            " 个工作日超载，点击人力冲突查看",
        );
      if (ok && (result.start > right || result.end < first))
        setAnchor(add(result.start, -2));
    });
  };
  function conflicts(task: Task, slots: { day: string; load: number }[]) {
    const person = m.people.get(task.owner);
    if (!person) return 0;
    return slots.filter(({ day, load }) => {
      const cell = m.cells.get(key(person.id, day));
      const cap =
        person.windows.find((a) => a.from <= day && a.to >= day)?.rate ??
        person.rate;
      return (
        fmt(
          (cell?.items
            .filter((e) => e.item.task.id !== task.id)
            .reduce((n, e) => n + e.load, 0) || 0) + load,
        ) > cap
      );
    }).length;
  }
  function pointer(e: React.PointerEvent, task: Task, fromLeft = false) {
    if (!edit || e.button !== 0) return;
    const el = e.currentTarget as HTMLElement,
      track = scroll.current!,
      side = left.current!;
    const origin = e.clientX,
      offset = track.scrollLeft,
      actual = m.items.get(task.id)!.start;
    let latest: Drag | null = null,
      moved = false,
      frame = 0,
      px = e.clientX,
      py = e.clientY,
      last = 0,
      shift = 0,
      pannedAt = performance.now();
    el.setPointerCapture(e.pointerId);
    const move = () => {
      const edge = track.getBoundingClientRect(),
        l = edge.left + side.offsetWidth;
      const direction =
        px > edge.right - 30 ? 1 : px < l + 22 && px >= l - 12 ? -1 : 0;
      if (direction) {
        const previous = track.scrollLeft;
        track.scrollLeft += direction * 11;
        if (
          previous === track.scrollLeft &&
          scale === "日" &&
          performance.now() - pannedAt > 310
        ) {
          pannedAt = performance.now();
          shift += direction;
          setAnchor(add(first, shift));
        }
      }
      const dx = px - origin + track.scrollLeft - offset;
      const delta =
        shift +
        (fromLeft
          ? Math.floor((px - l + track.scrollLeft) / size)
          : Math.round(dx / size));
      const target = fromLeft
        ? add(first, Math.max(shift, Math.min(shift + count - 1, delta)))
        : add(actual, delta);
      if (fromLeft && px < l) {
        latest = null;
        preview(null);
      } else if (
        !latest ||
        delta !== last ||
        latest.x !== px ||
        latest.y !== py
      ) {
        let d = target;
        if (delta < 0 && !fromLeft)
          while (!work(d, cal) && diff(target, d) < 370) d = add(d, -1);
        const q = schedule({ ...task, start: d }, cal);
        latest = {
          id: task.id,
          start: q.start,
          end: q.end,
          x: px,
          y: py,
          errors: conflicts(task, q.slots),
        };
        preview(latest);
        last = delta;
      }
      frame = requestAnimationFrame(move);
    };
    el.onpointermove = (ev) => {
      px = ev.clientX;
      py = ev.clientY;
      if (moved || Math.abs(px - origin) < 4) return;
      moved = true;
      move();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      preview(null);
      el.onpointermove = null;
      el.onpointerup = null;
      el.onpointercancel = null;
      el.onlostpointercapture = null;
    };
    el.onpointercancel = el.onlostpointercapture = stop;
    el.onpointerup = () => {
      stop();
      if (moved) {
        el.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
        };
        setTimeout(() => {
          el.onclick = null;
        }, 0);
        if (latest) update(task, latest.start);
      }
    };
  }
  useEffect(() => {
    const el = scroll.current;
    if (!el || !left.current) return;
    const obs = new ResizeObserver(() =>
      width(Math.max(200, el.clientWidth - left.current!.offsetWidth)),
    );
    obs.observe(el);
    obs.observe(left.current);
    return () => obs.disconnect();
  }, [tree]);
  useEffect(() => {
    if (!focus) return;
    foldSet([]);
    const t = setTimeout(() => {
      scroll.current
        ?.querySelector(".highlight")
        ?.scrollIntoView({
          block: "center",
          inline: "center",
          behavior: "smooth",
        });
    }, 150);
    const timer = setTimeout(clearFocus, 4500);
    return () => {
      clearTimeout(t);
      clearTimeout(timer);
    };
  }, [focus]);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = 0;
  }, [first, scale]);
  function step(n: number) {
    if (scale === "月") {
      const dt = new Date(first);
      dt.setUTCMonth(dt.getUTCMonth() + n);
      setAnchor(dt.toISOString().slice(0, 10));
    } else {
      setAnchor(add(first, 7 * n));
      setScale("日");
    }
  }
  function bar(i: Item) {
    const { task: t } = i,
      person = m.people.get(t.owner),
      errors = m.errors.get(t.id) || [],
      ghost = drag?.id === t.id ? drag : null;
    const a = ghost?.start || i.start,
      b = ghost?.end || i.end;
    const tip = [
      t.name,
      person?.name || "未指派",
      amount(t.days),
      t.rate + " 人天/工作日",
      a + " 至 " + b,
      errors.length ? "超载 " + errors.length + " 天" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (!a)
      return (
        <button
          key={t.id}
          className="unscheduled"
          onPointerDown={(e) => pointer(e, t, true)}
          onClick={() => open("task", t.id, i.feature.id)}
        >
          {edit && <GripVertical />}
          {t.owner ? "拖动排期" : "待指派"}
        </button>
      );
    if (!ghost && (a > right || b < first))
      return (
        <button
          key={t.id}
          className={"outside " + (a > right ? "after" : "")}
          onClick={() => jump(t.id)}
        >
          {md(a)} {t.name}
        </button>
      );
    const pos = Math.max(0, x(a)),
      length = Math.max(3, Math.min(total, x(b) + size) - pos - 5);
    return (
      <button
        key={t.id}
        title={tip}
        aria-label={tip}
        className={
          "bar c" +
          i.feature.color +
          (ghost ? " moving" : "") +
          (focus === t.id ? " highlight" : "") +
          (errors.length ? " risky" : "") +
          (edit ? " editable" : "")
        }
        style={{
          left: pos + 2,
          width: length,
          paddingInline: length < 45 ? 0 : undefined,
        }}
        onPointerDown={(e) => pointer(e, t)}
        onClick={() => open("task", t.id, i.feature.id)}
        onKeyDown={(e) => {
          if (!edit || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
          e.preventDefault();
          const n = e.key === "ArrowLeft" ? -1 : 1;
          let d = add(a, n);
          while (!work(d, cal)) d = add(d, n);
          update(t, d);
        }}
      >
        {length > 35 && <b>{t.name}</b>}
        {length > 118 && <span>{amount(t.days)}</span>}
        {length > 177 && <span>{person?.name || "未指派"}</span>}
        {!!errors.length && !ghost && (
          <>
            <i
              className="risk"
              title={"查看 " + errors.length + " 天冲突"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                open("conflicts", t.id);
              }}
            >
              <TriangleAlert size={14} />
            </i>
            {errors.map((c) => (
              <i
                key={c.day}
                className="stripe"
                style={{ left: x(c.day) - pos - 3, width: size }}
              />
            ))}
          </>
        )}
      </button>
    );
  }
  const phases = [...p.phases].sort((a, b) => a.date.localeCompare(b.date));
  const dateLabel =
    first.slice(0, 4) +
    "年" +
    Number(first.slice(5, 7)) +
    "月" +
    (first.slice(0, 7) === right.slice(0, 7)
      ? ""
      : " – " +
        (first.slice(0, 4) === right.slice(0, 4)
          ? ""
          : right.slice(0, 4) + "年") +
        Number(right.slice(5, 7)) +
        "月");
  const markerRows: number[] = [];
  const marks = [...p.marks]
    .filter((v) => v.date >= first && v.date <= right)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((v) => {
      const pos = x(v.date) + size / 2,
        len = Math.min(155, v.name.length * 14 + 27),
        a = pos + len > total ? Math.max(0, pos - len) : pos;
      let row = markerRows.findIndex((b) => b < a - 8);
      if (row < 0) row = markerRows.length;
      markerRows[row] = a + len;
      return { ...v, pos, row, flip: a < pos };
    });
  const markerHeight = Math.max(36, markerRows.length * 30 + 6);
  function row(f: Feature, items: Item[]) {
    const all = f.tasks.map((t) => m.items.get(t.id)!),
      finish = completion(all);
    const ds = all
      .filter((i) => i.start)
      .flatMap((i) => [i.start, i.end])
      .sort();
    const collapsed = fold.includes(f.id) && !focus;
    const a = ds[0],
      b = ds.at(-1)!;
    return (
      <React.Fragment key={f.id}>
        <div className={"row parent c" + f.color}>
          <div className="side">
            <button
              className="featureName"
              onClick={() =>
                foldSet(
                  collapsed ? fold.filter((x) => x !== f.id) : [...fold, f.id],
                )
              }
            >
              {collapsed ? <ChevronRight /> : <ChevronDown />}
              <Folder className="folder" />
              <strong>{f.name}</strong>
              <small>{f.tasks.length}</small>
            </button>
            <button
              className="icon tiny more"
              title="编辑 L2"
              onClick={() => open("feature", f.id)}
            >
              <MoreHorizontal />
            </button>
            {edit && (
              <button
                className="icon tiny"
                title="添加 L3 特性"
                onClick={() => open("task", "", f.id)}
              >
                <Plus />
              </button>
            )}
          </div>
          {tree ? (
            <div className="treeSummary">
              {finish ? "预计完成 " + finish : "尚未排齐"} ·{" "}
              {amount(all.reduce((n, i) => n + i.task.days, 0))}
            </div>
          ) : (
            <div className="lane">
              {a && a <= right && b >= first && (
                <>
                  <i
                    className="bracket"
                    style={{
                      left: Math.max(0, x(a)) + 3,
                      width: Math.max(
                        2,
                        Math.min(total, x(b) + size) - Math.max(0, x(a)) - 6,
                      ),
                    }}
                  />
                  {finish && (
                    <span
                      className="completion"
                      style={
                        x(b) + size > total - 110
                          ? { right: Math.max(2, total - x(b) - size + 9) }
                          : { left: x(b) + size + 6 }
                      }
                    >
                      {md(finish)} 完成
                    </span>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {!collapsed &&
          (compact && !tree && !focus
            ? pack(items)
            : items.map((i) => [i])
          ).map((lane, n) => {
            const i = lane[0],
              t = i.task,
              person = m.people.get(t.owner);
            return (
              <div className="row child" key={t.id}>
                <div className={"side" + (focus === t.id ? " highlight" : "")}>
                  {lane.length === 1 ? (
                    <button
                      className={
                        "childName" + (!tree && edit ? " movable" : "")
                      }
                      title={
                        t.name +
                        " · " +
                        (person?.name || "未指派") +
                        " · " +
                        amount(t.days)
                      }
                      onClick={() => open("task", t.id, f.id)}
                      onPointerDown={(e) => {
                        if (!tree) pointer(e, t, true);
                      }}
                    >
                      <span className="branch" />
                      <span className="ell">{t.name}</span>
                      {!tree &&
                        (person ? (
                          <Avatar p={person} size={24} />
                        ) : (
                          <UserRound className="push" />
                        ))}
                    </button>
                  ) : (
                    <button className="childName" onClick={() => stack(false)}>
                      <span className="branch" />
                      排期 {n + 1} · {lane.length} 项
                    </button>
                  )}
                </div>
                {tree ? (
                  <div className="treeDetail">
                    <button onClick={() => open("task", t.id, f.id)}>
                      {person && <Avatar p={person} />}
                      {person?.name || "未指派"}
                    </button>
                    <span>{amount(t.days)}</span>
                    <span>{t.rate}</span>
                    <span>{i.start || "未排期"}</span>
                    <span>{i.end || "—"}</span>
                    <button
                      className={m.errors.has(t.id) ? "red" : "blue"}
                      onClick={() =>
                        m.errors.has(t.id)
                          ? open("conflicts", t.id)
                          : jump(t.id)
                      }
                    >
                      {m.errors.has(t.id) ? "查看冲突" : "定位排期"}
                    </button>
                  </div>
                ) : (
                  <div
                    className="lane"
                    onDoubleClick={(e) => {
                      if (edit && e.target === e.currentTarget)
                        open(
                          "task",
                          "",
                          f.id,
                          add(
                            first,
                            Math.floor(
                              (e.clientX -
                                e.currentTarget.getBoundingClientRect().left) /
                                size,
                            ),
                          ),
                        );
                    }}
                  >
                    {lane.map(bar)}
                  </div>
                )}
              </div>
            );
          })}
      </React.Fragment>
    );
  }
  return (
    <section className="panel sheet">
      <div className="toolbar">
        {!tree && (
          <>
            <button
              className="btn today"
              onClick={() => {
                setScale("日");
                setAnchor(add(now, -((week(now) + 6) % 7)));
              }}
            >
              今天
            </button>
            <div className="dates">
              <button
                className="icon tiny"
                aria-label="上一段"
                onClick={() => step(-1)}
              >
                <ChevronLeft />
              </button>
              <label className="datePick">
                {dateLabel}
                <ChevronDown size={14} />
                <input
                  type="date"
                  value={first}
                  onChange={(e) => {
                    if (e.target.value) {
                      setAnchor(e.target.value);
                      setScale("日");
                    }
                  }}
                  onClick={(e) => {
                    try {
                      e.currentTarget.showPicker();
                    } catch {}
                  }}
                />
              </label>
              <button
                className="icon tiny"
                aria-label="下一段"
                onClick={() => step(1)}
              >
                <ChevronRight />
              </button>
            </div>
            <span className="divider" />
            <div className="segments">
              {(["日", "月", "全局"] as Scale[]).map((v) => (
                <button
                  key={v}
                  onClick={() => {
                    if (v === "全局") setAnchor("");
                    setScale(v);
                  }}
                  className={v === scale ? "on" : ""}
                >
                  {v}
                </button>
              ))}
            </div>
          </>
        )}
        {tree && <strong>特性清单</strong>}
        <div className="push" />
        {!!conflict.length && (
          <button
            title="此项目超载的 L3 数量"
            className="warning"
            onClick={() => open("conflicts")}
          >
            <TriangleAlert />
            人力冲突 <b>{conflict.length}</b>
          </button>
        )}
        <div className="popupbase">
          <button
            className={
              "plain " + (query || filter !== filters[0] ? "blue" : "")
            }
            onClick={() => pop(menu ? "" : "filter")}
          >
            <SlidersHorizontal />
            {filter === filters[0] ? "筛选" : filter}
          </button>
          {menu && (
            <>
              <div className="dismiss" onClick={() => pop("")} />
              <div className="menu end">
                <label className="search">
                  <Search />
                  <input
                    autoFocus
                    placeholder="特性名或成员"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {query && (
                    <button onClick={() => setQuery("")}>
                      <X />
                    </button>
                  )}
                </label>
                {filters.map((f, i) => (
                  <button
                    key={f}
                    onClick={() => {
                      setFilter(f);
                      foldSet([]);
                      if (!i) setQuery("");
                      pop("");
                    }}
                  >
                    {f}{" "}
                    <small>
                      {
                        [
                          list.length,
                          pending.length,
                          list.filter((i) => !i.task.owner).length,
                          conflict.length,
                        ][i]
                      }
                    </small>
                    {filter === f && <Check className="blue push" />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        {!tree && (
          <button
            className={"icon " + (compact ? "blue" : "")}
            title={compact ? "展开为单行" : "自动紧凑排列 · 合并不重叠的特性"}
            onClick={() => stack(!compact)}
          >
            {compact ? <Rows2 /> : <Rows3 />}
          </button>
        )}
        <button
          className="icon hideSmall"
          onClick={undo}
          title="撤销上次修改"
          disabled={!undoable}
        >
          <Undo2 />
        </button>
        <span className="divider" />
        <button
          className="icon"
          title={full ? "退出全屏" : "全屏"}
          onClick={toggleFull}
        >
          {full ? <Shrink /> : <Expand />}
        </button>
      </div>
      <div className={"scroll" + (tree ? " tree" : "")} ref={scroll}>
        <div
          className="matrix"
          style={
            {
              "--total": tree ? "770px" : total + "px",
              "--day": size + "px",
            } as React.CSSProperties
          }
        >
          {!tree && (
            <div className="background">
              {days.map((d, k) =>
                size < 18 && d.slice(8) !== "01" ? null : (
                  <div
                    key={d}
                    style={{ left: k * size, width: size }}
                    className={work(d, cal) ? "" : "rest"}
                  />
                ),
              )}
              {marks.map((v) => (
                <i
                  className="guide"
                  key={v.id}
                  style={{ left: v.pos, top: 112 + v.row * 30 }}
                />
              ))}
              {first <= now && right >= now && (
                <i className="todayLine" style={{ left: x(now) + size / 2 }} />
              )}
            </div>
          )}
          <div className="matrixHead">
            <div className="row datesRow">
              <div className="side" ref={left}>
                <button
                  className="plain"
                  onClick={() =>
                    foldSet(fold.length ? [] : p.features.map((f) => f.id))
                  }
                  title="全部折叠或展开"
                >
                  {fold.length ? <ChevronsUpDown /> : <ChevronsDownUp />}
                  特性名称
                </button>
                {edit && (
                  <button
                    title="新建 L2 特性"
                    className="plain blue"
                    onClick={() => open("feature")}
                  >
                    <Plus />
                    L2
                  </button>
                )}
              </div>
              {tree ? (
                <div className="treeDetail">
                  {[
                    "负责人",
                    "工作量",
                    "日投入",
                    "开始时间",
                    "完成时间",
                    "操作",
                  ].map((x) => (
                    <span key={x}>{x}</span>
                  ))}
                </div>
              ) : (
                <div className="lane dayCells">
                  {days.map((d, i) => {
                    if (size < 23 && i % Math.ceil(52 / size) !== 0)
                      return null;
                    return (
                      <div
                        className={
                          (work(d, cal) ? "" : "rest ") +
                          (d === now ? "current" : "")
                        }
                        key={d}
                        style={{ left: i * size, width: size < 23 ? 52 : size }}
                        title={d + (work(d, cal) ? " 工作日" : " 休息日")}
                      >
                        <small>{"日一二三四五六"[week(d)]}</small>
                        <strong>
                          {size < 23 ? md(d) : Number(d.slice(-2))}
                        </strong>
                        {cal[d] !== undefined && (
                          <sup>{cal[d] ? "班" : "休"}</sup>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {!tree && (
              <>
                <div className="row phaseRow">
                  <div className="side">
                    <Layers3 />
                    项目阶段
                    {edit && (
                      <button
                        className="icon tiny push"
                        onClick={() => open("phase")}
                      >
                        <Plus />
                      </button>
                    )}
                  </div>
                  <div className="lane">
                    {phases.map((v, i) => {
                      const l = Math.max(0, x(v.date)),
                        r = Math.min(
                          total,
                          phases[i + 1]
                            ? x(phases[i + 1].date)
                            : x(p.to) + size,
                        );
                      return r <= l ? null : (
                        <button
                          key={v.id}
                          title={v.name + " · " + v.date}
                          onClick={() => open("phase", v.id)}
                          className={"phase c" + v.color}
                          style={{ left: l + 2, width: Math.max(1, r - l - 4) }}
                        >
                          {v.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="row markRow" style={{ height: markerHeight }}>
                  <div className="side">
                    <Flag />
                    里程碑
                    {edit && (
                      <button
                        className="icon tiny push"
                        onClick={() => open("mark")}
                      >
                        <Plus />
                      </button>
                    )}
                  </div>
                  <div className="lane">
                    {marks.map((v) => (
                      <button
                        key={v.id}
                        onClick={() => open("mark", v.id)}
                        title={v.date + " " + v.name}
                        className={"mark" + (v.flip ? " flip" : "")}
                        style={{ left: v.pos, top: v.row * 30 + 3 }}
                      >
                        <i />
                        <span>{v.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
          {visible.map((v) => row(v.f, v.items))}
          {!visible.length && (
            <div className="noRows">
              {!p.features.length ? "尚未添加 L2 特性" : "没有匹配的特性"}
              {edit && !p.features.length ? (
                <button
                  title="新建 L2 特性"
                  className="plain blue"
                  onClick={() => open("feature")}
                >
                  添加 L2 特性
                </button>
              ) : (
                <button
                  className="plain blue"
                  onClick={() => {
                    setFilter(filters[0]);
                    setQuery("");
                  }}
                >
                  清除筛选
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <footer>
        <span>
          共 <strong>{list.length}</strong> 个特性
        </span>
        <span className="divider" />
        <button
          className="plain"
          onClick={() => {
            foldSet([]);
            setFilter(filter === "未排期" ? filters[0] : "未排期");
          }}
        >
          未排期 <strong>{pending.length}</strong>
        </button>
        <span className="divider" />
        <span>
          总计{" "}
          <strong>{amount(list.reduce((n, i) => n + i.task.days, 0))}</strong>
        </span>
        <div className="push" />
        {!tree && (
          <>
            <span className="legend">
              <i />
              非工作日
            </span>
            <span className="legend">
              <i className="diamond" />
              里程碑
            </span>
            <span className="divider" />
          </>
        )}
        <Unit />
      </footer>
      {drag && (
        <div
          className="dragTip"
          style={{
            left: Math.min(innerWidth - 222, Math.max(5, drag.x - 80)),
            top: Math.max(8, drag.y - 70),
          }}
        >
          {md(drag.start)} – {md(drag.end)} · {m.items.get(drag.id)?.task.name}
          {!!drag.errors && <div>超载 {drag.errors} 天 · 仍可排期</div>}
        </div>
      )}
    </section>
  );
}
