import { labelSearchKey, textPrefix } from "../domain/names";
import { ScheduleReading } from "./ScheduleReading";
import { TimelineMenu } from "./TimelineMenu";
import { TaskPath } from "./TaskPath";
import { GapButton, useScheduleGaps } from "./ScheduleGaps";
import { useScheduleDivider } from "./ScheduleDivider";
import "./ScheduleLayout.css";
import { historyKeys } from "./shortcuts";
import {
  projectBaseline,
  baselineNode,
  withBaseline,
  type BaselineNode,
} from "../domain/baselines";
import { reserved } from "../domain/delivery";
import {
  milestoneCaptions,
  releasedCapacityLabels,
  taskMeasure,
  taskOwner,
} from "./taskLabels";
import { canSeeExecution } from "./Binding";
import { executionLabel } from "../domain/execution";
import "./FeatureModes.css";
import { indexTree, taskList, type TreeNode } from "../domain/tree";
import { outline, pathOf } from "../domain/treeActions";
import { useHierarchy } from "./Hierarchy";
import { RestToggle, TimeRuler, useTimeline, ZoomButtons } from "./Timeline";
import { readZoom, restoreSpan, writeZoom } from "./zoomPreferences";
import {
  delivery,
  dateWindow,
  varianceLabel,
  detailSpan,
  withinPeriod,
  monthSpan,
  shiftSpan,
  ruler,
  type Span,
} from "../domain/timeline";
import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Folder,
  TriangleAlert,
  Expand,
  Shrink,
  ListChecks,
  Eye,
  EyeOff,
  ListTree,
  Rows3,
  Rows2,
  Undo2,
  Redo2,
  Flag,
  Layers3,
  GripVertical,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  UserRound,
  MoreHorizontal,
  ZoomIn,
  FileText,
  GitCompareArrows,
} from "lucide-react";
import { trackDrag } from "./drag";
import {
  usePlan,
  Avatar,
  Dialog,
  monthValue,
  Unit,
  type Filter,
  type Scale,
} from "./common";
import {
  add,
  diff,
  deliveryDates,
  forecastDue,
  fmt,
  releaseDates,
  work,
  week,
  md,
  overloads,
  pack,
  projectEffort,
  schedule,
  bounds,
  phaseStart,
  validDate,
  usesCalendarDays,
  type Mark,
  type Slot,
  type Item,
  type Task,
} from "../domain/plan";
import { ScheduleFilters, SelectedFilters } from "./ScheduleFilters";
import {
  scheduleRow,
  filterItems,
  toggleOption,
} from "../domain/scheduleFilters";
type MarkerKind = "phase" | "mark";
const minDragDayWidth = 5;
type Source =
  | { kind: "task"; item: Task; handle?: "title" | "placeholder" }
  | { kind: MarkerKind; item: Mark };
type Drag = {
  kind: Source["kind"];
  name: string;
  id: string;
  start: string;
  end: string;
  x: number;
  y: number;
  errors: number;
  slots?: Slot[];
  release?: string;
};
import { DependencyLines } from "./DependencyLines";
import { groupSchedule } from "../domain/dependencies";
// Only presentation state lives here. Never retain plan objects, DOM nodes,
// in-progress gestures or editor drafts when leaving the schedule.
type Position = { top: number; row: RowAnchor };
export type ScheduleMemory = {
  position: Position;
  filter: Filter;
  query: string;
  anchor: string;
  days: number;
  scale: Scale;
  preferred: Scale | Span | undefined;
  toolsOpen: boolean;
  normalFold: string[];
  searchFold: string[];
  showOverheads: boolean;
  closedSearch: string;
  located: string;
  locked: boolean;
  showMatched: boolean;
  originalFor: string;
  opened: ReturnType<typeof useScheduleGaps>["opened"];
};

type MatrixProps = {
  measured: boolean;
  position?: Position;
  remember: (position: Position) => void;
  revision: number;
  focus: string;
  tasksOnly: boolean;
  hierarchy: ReturnType<typeof indexTree>;
  tree: boolean;
  viewport: React.RefObject<HTMLDivElement | null>;
  rows: (TreeNode | Item[])[];
  children: React.ReactNode;
};
type RowAnchor = { id: string; clipped: number } | null;

// Read the previous layout before React swaps the two views. Their headers
// and row heights differ, so preserving scrollTop alone changes the task.
function headerBottom(panel: HTMLElement) {
  // On short phones only the dates stick. The other rows scroll away.
  return Math.max(
    panel.querySelector(".matrixHead")!.getBoundingClientRect().bottom,
    panel.querySelector(".datesRow")!.getBoundingClientRect().bottom,
  );
}
class MatrixViewport extends React.Component<MatrixProps> {
  private restored = false;
  private readRow(panel: HTMLElement): RowAnchor {
    if (!panel.scrollTop) return null;
    const top = headerBottom(panel);
    for (const row of panel.querySelectorAll<HTMLElement>("[data-rel-row]")) {
      // The spanning group shares its vertical range with the task rows.
      if (row.matches("[data-columns] .scheduleGroup > .parent")) continue;
      const rect = row.getBoundingClientRect();
      if (rect.bottom > top + 1 && rect.top <= top + 1) {
        return {
          id: row.dataset.relRow!,
          clipped: Math.max(0, (top - rect.top) / rect.height),
        };
      }
    }
    return null;
  }
  componentWillUnmount() {
    const panel = this.props.viewport.current;
    if (panel && this.props.measured) {
      this.props.remember({ top: panel.scrollTop, row: this.readRow(panel) });
    }
  }
  getSnapshotBeforeUpdate(previous: MatrixProps): RowAnchor {
    const panel = this.props.viewport.current;
    if (
      !panel ||
      !previous.measured ||
      this.props.focus ||
      (previous.tree === this.props.tree &&
        previous.tasksOnly === this.props.tasksOnly &&
        previous.revision === this.props.revision)
    )
      return null;
    return this.readRow(panel);
  }
  componentDidUpdate(_prev: MatrixProps, _state: unknown, anchor: RowAnchor) {
    const panel = this.props.viewport.current;
    if (!panel || !this.props.measured) return;
    if (!this.restored) {
      this.restored = true;
      const saved = this.props.position;
      if (!saved || this.props.focus) return;
      // Fall back to the nearest legal offset if the original task disappeared.
      panel.scrollTop = saved.top;
      anchor = saved.row;
    }
    if (!anchor) return;
    const { rows, hierarchy } = this.props;
    const node = hierarchy.byId.get(anchor.id);
    // Follow the same leaf through packed rows, or its nearest visible
    // ancestor when the user returns to a collapsed branch.
    const ids = new Set([anchor.id]);
    if (this.props.tasksOnly && node?.feature)
      for (const t of node.leaves) ids.add(t.id);
    let index = rows.findIndex((row) =>
      Array.isArray(row)
        ? row.some((i) => ids.has(i.task.id))
        : ids.has(row.id),
    );
    if (index < 0 && node) {
      const parents = new Set<string>();
      for (
        let n = hierarchy.byId.get(node.parentId);
        n;
        n = hierarchy.byId.get(n.parentId)
      )
        parents.add(n.id);
      index = rows.findLastIndex(
        (row) => !Array.isArray(row) && parents.has(row.id),
      );
    }
    if (index < 0) return;
    const target = panel.querySelectorAll("[data-rel-row]").item(index);
    if (!target) return;
    const rect = target.getBoundingClientRect();
    panel.scrollTop +=
      rect.top - headerBottom(panel) + rect.height * anchor.clipped;
  }
  render() {
    const { tree, viewport, children } = this.props;
    return (
      <div className={"scroll" + (tree ? " tree" : "")} ref={viewport}>
        {children}
      </div>
    );
  }
}
function comparisonNote(entry?: BaselineNode) {
  if (!entry) return "";
  if (entry.relation === "added") return "基线后新增";
  if (entry.relation === "split") return "拆分";
  if (entry.relation === "merged") return "合并";
  if (entry.relation === "inherited") return "继承";
  return entry.due ? "" : "基线未排期";
}
function shortVariance(
  { due, baseline, delta }: ReturnType<typeof deliveryDates>,
  unit: string,
) {
  if (delta === null) return "";
  if (due === baseline) return "按期";
  if (delta === 0) return (due > baseline ? "较晚" : "较早") + "·0" + unit;
  return (delta > 0 ? "+" : "") + delta + unit;
}
const addIcon = <Plus />;

function treeAmount(days: number) {
  return monthValue(days) + " 人月 · " + fmt(days) + " 人日";
}

const TreeEffort = React.memo(function TreeEffort({ days }: { days: number }) {
  return (
    <strong className="treeEffort" title="1 人月 = 21.75 人日">
      {monthValue(days)} 人月
      <small>{fmt(days)} 人日</small>
    </strong>
  );
});
// Pass the scalar delivery fields directly. A refresh rebuilds the delivery
// object for every row even when only one task has changed.
const PlanLabel = React.memo(function PlanLabel({
  inlineGates,
  path,
  start,
  comparisonNote,
  risk,
  locked,
  name,
  count,
  description,
  release,
  ...info
}: {
  inlineGates?: boolean;
  path?: string;
  start?: string;
  comparisonNote?: string;
  release?: ReturnType<typeof releaseDates>;
  description?: string;
  risk?: string;
  locked?: boolean;
  name: string;
  count?: number;
} & ReturnType<typeof delivery>) {
  const { label, tone, due, actual, baseline, delta } = info;
  const caption = actual ? "实际完成" : "预计交期";
  const paired = inlineGates && !!due && !!release?.due;
  return (
    <span
      className="planLabel"
      title={[
        path || name,
        start && "计划开始 " + start,
        label,
        due ? caption + " " + due : "交期待定",
        release &&
          (release.actual ? "实际准出 " : "预计准出 ") +
            (release.due || "待定"),
        comparisonNote,
        release?.baseline && "准出基线 " + release.baseline,
        release && varianceLabel(release),
        baseline && "基线 " + baseline,
        varianceLabel(info),
        description && textPrefix(description, 200),
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <span className="planName">
        {locked && <small className="riskTag">锁定</small>}
        {risk && (
          <small className="riskTag" data-risk={risk}>
            {risk}
          </small>
        )}
        {count !== undefined ? (
          <>
            <strong>{name}</strong>
            <small>{count}</small>
          </>
        ) : (
          <span className="ell">{name}</span>
        )}
        {description && (
          <FileText className="descIcon" aria-label="有特性描述" />
        )}
      </span>
      <span className={paired ? "planMeta pairedDates" : "planMeta"}>
        <span
          className={"planState state-" + tone}
          aria-label={label}
          title={
            label === "计划进行中"
              ? "已到计划开始日，实际进度需与负责人确认"
              : label === "已逾期 · 待确认"
                ? "已过预计交期，尚未登记实际完成日"
                : label
          }
        >
          {label === "已逾期 · 待确认" ? (
            <>
              已逾期<span className="stateMore"> · 待确认</span>
            </>
          ) : (
            label
          )}
        </span>
        {paired && release && (
          <span
            className="releaseMeta"
            aria-label={
              (release.actual ? "实际准出 " : "预计准出 ") +
              (release.due || "待定")
            }
          >
            <span className="gatePrefix">
              {release.actual ? "已准出" : "准出"}{" "}
            </span>
            {release.due ? md(release.due) : "待定"}
          </span>
        )}
        {due ? (
          <time dateTime={due} aria-label={caption + " " + due}>
            <span className="duePrefix">
              {actual ? "实际" : paired ? "交付" : "预计"}{" "}
            </span>
            <span className="dueYear">{due.slice(0, 4)}/</span>
            {md(due)}
          </time>
        ) : (
          <span>交期待定</span>
        )}
      </span>
      {release && !inlineGates && (
        <span className="varianceMeta releaseMeta">
          <span>
            {release.actual ? "已准出" : "准出"}{" "}
            {release.due ? md(release.due) : "待定"}
          </span>
          {release.delta !== null && (
            <b
              className={
                release.due === release.baseline
                  ? "onSchedule"
                  : release.delta > 0
                    ? "later"
                    : release.delta
                      ? "earlier"
                      : ""
              }
            >
              <span
                className="fullVariance"
                aria-label={varianceLabel(release)}
              >
                {release.delta === 0
                  ? shortVariance(release, "工作日")
                  : varianceLabel(release)}
              </span>
              <span
                className="shortVariance"
                aria-label={varianceLabel(release)}
              >
                {shortVariance(release, "日")}
              </span>
            </b>
          )}
        </span>
      )}
      {!baseline && comparisonNote && (
        <span className="varianceMeta comparisonNote">{comparisonNote}</span>
      )}
      {baseline && (
        <span
          className={
            due === baseline && !comparisonNote
              ? "varianceMeta onSchedule"
              : "varianceMeta"
          }
        >
          {comparisonNote && (
            <span className="comparisonNote">{comparisonNote}</span>
          )}
          <span className={due ? "baseLabel" : ""}>基线 {md(baseline)}</span>
          {delta !== null && (
            <b className={delta > 0 ? "later" : delta < 0 ? "earlier" : ""}>
              <span className="fullVariance" aria-label={varianceLabel(info)}>
                {delta === 0
                  ? shortVariance(info, "工作日")
                  : varianceLabel(info)}
              </span>
              <span className="shortVariance" aria-label={varianceLabel(info)}>
                {release && "交付 "}
                {shortVariance(info, "工作日")}
              </span>
            </b>
          )}
        </span>
      )}
    </span>
  );
});
function useRowDialog(scroll: React.RefObject<HTMLDivElement | null>) {
  const { modal, view, open, saving } = usePlan();
  // WebKit doesn't necessarily focus a button activated by tap or click.
  const returnToRow = useRef<{
    entry: HTMLButtonElement;
    view: typeof view;
    previous: Element | null;
  } | null>(null);
  function openRow(
    event: { currentTarget: HTMLElement },
    kind: string,
    id: string,
    sub?: string,
    at?: string,
  ) {
    if (saving) return;
    const entry = event.currentTarget.closest("button");
    if (entry?.closest("[data-rel-row]"))
      returnToRow.current = { entry, view, previous: document.activeElement };
    open(kind, id, sub, at);
  }
  const dialogOpen = useRef(false);
  React.useLayoutEffect(() => {
    if (modal.kind) {
      dialogOpen.current = true;
      return;
    }
    // A page mount or a view switch is not a dialog close. A delayed focus
    // correction here would undo a scroll immediately after a task jump.
    if (!dialogOpen.current) return;
    dialogOpen.current = false;
    // dialog.close() restores focus without scrolling. After a breakpoint
    // change the same task can be many rows away from its old pixel offset.
    const frame = requestAnimationFrame(() => {
      const panel = scroll.current;
      const origin = returnToRow.current;
      returnToRow.current = null;
      if (
        origin &&
        (origin.view !== view || document.querySelector("dialog[open]"))
      )
        return;
      const entry = origin?.entry ?? document.activeElement;
      if (!panel || !entry?.closest("[data-rel-row]") || !panel.contains(entry))
        return;
      const rect = entry.getBoundingClientRect();
      if (!rect.height) return;
      const top = Math.max(0, headerBottom(panel));
      const bottom = Math.min(
        window.innerHeight,
        panel.getBoundingClientRect().bottom,
      );
      if (bottom <= top) return;
      if (
        origin &&
        (document.activeElement === document.body ||
          document.activeElement === origin.previous)
      )
        origin.entry.focus({ preventScroll: true });
      if (rect.top < top) panel.scrollTop += rect.top - top - 4;
      else if (rect.bottom > bottom)
        panel.scrollTop += rect.bottom - bottom + 4;
    });
    return () => cancelAnimationFrame(frame);
  }, [modal.kind, view, scroll]);
  return openRow;
}

export function Schedule({ memory }: { memory: Map<string, ScheduleMemory> }) {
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
    spanDays: activeDays,
    showRest,
    setAnchor,
    scale: activeScale,
    setScale,
    query,
    setQuery,
    filter,
    day: now,
    setFilter,
    full,
    toggleFull,
    focus,
    conflictDay,
    clearFocus,
    notify,
    undo,
    undoable,
    redo,
  } = usePlan();
  const progress = useMemo(
    () => new Map(s.work?.progress.map((entry) => [entry.task, entry])),
    [s.work],
  );
  const [saved] = useState(() => memory.get(p.id));
  // Search has its own expansion state. Clearing it restores the original tree.
  const [normalFold, setNormalFold] = useState<string[]>(
      saved?.normalFold ?? [],
    ),
    [searchFold, setSearchFold] = useState<string[]>(saved?.searchFold ?? []),
    [located, locate] = useState(saved?.located ?? ""),
    [showOverheads, setShowOverheads] = useState(saved?.showOverheads ?? false),
    [closedSearch, closeSearchGroup] = useState(saved?.closedSearch ?? ""),
    [only, setOnly] = useState(
      () => localStorage.getItem("sx-tasks-only") === "true",
    ),
    [compact, stack] = useState(
      () => localStorage.getItem("sx-compact") === "true",
    ),
    [toolsOpen, setToolsOpen] = useState(saved?.toolsOpen ?? false),
    [drag, preview] = useState<Drag | null>(null),
    [waiting, setWaiting] = useState<{
      first: string;
      last: string;
      taskId?: string;
      x: number;
      y: number;
    } | null>(null),
    [picking, setPicking] = useState<{
      task: Task;
      date: string;
      revision: number;
      group: string;
      project: string;
    }>(),
    [held, setHeld] = useState<{
      x: number;
      y: number;
      name: string;
      placing: boolean;
    } | null>(null);
  const term = labelSearchKey(query);
  const [fold, foldSet] =
    term || Object.keys(filter).length
      ? ([searchFold, setSearchFold] as const)
      : ([normalFold, setNormalFold] as const);
  useEffect(() => {
    localStorage.setItem("sx-compact", String(compact));
  }, [compact]);
  const left = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const openRow = useRowDialog(scroll);
  const {
    measured,
    split,
    side: sideWidth,
    timeline: w,
    divider,
  } = useScheduleDivider(scroll);
  const tree = view === "特性树";
  // An explicit jump from the workload chart must still reveal a reservation.
  const tasksOnly = !tree && only && !m.items.get(focus)?.overhead;
  function toggleTasks() {
    if (focus) clearFocus();
    locate("");
    setOnly(!tasksOnly);
    localStorage.setItem("sx-tasks-only", String(!tasksOnly));
  }
  // Project comparison is a view preference. It must never end up in a
  // draft, a drag update or an exported copy of the team's plan.
  const [showMatched, setShowMatched] = useState(saved?.showMatched ?? false);
  const [originalFor, showOriginalFor] = useState(saved?.originalFor ?? "");
  const original = p.review?.original;
  const approved = p.review?.baseline;
  const canSwitch = !!original && !!approved && original !== approved;
  const sourceKey = JSON.stringify([s.id, p.id, original, approved]);
  const showingOriginal = canSwitch && originalFor === sourceKey;
  const baseline = useMemo(
    () => projectBaseline(s, p, showingOriginal),
    [s, p, showingOriginal],
  );
  const comparisonCalendar = baseline?.calendar ?? s.data.calendar;
  const versionLabel =
    baseline &&
    (baseline.revision === original ? "立项" : "批准") +
      " V" +
      baseline.revision;
  const {
    items: displayItems,
    extent,
    summaries,
  } = useMemo(() => {
    const items = new Map(m.items);
    for (const [id, item] of items)
      if (item.project.id === p.id && !item.overhead)
        items.set(id, withBaseline(item, baseline));
    const summaries = p.features.map((f) => ({
      ...f,
      baseline: baselineNode(baseline, f.id)?.due,
    }));
    return {
      items,
      summaries,
      extent: bounds({ ...p, features: summaries }, { ...m, items }),
    };
  }, [p, m, baseline]);
  const [locked, lock] = useState(!focus && !!saved?.locked);
  const start = locked ? p.from : extent.start,
    end = locked ? p.to : extent.end;
  const projectDays = diff(end, start) + 1;
  const period = { first: start, count: projectDays };
  // This component is keyed by account, group and project. An explicit
  // jump to a task takes precedence over the saved initial view.
  const [preferred] = useState(() => {
    if (saved) return saved.preferred;
    const level = readZoom(s.me.id, "schedule");
    return typeof level === "number"
      ? restoreSpan(start, level, showRest ? null : s.data.calendar, projectDays)
      : level;
  });
  const initial =
    !anchor && !activeDays && activeScale === "日" ? preferred : undefined;
  const scale = typeof initial === "string" ? initial : activeScale;
  const spanDays = typeof initial === "object" ? initial.count : activeDays;
  const requested = spanDays
    ? typeof initial === "object"
      ? initial
      : { first: anchor, count: spanDays }
    : scale === "全局"
      ? { first: start, count: projectDays }
      : scale === "月"
        ? monthSpan(anchor || start)
        : shiftSpan(
            {
              first: anchor || start,
              count: Math.max(7, Math.min(21, Math.floor(w / 32))),
            },
            0,
          );
  const span = locked
    ? withinPeriod(requested, period, !spanDays && scale === "月")
    : requested;
  const { first, count } = span;

  function navigate(next: Span) {
    setAnchor(next.first, next.count);
  }
  function preset(v: Scale) {
    setAnchor(v === "全局" ? "" : first);
    setScale(v);
  }
  const breaks = useScheduleGaps(
    span,
    displayItems,
    now,
    baseline,
    saved?.opened,
  );
  const axis = useTimeline(
    scroll,
    "schedule",
    span,
    (next, restored) => {
      if (restored) {
        setAnchor(anchor, activeDays);
        setScale(activeScale);
      } else if (next.first === start && next.count === projectDays) preset("全局");
      else navigate(next);
    },
    projectDays,
    tree || !!drag || !!waiting,
    period,
    locked && count === projectDays,
    breaks.win,
  );
  const { win } = axis;
  const columns = win.dates.length,
    size = w / Math.max(1, columns),
    total = w;
  // Pointer capture survives a gap opening. Use only the scale already painted
  // by React for both preview and drop, including a second gap in the same drag.
  const liveAxis = useRef({ win, size, reveal: breaks.reveal });
  React.useLayoutEffect(() => {
    liveAxis.current = { win, size, reveal: breaks.reveal };
  });
  const layout = useMemo(
    () => ruler({ first, count }, w, win.dates, breaks.gaps),
    [first, count, w, win, breaks.gaps],
  );
  const cal = s.data.calendar,
    right = add(first, count - 1);
  const x = (d: string) => win.position(d) * size;
  // Extend the same calendar behind the translucent labels. This part is
  // visual context only, outside the interactive date grid.
  const past = useMemo(() => {
    if (tree || !columns || first <= start) return;
    const from = win.at(-Math.ceil(sideWidth / size));
    const left = from < start ? start : from;
    return dateWindow(
      { first: left, count: diff(first, left) },
      showRest ? null : cal,
    );
  }, [tree, columns, first, start, win, sideWidth, size, showRest, cal]);
  function pastRange(i: Item) {
    if (!past?.dates.length) return null;
    const active = drag?.id === i.task.id ? drag : i;
    const { start, end } = active;
    if (!start || start >= first || end < past.dates[0]) return null;
    const last = past.dates.length;
    const a = Math.max(0, past.position(start));
    const b =
      end >= first ? last : past.position(end) + Number(past.visible(end));
    if (b <= a) return null;
    const width = Math.min(sideWidth, (last - a) * size) - (last - b) * size;
    if (width <= 0) return null;
    return (
      <i
        key={i.task.id}
        className={"pastRange c" + i.feature.color}
        aria-hidden="true"
        style={{ right: total + (last - b) * size, width }}
      />
    );
  }
  const relations = useMemo(
    () => (s.planning ? groupSchedule(s.data) : null),
    [s.planning, s.data],
  );
  const risks = relations?.rows;
  function warnings(t: Task) {
    const row = risks?.get(t.id);
    const labels: string[] = [];
    if (!t.actual && row?.deadlines[0] && row.due > row.deadlines[0].date)
      labels.push("阶段超期");
    if (row?.violations.some((x) => x.days !== null)) labels.push("前置冲突");
    if (row?.violation === null || row?.violations.some((x) => x.days === null))
      labels.push("依赖待定");
    return labels;
  }
  const warning = (t: Task) => warnings(t).at(0);
  const hierarchy = useMemo(() => indexTree(p), [p]);
  const savedMarks = useMemo(() => milestoneCaptions(p.marks), [p.marks]);
  function ancestors(id: string) {
    const reveal = new Set<string>();
    for (let n = hierarchy.byId.get(id); n; n = hierarchy.byId.get(n.parentId))
      reveal.add(n.id);
    return reveal;
  }
  function revealPath(id: string) {
    const reveal = ancestors(id);
    foldSet((prev) =>
      prev.some((key) => reveal.has(key))
        ? prev.filter((key) => !reveal.has(key))
        : prev,
    );
  }
  const controls = useHierarchy(hierarchy, revealPath);
  const list = hierarchy.rows.flatMap((n) =>
    n.task ? [displayItems.get(n.id)!] : [],
  );
  const allOverheads = tree
    ? []
    : [...m.items.values()].filter((i) => i.project.id === p.id && i.overhead);
  const overheads = tasksOnly ? [] : allOverheads;
  const displayed = [...list, ...overheads];
  const outsideCount =
    displayed.filter((i) =>
      [
        i.start,
        i.end,
        i.task.baseline,
        i.task.actual,
        i.task.delivery?.releaseBaseline,
        i.task.delivery?.actual,
      ].some((d) => d && (d < p.from || d > p.to)),
    ).length +
    p.marks.filter((v) => v.date < p.from || v.date > p.to).length +
    summaries.filter(
      (f) => f.baseline && (f.baseline < p.from || f.baseline > p.to),
    ).length;
  const overview = size < minDragDayWidth;
  const dragEnabled = edit && columns > 0 && !overview;
  const conflict = displayed.filter((i) => m.errors.has(i.task.id));
  const pending = list.filter((i) => !i.start && i.task.mode !== "unknown");
  const hasFilters = !!Object.keys(filter).length;
  function matchName(n: TreeNode) {
    if (!term) return true;
    const value = n.task ?? n.feature!;
    return labelSearchKey(
      [
        n.name,
        n.kind,
        value.description,
        n.task?.role,
        n.task?.skills?.map((k) => k.name).join(" "),
        value.owner && m.memberNames.get(value.owner),
      ].join(" "),
    ).includes(term);
  }
  // Count matching descendants even when their parent is folded.
  const textMatches = term
    ? new Set(outline(hierarchy, [], matchName, () => true).map((n) => n.id))
    : null;
  const matchText = ({ task, overhead }: Item) =>
    !textMatches ||
    (overhead
      ? labelSearchKey(
          ["公共投入", task.name, task.role, m.memberNames.get(task.owner)].join(
            " ",
          ),
        ).includes(term)
      : textMatches.has(task.id));
  const fact = (i: Item) =>
    scheduleRow(
      i,
      now,
      m.errors.has(i.task.id),
      warnings(i.task),
      canSeeExecution(s, i.task, edit),
      progress.get(i.task.id),
    );
  const facts = displayed.filter(matchText).map(fact);
  const matches = new Set(filterItems(facts, filter).map((r) => r.id));
  const publicFilterHidden =
    tasksOnly &&
    !matches.size &&
    filter.type?.includes("公共投入") &&
    filterItems(allOverheads.filter(matchText).map(fact), filter).length > 0;
  const filterProps = {
    tasksOnly,
    rows: facts,
    total: displayed.length,
    matched: matches.size,
    change: (next: Filter, text: string) => {
      setSearchFold([]);
      setFilter(next);
      setQuery(text);
      if (focus) clearFocus();
    },
  };
  const reservations = overheads.filter((i) => matches.has(i.task.id));
  const overheadSearch =
    term || hasFilters ? JSON.stringify([filter, term]) : "";
  const overheadOpen =
    (overheadSearch ? closedSearch !== overheadSearch : showOverheads) ||
    reservations.some((i) => i.task.id === focus);
  const showing = focus ? ancestors(focus) : null;
  // matches already includes the descendants of matching summary names.
  // Do not change either of the two sets of collapsed groups.
  const visible = tasksOnly
    ? hierarchy.rows.filter((n) => n.task && matches.has(n.id))
    : outline(
        hierarchy,
        showing ? fold.filter((id) => !showing.has(id)) : fold,
        matchName,
        (t) => matches.has(t.id),
        !hasFilters,
      );
  // In compact mode keep the located item in its own row after the flash ends.
  const separate = focus || located;
  // Only visible subgroups need a separate heading. A filtered branch can
  // share its first visible lane without changing the full summary totals.
  const parentsWithGroups = new Set<string>();
  const rows: (TreeNode | Item[])[] = [];
  for (let i = 0; i < visible.length; ) {
    const n = visible[i++];
    if (n.feature) {
      parentsWithGroups.add(n.parentId);
      rows.push(n);
    } else {
      const items = [displayItems.get(n.id)!];
      // Hidden rest days and point events can share a pixel despite distinct dates.
      if (compact && !tree && n.id !== separate && !usesCalendarDays(n.task!)) {
        while (
          visible[i]?.task &&
          !usesCalendarDays(visible[i].task!) &&
          visible[i].parentId === n.parentId &&
          visible[i].id !== separate
        )
          items.push(displayItems.get(visible[i++].id)!);
        rows.push(...pack(items));
      } else rows.push(items);
    }
  }
  const indent = (node: TreeNode) =>
    ({ "--depth": Math.min(5, node.depth) }) as React.CSSProperties;
  function badge(node: TreeNode) {
    if (
      !tree &&
      !node.task?.kind &&
      !node.feature?.kind &&
      node.depth === (node.task ? 1 : 0)
    )
      return null;
    return (
      <span
        className="nodeKind"
        title={node.kind + " · " + pathOf(hierarchy, node.id)}
      >
        {node.kind}
      </span>
    );
  }
  const update = (task: Task, d: string) => {
    const item = m.items.get(task.id)!;
    if (
      !edit ||
      task.locked ||
      task.actual ||
      task.delivery?.actual ||
      task.mode === "unknown" ||
      item.overhead
    )
      return;
    if (!task.owner && !s.resources) {
      notify("请先在特性详情中指定负责人，再拖动排期");
      return;
    }
    if (d === item.start) return;
    const result = schedule({ ...task, start: d }, cal);
    if (!result.end) return notify("排期超过日期范围，请调整开始日");
    const n = overloads(task, m, result.slots).length;
    change("排期 · " + task.name, (data) => {
      taskList(data.projects.find((a) => a.id === p.id)!, item.feature.id).find(
        (t) => t.id === task.id,
      )!.start = result.start;
    }).then((ok) => {
      if (ok && n)
        notify(
          "已保存 · " +
            m.memberNames.get(task.owner) +
            " 有 " +
            n +
            " 个工作日超载，点击「本项目冲突」查看详情",
        );
      if (ok && (result.start > right || result.end < first))
        navigate(
          shiftSpan({ first: result.start, count }, -Math.min(2, count - 1)),
        );
    });
  };
  function markerDate(kind: MarkerKind, item: Mark, date: string) {
    if (kind === "phase") return phaseStart(p, item, date);
    return validDate(date) ? date : item.date;
  }
  function saveMarker(kind: MarkerKind, item: Mark, date: string) {
    if (!edit || date === item.date) return;
    const label = kind === "phase" ? "阶段开始日" : "里程碑";
    const name = kind === "mark" ? savedMarks.get(item.id)!.short : item.name;
    change(label + " · " + name + " · " + date, (data) => {
      const project = data.projects.find((a) => a.id === p.id)!;
      const entries = kind === "phase" ? project.phases : project.marks;
      entries.find((v) => v.id === item.id)!.date = date;
    }).then((ok) => {
      if (
        ok &&
        (spanDays || scale !== "全局") &&
        (date < first || date > right)
      )
        navigate(shiftSpan({ first: date, count }, 0));
    });
  }
  function markerKeys(e: React.KeyboardEvent, kind: MarkerKind, item: Mark) {
    if (!dragEnabled || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const date = add(item.date, e.key === "ArrowLeft" ? -1 : 1);
    saveMarker(kind, item, markerDate(kind, item, date));
  }
  function pointer(e: React.PointerEvent<HTMLElement>, source: Source) {
    const touch = e.pointerType === "touch";
    if (!e.isPrimary || e.button !== 0) return;
    if (
      !dragEnabled ||
      (source.kind === "task" &&
        (source.item.actual ||
          source.item.delivery?.actual ||
          source.item.locked ||
          source.item.mode === "unknown" ||
          (touch &&
            ((!source.item.owner && !s.resources) ||
              (e.target as Element).closest(".risk")))))
    ) {
      if (touch) axis.touch(e);
      return;
    }
    const sourceName =
      source.kind === "mark"
        ? savedMarks.get(source.item.id)!.short
        : source.item.name;
    const el = e.currentTarget,
      track = scroll.current!,
      side = left.current!,
      origin = e.clientX,
      offset = track.scrollLeft,
      centerColumn = Math.floor(columns / 2),
      titleTouch = touch && source.kind === "task" && source.handle === "title",
      placeByColumn = source.kind === "task" && !!source.handle && !titleTouch,
      actual =
        source.kind === "task"
          ? m.items.get(source.item.id)!.start
          : source.item.date;
    let frame = 0,
      px = origin,
      py = e.clientY,
      shift = 0,
      pannedAt = e.timeStamp,
      lastX = NaN,
      lastY = NaN,
      lastOffset = NaN;
    let hovering = "",
      entered = 0,
      expanded = false;
    const scaleAtDrag = () =>
      breaks.gaps.length
        ? liveAxis.current
        : { win, size, reveal: breaks.reveal };
    function position(x: number, y: number, l: number): Drag | null {
      const { win, size } = scaleAtDrag();
      const columns = win.dates.length;
      if (!columns || (!touch && placeByColumn && x < l)) return null;
      const dx = x - origin + track.scrollLeft - offset;
      const steps = Math.round(dx / size);
      const delta = shift + steps;
      const column = Math.floor((x - l + track.scrollLeft) / size);
      const day = win.dates[column];
      if ((day && win.gapAt(day)) || (expanded && !day)) return null;
      const base = {
        kind: source.kind,
        id: source.item.id,
        name: sourceName,
        x,
        y,
      };
      if (source.kind !== "task") {
        const target = expanded
          ? day
          : win.marker(actual, delta, shift, source.kind);
        const start = markerDate(source.kind, source.item, target);
        if (win.gapAt(target) || win.gapAt(start)) return null;
        return { ...base, start, end: "", errors: 0 };
      }
      // A thumb on the fixed name column may never enter the date grid.
      // For first placement give it room to move in either direction.
      const startingColumn =
        titleTouch && !actual ? centerColumn + steps : column;
      const target = expanded
        ? day
        : placeByColumn || !actual
          ? win.at(shift + Math.max(0, Math.min(columns - 1, startingColumn)))
          : win.step(actual, delta);
      if (win.gapAt(target)) return null;
      let d = target;
      if (
        !expanded &&
        delta < 0 &&
        !placeByColumn &&
        !usesCalendarDays(source.item)
      )
        while (!work(d, cal) && diff(target, d) < 370) d = add(d, -1);
      const q = schedule({ ...source.item, start: d }, cal);
      if (win.gapAt(q.start)) return null;
      return {
        ...base,
        start: q.start,
        end: q.end,
        errors: overloads(source.item, m, q.slots).length,
        slots: q.slots,
        release: q.release,
      };
    }
    const move = () => {
      if (!track.isConnected || (!touch && !el.isConnected)) {
        stop();
        return;
      }
      const edge = track.getBoundingClientRect(),
        l = edge.left + side.offsetWidth;
      if (breaks.gaps.length) {
        const current = scaleAtDrag();
        const offsetX = px - l + track.scrollLeft;
        const col = Math.floor(offsetX / current.size);
        const day = current.win.dates[col];
        const gap =
          day && py >= edge.top && py < edge.bottom
            ? current.win.gapAt(day)
            : undefined;
        if (gap) {
          const now = performance.now();
          if (hovering !== gap.first) {
            hovering = gap.first;
            entered = now;
            preview(null);
            lastX = NaN;
          }
          if (now - entered >= 2000) {
            expanded = true;
            entered = Infinity;
            current.reveal(gap);
          } else if (entered !== Infinity && (px !== lastX || py !== lastY)) {
            setWaiting({ ...gap, x: px, y: py });
            lastX = px;
            lastY = py;
          }
          frame = requestAnimationFrame(move);
          return;
        }
        if (hovering) {
          hovering = "";
          setWaiting(null);
          lastX = NaN;
          // Opening a long gap may put the chart into read-only overview.
          // Zoom about the same day before letting this gesture commit.
          if (expanded && current.size < minDragDayWidth && day) {
            const ratio = offsetX / (current.size * current.win.dates.length);
            navigate(
              current.win.zoom(
                1,
                ratio,
                projectDays,
                period,
                32 / current.size,
              ),
            );
          }
        }
      }
      const direction =
        px > edge.right - 30
          ? 1
          : !titleTouch && px < l + 22 && px >= l - 12
            ? -1
            : 0;
      if (direction) {
        const previous = track.scrollLeft;
        track.scrollLeft += direction * 11;
        if (
          previous === track.scrollLeft &&
          !breaks.gaps.length &&
          (scale === "日" || spanDays) &&
          performance.now() - pannedAt > 310
        ) {
          pannedAt = performance.now();
          const next = win.pan(shift + direction);
          if (
            (!locked ||
              (next.first >= p.from &&
                add(next.first, next.count - 1) <= p.to)) &&
            next.count <= Math.max(count, projectDays) &&
            next.first !== "2000-01-01" &&
            add(next.first, next.count - 1) !== "2099-12-31"
          ) {
            shift += direction;
            navigate(next);
          }
        }
      }
      const currentOffset = track.scrollLeft + shift * size;
      if (lastX !== px || lastY !== py || lastOffset !== currentOffset) {
        preview(position(px, py, l));
        lastX = px;
        lastY = py;
        lastOffset = currentOffset;
      }
      frame = requestAnimationFrame(move);
    };
    const onMove = (x: number, y: number) => {
      px = x;
      py = y;
      if (!frame) move();
    };
    const onDrop = (x: number, y: number) => {
      const l = track.getBoundingClientRect().left + side.offsetWidth;
      if (scaleAtDrag().size < minDragDayWidth) {
        notify("未改期，请放大时间轴后再拖动");
        return;
      }
      const result = position(x, y, l);
      if (!result?.start) {
        if (breaks.gaps.length && x >= l)
          notify("未改期，拖到折叠列停留 2 秒即可展开");
        return;
      }
      if (source.kind === "task") update(source.item, result.start);
      else saveMarker(source.kind, source.item, result.start);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      setWaiting(null);
      preview(null);
      setHeld(null);
    };
    if (touch) {
      axis.touch(e, {
        hold: () => {
          pannedAt = performance.now();
          const start =
            !actual &&
            position(
              origin,
              py,
              track.getBoundingClientRect().left + side.offsetWidth,
            )?.start;
          setHeld({
            placing: !actual,
            x: origin,
            y: py,
            name: sourceName + (start ? " · 从 " + md(start) + " 起选" : ""),
          });
        },
        move: onMove,
        drop: onDrop,
        stop,
      });
    } else trackDrag(e, onMove, onDrop, stop);
  }
  // The render already exposes the highlighted path. Keep it open when
  // the highlight expires, without delaying the initial scroll until a frame.
  const keepLocated = React.useEffectEvent((id: string) => {
    if (!tasksOnly) revealPath(id);
    if (m.items.get(id)?.overhead) {
      setOnly(false);
      setShowOverheads(true);
    }
    locate(id);
  });
  React.useLayoutEffect(() => {
    if (!focus || !measured) return;
    const panel = scroll.current;
    const target = panel?.querySelector<HTMLElement>(".nodeTitle.highlight");
    if (!panel || !target) return;
    const top = headerBottom(panel);
    const bottom = Math.min(
      panel.getBoundingClientRect().bottom,
      window.innerHeight,
    );
    const row = target.getBoundingClientRect();
    if (row.top < top || row.bottom > bottom)
      panel.scrollTop += row.top + row.height / 2 - (top + bottom) / 2;
    target.querySelector("button")?.focus({ preventScroll: true });
  }, [focus, measured]);
  useEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => keepLocated(focus));
    const timer = setTimeout(clearFocus, 4500);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [focus, clearFocus]);

  function step(n: number) {
    if (!spanDays && scale === "月") {
      setScale("月");
      setAnchor(monthSpan(first, n).first);
    } else if (!spanDays && scale === "日")
      setAnchor(shiftSpan(span, 7 * n).first);
    else navigate(shiftSpan(span, n * Math.max(1, Math.floor(count / 2))));
  }
  // In a compressed row, keep the actual time interval and give it one
  // readable target instead of stacking several tiny hit areas.
  function cluster(
    startDate: string,
    endDate: string,
    label: string,
    names: string[],
    kind: string,
  ) {
    const l = Math.max(0, x(startDate)),
      r = Math.min(total, x(endDate) + size);
    const width = Math.min(total, Math.max(92, r - l));
    const left = Math.max(0, Math.min(total - width, (l + r - width) / 2));
    const tip =
      "放大查看" +
      label +
      " · " +
      startDate +
      " 至 " +
      endDate +
      " · " +
      names.join("、");
    return (
      <button
        type="button"
        className={"timeGroup " + kind}
        title={tip}
        aria-label={tip}
        style={{ left, width }}
        onClick={() => navigate(detailSpan(startDate, endDate, count))}
      >
        <ZoomIn size={14} />
        <span>{label}</span>
        <i style={{ left: l - left, width: Math.max(2, r - l) }} />
      </button>
    );
  }
  function comparison(
    info: ReturnType<typeof deliveryDates>,
    key: string,
    gate?: "release" | "delivery",
  ) {
    const { baseline, due, actual, delta } = info;
    if (!columns || (!baseline && !actual && (!gate || !due))) return null;
    const inside = (d: string) => !!d && d >= first && d <= right;
    const at = (d: string) =>
      d < first
        ? 0
        : d > right
          ? total
          : Math.max(
              6,
              Math.min(total - 6, x(d) + (win.visible(d) ? size : 0)),
            );
    const base = at(baseline),
      current = at(due);
    const apart = Math.abs(base - current);
    const changed = baseline && due && apart > 1;
    return (
      <span
        key={key}
        className={
          "comparison " +
          (gate === "release"
            ? "releaseComparison "
            : gate
              ? "finalComparison "
              : "") +
          (baseline && due === baseline ? "matchedGate " : "") +
          (delta && delta > 0 ? "later" : delta ? "earlier" : "")
        }
        aria-hidden="true"
      >
        {changed && (
          <i
            className="compareLine"
            style={{ left: Math.min(base, current), width: apart }}
          />
        )}
        {inside(baseline) && <i className="basePin" style={{ left: base }} />}
        {inside(due) && (
          <i
            className={
              (actual ? "actualPin" : "duePin") +
              (inside(baseline) && apart < 8 ? " samePin" : "")
            }
            style={{ left: current }}
          >
            {actual && <Check size={11} />}
          </i>
        )}
      </span>
    );
  }
  function laneBars(lane: Item[]) {
    const shown = lane.filter(
      (i) =>
        !i.start ||
        i.task.id === drag?.id ||
        (i.start <= right && i.end >= first),
    );
    if (!shown.length) {
      const distance = (i: Item) =>
        i.start > right ? diff(i.start, right) : diff(first, i.end);
      return bar(
        lane.reduce((a, b) => (distance(a) < distance(b) ? a : b)),
        total,
      );
    }
    if (
      overview &&
      shown.length > 1 &&
      !drag &&
      !waiting &&
      shown.some((v, i) => i && x(v.start) - x(shown[i - 1].start) < 42)
    ) {
      return cluster(
        shown[0].start < first ? first : shown[0].start,
        shown.at(-1)!.end > right ? right : shown.at(-1)!.end,
        shown.length + " 项特性",
        shown.map((v) => v.task.name),
        shown.some((v) => m.errors.has(v.task.id)) ? "groupRisk" : "groupTasks",
      );
    }
    return shown.map((item, k) =>
      bar(item, shown[k + 1] ? x(shown[k + 1].start) : total),
    );
  }
  function pickStart(task: Task, date?: string) {
    const days = win.dates.filter((d) => !win.gapAt(d));
    setPicking({
      task,
      date: date || days[Math.floor(days.length / 2)] || first,
      revision: s.revision,
      group: s.id,
      project: p.id,
    });
  }
  function bar(i: Item, next: number) {
    const { task: t } = i,
      errors = m.errors.get(t.id) || [],
      ghost = drag?.id === t.id ? drag : null;
    const a = ghost?.start || i.start,
      b = ghost?.end || i.end;
    const unassigned = !t.mode && !t.owner;
    const isEvent = t.mode === "event";
    const draggable =
      dragEnabled &&
      !t.actual &&
      !t.delivery?.actual &&
      !t.locked &&
      t.mode !== "unknown";
    const showTask = (event: React.MouseEvent<HTMLButtonElement>) =>
      i.overhead
        ? open("overhead", t.id)
        : openRow(event, "task", t.id, i.feature.id);
    const release = ghost?.release ?? i.release;
    const continued = !ghost ? breaks.continuations.get(t.id) : undefined;
    const tip = [
      tasksOnly ? pathOf(hierarchy, t.id) : t.name,
      taskOwner(t, m.memberNames.get(t.owner)),
      taskMeasure(t, amount),
      unassigned && "待分配，不占用人力",
      t.mode
        ? "不占用人力"
        : i.overhead
          ? "公共投入"
          : i.variable
            ? "逐日投入"
            : t.rate + " 人日/工作日",
      "计划 " + a + " 至 " + b,
      continued
        ?.map((part) => part.first + " 至 " + part.last + " 持续排期（已折叠）")
        .join(" · "),
      !i.overhead && versionLabel,
      !i.overhead && comparisonNote(baselineNode(baseline, t.id)),
      t.delivery && "开发准出 " + (release || "待定"),
      t.delivery?.actual && "实际准出 " + t.delivery.actual,
      t.delivery?.releaseBaseline && "准出基线 " + t.delivery.releaseBaseline,
      t.delivery &&
        varianceLabel(releaseDates([{ ...i, release }], comparisonCalendar)),
      ...releasedCapacityLabels(t.delivery),
      t.delivery && "修复预留 " + t.delivery.repair + " 人日",
      t.delivery && "完整交付 " + (forecastDue(t, b) || "待定"),
      t.baseline && "基线 " + t.baseline,
      t.actual && "实际完成 " + t.actual,
      varianceLabel(deliveryDates([{ ...i, end: b }], comparisonCalendar)),
      errors.length ? "超载 " + errors.length + " 天" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (!columns) return null;
    // Native touch events keep targeting the element under the initial
    // contact. Preserve that button while its preview moves across the lane.
    const canPlace = draggable && !i.overhead && (s.resources || t.owner);
    const placement = !i.start && (
      <div
        key="placement"
        className="pendingPlacement"
        style={ghost ? { visibility: "hidden" } : undefined}
      >
        <button
          className="unscheduled"
          onPointerDown={(e) =>
            pointer(e, { kind: "task", item: t, handle: "placeholder" })
          }
          onClick={showTask}
        >
          {canPlace && <GripVertical />}
          {t.mode === "unknown"
            ? "待估算"
            : i.overhead
              ? "无工作日"
              : canPlace
                ? "拖动排期"
                : "未排期"}
        </button>
        {canPlace && (
          <button
            className="pickStart"
            aria-label={"点选日期 · " + t.name}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => pickStart(t)}
          >
            选日
          </button>
        )}
      </div>
    );
    if (!a) return <React.Fragment key={t.id}>{placement}</React.Fragment>;
    if (!ghost && (a > right || b < first))
      return (
        <button
          key={t.id}
          data-read-task={t.id}
          className={"outside " + (a > right ? "after" : "")}
          onClick={() => {
            if (a < p.from || b > p.to) lock(false);
            jump(t.id);
          }}
        >
          {md(a)} {t.name}
        </button>
      );
    const center = x(a) + (win.visible(a) ? size / 2 : 0);
    const edge = Math.min(total, x(b) + (win.visible(b) ? size : 0));
    const hidden = edge <= x(a);
    const point = isEvent || hidden;
    const pointWidth = overview ? 10 : 24;
    const pos = point
        ? Math.max(0, Math.min(total - pointWidth, center - pointWidth / 2))
        : Math.max(0, x(a)),
      endPx = point ? pos + pointWidth : edge,
      gap = Math.min(5, Math.max(0, (endPx - pos) * 0.17)),
      length = Math.max(1, endPx - pos - gap),
      narrow = length < (errors.length ? 76 : 56);
    const nextGap = narrow && breaks.gaps.find((gap) => gap.first > b);
    const room =
      Math.min(next, nextGap ? x(nextGap.first) : total) - endPx - 10;
    return (
      <React.Fragment key={t.id}>
        {placement}
        <button
          data-read-task={t.id}
          title={tip}
          aria-label={tip}
          className={
            "bar c" +
            i.feature.color +
            (isEvent
              ? " eventBar"
              : t.mode === "wait"
                ? " waitBar"
                : i.variable
                  ? " variable"
                  : " uniform") +
            (t.delivery ? " dualBar" : "") +
            (unassigned ? " unassignedBar" : "") +
            (i.overhead ? " overheadBar" : "") +
            (ghost ? " moving" : "") +
            (focus === t.id ? " highlight" : "") +
            (errors.length ? " risky" : "") +
            (length < 30 ? " slimBar" : "") +
            (overview && length < 12 ? " compactPoint" : "") +
            (draggable ? " editable" : "")
          }
          style={{
            left:
              overview && length < 12
                ? Math.min(total - 8, Math.max(0, pos + length / 2 - 4))
                : pos + gap / 2,
            width: overview && length < 12 ? 8 : length,
            paddingInline: length < 30 ? 0 : length < 100 ? 4 : undefined,
          }}
          onPointerDown={(e) => pointer(e, { kind: "task", item: t })}
          onClick={showTask}
          onKeyDown={(e) => {
            if (
              t.locked ||
              t.actual ||
              t.delivery?.actual ||
              !dragEnabled ||
              !["ArrowLeft", "ArrowRight"].includes(e.key)
            )
              return;
            e.preventDefault();
            const n = e.key === "ArrowLeft" ? -1 : 1;
            let d = add(a, n);
            if (!usesCalendarDays(t))
              while (validDate(d) && !work(d, cal)) d = add(d, n);
            if (validDate(d)) update(t, d);
          }}
        >
          {t.delivery && length >= 12 && release && (
            <svg
              className="miniWave dualWave"
              aria-hidden="true"
              preserveAspectRatio="none"
              viewBox={"0 0 " + length + " 10"}
            >
              <path
                d={"M0 8 H" + length}
                fill="none"
                stroke="#a1acbd"
                strokeWidth="1.3"
                strokeDasharray="4 3"
              />
              {[false, true].map((repair) => (
                <path
                  key={String(repair)}
                  fill={repair ? "#d67517" : "#276cda"}
                  d={(ghost?.slots ?? i.slots)
                    .filter(
                      (slot) =>
                        slot.day >= first &&
                        slot.day <= right &&
                        slot.day > release === repair &&
                        reserved(t, release, slot.day),
                    )
                    .map(
                      (slot) =>
                        "M" +
                        (x(slot.day) - pos - gap / 2 - (length < 30 ? 0 : 3)) +
                        " 10v-" +
                        Math.max(3, slot.load * 10) +
                        "h" +
                        size +
                        "V10Z",
                    )
                    .join("")}
                />
              ))}
            </svg>
          )}
          {i.variable && !t.delivery && (
            <svg
              className="miniWave"
              aria-hidden="true"
              preserveAspectRatio="none"
              viewBox={"0 0 " + length + " 1"}
            >
              <path
                d={(ghost?.slots ?? i.slots)
                  .filter((s) => s.day >= first && s.day <= right)
                  .map(
                    (s) =>
                      "M" +
                      (x(s.day) - pos - gap / 2 - (length < 30 ? 0 : 3)) +
                      " 1v-" +
                      s.load +
                      "h" +
                      size +
                      "v" +
                      s.load +
                      "Z",
                  )
                  .join("")}
              />
            </svg>
          )}
          {continued?.map((part) => (
            <i
              key={part.first}
              aria-hidden="true"
              className="continuedRange"
              style={{
                left: x(part.first) - pos - gap / 2 - (length < 30 ? 0 : 3),
                width: size,
              }}
            />
          ))}
          {!narrow && <b>{t.name}</b>}
          {length > 178 && <span>{taskMeasure(t, amount)}</span>}
          {length > 220 && (
            <span>{taskOwner(t, m.memberNames.get(t.owner))}</span>
          )}
          {!!errors.length && !ghost && (
            <>
              {length >= 18 && (
                <i
                  className="risk"
                  title={"查看 " + errors.length + " 天冲突"}
                  onPointerDown={(e) => {
                    if (e.pointerType !== "touch") e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    openRow(e, "conflicts", t.id);
                  }}
                >
                  <TriangleAlert size={14} />
                </i>
              )}
              {errors.map((c) => (
                <i
                  key={c.day}
                  className="stripe"
                  data-conflict-date={
                    focus === t.id && conflictDay === c.day ? c.day : undefined
                  }
                  style={{ left: x(c.day) - pos - 3, width: size }}
                />
              ))}
            </>
          )}
        </button>
        {narrow && room > 38 && !drag && (
          <button
            data-read-task={t.id}
            className={"barNote c" + i.feature.color}
            style={{ left: endPx + 5, maxWidth: room }}
            title={tip}
            onPointerDown={(e) => {
              if (e.pointerType === "touch")
                pointer(e, { kind: "task", item: t });
            }}
            onClick={showTask}
          >
            {!win.visible(a) && md(a) + " 休 · "}
            {t.name}
          </button>
        )}
      </React.Fragment>
    );
  }
  function previewDate(v: Mark) {
    return drag?.id === v.id ? { ...v, date: drag.start } : v;
  }
  const byDate = (a: Mark, b: Mark) => a.date.localeCompare(b.date);
  const phases = p.phases.map(previewDate).sort(byDate);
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
  // Keep DOM order stable during a drag so crossing a marker retains capture.
  const visibleMarks = p.marks
    .filter((v) => v.id === drag?.id || (v.date >= first && v.date <= right))
    .sort(byDate)
    .map(previewDate);
  const captions =
    drag?.kind === "mark" ? milestoneCaptions(visibleMarks) : savedMarks;
  const marks = visibleMarks.map((v) => {
    const caption = captions.get(v.id)!;
    const label = win.visible(v.date) ? v.name : md(v.date) + " 休 · " + v.name;
    const pos = Math.max(
        7,
        Math.min(total - 7, x(v.date) + (win.visible(v.date) ? size / 2 : 0)),
      ),
      len = Math.min(155, (label.length + caption.suffix.length) * 14 + 27),
      a = pos + len > total ? Math.max(0, pos - len) : pos;
    let row = markerRows.findIndex((b) => b < a - 8);
    if (row < 0) row = markerRows.length;
    markerRows[row] = a + len;
    return { ...v, label, caption, pos, row, flip: a < pos };
  });
  const visiblePhases = phases.filter(
    (v, i) => v.date <= right && (phases[i + 1]?.date ?? add(p.to, 1)) > first,
  );
  const phaseGroup =
    overview &&
    !waiting &&
    drag?.kind !== "phase" &&
    visiblePhases.some(
      (v, i) => i && x(v.date) - x(visiblePhases[i - 1].date) < 22,
    );
  const markGroup =
    overview && !waiting && drag?.kind !== "mark" && markerRows.length > 1;
  const markerHeight = markGroup
    ? 36
    : Math.max(36, Math.min(3, markerRows.length) * 30 + 6);
  const headerHeight = 100 + markerHeight;
  function status(items: Item[], baseline?: string) {
    return delivery(
      items,
      items.some((i) => m.errors.has(i.task.id)),
      now,
      comparisonCalendar,
      baseline,
    );
  }
  function summaryRow(node: TreeNode, sharesLane = false) {
    const f = node.feature!;
    const target = baselineNode(baseline, f.id),
      note = comparisonNote(target);
    const all = node.leaves.map((t) => displayItems.get(t.id)!),
      group = status(all, target?.due ?? ""),
      release = all.some((i) => i.task.delivery)
        ? releaseDates(all, comparisonCalendar, target?.release ?? "")
        : undefined,
      finish = group.due;
    // Expanded child bars already mark both gates. Only reserve extra
    // tracks over the first child when comparing against a baseline.
    const inlineGates = !!release && !tree && !baseline;
    const sharedGates = sharesLane && inlineGates;
    const unassigned = all.filter((i) => !i.task.owner && !i.task.mode).length;
    const unknown = all.filter((i) => i.task.mode === "unknown").length;
    const owners = tree
      ? [
          ...new Set(
            all.map((i) => m.memberNames.get(i.task.owner)).filter(Boolean),
          ),
        ].join("、")
      : "";
    const ds = all
      .filter((i) => i.start)
      .flatMap((i) => [i.start, i.end])
      .sort();
    const collapsed = fold.includes(f.id) && !showing?.has(f.id);
    const a = ds[0],
      b = ds.at(-1)!;
    return (
      <div
        key={f.id}
        data-rel-row={f.id}
        {...(tree ? controls.props(f.id) : {})}
        style={indent(node)}
        className={
          "row parent c" +
          f.color +
          (inlineGates
            ? " dualRow inlineSummary"
            : release
              ? " withDelivery dualRow"
              : group.baseline || group.actual || note
                ? " withDelivery"
                : "")
        }
      >
        <div className="side nodeTitle">
          {tree && controls.handle(node)}
          <button
            aria-expanded={!collapsed}
            title={pathOf(hierarchy, node.id)}
            className="featureName"
            onClick={() => {
              if (focus) clearFocus();
              foldSet(
                collapsed ? fold.filter((x) => x !== f.id) : [...fold, f.id],
              );
            }}
          >
            {collapsed ? <ChevronRight /> : <ChevronDown />}
            {!tree && <Folder className="folder" />}
            {badge(node)}
            <PlanLabel
              risk={
                node.leaves.some((t) => warning(t) === "阶段超期")
                  ? "阶段超期"
                  : node.leaves.some((t) => warning(t) === "前置冲突")
                    ? "前置冲突"
                    : undefined
              }
              name={f.name}
              start={a}
              comparisonNote={note}
              description={f.description}
              {...group}
              release={release}
              inlineGates={inlineGates}
              count={all.length}
            />
          </button>
          <button
            className="icon tiny more"
            title="查看或编辑汇总节点"
            onClick={(e) => openRow(e, "feature", f.id)}
          >
            <MoreHorizontal />
          </button>
          {edit && (
            <button
              className="icon tiny"
              title="添加子项"
              onClick={(e) => {
                foldSet((v) => v.filter((k) => k !== f.id));
                openRow(e, "task", "", f.id);
              }}
            >
              {addIcon}
            </button>
          )}
        </div>
        {tree ? (
          <div className="treeSummary">
            <span className="ell" title={owners}>
              {owners}
            </span>
            <TreeEffort days={projectEffort(all).total.days} />
            <span>
              {all.length} 个执行项 ·{" "}
              {unassigned > 0 && unassigned + " 待分配 · "}
              {unknown > 0 && unknown + " 待估算 · "}
              {finish
                ? (group.actual ? "实际完成 " : "预计完成 ") + finish
                : all.length
                  ? "排期不完整"
                  : "暂无执行项"}
            </span>
          </div>
        ) : (
          <div className="lane" onPointerDown={axis.background}>
            {!sharedGates &&
              comparison(group, f.id, release ? "delivery" : undefined)}
            {release &&
              !sharedGates &&
              comparison(release, "release-" + f.id, "release")}
            {columns > 0 && a && a <= right && b >= first && (
              <>
                <i
                  className="bracket"
                  style={{
                    left: Math.max(0, x(a)) + 3,
                    width: Math.max(
                      2,
                      Math.min(total, x(b) + (win.visible(b) ? size : 0)) -
                        Math.max(0, x(a)) -
                        6,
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
                    {group.actual ? "实际" : "预计"} {md(finish)}
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  }
  function leafRow(lane: Item[], n: number) {
    const node = hierarchy.byId.get(lane[0].task.id)!;
    const f = lane[0].feature;
    const previous = rows[n - 1];
    const boundary =
      tasksOnly && Array.isArray(previous) && previous[0].feature.id !== f.id;
    const path = tasksOnly ? pathOf(hierarchy, node.id) : undefined;
    const i = lane[0],
      t = i.task,
      person = m.people.get(t.owner),
      info = status(lane),
      dual = lane.some((i) => i.task.delivery),
      note =
        lane.length === 1 ? comparisonNote(baselineNode(baseline, t.id)) : "",
      inlineGates = !tree && !baseline,
      tracked =
        !!note || dual || lane.some((i) => i.task.baseline || i.task.actual);
    const label =
      lane.length === 1 && canSeeExecution(s, t, edit)
        ? executionLabel(t, progress.get(t.id))
        : "";
    const avatar = person ? (
      <Avatar p={person} size={24} />
    ) : (
      <UserRound className={label ? undefined : "push"} />
    );
    const execution = label && (
      <button
        type="button"
        className="executionStatus"
        data-status={t.actual ? "done" : progress.get(t.id)?.status}
        aria-label={t.name + " · 执行状态 " + label}
        title={taskOwner(t, m.memberNames.get(t.owner)) + " · 查看执行反馈"}
        onClick={(e) => openRow(e, "execution", t.id, p.id)}
      >
        {!tree && avatar}
        <span>{label}</span>
      </button>
    );
    return (
      <div
        className={
          "row child" +
          (boundary ? " groupBoundary" : "") +
          (dual ? " dualRow" : "") +
          ((tree ? tracked : !!baseline) ? " withDelivery" : "")
        }
        key={t.id}
        data-read-task={!tree && lane.length === 1 ? t.id : undefined}
        data-rel-row={t.id}
        {...(tree ? controls.props(t.id) : {})}
        style={indent(node)}
      >
        {!tree && past && lane.map(pastRange)}
        <div
          className={
            "side nodeTitle" +
            (tasksOnly ? " taskTitle c" + f.color : "") +
            (focus === t.id ? " highlight" : "")
          }
        >
          {tree && controls.handle(node)}
          {lane.length === 1 ? (
            <button
              className={
                "childName" +
                (!tree &&
                dragEnabled &&
                !t.locked &&
                !t.actual &&
                !t.delivery?.actual &&
                t.mode !== "unknown"
                  ? " movable"
                  : "")
              }
              title={
                (path || t.name) +
                " · " +
                taskOwner(t, m.memberNames.get(t.owner)) +
                " · " +
                taskMeasure(t, tree ? treeAmount : amount)
              }
              onClick={(e) => openRow(e, "task", t.id, f.id)}
              onPointerDown={(e) => {
                if (!tree)
                  pointer(e, { kind: "task", item: t, handle: "title" });
              }}
            >
              {!tree && !tasksOnly && <span className="branch" />}
              {!tasksOnly && badge(node)}
              <PlanLabel
                inlineGates={inlineGates}
                path={path}
                risk={
                  warning(t) ??
                  (t.mode === "event"
                    ? "事件"
                    : t.mode === "wait"
                      ? "等待"
                      : undefined) ??
                  (risks?.get(t.id)?.rules.length ||
                  risks?.get(t.id)?.marks.length ||
                  risks?.get(t.id)?.deadlines.length ||
                  risks?.get(t.id)?.status === "关键"
                    ? risks?.get(t.id)?.status
                    : undefined)
                }
                locked={t.locked}
                name={t.name}
                start={i.start}
                description={t.description}
                comparisonNote={note}
                release={
                  t.delivery
                    ? releaseDates(lane, comparisonCalendar)
                    : undefined
                }
                {...info}
              />
              {!tree && !execution && avatar}
            </button>
          ) : (
            <button className="childName" onClick={() => stack(false)}>
              {!tasksOnly && <span className="branch" />}
              <PlanLabel
                name={"排期 " + (n + 1) + " · " + lane.length + " 项"}
                {...info}
              />
            </button>
          )}
          {tasksOnly && (
            <TaskPath tree={hierarchy} lane={lane} narrow={sideWidth < 258} />
          )}
          {!tree && execution}
          {tree && edit && s.featureTree && (
            <button
              type="button"
              className="icon tiny leafAdd"
              title="添加子项"
              aria-label="添加子项"
              onClick={(e) => openRow(e, "addChild", t.id)}
            >
              {addIcon}
            </button>
          )}
        </div>
        {tree ? (
          <div
            className="treeDetail"
            data-execution={execution ? "" : undefined}
          >
            <button onClick={(e) => openRow(e, "task", t.id, f.id)}>
              {person && <Avatar p={person} />}
              <span className="ell">
                {taskOwner(t, m.memberNames.get(t.owner))}
              </span>
            </button>
            {t.mode ? (
              <span>{t.mode === "wait" ? "等待" : taskMeasure(t)}</span>
            ) : (
              <TreeEffort days={t.days} />
            )}
            <span>
              {t.mode === "wait"
                ? t.waitDays + (t.waitUnit === "work" ? " 工作日" : " 自然日")
                : t.mode
                  ? "—"
                  : i.variable
                    ? "逐日"
                    : t.rate}
            </span>
            <span className="startDate">
              {i.start || (t.mode === "unknown" ? "—" : "未排期")}
            </span>
            <span className="endDate">{info.due || "—"}</span>
            {execution}
            <button
              className={m.errors.has(t.id) ? "red" : "blue"}
              onClick={(e) =>
                m.errors.has(t.id) ? openRow(e, "conflicts", t.id) : jump(t.id)
              }
            >
              {m.errors.has(t.id) ? "查看冲突" : "定位排期"}
            </button>
          </div>
        ) : (
          <div
            className="lane"
            onPointerDown={axis.background}
            onDoubleClick={(e) => {
              if (!dragEnabled || e.target !== e.currentTarget) return;
              const offset =
                e.clientX - e.currentTarget.getBoundingClientRect().left;
              const date = win.at(
                Math.min(columns - 1, Math.floor(offset / size)),
              );
              const gap = win.gapAt(date);
              if (gap) breaks.reveal(gap);
              else open("task", "", f.id, date);
            }}
          >
            {laneBars(lane)}
            {tracked &&
              lane.map((item) =>
                comparison(
                  deliveryDates(
                    [
                      item.task.id === drag?.id
                        ? { ...item, end: drag.end }
                        : item,
                    ],
                    comparisonCalendar,
                  ),
                  item.task.id,
                  item.task.delivery ? "delivery" : undefined,
                ),
              )}
            {dual &&
              lane.map(
                (item) =>
                  item.task.delivery &&
                  comparison(
                    releaseDates(
                      [
                        item.task.id === drag?.id
                          ? { ...item, release: drag.release ?? item.release }
                          : item,
                      ],
                      comparisonCalendar,
                    ),
                    "release-" + item.task.id,
                    "release",
                  ),
              )}
          </div>
        )}
      </div>
    );
  }
  const moving = drag?.kind === "task" && displayItems.get(drag.id);
  const stale =
    picking &&
    (!edit ||
      picking.revision !== s.revision ||
      picking.group !== s.id ||
      picking.project !== p.id);
  const proposal =
    picking && !stale && validDate(picking.date)
      ? schedule({ ...picking.task, start: picking.date }, cal)
      : undefined;
  const conflicts =
    picking && proposal ? overloads(picking.task, m, proposal.slots).length : 0;
  const renderedRows: React.ReactNode[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (Array.isArray(row)) {
      renderedRows.push(leafRow(row, i));
    } else if (!tree && row.children.length && !parentsWithGroups.has(row.id)) {
      const children = [];
      while (i + 1 < rows.length) {
        const next = rows[i + 1];
        if (!Array.isArray(next) || next[0].feature.id !== row.id) break;
        children.push(leafRow(next, ++i));
      }
      renderedRows.push(
        <div
          key={row.id}
          className={children.length ? "scheduleGroup" : undefined}
        >
          {summaryRow(row, children.length > 0)}
          {!!children.length && <div className="groupItems">{children}</div>}
        </div>,
      );
    } else renderedRows.push(summaryRow(row));
  }
  const closePicker = () => setPicking(undefined);
  const totalDays = projectEffort(list).total.days;
  return (
    <section className="panel sheet">
      {tree && controls.hint}
      <div className="toolbar" data-options={toolsOpen || undefined}>
        {!tree && (
          <>
            <button
              className="btn today"
              disabled={locked && (now < p.from || now > p.to)}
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
                disabled={locked && first === p.from}
                onClick={() => step(-1)}
              >
                <ChevronLeft />
              </button>
              <label className="datePick">
                <span title={dateLabel}>{dateLabel}</span>
                <ChevronDown size={14} />
                <input
                  type="date"
                  min={locked ? p.from : "2000-01-01"}
                  max={locked ? p.to : "2099-12-31"}
                  aria-label="定位日期"
                  value={first}
                  onChange={(e) => {
                    if (validDate(e.target.value)) {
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
                disabled={locked && right === p.to}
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
                    writeZoom(s.me.id, "schedule", v);
                    preset(v);
                  }}
                  className={!spanDays && v === scale ? "on" : ""}
                >
                  {v}
                </button>
              ))}
            </div>
            <ZoomButtons {...axis} />
            <div className="viewOptions">
              <RestToggle />
              <label
                className="restSwitch"
                title={"缩放和平移限于 " + p.from + " 至 " + p.to}
              >
                <input
                  type="checkbox"
                  checked={locked}
                  onChange={(e) => {
                    lock(e.target.checked);
                    preset("全局");
                  }}
                />
                仅项目周期
              </label>
            </div>
            {toolsOpen && (
              <small className="mobileOnly gestureHint">
                横滑平移 · 双指缩放
                {edit
                  ? overview
                    ? " · 放大后长按改期"
                    : " · 点日期添加 · 长按改期"
                  : " · 只读"}
              </small>
            )}
            {locked && outsideCount > 0 && (
              <button
                className="plain outsideHint"
                title="显示周期外的特性和里程碑"
                onClick={() => {
                  lock(false);
                  preset("全局");
                }}
              >
                周期外 {outsideCount} 项
              </button>
            )}
          </>
        )}
        {tree && <strong>特性树 · {hierarchy.rows.length} 项</strong>}
        {tree && edit && s.featureTree && (
          <small className="treeHelp">
            拖动手柄调整层级 · 点击手柄拆分或移动
          </small>
        )}
        <div className="push" />
        <button
          className="plain baselineButton"
          aria-label="基线"
          title="管理项目基线，查看历史承诺"
          onClick={() => open("baselines")}
        >
          <GitCompareArrows />
          基线
        </button>
        {canSwitch ? (
          <select
            className="baselineChoice"
            aria-label="时间轴对比基线"
            title="仅切换当前对比基线，自动排期仍采用批准基线"
            value={showingOriginal ? "original" : "approved"}
            onChange={(e) =>
              showOriginalFor(e.target.value === "original" ? sourceKey : "")
            }
          >
            <option value="approved">批准 V{approved}</option>
            <option value="original">立项 V{original}</option>
          </select>
        ) : (
          versionLabel && <span className="baselineChoice">{versionLabel}</span>
        )}
        {!!conflict.length && (
          <button
            title={
              tree || tasksOnly
                ? "此项目有冲突的执行项数量"
                : "此项目有冲突的执行项和公共投入数量"
            }
            className="warning"
            aria-label={"本项目冲突 " + conflict.length + " 项"}
            onClick={() =>
              open(
                "conflicts",
                undefined,
                tree || tasksOnly ? "features" : undefined,
              )
            }
          >
            <span><span className="conflictScope">本项目</span>冲突</span>
            <b>{conflict.length} 项</b>
          </button>
        )}
        <ScheduleFilters {...filterProps} />
        {!tree && (
          <button
            className={
              "plain mobileOnly viewButton" +
              (locked || showRest || tasksOnly || compact || breaks.gaps.length
                ? " blue"
                : "")
            }
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen(!toolsOpen)}
          >
            视图 <ChevronDown size={15} />
          </button>
        )}
        {!tree && (
          <div className="axisTools" role="group" aria-label="时间轴布局">
            <button
              className="icon onlyTasks"
              aria-label="仅执行项"
              title={
                tasksOnly
                  ? "关闭仅执行项，恢复分组"
                  : "仅执行项 · 展开各级任务，隐藏汇总和公共投入"
              }
              aria-pressed={tasksOnly}
              onClick={toggleTasks}
            >
              <ListChecks />
              <span className="mobileOnly">仅执行项</span>
            </button>
            <button
              className={"icon compactButton " + (compact ? "blue" : "")}
              aria-label={compact ? "展开为单行" : "自动紧凑排列"}
              title={compact ? "展开为单行" : "自动紧凑排列 · 合并不重叠的特性"}
              aria-pressed={compact}
              onClick={() => {
                if (focus) clearFocus();
                locate("");
                stack(!compact);
              }}
            >
              {compact ? <Rows2 /> : <Rows3 />}
              <span className="mobileOnly">紧凑</span>
            </button>
            {breaks.toggle}
          </div>
        )}
        <button
          className="icon hideSmall undoButton"
          onClick={redo ?? undo}
          title={
            redo
              ? "重做上次修改（" + historyKeys.redoLabel + "）"
              : "撤销上次修改（" + historyKeys.undoLabel + "）"
          }
          aria-label={redo ? "重做上次修改" : "撤销上次修改"}
          aria-keyshortcuts={redo ? historyKeys.redo : historyKeys.undo}
          disabled={!undoable && !redo}
        >
          {redo ? <Redo2 /> : <Undo2 />}
        </button>
        <span className="divider" />
        <button
          className="icon"
          title={full ? "退出全屏" : "全屏"}
          aria-label={full ? "退出全屏" : "全屏"}
          onClick={toggleFull}
        >
          {full ? <Shrink /> : <Expand />}
        </button>
      </div>
      <SelectedFilters {...filterProps} />
      <MatrixViewport
        measured={measured}
        position={saved?.position}
        focus={focus}
        revision={s.revision}
        remember={(position) =>
          memory.set(p.id, {
            position,
            filter,
            query,
            anchor,
            days: activeDays,
            scale: activeScale,
            preferred,
            toolsOpen,
            normalFold,
            searchFold,
            showOverheads,
            closedSearch,
            located,
            locked,
            showMatched,
            originalFor,
            opened: breaks.opened,
          })
        }
        tree={tree}
        tasksOnly={tasksOnly}
        hierarchy={hierarchy}
        viewport={scroll}
        rows={rows}
      >
        <div
          className="matrix"
          data-long-list={rows.length >= 200 ? "" : undefined}
          data-quiet={!tree && baseline && !showMatched ? "" : undefined}
          data-columns={!tree && split ? "split" : undefined}
          style={
            {
              "--total": tree ? "700px" : total + "px",
              "--side": tree ? undefined : sideWidth + "px",
              "--day": size + "px",
              "--head-height": headerHeight + "px",
            } as React.CSSProperties
          }
        >
          {!tree && (
            <div className="background">
              {layout.ticks.map((t) => (
                <div
                  key={t.date}
                  style={{ left: t.offset * size, width: t.count * size }}
                  className={
                    win.gapAt(t.date)?.taskId
                      ? "gapColumn continuing"
                      : win.gapAt(t.date)
                        ? "gapColumn"
                        : layout.unit === "day" && !work(t.date, cal)
                          ? "rest"
                          : ""
                  }
                />
              ))}
              {!drag && !waiting && !held && (
                <ScheduleReading
                  key={JSON.stringify([
                    s.id,
                    p.id,
                    first,
                    count,
                    tasksOnly,
                    compact,
                  ])}
                  items={displayItems}
                  win={win}
                  size={size}
                />
              )}
              {layout.bands.slice(1).map((t) => (
                <i
                  key={t.date}
                  className="periodLine"
                  style={{ left: t.offset * size }}
                />
              ))}
              {!markGroup &&
                marks.map((v) => (
                  <i
                    className="guide"
                    key={v.id}
                    style={{
                      left: v.pos,
                      top: Math.min(112 + v.row * 30, headerHeight),
                    }}
                  />
                ))}
              {first <= now &&
                right >= now &&
                win.visible(now) &&
                !win.gapAt(now) && (
                  <i
                    className="todayLine"
                    style={{ left: x(now) + size / 2 }}
                  />
                )}
            </div>
          )}
          <div className="matrixHead">
            <div className="row datesRow" {...(tree ? controls.props("") : {})}>
              <div className="side" ref={left}>
                {tasksOnly ? (
                  <button
                    className="plain returnGroups"
                    title="恢复分组"
                    aria-label="恢复分组"
                    onClick={toggleTasks}
                  >
                    <ListTree />
                    <span>执行项</span>
                  </button>
                ) : (
                  <button
                    className="plain"
                    onClick={() => {
                      if (focus) clearFocus();
                      foldSet(fold.length ? [] : p.features.map((f) => f.id));
                    }}
                    title="全部折叠或展开"
                    aria-label="特性名称"
                  >
                    {fold.length ? <ChevronsUpDown /> : <ChevronsDownUp />}
                    <span>
                      特性<span className="nameSuffix">名称</span>
                    </span>
                  </button>
                )}
                {!tree && baseline && (
                  <button
                    type="button"
                    className="plain showMatched"
                    aria-label="显示按期基线"
                    aria-pressed={showMatched}
                    title={
                      showMatched
                        ? "隐藏按期基线，保留日期变化"
                        : "显示按期基线 · 也可悬停或轻点行内空白查看单项"
                    }
                    onClick={() => setShowMatched(!showMatched)}
                  >
                    {showMatched ? <Eye /> : <EyeOff />}
                    {sideWidth >= 258 && <span>按期基线</span>}
                  </button>
                )}
                {edit && !tasksOnly && (
                  <button
                    title="新建根汇总"
                    aria-label={s.featureTree ? "汇总" : "L2"}
                    className="plain blue addSummary"
                    onClick={() => open("feature")}
                  >
                    <Plus />
                    <span>{s.featureTree ? "汇总" : "L2"}</span>
                  </button>
                )}
                {!tree && divider}
              </div>
              {tree ? (
                <div className="treeDetail">
                  {[
                    "负责人",
                    "工作量",
                    list.some((i) => i.task.mode === "wait")
                      ? "日投入 / 时长"
                      : "日投入",
                    "开始时间",
                    "交期",
                    "操作",
                  ].map((x) => (
                    <span key={x}>{x}</span>
                  ))}
                </div>
              ) : (
                <TimeRuler
                  markers={dragEnabled}
                  layout={layout}
                  axis={axis}
                  calendar={cal}
                  reset={() => {
                    writeZoom(s.me.id, "schedule", "全局");
                    preset("全局");
                  }}
                />
              )}
              {!tree &&
                breaks.gaps.map((gap) => (
                  <GapButton
                    key={gap.first}
                    gap={gap}
                    taskName={
                      gap.taskId
                        ? displayItems.get(gap.taskId)?.task.name
                        : undefined
                    }
                    left={x(gap.first)}
                    width={size}
                    reveal={breaks.reveal}
                  />
                ))}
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
                        title="添加阶段，也可点击上方日期指定阶段开始日"
                        aria-label="添加阶段"
                        onClick={() =>
                          open(
                            "phase",
                            undefined,
                            undefined,
                            win.dates.find(
                              (d) =>
                                d >= p.from &&
                                d <= p.to &&
                                !win.gapAt(d) &&
                                !p.phases.some((v) => v.date === d),
                            ),
                          )
                        }
                      >
                        <Plus />
                      </button>
                    )}
                  </div>
                  <div className="lane" onPointerDown={axis.background}>
                    {phaseGroup
                      ? cluster(
                          visiblePhases[0].date < first
                            ? first
                            : visiblePhases[0].date,
                          visiblePhases.at(-1)!.date,
                          visiblePhases.length + " 个阶段",
                          visiblePhases.map((v) => v.name),
                          "groupPhases",
                        )
                      : phases.map((v, i) => {
                          const l = Math.max(0, x(v.date)),
                            r = Math.min(
                              total,
                              phases[i + 1]
                                ? x(phases[i + 1].date)
                                : x(p.to) + (win.visible(p.to) ? size : 0),
                            );
                          const moving = drag?.id === v.id;
                          if (!moving && r <= l) return null;
                          const boundary = x(v.date);
                          const spanWidth = r - l;
                          const short = spanWidth < 70;
                          const inset = spanWidth < 40 ? 1 : 2;
                          const phaseLabel =
                            spanWidth < 16
                              ? ""
                              : spanWidth < 26
                                ? i + 1
                                : short
                                  ? Array.from(v.name).slice(0, 2).join("")
                                  : v.name;
                          return (
                            <React.Fragment key={v.id}>
                              <button
                                data-rel-phase={v.id}
                                aria-label={v.name + " · " + v.date}
                                title={v.name + " · " + v.date}
                                onClick={() => open("phase", v.id)}
                                onKeyDown={(e) => markerKeys(e, "phase", v)}
                                className={
                                  "phase c" +
                                  v.color +
                                  (short ? " shortPhase" : "")
                                }
                                style={{
                                  left: l + inset,
                                  width: Math.max(1, spanWidth - inset * 2),
                                }}
                              >
                                <span>{phaseLabel}</span>
                              </button>
                              {dragEnabled && (moving || boundary >= 0) && (
                                <span
                                  aria-hidden="true"
                                  title={
                                    "拖动调整「" +
                                    v.name +
                                    "」开始日 · " +
                                    v.date
                                  }
                                  className={
                                    "phaseHandle" + (moving ? " moving" : "")
                                  }
                                  style={{
                                    left: boundary,
                                    maxWidth: Math.max(
                                      3,
                                      Math.min(
                                        24,
                                        spanWidth * 0.4,
                                        i
                                          ? diff(v.date, phases[i - 1].date) *
                                              size *
                                              0.4
                                          : 16,
                                      ),
                                    ),
                                  }}
                                  onPointerDown={(e) =>
                                    pointer(e, { kind: "phase", item: v })
                                  }
                                />
                              )}
                            </React.Fragment>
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
                        title="添加里程碑，也可点击上方日期直接添加"
                        aria-label="添加里程碑"
                        onClick={() =>
                          open(
                            "mark",
                            undefined,
                            undefined,
                            win.dates.find((d) => !win.gapAt(d)),
                          )
                        }
                      >
                        <Plus />
                      </button>
                    )}
                  </div>
                  <div
                    className={
                      "lane" + (markerRows.length > 3 ? " denseMarks" : "")
                    }
                    onPointerDown={axis.background}
                    title={
                      dragEnabled ? "轻点空白处添加里程碑，拖动平移" : undefined
                    }
                    onClick={(e) => {
                      if (
                        !dragEnabled ||
                        e.target !== e.currentTarget ||
                        e.detail > 1
                      )
                        return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const day =
                        win.dates[
                          Math.floor(
                            ((e.clientX - rect.left) * columns) / rect.width,
                          )
                        ];
                      if (!day) return;
                      const gap = win.gapAt(day);
                      if (gap) breaks.reveal(gap);
                      else open("mark", undefined, undefined, day);
                    }}
                  >
                    {markGroup
                      ? cluster(
                          marks[0].date,
                          marks.at(-1)!.date,
                          marks.length + " 个节点",
                          marks.map((v) => v.caption.full),
                          "groupMarks",
                        )
                      : marks.map((v) => (
                          <button
                            key={v.id}
                            data-timeline-mark={v.id}
                            data-marker-name={v.caption.short}
                            onClick={() => open("mark", v.id)}
                            onPointerDown={(e) =>
                              pointer(e, { kind: "mark", item: v })
                            }
                            onKeyDown={(e) => markerKeys(e, "mark", v)}
                            title={v.caption.full}
                            aria-label={v.caption.full}
                            className={
                              "mark" +
                              (v.flip ? " flip" : "") +
                              (dragEnabled ? " editable" : "") +
                              (drag?.id === v.id ? " moving" : "")
                            }
                            style={{ left: v.pos, top: v.row * 30 + 3 }}
                          >
                            <i />
                            {v.caption.suffix ? (
                              <span className="markWithId">
                                <span>{v.label}</span>
                                <small>{v.caption.suffix}</small>
                              </span>
                            ) : (
                              <span>{v.label}</span>
                            )}
                          </button>
                        ))}
                  </div>
                </div>
              </>
            )}
          </div>
          {!tree && !drag && !compact && !!relations?.graph.incoming.size && (
            <DependencyLines
              plan={relations}
              first={first}
              last={right}
              visibleDay={win.visible}
              x={x}
              size={size}
            />
          )}
          {renderedRows}
          {!!reservations.length && (
            <>
              <div className="row parent c5 overheadGroup">
                <div className="side nodeTitle">
                  <button
                    className="featureName"
                    aria-expanded={overheadOpen}
                    onClick={() => {
                      if (focus) clearFocus();
                      if (overheadSearch)
                        closeSearchGroup(overheadOpen ? overheadSearch : "");
                      else setShowOverheads(!overheadOpen);
                    }}
                  >
                    {overheadOpen ? <ChevronDown /> : <ChevronRight />}
                    <strong>公共投入</strong>
                    <small>{reservations.length}</small>
                  </button>
                  {edit && (
                    <button
                      className="icon tiny"
                      title="新增公共投入"
                      onClick={() => open("overhead")}
                    >
                      <Plus />
                    </button>
                  )}
                </div>
                <div className="lane" onPointerDown={axis.background}>
                  <span>
                    {amount(reservations.reduce((n, i) => n + i.task.days, 0))}{" "}
                    · 独立计入人力
                  </span>
                  {reservations.some((i) => m.errors.has(i.task.id)) && (
                    <span className="red"> · 人力冲突</span>
                  )}
                </div>
              </div>
              {overheadOpen &&
                reservations.map((i) => (
                  <div key={i.task.id} className="row child overheadRow">
                    {pastRange(i)}
                    <div
                      className={
                        "side nodeTitle" +
                        (focus === i.task.id ? " highlight" : "")
                      }
                    >
                      <button
                        className="childName"
                        onClick={() => open("overhead", i.task.id)}
                      >
                        <span className="branch" />
                        <span className="planLabel">
                          <span className="ell">{i.task.name}</span>
                          <span className="planMeta ell">
                            {taskOwner(i.task, m.memberNames.get(i.task.owner))}{" "}
                            · {amount(i.task.days)}
                          </span>
                        </span>
                      </button>
                    </div>
                    <div className="lane" onPointerDown={axis.background}>
                      {bar(i, total)}
                    </div>
                  </div>
                ))}
            </>
          )}
          {!visible.length && !reservations.length && (
            <div className="noRows">
              {tasksOnly && (publicFilterHidden || !list.length) ? (
                <>
                  {publicFilterHidden ? "仅执行项已隐藏公共投入" : "暂无执行项"}
                  <button className="plain blue" onClick={toggleTasks}>
                    显示分组
                  </button>
                  {(hasFilters || term) && (
                    <button
                      className="plain blue"
                      onClick={() => filterProps.change({}, "")}
                    >
                      清除筛选
                    </button>
                  )}
                </>
              ) : edit && !hierarchy.rows.length ? (
                <>
                  尚未添加特性
                  <button
                    title="新建根汇总"
                    className="plain blue"
                    onClick={() => open("feature")}
                  >
                    添加汇总节点
                  </button>
                </>
              ) : (
                <>
                  {tasksOnly
                    ? "暂无匹配的执行项"
                    : !hierarchy.rows.length
                      ? "尚未添加特性"
                      : "暂无匹配的特性"}
                  <button
                    className="plain blue"
                    onClick={() => filterProps.change({}, "")}
                  >
                    清除筛选
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </MatrixViewport>
      {!tree && !drag && !waiting && !picking && (
        <TimelineMenu
          key={JSON.stringify([s.id, p.id, s.revision, edit, now, first, count, showRest])}
          scroll={scroll}
          tree={hierarchy}
          win={win}
          overview={overview}
          openRow={openRow}
          pick={pickStart}
          zoom={(d) => navigate(detailSpan(d, d, count))}
          reveal={breaks.reveal}
        />
      )}
      <footer>
        <span>
          共 <strong>{list.length}</strong> 个执行项
        </span>
        <span className="divider" />
        <button
          className="plain"
          onClick={() => {
            setSearchFold([]);
            setFilter(toggleOption(filter, "schedule", "未排期"));
          }}
        >
          未排期 <strong>{pending.length}</strong>
        </button>
        <span className="divider" />
        <span>
          总计{" "}
          <strong>{tree ? treeAmount(totalDays) : amount(totalDays)}</strong>
        </span>
        <div className="push" />
        {!tree && (
          <>
            {list.some((i) => i.task.delivery) && (
              <span className="dualLegend">
                <b>◆ 开发准出</b>
                <b>━ 修复</b>
                <b>● 完整交付</b>
              </span>
            )}
            <span className="axisHelp">
              {overview
                ? "概览 · 放大后可拖动改期"
                : edit
                  ? "右键任务 · 点击日期添加 · 拖动平移"
                  : "拖动日期平移"}{" "}
              · Ctrl + 滚轮缩放
            </span>
            {showRest && layout.unit === "day" && (
              <span className="legend">
                <i />
                非工作日
              </span>
            )}
            <span className="legend">
              <i className="diamond" />
              里程碑
            </span>
            <span className="divider" />
          </>
        )}
        {!tree && <Unit />}
      </footer>
      {picking && (
        <Dialog title={"点选排期 · " + picking.task.name} close={closePicker}>
          <div className="body">
            <label>
              开始日期
              <input
                type="date"
                min="2000-01-01"
                max="2099-12-31"
                value={picking.date}
                disabled={stale}
                onChange={(e) =>
                  setPicking({ ...picking, date: e.target.value })
                }
              />
            </label>
            <div role="status" className="hint">
              {stale ? (
                "计划或权限已变更，请关闭后重新选择日期。"
              ) : proposal?.end ? (
                <>
                  {proposal.start !== picking.date && (
                    <div>已按工作日历顺延至 {proposal.start} 开始</div>
                  )}
                  {proposal.release && <div>开发准出 {proposal.release}</div>}
                  <div>
                    预计完成 <strong>{proposal.end}</strong>
                  </div>
                  {!picking.task.owner && !picking.task.mode && (
                    <div>未指派 · 不占用人力</div>
                  )}
                  {conflicts > 0 && (
                    <div>有 {conflicts} 个工作日超载，仍可排期</div>
                  )}
                </>
              ) : (
                "请选择有效的开始日期。"
              )}
            </div>
          </div>
          <footer>
            <div className="push" />
            <button className="btn" onClick={closePicker}>
              取消
            </button>
            <button
              className="primary"
              disabled={!proposal?.end}
              onClick={() => {
                if (!proposal?.end) return;
                closePicker();
                update(picking.task, proposal.start);
              }}
            >
              确认排期
            </button>
          </footer>
        </Dialog>
      )}
      {waiting && (
        <div
          key={waiting.first}
          className="dragTip gapCountdown"
          role="status"
          style={{
            left: Math.min(innerWidth - 222, Math.max(5, waiting.x - 80)),
            top: Math.max(8, waiting.y - (held ? 112 : 76)),
          }}
        >
          {md(waiting.first)} – {md(waiting.last)} ·{" "}
          {waiting.taskId ? "持续排期" : "空档"}
          <br />
          停留 2 秒展开，松开取消
        </div>
      )}
      {held && !drag && !waiting && (
        <div
          className="dragTip"
          role="status"
          style={{
            left: Math.min(innerWidth - 222, Math.max(5, held.x - 80)),
            top: Math.max(8, held.y - 96),
          }}
        >
          已选中 · 左右拖动{held.placing ? "排期" : "改期"}
          <br />
          {held.name}
        </div>
      )}
      {drag && (
        <div
          className="dragTip"
          style={{
            left: Math.min(innerWidth - 222, Math.max(5, drag.x - 80)),
            top: Math.max(8, drag.y - (held ? 120 : 70)),
          }}
        >
          {drag.kind === "task"
            ? md(drag.start) + " – " + md(drag.end)
            : (drag.kind === "phase" ? "开始 " : "") + drag.start}{" "}
          · {drag.name}
          {moving && drag.release && (
            <div>
              准出 {md(drag.release)} · 完整交付 {md(drag.end)}
            </div>
          )}
          {moving && drag.release && moving.task.delivery?.releaseBaseline && (
            <div>
              准出基线 {md(moving.task.delivery.releaseBaseline)} ·{" "}
              {varianceLabel(
                releaseDates(
                  [{ ...moving, release: drag.release }],
                  comparisonCalendar,
                ),
              )}
            </div>
          )}
          {moving && moving.task.baseline && (
            <div>
              基线 {md(moving.task.baseline)} ·{" "}
              {varianceLabel(
                deliveryDates(
                  [{ ...moving, end: drag.end }],
                  comparisonCalendar,
                ),
              )}
            </div>
          )}
          {moving && !moving.task.owner && !moving.task.mode && (
            <div>待分配 · 不占用人力</div>
          )}
          {!!drag.errors && <div>超载 {drag.errors} 天 · 仍可排期</div>}
          {held && <div>松开保存 · 上下移出取消</div>}
        </div>
      )}
    </section>
  );
}
