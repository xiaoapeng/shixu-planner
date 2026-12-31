import {
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  CalendarDays,
  ClipboardList,
  FileText,
  Flag,
  FolderOpen,
  GitBranch,
  Hourglass,
  Layers3,
  Link2,
  ListTree,
  PanelLeft,
  Pin,
  Plus,
  TriangleAlert,
  UserRound,
  ZoomIn,
  type LucideIcon,
} from "lucide-react";
import { md, type Task, work } from "../domain/plan";
import { studioBlocked } from "../domain/studioCapacity";
import { studioLabels } from "../domain/studioOrder";
import type { indexTree } from "../domain/tree";
import type { ScheduleGap } from "../domain/scheduleGaps";
import type { dateWindow } from "../domain/timeline";
import { canSeeExecution } from "./Binding";
import { usePlan } from "./common";
import { taskOwner, taskMeasure } from "./taskLabels";
import "./TimelineMenu.css";

type Option = {
  icon: LucideIcon;
  label: string;
  run: () => void;
  section?: boolean;
  hint?: string;
};
type Menu = {
  x: number;
  y: number;
  title: string;
  note: string;
  trigger: HTMLElement;
  options: Option[];
};
type Props = {
  scroll: RefObject<HTMLDivElement | null>;
  tree: ReturnType<typeof indexTree>;
  win: ReturnType<typeof dateWindow>;
  overview: boolean;
  openRow: (
    event: { currentTarget: HTMLElement },
    kind: string,
    id: string,
    sub?: string,
    at?: string,
  ) => void;
  pick: (task: Task, date?: string) => void;
  zoom: (day: string) => void;
  reveal: (gap: ScheduleGap) => void;
};

// Delegate once per viewport. Showing a menu shouldn't redraw thousands of bars.
export function TimelineMenu({
  scroll,
  tree,
  win,
  overview,
  openRow,
  pick,
  zoom,
  reveal,
}: Props) {
  const { p, s, m, open, edit, day, saving, modal } = usePlan();
  const [menu, set] = useState<Menu>();
  const root = useRef<HTMLDivElement>(null);
  const nodes = tree.byId;
  const label = useMemo(() => {
    let labels: ReturnType<typeof studioLabels> | undefined;
    return (id: string) => (labels ??= studioLabels(tree))(id, true);
  }, [tree]);
  const show = useEffectEvent((event: MouseEvent | KeyboardEvent) => {
    let el = event.target;
    // A second right-click outside the menu can go straight to another
    // task. Normal clicks on the same transparent layer only dismiss it.
    if (
      event instanceof MouseEvent &&
      root.current &&
      el === root.current.parentElement
    ) {
      el =
        document
          .elementsFromPoint(event.clientX, event.clientY)
          .find((target) => scroll.current?.contains(target)) ?? null;
    }
    if (
      !(el instanceof Element) ||
      saving ||
      modal.kind ||
      event.defaultPrevented
    )
      return;
    const keyboard =
      event instanceof KeyboardEvent || (!event.clientX && !event.clientY);
    const row = el.closest<HTMLElement>("[data-rel-row]");
    const lane = el.closest<HTMLElement>(".lane, .timeRuler");
    const button = el.closest<HTMLButtonElement>("button");
    const trigger =
      button ??
      row?.querySelector<HTMLElement>(".childName,.featureName") ??
      scroll.current?.querySelector<HTMLElement>(".timeRuler");
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const x = keyboard ? rect.left : event.clientX;
    const y = keyboard ? rect.bottom : event.clientY;
    const options: Option[] = [];
    const option = (
      icon: LucideIcon,
      label: string,
      run: () => void,
      section = false,
      hint?: string,
    ) => options.push({ icon, label, run, section, hint });
    const launch =
      (kind: string, id: string, sub?: string, at?: string) => () =>
        openRow({ currentTarget: trigger }, kind, id, sub, at);
    let title = "",
      note = "";
    // Only a painted bar (including its label) identifies a task in a packed lane.
    const id = el.closest<HTMLElement>("[data-read-task]")?.dataset.readTask;
    const node = nodes.get(row?.dataset.relRow ?? "");
    if (
      lane &&
      !button &&
      !keyboard &&
      (el === lane || el.closest(".timeTicks"))
    ) {
      const r = lane.getBoundingClientRect();
      const date =
        win.dates[Math.floor(((x - r.left) * win.dates.length) / r.width)];
      if (!date) return;
      const gap = win.gapAt(date);
      if (gap) {
        title = gap.first + " 至 " + gap.last;
        option(ZoomIn, "展开日期", () => reveal(gap));
      } else {
        title = date;
        note = work(date, s.data.calendar) ? "工作日" : "休息日";
        if (edit && !overview) {
          const parent = node?.feature ? node.id : node?.parentId;
          if (parent !== undefined) {
            option(Plus, "在这天新建任务", launch("task", "", parent, date));
            note += " · " + (parent ? label(parent) : p.name);
          }
          option(Flag, "添加里程碑", () =>
            open("mark", undefined, undefined, date),
          );
          if (
            date >= p.from &&
            date <= p.to &&
            !p.phases.some((v) => v.date === date)
          )
            option(Layers3, "添加阶段", () =>
              open("phase", undefined, undefined, date),
            );
        }
        option(ZoomIn, "放大查看", () => zoom(date));
      }
    } else if (button?.dataset.timelineMark || button?.dataset.relPhase) {
      const phase = !!button.dataset.relPhase;
      const marker = (phase ? p.phases : p.marks).find(
        (v) =>
          v.id === (button.dataset.relPhase || button.dataset.timelineMark),
      );
      if (!marker) return;
      title = button.dataset.markerName ?? marker.name;
      note = marker.date;
      option(
        phase ? Layers3 : Flag,
        (edit ? "编辑" : "查看") + (phase ? "阶段" : "里程碑"),
        () => button.click(),
      );
      option(ZoomIn, "放大查看", () => zoom(marker.date));
    } else if (node?.feature) {
      const name = row!.querySelector<HTMLButtonElement>(".featureName")!;
      title = label(node.id);
      note = "汇总 · " + node.leaves.length + " 个执行项";
      option(FileText, "汇总详情", launch("feature", node.id));
      if (edit) option(Plus, "添加子项", launch("task", "", node.id));
      if (s.dependencyTree)
        option(
          Link2,
          "依赖与里程碑",
          launch("feature", node.id, undefined, "dependencies"),
        );
      option(
        FolderOpen,
        name.getAttribute("aria-expanded") === "true" ? "收起" : "展开",
        () => name.click(),
        true,
      );
    } else if (id && nodes.get(id)?.task) {
      const item = m.items.get(id)!;
      const t = item.task;
      title = label(id);
      const frozen =
        p.freezeUntil &&
        (t.mode
          ? item.start && item.start <= p.freezeUntil
          : item.slots.some((slot) => slot.day <= p.freezeUntil!));
      const status = t.actual
        ? "已完成"
        : t.delivery?.actual
          ? "已开发准出"
          : t.locked
            ? "排期已锁定"
            : frozen
              ? "排期已冻结"
              : t.mode
                ? taskMeasure(t)
                : "";
      const dates =
        item.start && item.end && item.end !== item.start
          ? item.start +
            " 至 " +
            (item.start.slice(0, 4) === item.end.slice(0, 4)
              ? md(item.end)
              : item.end)
          : item.start;
      note = [
        !edit && "只读",
        taskOwner(t, m.memberNames.get(t.owner)),
        dates || (t.mode !== "unknown" && "未排期"),
        status,
      ]
        .filter(Boolean)
        .join(" · ");
      const group = p.studio?.batches.find(
        (ids) => ids.length > 1 && ids.includes(id),
      );
      const fixed = p.studio?.fixed.some((f) => f.id === id);
      const canPlan =
        edit &&
        !frozen &&
        !t.locked &&
        !t.actual &&
        !t.delivery?.actual &&
        t.mode !== "unknown";
      const studio = (action?: string) => launch("studio", p.id, id, action);
      const canAssign =
        edit &&
        s.studio &&
        !studioBlocked(t, p, s.data.calendar, day, () => item);
      const parent = nodes.get(id)!.parentId;
      option(FileText, "特性详情", launch("task", id, parent));
      if (fixed) {
        note += " · 固定投入";
        if (canAssign) option(Pin, "编辑固定投入", studio("fixed"));
      } else {
        if (canPlan && !t.mode)
          option(
            Hourglass,
            "改工作量",
            launch("task", id, parent, "effort"),
            false,
            taskMeasure(t),
          );
        if (canPlan && (t.owner || s.resources))
          option(CalendarDays, t.start ? "改日期" : "安排日期", () =>
            pick(t, t.start),
          );
        if (canAssign)
          option(
            UserRound,
            group ? "整组换人" : t.owner ? "换人" : "分配负责人",
            studio("assign"),
            false,
            group ? "共 " + group.length + " 项" : undefined,
          );
      }
      if (s.planning)
        option(
          Link2,
          "依赖与里程碑",
          launch("task", id, parent, "dependencies"),
        );
      if (m.errors.has(id))
        option(TriangleAlert, "查看人力冲突", launch("conflicts", id));
      if (canSeeExecution(s, t, edit))
        option(ClipboardList, "查看执行反馈", launch("execution", id, p.id));
      if (s.studio) {
        if (edit) option(GitBranch, "连接后续任务", studio("link"), true);
        option(PanelLeft, "在排期助手中打开", studio(), !edit);
      }
    } else if (node?.task && !id && row) {
      title = "多项任务";
      note = "右键点击具体任务条可单独操作";
      option(ListTree, "展开为单行", () =>
        row.querySelector<HTMLButtonElement>(".childName")?.click(),
      );
    } else return;
    event.preventDefault();
    event.stopPropagation();
    set({ x, y, title, note, trigger, options });
  });

  useLayoutEffect(() => {
    const viewport = scroll.current!;
    function keys(e: KeyboardEvent) {
      if (
        !e.repeat &&
        (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
      )
        show(e);
    }
    viewport.addEventListener("contextmenu", show);
    viewport.addEventListener("keydown", keys);
    return () => {
      viewport.removeEventListener("contextmenu", show);
      viewport.removeEventListener("keydown", keys);
    };
  }, [scroll]);

  function close() {
    set(undefined);
    menu?.trigger.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!menu) return;
    const box = root.current!;
    box.style.left =
      Math.max(8, Math.min(menu.x, window.innerWidth - box.offsetWidth - 8)) +
      "px";
    box.style.top =
      Math.max(8, Math.min(menu.y, window.innerHeight - box.offsetHeight - 8)) +
      "px";
    box.querySelector("button")?.focus({ preventScroll: true });
    const dismiss = () => set(undefined);
    const abort = new AbortController();
    const opts = { signal: abort.signal };
    box.parentElement!.addEventListener("contextmenu", show, opts);
    window.addEventListener("blur", dismiss, opts);
    window.addEventListener("resize", dismiss, opts);
    scroll.current?.addEventListener("scroll", dismiss, opts);
    return () => abort.abort();
  }, [menu, scroll]);

  if (!menu) return null;
  return createPortal(
    <div
      className="timelineMenuLayer"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div
        className="timelineMenu"
        ref={root}
        role="menu"
        aria-label="时间轴操作"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" || e.key === "Tab") {
            e.preventDefault();
            close();
          } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
            e.preventDefault();
            const list = Array.from(e.currentTarget.querySelectorAll("button"));
            const pos = list.indexOf(e.target as HTMLButtonElement);
            list[
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? list.length - 1
                  : (pos + (e.key === "ArrowDown" ? 1 : -1) + list.length) %
                    list.length
            ]?.focus();
          }
        }}
      >
        <div className="timelineMenuTitle">
          <strong title={menu.title}>{menu.title}</strong>
          {menu.note && <small title={menu.note}>{menu.note}</small>}
        </div>
        {menu.options.map(({ icon: Icon, label, run, section, hint }) => (
          <button
            key={label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-section={section || undefined}
            onClick={() => {
              close();
              if (menu.trigger.isConnected) run();
            }}
          >
            <Icon />
            {label}
            {hint && <small aria-hidden="true">{hint}</small>}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
