"use client";
import { confirmDiscard } from "./discard";
import { guardButtonRepeats } from "./shortcuts";
import { useSessionGuard } from "./SessionGuard";
import { useSessionNavigation } from "./SignOut";
import {
  changesForPerson,
  transitions,
  type WorkAction,
} from "../domain/execution";
import { MyTasks } from "./MyTasks";
import { ImpactDialog, type Review } from "./Impact";
import { protectionError, sameRedoProtections } from "../domain/protection";
import { dependencyChanges } from "../domain/dependencies";
import { reconcileStudio } from "../domain/studioReconcile";
import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  ChevronDown,
  Link2,
  GitCompareArrows,
  Users,
  CalendarDays,
  ListChecks,
  ChartGantt,
  ChartNoAxesCombined,
  Workflow,
  CloudCheck,
  CloudOff,
  ShieldCheck,
  Plus,
  History,
  SlidersHorizontal,
  Network,
  Box,
  Check,
  Layers3,
  HelpCircle,
  Building2,
  FolderPlus,
  RefreshCw,
} from "lucide-react";
import {
  analyze,
  containers,
  hasTreeData,
  hasResources,
  fmt,
  add,
  type State,
  type Data,
  type Project,
  week,
} from "../domain/plan";
import { useBeijingDay } from "./useBeijingDay";
import { today, uid } from "../runtime";
import {
  Context,
  api,
  Avatar,
  amount,
  usePlan,
  useUndo,
  usePopupEscape,
  type Popup,
  type ConflictOrigin,
  type View,
  type Ctx,
  type DraftRecovery,
  type PlanChange,
  type Filter,
  type Scale,
} from "./common";
import { overheadItem } from "../domain/overhead";
import { readRoute, resolveProject, routePath, type Route } from "./navigation";
import { subscribePlan } from "./sync";
import { pollPlan } from "./api";
import {
  applyReviewedCascade,
  confirmPlanWrite,
  pendingSaveMatcher,
  readForConfirmation,
  UnconfirmedSave,
} from "./planSave";
import { ProjectReview } from "./ProjectReview";
import { Schedule, type ScheduleMemory } from "./Schedule";
import { People, Calendar, ProjectPeople } from "./Reports";
import { Modals, Groups } from "./Modals";
const blank: Project = {
  id: "",
  name: "暂无项目",
  features: [],
  phases: [],
  marks: [],
  from: "",
  to: "",
};
const tabs = ["时间轴", "特性树", "项目人力", "项目复盘"] as const;
function primaryView(view: View) {
  return view === "人力管理" || view === "工作日历" || view === "我的任务"
    ? view
    : "项目排期";
}
function Top({
  offline,
  saving,
  live,
}: {
  offline: boolean;
  saving: boolean;
  live: boolean;
}) {
  const { s, open, view, setView } = usePlan();
  return (
    <header className="top">
      <div className="brand">
        <picture>
          <img src="/favicon.svg" alt="" width="36" />
        </picture>
        时序
      </div>
      <span className="divider" />
      <button
        className="plain team"
        onClick={() => open("groups")}
        title="选择工作组"
      >
        <Building2 />
        {s.name}
        <ChevronDown size={15} />
      </button>
      <nav aria-label="主导航">
        {(["项目排期", "人力管理", "工作日历", "我的任务"] as const).map(
          (v, i) => {
            if (v === "我的任务" && !s.work) return null;
            const I = [ChartGantt, Users, CalendarDays, ListChecks][i];
            return (
              <button
                key={v}
                onClick={() => {
                  if (primaryView(view) !== v)
                    setView(i === 0 ? "时间轴" : (v as View));
                }}
                className={primaryView(view) === v ? "active" : ""}
                aria-current={primaryView(view) === v ? "page" : undefined}
              >
                <I />
                {v}
              </button>
            );
          },
        )}
      </nav>
      <div className="right">
        <span
          className={"synced" + (offline ? " error" : "")}
          title={
            offline
              ? "暂时无法同步，正在重试"
              : live
                ? "保存后实时同步。未保存的草稿仅自己可见"
                : "定时检查工作组更新"
          }
        >
          {offline ? <CloudOff /> : <CloudCheck />}
          {offline
            ? "重连中"
            : saving
              ? "保存中"
              : live
                ? "实时同步"
                : "定时同步"}
        </span>
        <span className="divider" />
        <button
          className="icon"
          title="变更记录"
          aria-label="变更记录"
          onClick={() => open("history")}
        >
          <History />
        </button>
        <button
          className="icon"
          title="使用帮助"
          aria-label="使用帮助"
          onClick={() => open("help")}
        >
          <HelpCircle />
        </button>
        {!s.mobile && (
          <button
            className={"icon " + (s.admin ? "blue" : "")}
            title="管理员系统"
            aria-label="管理员系统"
            onClick={() => open(s.admin ? "admin" : "unlock")}
          >
            <ShieldCheck />
          </button>
        )}
        <button
          className="user"
          aria-label={"账号与数据 · " + s.me.name}
          onClick={() => open("account")}
          title={s.me.name}
        >
          {s.me.name[0].toUpperCase()}
        </button>
      </div>
    </header>
  );
}
function ProjectHead() {
  const { s, p, day, edit, manager, view, open, project, setView, m, notify } =
    usePlan();
  const [menu, set] = useState(false);
  const projectButton = usePopupEscape(menu, () => set(false));
  const people = s.data.people.filter(
    (x) =>
      p.overheads?.some((o) => o.owner === x.id) ||
      containers(p).some((f) => f.tasks.some((t) => t.owner === x.id)),
  );
  return (
    <div className="projectBar">
      <div className="heading projectHeading">
        <div className="popupbase">
          <button
            ref={projectButton}
            className="projectName"
            title={p.name}
            aria-expanded={menu}
            onClick={() => set(!menu)}
          >
            <span className="projectIcon">
              <Box size={23} />
            </span>
            <h1>{p.name}</h1>
            <ChevronDown />
          </button>
          {menu && (
            <>
              <div className="dismiss" onClick={() => set(false)} />
              <div className="menu projects">
                <small>组内项目</small>
                {s.data.projects.map((q) => (
                  <button
                    key={q.id}
                    onClick={() => {
                      if (q.id !== p.id) project(q.id);
                      set(false);
                      projectButton.current?.focus({ preventScroll: true });
                    }}
                  >
                    <Box />
                    {q.name}
                    {q.id === p.id && <Check className="blue push" />}
                  </button>
                ))}
                {manager && (
                  <button
                    className="blue line"
                    onClick={() => {
                      open("project");
                      set(false);
                    }}
                  >
                    <Plus />
                    新建项目
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        {p.id && (
          <span
            className="status"
            title={p.review?.actual ? "实际交付 " + p.review.actual : undefined}
          >
            {p.review?.actual
              ? "已交付"
              : day < p.from
                ? "未开始"
                : day > p.to
                  ? "已到期"
                  : "进行中"}
          </span>
        )}
        {p.id && (
          <a
            className="icon projectLink"
            title={"复制项目链接 · 编号 " + p.id}
            aria-label="复制项目链接"
            href={routePath({ group: s.id, project: p.id, view })}
            onClick={async (e) => {
              if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
              e.preventDefault();
              try {
                await navigator.clipboard.writeText(e.currentTarget.href);
                notify("已复制项目链接 · 打开时需要工作组访问权限");
              } catch {
                notify("请复制地址栏链接，或按 ⌘D / Ctrl+D 收藏当前项目");
              }
            }}
          >
            <Link2 />
          </a>
        )}
        {!edit && <small>只读</small>}
        <div className="right">
          {people.length > 0 && (
            <button
              className="avatars"
              onClick={() => setView("项目人力")}
              title="查看项目人力"
            >
              {people.slice(0, 4).map((x) => (
                <Avatar key={x.id} p={m.people.get(x.id)} size={32} />
              ))}
              {people.length > 4 && <span>+{people.length - 4}</span>}
            </button>
          )}
          {s.dualDelivery && p.id && view !== "时间轴" && (
            <button
              className="btn projectAction decisionTrigger"
              aria-label="基线管理"
              title="项目基线管理"
              onClick={() => open("baselines")}
            >
              <GitCompareArrows />
              <span>基线管理</span>
            </button>
          )}
          {p.id && ((s.studio && view === "时间轴") || s.planning) && (
            <div
              role="group"
              aria-label="排期助手"
              className={
                "planActions" +
                (s.studio && view === "时间轴" ? " withStudio" : "")
              }
            >
              {s.studio && view === "时间轴" && (
                <button
                  className="btn projectAction decisionTrigger studioEntry"
                  aria-label="沉浸排期"
                  title="排期助手 · 沉浸排期"
                  onClick={() => open("studio", p.id)}
                >
                  <ChartGantt />
                  <span>排期助手</span>
                </button>
              )}
              {s.planning && (
                <button
                  className="btn projectAction decisionTrigger morePlanning"
                  aria-label="排期工具"
                  title="排期工具"
                  onClick={() => open("decisions")}
                >
                  <ChevronDown className="planChevron" />
                  <Workflow className="planToolsIcon" />
                  <span>排期工具</span>
                </button>
              )}
            </div>
          )}
          {p.id && (
            <button
              className="btn projectAction"
              aria-label="项目设置"
              title="项目设置"
              onClick={() => open("project", p.id)}
            >
              <SlidersHorizontal />
              <span>项目设置</span>
            </button>
          )}
          {edit && p.id && (
            <button
              className="primary projectAction"
              aria-label="新建特性"
              title="新建特性"
              onClick={() =>
                open(s.featureTree || p.features.length ? "task" : "feature")
              }
            >
              <Plus />
              <span>新建特性</span>
            </button>
          )}
          {!p.id && manager && (
            <button className="primary" onClick={() => open("project")}>
              <FolderPlus />
              新建项目
            </button>
          )}
        </div>
      </div>
      {p.id && (
        <div className="subnav">
          {tabs.map((v, i) => {
            const Icon = [ChartGantt, Network, Users, ChartNoAxesCombined][i];
            return (
              <button
                key={v}
                onClick={() => setView(v)}
                className={view === v ? "active" : ""}
                aria-current={view === v ? "page" : undefined}
              >
                <Icon />
                {v}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
type SavedStep = {
  rev: number;
  data: Data;
  direction: "undo" | "redo";
  canRepeat: boolean;
  previewDay?: string;
};

// A notification expiring should not re-render the whole plan. Read the
// live undo step here so a newer version can still remove a stale action.
function Toast({ ref }: { ref: React.Ref<(text: string) => void> }) {
  const { undoable, undo, redo } = usePlan();
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = React.useCallback((text: string) => {
    clearTimeout(timer.current);
    setMessage(text);
    if (text) timer.current = setTimeout(() => setMessage(""), 4800);
  }, []);
  React.useImperativeHandle(ref, () => show, [show]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const replay = undoable ? undo : redo;
  if (!message) return null;
  return (
    <div className="toast" role="status" onClick={() => show("")}>
      {message}
      {replay && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            replay();
          }}
        >
          {undoable ? "撤销" : "重做"}
        </button>
      )}
    </div>
  );
}

export default function App() {
  useSessionNavigation();
  const day = useBeijingDay();
  const [s, setS] = useState<State | null>(null),
    [pid, setPid] = useState(""),
    [view, setScreen] = useState<View>("时间轴"),
    [modal, setModal] = useState<Popup>({ kind: "" }),
    [fail, setFail] = useState(""),
    [choose, setChoose] = useState(false);
  const [months, swap] = useState(false),
    [saving, saveFlag] = useState(false),
    [offline, off] = useState(false),
    [live, setLive] = useState(false),
    [previous, prev] = useState<SavedStep | null>(null);
  // Keep reading positions in this tab, scoped to the active account and group.
  const [schedules, setSchedules] = useState(
    () => new Map<string, ScheduleMemory>(),
  );
  const [filter, setFilter] = useState<Filter>({}),
    [query, setQuery] = useState(""),
    [anchor, anchorAt] = useState(""),
    [spanDays, resizeSpan] = useState(0),
    [showRest, setShowRest] = useState(false),
    [scale, setScale] = useState<Scale>("日"),
    [focus, highlight] = useState(""),
    [full, fuller] = useState(false);
  const clearFocus = React.useCallback(() => highlight(""), []);
  const [conflictDay, setConflictDay] = useState("");
  const conflictReturn = useRef<{
    index: number;
    path: string;
    modal: Popup;
  } | null>(null);
  const busy = useRef(false),
    epoch = useRef(0),
    toast = useRef<((text: string) => void) | null>(null),
    pendingRefresh = useRef(false),
    refreshing = useRef<AbortController | null>(null);
  function cancelPoll() {
    refreshing.current?.abort();
    refreshing.current = null;
  }
  function advanceEpoch() {
    // A superseded read must not hold the next version's refresh queue.
    cancelPoll();
    return ++epoch.current;
  }
  useEffect(() => cancelPoll, []);
  const now = useRef<State | null>(null);
  const session = useSessionGuard(now, (latest) => {
    advanceEpoch();
    pendingRefresh.current = false;
    receive(latest);
    setSaveError("");
    notify("");
  });
  const [updates, setUpdates] = useState<string[]>([]);
  const burst = useRef<{
    from: State;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  function clearBurst() {
    if (burst.current) clearTimeout(burst.current.timer);
    burst.current = null;
  }
  useEffect(() => () => clearBurst(), []);
  function queueUpdates(from: State) {
    const initial = burst.current?.from ?? from;
    clearBurst();
    burst.current = {
      from: initial,
      timer: setTimeout(() => {
        clearBurst();
        if (!now.current) return;
        const changes = changesForPerson(initial, now.current);
        if (!changes.length) return;
        setUpdates((list) => [...changes, ...list].slice(0, 30));
        notify(
          changes.length === 1
            ? changes[0]
            : "我的任务 · " + changes.length + " 项变化",
        );
      }, 1500),
    };
  }
  const [calendarDirty, setCalendarDirty] = useState(false);
  const discardCalendar = useRef<(() => void) | null>(null);
  // A response belongs to the picker that started it, even on re-opening.
  const activeModal = useRef(modal);
  type PendingWrite = {
    modal: Popup;
    writeId: string;
    matches: (latest: State) => boolean;
    recovery?: DraftRecovery;
    parked?: DraftRecovery["studio"];
    replay?: "undo" | "redo";
    stepAfterSave: (latest: State) => SavedStep | null;
  };
  const uncertain = useRef<PendingWrite[]>([]);
  React.useLayoutEffect(() => {
    activeModal.current = modal;
    // Only explicitly retained studio drafts may reconnect across dialogs.
    uncertain.current = uncertain.current.filter(
      (attempt) =>
        !attempt.modal.kind || attempt.parked || attempt.modal === modal,
    );
  }, [modal]);
  function parkStudio() {
    for (const attempt of uncertain.current) {
      if (attempt.modal !== modal || !attempt.recovery?.studio) continue;
      attempt.parked = attempt.recovery.studio;
      attempt.recovery = undefined; // discard callbacks bound to the old dialog
    }
  }
  const resumeStudio = React.useCallback<Ctx["resumeStudio"]>(
    (key, confirmed) => {
      const resumed = new Set<string>();
      for (const attempt of uncertain.current) {
        const snapshot = attempt.parked;
        if (!snapshot || snapshot.key !== key) continue;
        resumed.add(attempt.writeId);
        attempt.parked = undefined;
        attempt.modal = modal;
        attempt.recovery = {
          studio: snapshot,
          reconcile(matches) {
            if (matches) confirmed(snapshot);
            return false;
          },
        };
      }
      return resumed;
    },
    [modal],
  );
  const m = useMemo(
    () => analyze(s?.data || { projects: [], people: [], calendar: {} }),
    [s?.data],
  );
  const p =
    s?.data.projects.find((x) => x.id === pid) || s?.data.projects[0] || blank;
  const [review, showReview] = useState<Review | null>(null);
  const [saveError, setSaveError] = useState("");
  function notify(t: string) {
    toast.current?.(t);
  }
  function open(kind = "", id?: string, sub?: string, at?: string) {
    if (busy.current) return;
    const current = Array.from(document.querySelectorAll("dialog[open]")).at(
      -1,
    );
    if (current?.querySelector("[data-draft]")) {
      void confirmDiscard().then((ok) => {
        if (ok && !busy.current && activeModal.current === modal) {
          setSaveError("");
          setModal({ kind, id, sub, at });
        }
      });
      return;
    }
    setSaveError("");
    setModal({ kind, id, sub, at });
  }
  function receive(x: State) {
    if (x.id !== now.current?.id || x.me.id !== now.current?.me.id) {
      setSchedules(new Map());
      conflictReturn.current = null;
      setConflictDay("");
      // A poll may have started in the old group while the picker was loading.
      cancelPoll();
      pendingRefresh.current = false;
    }
    // Any attempt against this revision could have committed first.
    const pending =
      uncertain.current.find(
        (attempt) => attempt.writeId === x.confirmedWrite,
      ) ?? uncertain.current.at(-1);
    let confirmed = false;
    if (
      pending &&
      (x.id !== now.current?.id ||
        x.me.id !== now.current?.me.id ||
        x.revision !== now.current?.revision)
    ) {
      uncertain.current = [];
      if (
        (pending.modal === activeModal.current || !pending.modal.kind) &&
        x.id === now.current?.id &&
        x.me.id === now.current.me.id
      ) {
        confirmed = pending.matches(x);
        if (pending.replay) {
          if (confirmed)
            notify(
              pending.replay === "undo"
                ? "已核对，已撤销上次修改"
                : "已核对，已重做上次修改",
            );
        } else if (pending.recovery) {
          const unchanged = pending.recovery.reconcile(confirmed);
          if (pending.modal.kind)
            setSaveError(
              confirmed ? "" : "工作组已更新，请核对最新计划和本地草稿。",
            );
          if (confirmed && unchanged) {
            if (pending.modal.kind) setModal({ kind: "" });
            notify("已核对，上次修改已保存");
          } else if (confirmed) notify("上次修改已保存，请核对后续编辑");
        }
      }
    }
    if (
      now.current?.me.id !== x.me.id ||
      now.current?.id !== x.id ||
      now.current?.work?.person !== x.work?.person
    ) {
      clearBurst();
      setUpdates([]);
      notify("");
    }
    if (
      now.current?.revision !== x.revision ||
      now.current.id !== x.id ||
      now.current.me.id !== x.me.id
    )
      prev(confirmed && pending ? pending.stepAfterSave(x) : null);
    if (now.current && now.current.me.id !== x.me.id) {
      setModal({ kind: "" });
    }
    now.current = x;
    setS(x);
    off(false);
    return confirmed;
  }
  function setAnchor(d: string, count = 0) {
    anchorAt(d);
    resizeSpan(count);
  }
  function project(id: string, restore = true) {
    setModal({ kind: "" });
    // Saving settings for the open project must keep the live viewport.
    if (restore && id === p.id) return;
    const saved = restore ? schedules.get(id) : undefined;
    setPid(id);
    setQuery(saved?.query ?? "");
    setFilter(saved?.filter ?? {});
    highlight("");
    setConflictDay("");
    setAnchor(saved?.anchor ?? "", saved?.days);
    setScale(saved?.scale ?? "日");
  }
  async function leaveCalendar() {
    return (
      !calendarDirty || confirmDiscard("离开后，尚未应用的工作日历修改将丢失。")
    );
  }
  function showView(v: View) {
    if (view !== v) {
      window.scrollTo(0, 0);
      clearFocus();
    }
    setScreen(v);
    fuller(false);
    setModal({ kind: "" });
  }
  async function setView(v: View) {
    if (
      busy.current ||
      (view !== v && calendarDirty && !(await leaveCalendar()))
    )
      return;
    showView(v);
  }
  async function selectGroup(id: string, join = false, route?: Route) {
    if (busy.current || activeModal.current !== modal) return false;
    if (!route && id === now.current?.id) {
      open();
      return false;
    }
    if (calendarDirty && !(await leaveCalendar())) return false;
    const ticket = advanceEpoch();
    const x = await api(join ? "join" : "read", { group: id });
    if (ticket !== epoch.current || activeModal.current !== modal) return false;
    const selected = resolveProject(x.data.projects, route?.project ?? "");
    receive(x);
    prev(null);
    setChoose(false);
    project(selected, false);
    const home =
      x.work?.person &&
      !x.me.manager &&
      (x.mobile === "member" || window.matchMedia("(max-width: 680px)").matches)
        ? "我的任务"
        : "时间轴";
    const explicit =
      route &&
      (route.project || new URLSearchParams(location.search).has("view"));
    showView(explicit ? route.view : home);
    localStorage.setItem("sx-group", id);
    return true;
  }
  async function init() {
    setFail("");
    try {
      const route = readRoute(window.location.search);
      const { groups }: { groups: Array<{ id: string; joined: boolean }> } =
        await api("list");
      const joined = groups.filter((g) => g.joined);
      const id =
        route.group ||
        joined.find((g) => g.id === localStorage.getItem("sx-group"))?.id ||
        joined[0]?.id;
      if (route.group && !joined.some((g) => g.id === route.group))
        throw new Error(
          "工作组不存在或当前账号尚未加入。请在工作组列表中确认访问权限。",
        );
      if (id) await selectGroup(id, false, route);
      else setChoose(true);
    } catch (e) {
      setFail(e instanceof Error ? e.message : "无法打开项目");
    }
  }
  const position = useRef<number | null>(null);
  const navigating = useRef(false);
  const group = s?.id;
  useEffect(() => {
    if (!group) return;
    const path = routePath({
      group,
      project: p.id,
      view,
    });
    if (position.current === null) {
      position.current = Number.isSafeInteger(history.state?.sxIndex)
        ? history.state.sxIndex
        : 0;
      history.replaceState(
        { ...history.state, sxIndex: position.current },
        "",
        path,
      );
    } else if (
      !navigating.current &&
      location.pathname + location.search !== path
    ) {
      position.current++;
      history.pushState(
        { ...history.state, sxIndex: position.current },
        "",
        path,
      );
    }
    document.title = [p.id ? p.name : "", view, "时序"]
      .filter(Boolean)
      .join(" · ");
  }, [group, p.id, p.name, view]);
  const onHistory = React.useEffectEvent(async () => {
    if (!s) {
      location.reload();
      return;
    }
    const currentPath = routePath({ group: s.id, project: p.id, view });
    // Returning to the original entry after cancelling a traversal also
    // fires popstate. Leave focus, scroll and the draft untouched.
    if (
      navigating.current ||
      (history.state?.sxIndex === position.current &&
        location.pathname + location.search === currentPath)
    )
      return;
    navigating.current = true;
    const stay =
      busy.current ||
      session.locked.current ||
      (document.querySelector("[data-draft]") &&
        !(await confirmDiscard(
          document.querySelector("[data-draft][data-save-pending]")
            ? "上次保存尚未确认。离开会放弃本地草稿，但不会撤回已发出的保存请求。"
            : "离开当前页面后，未保存的修改将丢失。",
        )));
    navigating.current = false;
    const target = history.state?.sxIndex;
    if (stay) {
      if (
        position.current !== null &&
        Number.isSafeInteger(target) &&
        target !== position.current
      )
        history.go(position.current - target);
      else
        history.replaceState(
          { ...history.state, sxIndex: position.current },
          "",
          currentPath,
        );
      return;
    }
    if (Number.isSafeInteger(target)) position.current = target;
    // A multi-entry traversal can land on the same calendar without
    // unmounting it. Discard the draft and its local undo stack together.
    if (calendarDirty) discardCalendar.current?.();
    try {
      const route = readRoute(location.search);
      if (route.group === s.id) {
        const id = resolveProject(s.data.projects, route.project);
        if (id !== p.id) project(id);
        showView(route.view);
        const saved = conflictReturn.current;
        conflictReturn.current = null;
        if (
          saved &&
          saved.index === target &&
          saved.path === location.pathname + location.search
        )
          setModal(saved.modal);
        return;
      }
    } catch {
      // An invalid destination needs the same full reload as a new group.
    }
    // Only bypass beforeunload when leaving this document after confirmation.
    document
      .querySelectorAll("[data-draft]")
      .forEach((element) => element.removeAttribute("data-draft"));
    location.reload();
  });
  useEffect(() => {
    const restore = () => onHistory();
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (document.querySelector("[data-draft]")) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("popstate", restore);
    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, []);
  useEffect(guardButtonRepeats, []);
  const boot = React.useEffectEvent(() => {
    swap(localStorage.getItem("sx-unit") === "months");
    void init();
  });
  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) boot();
    });
    const fn = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !e.isComposing &&
        !document.querySelector("dialog[open]")
      )
        fuller(false);
    };
    window.addEventListener("keydown", fn);
    return () => {
      mounted = false;
      window.removeEventListener("keydown", fn);
    };
  }, []);
  async function refresh() {
    const x = now.current;
    if (!x || session.locked.current) return;
    if (busy.current || refreshing.current) {
      pendingRefresh.current = true;
      return;
    }
    const request = new AbortController();
    refreshing.current = request;
    pendingRefresh.current = false;
    const ticket = epoch.current;
    try {
      const newer = await pollPlan(
        {
          group: x.id,
          revision: x.revision,
          viewer: x.me.id,
          admin: x.admin,
          setup: x.setup,
        },
        request,
      );
      if (
        session.locked.current ||
        refreshing.current !== request ||
        ticket !== epoch.current ||
        busy.current ||
        x !== now.current
      )
        return;
      off(false);
      if (!("same" in newer)) {
        // A recovered local save already has a more specific notice.
        if (receive(newer)) return;
        if (newer.revision !== x.revision && newer.me.id === x.me.id) {
          if (newer.work?.person !== x.work?.person)
            notify(
              newer.work?.person
                ? "已关联人员，可在「我的任务」查看安排"
                : "人员关联已解除",
            );
          else if (newer.work?.person) queueUpdates(x);
          else if (newer.history[0]?.at !== x.history[0]?.at)
            notify("已同步 · " + (newer.history[0]?.action || "最新修改"));
        }
      }
    } catch (e) {
      if (refreshing.current !== request) return;
      if (
        ticket === epoch.current &&
        x === now.current &&
        e instanceof Error &&
        "status" in e &&
        [401, 403].includes(Number(e.status))
      ) {
        if (Number(e.status) === 401 && (x.mobile || x.localAccounts))
          session.expire();
        else location.replace("/");
        return;
      }
      if (ticket === epoch.current && x === now.current) off(true);
    } finally {
      if (refreshing.current === request) {
        refreshing.current = null;
        flushRefresh();
      }
    }
  }
  function flushRefresh() {
    if (!pendingRefresh.current || busy.current || refreshing.current) return;
    pendingRefresh.current = false;
    void refresh();
  }
  const checkVersion = React.useEffectEvent(() => void refresh());
  useEffect(() => {
    if (!group) return;
    return subscribePlan(
      group,
      () => checkVersion(),
      setLive,
      document,
      window,
      process.env.NEXT_PUBLIC_PORTABLE === "true" &&
        typeof EventSource !== "undefined"
        ? (url) => new EventSource(url)
        : undefined,
    );
  }, [group, s?.me.id]);
  const step =
    !calendarDirty &&
    !saving &&
    !modal.kind &&
    !choose &&
    previous?.rev === s?.revision
      ? previous
      : null;
  const undoable = step?.direction === "undo";
  const redo = step?.direction === "redo" ? replay : undefined;
  // The calendar owns both shortcuts until its local draft history is empty.
  useUndo(
    view !== "工作日历" && undoable ? replay : undefined,
    view !== "工作日历" ? redo : undefined,
  );
  if (!s) {
    if (choose) return <Groups select={selectGroup} />;
    return (
      <div className="boot">
        <picture>
          <img width="52" alt="" src="/favicon.svg" />
        </picture>
        <h1>时序</h1>
        {fail ? (
          <>
            <p>{fail}</p>
            <button className="btn" onClick={init}>
              <RefreshCw />
              重新连接
            </button>
            {fail !== "请先登录" && (
              <button
                className="plain blue"
                onClick={() => {
                  history.replaceState(history.state, "", "/");
                  void init();
                }}
              >
                返回工作台
              </button>
            )}
            {fail === "请先登录" && (
              <a
                href={
                  "/signin-with-chatgpt?return_to=" +
                  encodeURIComponent(routePath(readRoute(location.search)))
                }
                target="_top"
              >
                登录
              </a>
            )}
          </>
        ) : (
          <small>正在加载工作组…</small>
        )}
      </div>
    );
  }
  const { manager } = s.me,
    edit = manager || s.me.projects.includes(p.id);
  function superseded() {
    return session.locked.current || now.current !== s;
  }
  const verifyStudioVersion: Ctx["verifyStudioVersion"] = async () => {
    if (busy.current || superseded() || activeModal.current !== modal)
      return "unavailable";
    busy.current = true;
    saveFlag(true);
    advanceEpoch();
    try {
      const latest = await readForConfirmation(s);
      if (superseded() || activeModal.current !== modal) return "updated";
      // A newer plan must go through the same receipt matching as a poll.
      // Its changed draft/undo boundary is available on the next render.
      receive(latest);
      return latest.revision === s.revision &&
        latest.me.id === s.me.id &&
        (latest.me.manager || latest.me.projects.includes(p.id))
        ? "same"
        : "updated";
    } catch {
      if (!superseded()) off(true);
      return "unavailable";
    } finally {
      busy.current = false;
      saveFlag(false);
      flushRefresh();
    }
  };
  async function workAction(input: WorkAction) {
    if (busy.current) return false;
    const current = now.current;
    if (
      !current?.work ||
      current !== s ||
      current.revision !== input.revision
    ) {
      setSaveError("工作组已更新，请核对最新内容。");
      return false;
    }
    busy.current = true;
    saveFlag(true);
    advanceEpoch();
    setSaveError("");
    try {
      const { op, ...fields } = input;
      const updated = await api(op, {
        ...fields,
        group: current.id,
        viewer: current.me.id,
      });
      if (superseded()) return false;
      receive(updated);
      prev(null);
      // The ledger stays open and shows its dated receipt in place.
      if (input.op === "logEffort") return true;
      setModal({ kind: "" });
      notify(
        input.op === "verifyEffort"
          ? "已核对项目实际投入"
          : input.op === "transition"
            ? transitions[input.step] + " · " + input.day
            : input.op === "bind"
              ? input.account
                ? "已关联，已有任务自动同步"
                : "已解除账号关联"
              : input.op === "accept"
                ? "已验收 · 实际完成 " + input.actual
                : input.status === "review"
                  ? "已申请完成，等待验收"
                  : "执行反馈已更新",
      );
      return true;
    } catch (e) {
      if (superseded()) return false;
      setSaveError(
        e instanceof Error && "status" in e && Number(e.status) < 500
          ? e.message
          : "暂时无法确认保存结果，请先核对最新记录，避免重复提交。",
      );
      pendingRefresh.current = true;
      return false;
    } finally {
      busy.current = false;
      saveFlag(false);
      flushRefresh();
    }
  }
  const change = async (
    command: PlanChange,
    mutate: (data: Data) => void,
    keep = false,
    operation?: "undo" | "redo" | "publish" | "snapshot" | "restore",
    recovery?: DraftRecovery,
  ) => {
    if (busy.current) return false;
    if (now.current !== s) {
      notify("排期已更新，请重新操作");
      return false;
    }
    busy.current = true;
    saveFlag(true);
    advanceEpoch();
    let cascade: [string, string][] | undefined;
    let sent: { data: Data; action: string; writeId: string } | undefined;
    let reversible = false;
    let checkedDay = typeof command === "string" ? undefined : command.previewDay;
    const checkDay = () => {
      if (checkedDay === undefined || checkedDay === today()) return;
      if (operation === "redo") {
        prev(null);
        throw Error("日期已更新，原排期无法重做，请重新试排。");
      }
      throw Error("日期已更新，请重新计算");
    };
    const stepAfterSave = (latest: State): SavedStep | null => {
      if (
        !reversible ||
        latest.id !== s.id ||
        latest.me.id !== s.me.id ||
        latest.revision !== s.revision + 1
      )
        return null;
      return {
        rev: latest.revision,
        data: s.data,
        direction: operation === "undo" ? "redo" : "undo",
        // Undo restores the saved plan without applying a preview. Carry
        // its calculation day through undo, including a late confirmation.
        previewDay: operation === "undo" ? previous?.previewDay : checkedDay,
        canRepeat:
          (!operation || operation === "redo") &&
          sameRedoProtections(s.data, latest.data),
      };
    };
    try {
      let action = typeof command === "string" ? command : command.action;
      const submittedDay = checkedDay ?? today();
      // While offline even the first verification can fail. A manual
      // retry must check the original revision before replaying a mutation.
      if (uncertain.current.length || recovery?.hasPendingWrite) {
        const latest = await readForConfirmation(s);
        if (superseded()) return false;
        if (latest.me.id !== s.me.id || latest.revision !== s.revision) {
          receive(latest);
          return false;
        }
        // The earlier request can still win the race after this read.
        // Keep its submitted draft until the revision actually changes.
      }
      if (operation === "redo") checkDay();
      const data = structuredClone(s.data);
      setSaveError("");
      mutate(data);
      if (!operation && s.studio) reconcileStudio(s.data, data);
      const checkImpact =
        !operation || operation === "restore" || operation === "redo";
      if (checkImpact) {
        // Existing protections block the edit. Only new protections can
        // warrant a warning about losing the ability to undo it.
        const checkProtection = () => {
          const blocked = protectionError(s.data, data);
          if (blocked) throw Error(blocked);
        };
        checkProtection();
        const { issues, overruns } = dependencyChanges(s.data, data);
        if (issues.length || overruns.length) {
          const selection = await new Promise<Map<string, string> | null>(
            (resolve) =>
              showReview({
                action,
                data,
                issues,
                overruns,
                day: submittedDay,
                decide: resolve,
              }),
          );
          showReview(null);
          if (!selection) {
            setSaveError("已取消本次调整，原计划保持不变。");
            return false;
          }
          if (selection.size) {
            checkedDay = submittedDay;
            cascade = Array.from(selection);
            action = applyReviewedCascade(data, selection, action);
            if (s.studio) reconcileStudio(s.data, data);
            checkProtection();
          }
        }
      }
      if (!s.resources && (hasResources(data) || hasResources(s.data)))
        throw Error("请升级服务并刷新页面后再保存新版排期与公共投入");
      if (!s.featureTree && (hasTreeData(data) || hasTreeData(s.data)))
        throw Error("当前服务版本无法保存多层特性，请升级服务后刷新");
      // A new protection can make it impossible to restore the original plan.
      const irreversible = checkImpact && protectionError(data, s.data);
      if (
        irreversible &&
        !window.confirm(
          "本次保存会锁定排期或冻结投入，无法直接撤销。\n" +
            irreversible +
            "。\n如需保留撤销排期的选项，请取消本次操作，先保存排期，再单独设置保护。确认同时保存吗？",
        )
      )
        return false;
      const restoreDeleted =
        operation === "undo" &&
        data.projects.some((p) => !s.data.projects.some((q) => q.id === p.id));
      // Date and calendar changes can redistribute reservations even when
      // their definitions stay unchanged. Keep drag-to-save uninterrupted.
      let publicDelta = 0,
        redistributed = false;
      for (const q of data.projects) {
        if (!q.overheads?.length) continue;
        const old = s.data.projects.find((x) => x.id === q.id);
        if (
          !old ||
          (old.from === q.from &&
            old.to === q.to &&
            JSON.stringify(old.phases) === JSON.stringify(q.phases) &&
            JSON.stringify(s.data.calendar) === JSON.stringify(data.calendar))
        )
          continue;
        for (const o of q.overheads) {
          const original = m.items.get(o.id);
          if (!original?.overhead) continue;
          const next = overheadItem(o, q, data.calendar);
          if (JSON.stringify(next.slots) !== JSON.stringify(original.slots)) {
            redistributed = true;
            publicDelta = fmt(
              publicDelta + next.task.days - original.task.days,
            );
          }
        }
      }
      const writer = { viewer: s.me.id, writeId: uid() };
      const record = {
        ...writer,
        group: s.id,
        revision: s.revision,
        reason: action,
      };
      // Both immediate and delayed confirmations must respect the same
      // protection and permanent first-baseline rules.
      const lockedBaseline = data.projects.some((p) => {
        const before = s.data.projects.find((q) => q.id === p.id)?.review;
        return (
          (p.review?.original && !before?.original) ||
          (p.review?.baseline && !before?.baseline)
        );
      });
      reversible =
        operation !== "snapshot" &&
        !irreversible &&
        !lockedBaseline &&
        (operation !== "undo" || !!previous?.canRepeat);
      sent = {
        data,
        writeId: writer.writeId,
        action: restoreDeleted
          ? "撤销项目删除并恢复原授权"
          : operation === "restore"
            ? "恢复组数据"
            : action,
      };
      // Check the same plans here and on arrival. Opening the review alone
      // doesn't turn a manual edit into a date-dependent calculation.
      checkDay();
      const request =
        operation === "publish"
          ? api("publish", { ...record, data })
          : operation === "snapshot"
            ? api("snapshot", record)
            : api("save", {
                ...writer,
                studioDay: checkedDay,
                ...(operation === "restore" ? { restorePlan: true } : {}),
                ...(restoreDeleted ? { restoreDeleted: true } : {}),
                group: s.id,
                data,
                revision: s.revision,
                action,
              });
      const x = await confirmPlanWrite(
        request,
        s,
        data,
        sent.action,
        sent.writeId,
      );
      if (superseded()) return false;
      for (const attempt of uncertain.current) attempt.recovery?.retry?.();
      uncertain.current = [];
      receive(x);
      prev(stepAfterSave(x));
      if (!keep) {
        document
          .querySelector("dialog [data-draft]")
          ?.removeAttribute("data-draft");
        setModal({ kind: "" });
      }
      notify(
        action +
          " · 已保存" +
          (publicDelta
            ? " · 公共投入 " +
              (publicDelta > 0 ? "+" : "") +
              publicDelta +
              " 人日"
            : redistributed
              ? " · 公共投入已重新分摊"
              : "") +
          (irreversible ? " · 受排期保护，无法直接撤销" : ""),
      );
      return true;
    } catch (e) {
      if (superseded()) return false;
      if (e instanceof UnconfirmedSave) {
        const submitted = sent;
        const replay =
          reversible && (operation === "undo" || operation === "redo")
            ? operation
            : undefined;
        // A newer snapshot was already compared by confirmPlanWrite.
        // An unchanged revision can still precede a late commit.
        if (
          (replay || (recovery && !operation)) &&
          submitted &&
          !keep &&
          (!e.latest ||
            (e.latest.revision === s.revision && e.latest.me.id === s.me.id))
        ) {
          recovery?.pending?.(submitted.writeId, cascade);
          uncertain.current.push({
            modal,
            writeId: submitted.writeId,
            matches: pendingSaveMatcher(
              s,
              submitted.data,
              submitted.action,
              submitted.writeId,
            ),
            recovery,
            replay,
            stepAfterSave,
          });
        }
        if (e.latest) receive(e.latest);
        else {
          off(true);
          pendingRefresh.current = true;
        }
        if (modal.kind && (!e.latest || e.latest.me.id === s.me.id))
          setSaveError(e.message);
        notify(e.message);
        return false;
      }
      const reason = e instanceof Error ? e.message : "保存失败";
      if (modal.kind)
        setSaveError(
          (["task", "feature"].includes(modal.kind)
            ? "保存失败，已保留当前草稿。"
            : "") + reason,
        );
      notify(reason);
      if (
        e instanceof Error &&
        "status" in e &&
        (e.status === 409 || e.status === 403)
      ) {
        prev(null);
        // Keep mounted editor state while fetching the version it must reconcile.
        try {
          const latest = await readForConfirmation(s);
          if (!superseded()) receive(latest);
        } catch {
          if (superseded()) return false;
          off(true);
          pendingRefresh.current = true;
          notify("无法同步最新版本，未提交的内容仍在当前页面。");
        }
      }
      return false;
    } finally {
      busy.current = false;
      saveFlag(false);
      flushRefresh();
    }
  };
  async function jump(id: string, date?: string, origin?: ConflictOrigin) {
    if (busy.current || (calendarDirty && !(await leaveCalendar()))) return;
    const i = m.items.get(id);
    if (!i) return;
    if (
      origin &&
      position.current !== null &&
      (view !== "时间轴" || p.id !== i.project.id)
    ) {
      conflictReturn.current = {
        index: position.current,
        path: location.pathname + location.search,
        modal: { ...modal, origin },
      };
    }
    project(i.project.id, false);
    showView("时间轴");
    if (origin) setConflictDay(origin.day);
    highlight(id);
    const d = date || i.start || i.project.from;
    setAnchor(add(d, -((week(d) + 6) % 7)));
  }
  function replay() {
    if (!step) return;
    const action = step.direction === "undo" ? "撤销上次修改" : "重做上次修改";
    void change(
      step.direction === "redo" && step.previewDay
        ? { action, previewDay: step.previewDay }
        : action,
      (d) => Object.assign(d, structuredClone(step.data)),
      false,
      step.direction,
    );
  }
  const ctx: Ctx = {
    day,
    saving,
    saveError,
    clearSaveError: () => setSaveError(""),
    s,
    p,
    m,
    edit,
    manager,
    view,
    months,
    modal,
    open,
    change,
    parkStudio,
    resumeStudio,
    verifyStudioVersion,
    workAction,
    notify,
    jump,
    locateTask: (id) => {
      setConflictDay("");
      highlight(id);
    },
    setView,
    project,
    selectGroup,
    refresh,
    units: () => {
      localStorage.setItem("sx-unit", months ? "days" : "months");
      swap(!months);
    },
    unit: months ? "人月" : "人日",
    amount: (n) => amount(n, months),
    filter,
    setFilter,
    query,
    setQuery,
    anchor,
    spanDays,
    showRest,
    setShowRest,
    setAnchor,
    scale,
    setScale,
    focus,
    conflictDay,
    clearFocus,
    full,
    toggleFull: () => fuller(!full),
    undo: replay,
    undoable,
    redo,
  };
  return (
    <Context.Provider value={ctx}>
      {session.ui}
      <div className={"app" + (full ? " full" : "")}>
        <Top offline={offline} saving={saving} live={live} />
        <main
          className={
            p.id && (view === "时间轴" || view === "特性树")
              ? "schedulePage"
              : undefined
          }
        >
          {view === "我的任务" ? (
            s.work ? (
              <>
                {updates.length > 0 && (
                  <div className="executionUpdates">
                    <details>
                      <summary>本次访问的任务变化 · {updates.length}</summary>
                      <ul>
                        {updates.map((entry, i) => (
                          <li key={i}>{entry}</li>
                        ))}
                      </ul>
                    </details>
                    <button
                      className="plain blue"
                      onClick={() => setUpdates([])}
                    >
                      清除
                    </button>
                  </div>
                )}
                <MyTasks key={JSON.stringify([s.id, s.me.id, s.work.person])} />
              </>
            ) : (
              <div className="empty panel">
                请使用个人账号登录新版服务，查看「我的任务」。
              </div>
            )
          ) : view === "人力管理" ? (
            <People />
          ) : view === "工作日历" ? (
            <Calendar
              key={JSON.stringify([s.id, s.me.id])}
              onDirty={setCalendarDirty}
              discardRef={discardCalendar}
            />
          ) : (
            <>
              <ProjectHead />
              {!p.id ? (
                <div className="empty panel">
                  <Layers3 size={36} />
                  <h2>当前工作组暂无项目</h2>
                  <p>
                    {manager
                      ? "创建项目后即可添加特性。"
                      : "请联系组管理者创建项目。"}
                  </p>
                </div>
              ) : view === "项目复盘" ? (
                <ProjectReview key={JSON.stringify([s.id, s.me.id, p.id])} />
              ) : view === "项目人力" ? (
                <ProjectPeople key={p.id} />
              ) : (
                <Schedule
                  key={JSON.stringify([s.id, s.me.id, p.id])}
                  memory={schedules}
                />
              )}
            </>
          )}
        </main>
      </div>
      {review && <ImpactDialog review={review} />}
      {modal.kind && <Modals key={[modal.kind, modal.id, modal.sub].join()} />}
      <Toast ref={toast} />
    </Context.Provider>
  );
}
