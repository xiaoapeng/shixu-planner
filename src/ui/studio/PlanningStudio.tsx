import React, { useState, useRef, useMemo, useLayoutEffect } from "react";
import {
  PanelLeft,
  Undo2,
  Redo2,
  X,
  ChevronLeft,
  ChevronRight,
  Link2,
  GitBranch,
  ArrowUp,
  ArrowDown,
  Layers3,
  AlertTriangle,
} from "lucide-react";
import {
  forgetDraft,
  fitsStorage,
  readDraft,
  remember,
  studioKey,
  restoredSubmission,
  type SavedDraft,
  type StudioSubmission,
} from "./storage";
import { usePlan } from "../common";
import { useDraftUndo } from "../useDraftUndo";
import { today } from "../../runtime";
import {
  validDate,
  add,
  md,
  fmt,
  work,
  schedule,
  type Project,
} from "../../domain/plan";
import { normalizeStudio, studioRanges } from "../../domain/studioOrder";
import {
  StudioBoard,
  focusStudioControl,
  type BoardActions,
} from "./StudioBoard";
import { FixedForm } from "./FixedForm";
import { AssignPanel } from "./AssignPanel";
import {
  assignmentMonth,
  assignmentHistory,
  assignmentRequests,
  previewBatchStart,
  placementAt,
  placementMonth,
  placementReplay,
  priorPlacement,
  assignmentWindows,
  restoreBatchStarts,
  type AssignmentHints,
} from "./assignment";
import {
  code,
  createStudioBoard,
  captureIntent,
  recordResult,
  rebaseActions,
  projectSignature,
  riskDate,
  monthDays,
  monthEnd,
  suggestDay,
  run,
  replay,
  replayWithSteps,
  type Base,
  type Command,
  type Draft,
} from "./draft";
import {
  Changes,
  SavedCascade,
  FeatureSelection,
  Relations,
  RiskList,
} from "./StudioDetails";
import "./PlanningStudio.css";
import "./StudioBoard.css";
import { useStudioAxis, StudioZoom } from "./StudioAxis";

type AssignEntry = { id: string; control: "owner" | "pick" };
type Panel =
  | { kind: "pick"; ids: string[]; entry?: AssignEntry }
  | {
      kind:
        | "features"
        | "manage"
        | "fixed"
        | "changes"
        | "restart"
        | "receipt"
        | "rebase"
        | "risks";
    }
  | { kind: "edges"; pairs?: ReadonlySet<string> }
  | {
      kind: "rebaseOrder";
      revision: number;
      day: string;
      changes: NonNullable<Draft["linkReview"]>;
    }
  | { kind: "order"; command: Command; next: Project };
function errorText(e: unknown) {
  return e instanceof Error ? e.message : "操作失败，请核对排期";
}
export function PlanningStudio({ projectId }: { projectId: string }) {
  const plan = usePlan(),
    { s, open } = plan;
  const project = s.data.projects.find((p) => p.id === projectId);
  if (!project || plan.p.id !== projectId)
    return <MissingProject close={() => open()} />;
  return (
    <Workspace
      key={JSON.stringify([s.me.id, s.id, project.id])}
      project={project}
    />
  );
}
function MissingProject({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <div className="body">
        项目已更改，请返回时间轴。
        <button className="btn" onClick={close}>
          关闭
        </button>
      </div>
    </dialog>
  );
}
// Placement hints belong to this editing session only. They are neither
// plan dates nor part of the commands submitted or replayed on a new version.
type SessionDraft = SavedDraft & AssignmentHints;

function Workspace({ project }: { project: Project }) {
  const {
    s,
    m,
    day,
    edit,
    saving,
    saveError,
    change,
    open,
    clearSaveError,
    parkStudio,
    resumeStudio,
    verifyStudioVersion,
  } = usePlan();
  const dialog = useRef<HTMLDialogElement>(null),
    cancel = useRef<null | (() => void)>(null);
  const key = studioKey(s.me.id, s.id, project.id);
  useLayoutEffect(() => {
    const host = dialog.current!;
    const discard = () => forgetDraft(key);
    host.addEventListener("discarddraft", discard);
    return () => host.removeEventListener("discarddraft", discard);
  }, [key]);
  const current: Base = {
    data: s.data,
    pid: project.id,
    day,
    revision: s.revision,
  };
  const [base, setBase] = useState(current);
  const [draft, setDraft] = useState<SessionDraft>(() =>
    edit ? readDraft(key, base) : replay(base, []),
  );
  const [cached, setCached] = useState(() =>
    fitsStorage(draft.actions, draft.attempts),
  );
  const [message, say] = useState(() =>
    draft.actions.length ? "已恢复本标签页的试排草稿" : "",
  );
  const [error, fail] = useState("");
  const [opened, show] = useState<Panel | null>(null);
  const [chosen, selectMany] = useState<string[]>([]),
    anchor = useRef("");
  const [selected, select] = useState("");
  const [linking, setLinking] = useState(false),
    [source, setSource] = useState("");
  const [moving, setMove] = useState<Command | null>(null);
  const [startDate, date] = useState<{
    value: string;
    month: string;
    manual?: boolean;
  }>();
  const [foldedGroups, collapse] = useState<string[][]>([]);
  const [destination, seek] = useState<{ day: string; row?: string }>();
  function reveal(d: string, row?: string) {
    if (d) {
      if (!work(d, base.data.calendar)) showRest(true);
      axis.reveal(d);
    }
    seek({ day: d, row });
  }
  const [navigation, navigate] = useState(() => ({
    month: (day >= project.from && day <= project.to
      ? day
      : project.from
    ).slice(0, 7),
  }));
  function goToDate(d: string, row?: string) {
    if (d) navigate({ month: d.slice(0, 7) });
    reveal(d, row);
  }
  const [rest, showRest] = useState(false),
    [focused, only] = useState(false);
  const stale = s.revision !== base.revision || day !== base.day;
  const enabled = edit && !saving && !stale;
  const reviewing =
    opened?.kind === "rebaseOrder" ||
    opened?.kind === "receipt" ||
    opened?.kind === "rebase" ||
    opened?.kind === "restart" ||
    opened?.kind === "risks" ||
    opened?.kind === "edges";
  const panel = (stale || !edit) && !reviewing ? null : opened;
  const overlay = panel && panel.kind !== "pick" ? panel.kind : null;
  useLayoutEffect(() => {
    if (!overlay) return;
    const previous = document.activeElement;
    const root = dialog.current!;
    const main = root.querySelector<HTMLElement>(".studioMain")!;
    main.inert = true;
    const target =
      root.querySelector<HTMLElement>("[data-initial-focus]:enabled") ??
      root.querySelector<HTMLElement>(
        ".studioPanelBody :is(input,select):enabled, .studioPanelBody button:enabled",
      );
    (target ?? root.querySelector<HTMLElement>(".panelTitle button"))?.focus({
      preventScroll: true,
    });
    return () => {
      main.inert = false;
      if (previous instanceof HTMLElement && previous.isConnected)
        focusStudioControl(previous);
    };
  }, [overlay]);
  const generation = useRef(0);
  const [receipt, setReceipt] = useState<StudioSubmission>();
  const confirmedPrefix = receipt?.actions ?? [];
  // A verified receipt belongs to base + 1. A later revision can undo it.
  const receiptVersion = base.revision + 1;
  const newerVersion =
    confirmedPrefix.length && s.revision > receiptVersion
      ? `上次提交已写入 V${receiptVersion}，当前为 V${s.revision}。`
      : "";
  const receiptKey = JSON.stringify([key, base.revision, base.day]);
  const attempts = useRef(draft.attempts ?? []);
  const [unconfirmed, setUnconfirmed] = useState(!!draft.attempts?.length);
  const [verificationFailed, setVerificationFailed] = useState(false);
  const restored = useRef(
    draft.attempts?.length ? { before: s, attempts: draft.attempts } : null,
  );
  useLayoutEffect(() => {
    const saved = restored.current;
    if (!saved) return;
    // A tab can have both requests from before a reload and newer ones
    // still tracked by App. Only hand off the IDs actually reconnected.
    const resumed = resumeStudio(receiptKey, setReceipt);
    if (resumed.size)
      saved.attempts = saved.attempts.filter((a) => !resumed.has(a.writeId));
    if (!saved.attempts.length) {
      restored.current = null;
      return;
    }
    if (s.revision === base.revision) return;
    restored.current = null;
    const match = restoredSubmission(base, saved.before, s, saved.attempts);
    if (match) {
      clearSaveError();
      setReceipt(match);
      setUnconfirmed(false);
    }
  }, [s, base, resumeStudio, receiptKey, clearSaveError]);
  const original = base.data.projects.find((p) => p.id === base.pid)!;
  const initial = useMemo(
    () => projectSignature(original, normalizeStudio(base.data, original)),
    [base.data, original],
  );
  const changed = useMemo(
    () =>
      draft.actions.length > 0 && projectSignature(draft.project) !== initial,
    [draft, initial],
  );
  // A first-time layout can still be kept as a tab-local draft for undo.
  const dirty = changed || (!original.studio && draft.actions.length > 0);
  const awaiting = unconfirmed && !confirmedPrefix.length;
  const protectExit = dirty || awaiting || confirmedPrefix.length > 0;
  const pageOnly = edit && (dirty || awaiting) && !cached;
  const board = useMemo(
    () => createStudioBoard(base.data, original, base.day),
    [base.data, original, base.day],
  );
  const ctx = useMemo(() => board(draft.project), [board, draft.project]);
  const { layout, ranks, task, batches, fixed } = ctx;
  // A batch can split, merge or disappear on undo and rebase. Its first
  // task alone cannot identify the group whose details were hidden.
  const collapsed = useMemo(
    () =>
      foldedGroups
        .filter((ids) => {
          const group = batches.get(ids[0]);
          return (
            group?.length === ids.length &&
            ids.every((id, i) => id === group[i])
          );
        })
        .map((ids) => ids[0]),
    [foldedGroups, batches],
  );
  function toggleBatch(id: string) {
    const group = batches.get(id);
    if (!group || group.length < 2) return;
    const others = foldedGroups.filter(
      (ids) => ids[0] !== id && collapsed.includes(ids[0]),
    );
    collapse(collapsed.includes(id) ? others : [...others, group]);
  }
  const focus = ranks.has(selected) ? selected : layout.order[0] || "",
    item = focus ? ctx.model.items.get(focus) : undefined;
  const batch = batches.get(focus),
    ids = useMemo(() => batch ?? (focus ? [focus] : []), [batch, focus]);
  const number = ctx.numbers.get(focus);
  const busy = !!moving;
  const connecting = linking || !!source;
  // A wide view can already contain the new placement. Follow its actual
  // schedule, even after a calendar rebase, independently of camera motion.
  const followed =
    draft.placement?.navigation === navigation ? draft.placement : undefined;
  const placement = followed && ctx.model.items.get(followed.id);
  const month = placementMonth(followed?.month ?? navigation.month, placement);
  const days = useMemo(
    () => monthDays(month, ctx.data, rest),
    [month, rest, ctx.data],
  );
  const baseStart = ctx.batchSummary(ids).start;
  function proposedStart(group: string[]) {
    const manual = draft.starts?.get(group[0]);
    if (manual !== undefined) return manual;
    const anchor = assignmentMonth(ctx, group[0], draft.startMonths);
    // The first working day can change when incorporating a new calendar.
    const first =
      anchor && anchor !== month
        ? monthDays(anchor, ctx.data, rest)[0]
        : days[0];
    return suggestDay(ctx, group, first);
  }
  const start = startDate?.value ?? (baseStart || proposedStart(ids));
  // Browsing a different month keeps the input and the calendar window
  // that supplied its suggestion together, even before first assignment.
  const currentStart = startDate ?? { value: start, month };
  const canMove =
    !!item?.task.owner &&
    !fixed.has(focus) &&
    !ids.some((id) => ctx.blocked.get(id));
  // The day ruler can still be focused after drilling into a date range.
  // Give it the same editing permissions as the visible start field.
  const startEditable =
    enabled && canMove && !ctx.freezeNotice && !connecting && !chosen.length;
  const placementEnabled = startEditable && validDate(start);
  const ghost =
    placementEnabled &&
    !baseStart &&
    (!panel || panel.kind === "risks") &&
    !moving;
  const auto = useMemo<Command | null>(
    () => (ghost ? { kind: "move", ids, start } : null),
    [ghost, ids, start],
  );
  const preview = moving ?? auto;
  const simulated = useMemo(() => {
    if (!preview) return { view: ctx };
    try {
      const data = run(ctx.data, project.id, base.day, preview);
      const next = data.projects.find((p) => p.id === project.id)!;
      return { view: board(next) };
    } catch (e) {
      return { view: ctx, error: errorText(e) };
    }
  }, [ctx, preview, project.id, base.day, board]);
  const { view } = simulated;
  const [boardReady, setBoardReady] = useState(false);
  const axis = useStudioAxis(
    moving ? ctx : view,
    month,
    rest,
    focus,
    boardReady && !!focus,
    cancel,
  );
  const displayMonth = axis.month;
  function nudgeStart(group: string[]) {
    const visible = view.batchSummary(group).start;
    if (visible) return visible;
    // Tab can reach an unselected handle with no ghost. Preview only that
    // batch on demand, using the draft without the other row's ghost.
    const requested = group.includes(focus) ? start : proposedStart(group);
    if (!requested) return "";
    try {
      return previewBatchStart(ctx, group, requested);
    } catch (e) {
      fail(errorText(e));
      return "";
    }
  }
  // Looking at another member of the same batch must keep the preview,
  // including an implicit suggestion or an explicitly cleared date.
  function focusRow(id: string) {
    date(ids.includes(id) ? currentStart : undefined);
    select(id);
  }
  function sameBatch(list: string[]) {
    return ids.length === list.length && list.every((id, i) => id === ids[i]);
  }
  // An explicitly chosen (or cleared) start follows its undated row when
  // the selection grows. A suggested date must be recalculated for a new batch.
  function keepRequest(list: string[]) {
    const manual = startDate?.manual || (!batch && draft.starts?.has(focus));
    return manual && canMove && !baseStart && list.includes(focus);
  }
  function clear() {
    show(null);
    selectMany([]);
    anchor.current = "";
    setSource("");
    setMove(null);
    say("");
    fail("");
    clearSaveError();
  }
  function closePanel() {
    if (
      panel?.kind === "pick" &&
      (document.activeElement === document.body ||
        document.activeElement?.closest(".studioPanel"))
    ) {
      const row = dialog.current?.querySelector(
        `[data-studio-task="${CSS.escape(panel.entry?.id ?? focus)}"]`,
      );
      const trigger = row?.querySelector<HTMLElement>(
        panel.entry?.control === "owner"
          ? ".studioOwner:enabled"
          : ".studioPick:enabled",
      );
      const target =
        trigger ??
        row?.querySelector<HTMLElement>(".studioName") ??
        dialog.current;
      if (target) focusStudioControl(target);
    }
    if (panel?.kind === "risks") show(null);
    else clear();
  }
  function restore(next: SessionDraft) {
    // Undo can run between pointer down and the first drag movement.
    cancel.current?.();
    generation.current++;
    clear();
    date(undefined);
    setDraft(next);
    setCached(
      remember(key, base, next.actions, attempts.current, next.stepOffset),
    );
  }
  function firstUnmatched(snapshot: Draft) {
    return confirmedPrefix.findIndex(
      (cmd, i) =>
        snapshot.actions[i] !== cmd &&
        JSON.stringify(snapshot.actions[i]) !== JSON.stringify(cmd),
    );
  }
  const divergedAt = firstUnmatched(draft);
  const history = useDraftUndo<SessionDraft>(
    {
      project: draft.project,
      starts: draft.starts,
      startMonths: draft.startMonths,
      placement: draft.placement,
      actions: draft.actions,
      stepOffset: draft.stepOffset,
    },
    (snapshot) =>
      restore({
        ...snapshot,
        // History reconstructed by replay has no local selection metadata.
        startMonths:
          snapshot.startMonths ??
          assignmentWindows(draft.startMonths, snapshot.project),
        starts: restoreBatchStarts(
          ctx,
          draft.starts,
          snapshot.project,
          snapshot.starts,
        ),
      }),
    {
      initialPast: draft.past,
      scope: base.revision + "-" + base.day,
      enabled: edit && !saving && !busy && !panel,
      // Local undo may edit the tail but never cross a confirmed write or
      // silently resolve a branch that still needs the receipt review.
      canRestore: (snapshot) => firstUnmatched(snapshot) === divergedAt,
      root: dialog,
    },
  );
  async function reset(keep: boolean) {
    if (!edit || saving) return;
    // Midnight invalidates placement dates, but says nothing about whether
    // the previous day's write reached the server, even after a tab reload.
    if (awaiting && current.revision === base.revision && day !== base.day) {
      const result = await verifyStudioVersion();
      if (result !== "same" || today() !== day) {
        show(null);
        setVerificationFailed(result === "unavailable");
        return;
      }
    }
    try {
      const prefix = confirmedPrefix;
      // The receipt only confirms the original request. Undo while offline
      // cannot undo that server write. Never replay a shared prefix twice.
      if (
        keep &&
        divergedAt >= 0 &&
        panel?.kind !== "receipt" &&
        panel?.kind !== "rebaseOrder"
      ) {
        show({ kind: "receipt" });
        return;
      }
      const shared = divergedAt < 0 ? prefix.length : divergedAt;
      const remaining = !keep
        ? []
        : prefix.length
          ? rebaseActions(base, draft, shared)
          : changed
            ? rebaseActions(base, { ...draft, past: history.past })
            : [];
      const past: Draft[] = [];
      const placements = placementReplay(
        keep ? followed : undefined,
        current.data.calendar,
        {
          project,
          items: m.items,
          confirmed: prefix.slice(0, shared),
          offset: draft.stepOffset,
        },
      );
      const { draft: next, steps } = replayWithSteps(
        current,
        remaining,
        false,
        past,
        placements.observe,
      );
      if (
        next.linkReview &&
        (panel?.kind !== "rebaseOrder" ||
          panel.revision !== current.revision ||
          panel.day !== current.day)
      ) {
        show({
          kind: "rebaseOrder",
          revision: current.revision,
          day: current.day,
          changes: next.linkReview,
        });
        return;
      }
      attempts.current = [];
      restored.current = null;
      setReceipt(undefined);
      setUnconfirmed(false);
      generation.current++;
      clear();
      setLinking(false);
      history.clear();
      setBase(current);
      setDraft({
        ...next,
        past: assignmentHistory(history.past, past, steps, placements.current),
        placement: placements.current,
        starts: keep
          ? restoreBatchStarts(ctx, draft.starts, next.project)
          : undefined,
        startMonths: keep
          ? assignmentWindows(draft.startMonths, next.project)
          : undefined,
      });
      date(undefined);
      select("");
      setCached(remember(key, current, next.actions));
      if (!keep) say("已加载最新计划");
      else if (newerVersion)
        say(
          newerVersion +
            (next.actions.length
              ? "已重算后续草稿，请核对后再保存。"
              : "没有待保存的调整。"),
        );
      else
        say(
          next.actions.length
            ? "已按最新版本重算，请核对后再保存"
            : "已加载最新计划，没有待保存的调整。",
        );
    } catch (e) {
      fail("无法完整重算，原草稿已保留。" + errorText(e));
    }
  }
  // Measure the board inside an open dialog, before painting wires or bars.
  const mountDialog = React.useCallback((host: HTMLDialogElement | null) => {
    if (!host) return;
    dialog.current = host;
    host.showModal();
    setBoardReady(true);
    return () => {
      host.close();
      dialog.current = null;
    };
  }, []);
  function close() {
    if (saving) return;
    if (cancel.current) {
      cancel.current();
      return;
    }
    if (panel) {
      closePanel();
      return;
    }
    if (connecting || chosen.length) {
      clear();
      setLinking(false);
      return;
    }
    if (protectExit) {
      show({ kind: "restart" });
      return;
    }
    open();
  }
  // Removing a focused control can send the next Escape to the document
  // body. Native dialog cancellation isn't always cancelable after repeated
  // dismissals, so handle that keystroke before its default action.
  const dismiss = React.useEffectEvent(close);
  useLayoutEffect(() => {
    const host = dialog.current!;
    function escape(e: KeyboardEvent) {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        e.isComposing ||
        !host.open ||
        !(e.target instanceof Element)
      )
        return;
      if (e.target === document.body || e.target === document.documentElement) {
        if (document.querySelector("dialog[open]:not(.planningStudio)")) return;
      } else if (e.target.closest("dialog") !== host) return;
      e.preventDefault();
      if (!e.repeat) dismiss();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);
  function exit(keep: boolean) {
    if (keep) parkStudio();
    else forgetDraft(key);
    dialog.current
      ?.querySelector("[data-draft]")
      ?.removeAttribute("data-draft");
    open();
  }
  function mergeRequests(id: string, target: string) {
    return assignmentRequests(
      ctx,
      [...(batches.get(id) ?? []), ...(batches.get(target) ?? [])],
      draft.starts,
    );
  }
  function apply(command: Command, approved = false, origin = focus) {
    if (!enabled) return;
    try {
      command = captureIntent(command, layout, ctx.project);
      const next = run(ctx.data, project.id, base.day, command).projects.find(
        (p) => p.id === project.id,
      )!;
      if (
        command.kind === "link" &&
        !approved &&
        next.studio?.order.some((id, n) => layout.order[n] !== id)
      ) {
        setSource("");
        fail("");
        show({ kind: "order", command, next });
        return;
      }
      if (projectSignature(next) === projectSignature(draft.project)) {
        clear();
        if (command.kind === "move") date(undefined);
        return;
      }
      const requested =
        command.kind === "assign"
          ? assignmentRequests(ctx, command.ids, draft.starts)
          : command.kind === "merge"
            ? mergeRequests(command.id, command.target)
            : undefined;
      if (requested?.conflict) throw Error(requested.conflict);
      history.record(true);
      // Keep separate anchors for the new batches, even if the user confirms
      // a later one first and the board jumps to another month.
      const starts =
        restoreBatchStarts(ctx, draft.starts, next) ??
        new Map<string, string>();
      const sameSelection = command.kind === "assign" && sameBatch(command.ids);
      const months = assignmentWindows(
        draft.startMonths,
        next,
        command.kind === "assign"
          ? {
              month: sameSelection ? currentStart.month : month,
              members: new Set(command.ids),
              sameBatch: sameSelection,
            }
          : undefined,
      );
      // Manual inputs survive even if no estimate could be computed.
      for (const [id, value] of requested?.starts ?? []) starts.set(id, value);
      // Changing the owner changes capacity, not the requested start.
      const reassign =
        command.kind === "assign" &&
        (sameSelection || keepRequest(command.ids));
      // The batch start drives the shift, but the operated row drives focus.
      const id =
        (command.kind === "move" && command.ids.includes(origin)) ||
        (reassign && ids.includes(origin))
          ? origin
          : "ids" in command
            ? command.ids[0]
            : command.kind === "link"
              ? command.target
              : command.id;
      restore({
        project: next,
        starts: starts.size ? starts : undefined,
        startMonths: months.size ? months : undefined,
        placement:
          command.kind === "move"
            ? {
                navigation,
                month,
                id,
                previous: dirty
                  ? priorPlacement(followed, placement)
                  : placementAt(followed, 0),
                step: (draft.stepOffset ?? 0) + draft.actions.length + 1,
              }
            : followed,
        stepOffset:
          (draft.stepOffset ?? 0) + (dirty ? 0 : draft.actions.length),
        actions: [...(dirty ? draft.actions : []), recordResult(command, next)],
      });
      if (reassign) date(currentStart);
      select(id);
      if (command.kind === "move") {
        const entry = next.features
          .flatMap((f) => f.tasks)
          .concat(next.rootTasks ?? [])
          .find((t) => t.id === id);
        if (entry?.start) {
          const plan = schedule(entry, base.data.calendar);
          if (
            plan.start &&
            (plan.start > axis.win.last || plan.end < axis.win.first)
          )
            reveal(plan.start);
        }
        say(
          command.refit
            ? "已按可用人力重排，其他任务保持原位"
            : "已调整 " + command.ids.length + " 项，其他排期保持原位",
        );
      }
      if (command.kind === "assign") {
        const dated = command.ids.filter((id) => task(id).start).length;
        say(
          "已分给 " +
            ctx.person(command.owner) +
            "。" +
            (dated ? "已排期的 " + dated + " 项保留原日期。" : "") +
            (dated < command.ids.length
              ? "拖动批次块到日期，或选择起点后落位。"
              : ""),
        );
      }
      if (command.kind === "link")
        say(
          "已连接 " +
            ctx.label(command.id, true) +
            " → " +
            ctx.label(command.target, true) +
            (linking ? "，可继续连线" : ""),
        );
      if (command.kind === "fix") say("已单独预留固定投入，批次移动不影响此项");
      if (command.kind === "priority")
        say("已调整独立优先级，原特性树顺序和日期不变");
    } catch (e) {
      setSource("");
      fail(errorText(e));
    }
  }
  function openAssign(list: string[], entry?: AssignEntry) {
    if (!enabled) return;
    const wanted = new Set(list);
    const ordered = layout.order.filter((id) => wanted.has(id));
    if (!ordered.length) {
      fail("没有可分配的执行项");
      return;
    }
    focusRow(
      entry?.control === "owner"
        ? entry.id
        : keepRequest(ordered)
          ? focus
          : ordered[0],
    );
    selectMany(ordered);
    setLinking(false);
    setSource("");
    fail("");
    say("");
    show({ kind: "pick", ids: ordered, entry });
  }
  function pick(
    first: string,
    last: string,
    extend: boolean,
    append: boolean,
    final: boolean,
  ) {
    const origin = extend && ranks.has(anchor.current) ? anchor.current : first;
    const a = ranks.get(origin)!,
      b = ranks.get(last)!,
      list: string[] = [];
    for (let k = a; k >= 0 && k < layout.order.length; k += a <= b ? 1 : -1) {
      const id = layout.order[k];
      if (batches.has(id) || (ctx.blocked.get(id) && !fixed.has(id))) break;
      if (!fixed.has(id)) list.push(id);
      if (k === b) break;
    }
    const previous = append && panel?.kind === "pick" ? panel.ids : [];
    const all = new Set([...previous, ...list]);
    if (append && first === last && previous.includes(first)) {
      all.delete(first);
      // Explicitly removing this standalone item also withdraws its pending
      // assignment date. Merely working on another row does not.
      if (final && draft.starts?.has(first)) {
        const starts = new Map(draft.starts);
        starts.delete(first);
        setDraft({ ...draft, starts });
        if (first === focus) date(undefined);
      }
    }
    const next = layout.order.filter((id) => all.has(id));
    selectMany(next);
    fail("");
    say("");
    if (final) {
      anchor.current = origin;
      if (next.length) openAssign(next, { id: last, control: "pick" });
      else clear();
    }
  }
  function expandForLink(id: string, from: string) {
    if (batches.get(id)?.[0] !== id || !collapsed.includes(id)) return false;
    toggleBatch(id);
    clear();
    setSource(from);
    focusRow(from || id);
    say(from ? "批次已展开，请选择后续执行项" : "批次已展开，请选择前置执行项");
    return true;
  }
  function connect(id: string, target: string) {
    if (expandForLink(target, id)) return;
    if (id !== target) apply({ kind: "link", id, target });
    else setSource("");
  }
  function fix(id: string) {
    if (!enabled || ctx.blocked.get(id)) return;
    clear();
    setLinking(false);
    focusRow(id);
    show({ kind: "fixed" });
  }
  function choose(id: string) {
    clear();
    focusRow(id);
    const prior = ctx.edges
      .filter((e) => e.target === id)
      .map((e) =>
        ctx.ranks.has(e.id) ? ctx.label(e.id, true) : ctx.dependencyPath(e.id),
      )
      .filter(Boolean);
    if (prior.length)
      say("前置 · " + prior.join("、") + " → " + ctx.label(id, true));
  }
  function locateRisk(id: string) {
    const group = batches.get(id);
    if (group && collapsed.includes(group[0])) toggleBatch(group[0]);
    choose(id);
    goToDate(riskDate(view, id), id);
  }
  const inspect = React.useCallback(
    (pairs: ReadonlySet<string>) => show({ kind: "edges", pairs }),
    [],
  );
  function setStart(d: string) {
    date({ value: d, month, manual: true });
    if (!baseStart) {
      setDraft({ ...draft, starts: new Map(draft.starts).set(ids[0], d) });
    }
    fail("");
    say(d ? "选定 " + d + "，确认后调整日期" : "请选择完整的批次起点日期");
  }
  const actions: BoardActions = {
    hasMoveStart(first) {
      if (ctx.freezeNotice) return false;
      // A missing suggestion is computed on demand. An explicitly cleared
      // input must not fall back to a scheduled bar's original date.
      const value = first === ids[0] ? start : draft.starts?.get(first);
      return value === undefined || validDate(value);
    },
    nudgeStart,
    select: choose,
    seek(id, d) {
      choose(id);
      goToDate(d);
    },
    pick,
    assign: (id) =>
      openAssign(batches.get(id) ?? [id], { id, control: "owner" }),
    apply: (cmd, origin) => apply(cmd, false, origin),
    fix,
    arm(id) {
      if (source) connect(source, id);
      else if (!expandForLink(id, "")) {
        clear();
        setSource(id);
        focusRow(id);
      }
    },
    link: connect,
    preview: setMove,
    dismiss: clear,
    setStart: startEditable ? setStart : undefined,
    inspect,
  };
  function openPanel(next: Panel) {
    clear();
    setLinking(false);
    show(next);
  }
  function monthTo(m: string) {
    if (!validDate(m + "-01")) return;
    if (canMove) date(currentStart);
    axis.reset();
    navigate({ month: m });
    say("");
    fail("");
  }
  const risks = Array.from(view.issues);
  const issue = view.issues.get(focus)?.[0] || risks[0]?.[1][0];
  const target = preview && preview.kind === "move" ? preview.ids : ids;
  const { start: previewStart, end: previewEnd } = view.batchSummary(target);
  const phaseAt = (day: string) =>
    ctx.phases.find((p) => p.from <= day && p.to >= day)?.name ?? "阶段外";
  const stages =
    ctx.phases.length && previewStart
      ? [
          ...new Set([
            phaseAt(previewStart),
            phaseAt(previewEnd || previewStart),
          ]),
        ].join(" → ")
      : "";
  const batchText =
    number === undefined
      ? fixed.has(focus)
        ? "固定投入"
        : "单项"
      : code(number) + " 批 · " + ids.length + " 项";
  const freezeNotice =
    canMove && !connecting && !chosen.length && ctx.freezeNotice;
  const status = error || simulated.error || freezeNotice || issue || message;
  const pending = ghost && !!simulated.error;
  async function save() {
    if (!changed || !enabled) return;
    if (today() !== base.day) {
      fail("日期已更新，请重新试排");
      return;
    }
    const submitted = generation.current;
    const snapshot: StudioSubmission & { key: string } = {
      key: receiptKey,
      actions: draft.actions,
      stepOffset: draft.stepOffset,
    };
    const ok = await change(
      "沉浸排期 · " + project.name,
      (data) => {
        if (base.revision !== s.revision || !edit)
          throw Error("版本或编辑权限已变化，请重新核对");
        const pos = data.projects.findIndex((p) => p.id === project.id);
        if (pos < 0) throw Error("项目已移除");
        data.projects[pos] = structuredClone(draft.project);
      },
      false,
      undefined,
      {
        studio: snapshot,
        // A restored submission can outlive App's in-memory request list.
        hasPendingWrite: attempts.current.length > 0,
        pending(writeId, cascade) {
          snapshot.cascade = cascade;
          attempts.current = [
            ...attempts.current,
            {
              writeId,
              actions: draft.actions,
              stepOffset: draft.stepOffset,
              cascade,
            },
          ];
          setUnconfirmed(true);
          setCached(
            remember(
              key,
              base,
              draft.actions,
              attempts.current,
              draft.stepOffset,
            ),
          );
        },
        reconcile(confirmed) {
          setUnconfirmed(false);
          if (submitted !== generation.current) {
            if (confirmed) setReceipt(snapshot);
            return false;
          }
          if (confirmed) forgetDraft(key);
          return true;
        },
      },
    );
    if (ok) forgetDraft(key);
  }
  function place(start: string, refit = false) {
    apply({ kind: "move", ids, start, refit });
  }
  const eligible = !!focus && enabled && !ctx.blocked.get(focus);
  const prev = layout.order[ranks.get(ids[0])! - 1],
    next = layout.order[ranks.get(ids.at(-1)!)! + 1];
  const compatible = [prev, next].filter(
    (id) =>
      id &&
      batches.has(id) &&
      task(id).owner === item?.task.owner &&
      !!task(id).start === !!item?.start,
  );
  const linkedPreview = panel?.kind === "order" ? panel.next.studio!.order : [];
  return (
    <dialog
      ref={mountDialog}
      className="planningStudio"
      aria-label="沉浸排期"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div
        className="studioShell"
        data-draft={protectExit ? "studio" : undefined}
        data-save-pending={awaiting || undefined}
        aria-busy={saving}
      >
        <div className="studioMain">
          <div className="studioTop">
            <div className="studioFlex studioTitle">
              <PanelLeft />
              <strong>沉浸排期</strong>
              <span title={project.name}>{project.name}</span>
              <small
                role="status"
                className={pageOnly || awaiting ? "studioPageOnly" : undefined}
                title={
                  pageOnly
                    ? "草稿未能暂存，刷新或关闭页面会丢失修改"
                    : undefined
                }
              >
                {!edit ? (
                  "只读"
                ) : awaiting ? (
                  pageOnly ? (
                    "未确认 · 仅当前页面"
                  ) : (
                    "保存待核对"
                  )
                ) : dirty ? (
                  <>
                    <span>试排草稿 · </span>
                    {cached ? "本标签页已暂存" : "仅当前页面"}
                  </>
                ) : (
                  "工作组 V" + base.revision
                )}
              </small>
            </div>
            <div className="studioFlex">
              <button
                className="btn"
                aria-label="撤销"
                disabled={!history.canUndo}
                onClick={history.undo}
                title="撤销"
              >
                <Undo2 />
              </button>
              <button
                className="btn"
                aria-label="重做"
                disabled={!history.canRedo}
                onClick={history.redo}
                title="重做"
              >
                <Redo2 />
              </button>
              <button
                className="primary"
                disabled={!enabled || !changed}
                onClick={() => openPanel({ kind: "changes" })}
              >
                预览更改
              </button>
              <button
                className="icon"
                aria-label="退出沉浸排期"
                disabled={saving}
                onClick={close}
              >
                <X />
              </button>
            </div>
          </div>
          {stale && (
            <div className="studioFlash" role="alert">
              {newerVersion ||
                (confirmedPrefix.length
                  ? "上次提交已保存，请核对后续修改。"
                  : verificationFailed &&
                      awaiting &&
                      s.revision === base.revision
                    ? "暂时无法核对上次保存。请保留当前页面，联网后再核对。"
                    : "计划或日期已更新，请重新核对。")}
              <button
                className="btn"
                disabled={!edit}
                onClick={() => {
                  setVerificationFailed(false);
                  fail("");
                  show({ kind: "rebase" });
                }}
              >
                核对新版本
              </button>
            </div>
          )}
          <div className="studioTools studioFlex">
            <div className="studioNavigation studioFlex">
              <div className="studioFlex studioMonth">
                <button
                  className="icon"
                  aria-label="上月"
                  disabled={displayMonth === "2000-01"}
                  onClick={() =>
                    monthTo(add(displayMonth + "-01", -1).slice(0, 7))
                  }
                >
                  <ChevronLeft />
                </button>
                <input
                  aria-label="排期月份"
                  type="month"
                  min="2000-01"
                  max="2099-12"
                  value={displayMonth}
                  onChange={(e) => monthTo(e.target.value)}
                />
                <button
                  className="icon"
                  aria-label="下月"
                  disabled={displayMonth === "2099-12"}
                  onClick={() =>
                    monthTo(add(monthEnd(displayMonth), 1).slice(0, 7))
                  }
                >
                  <ChevronRight />
                </button>
              </div>
              {focus && <StudioZoom axis={axis} />}
            </div>
            <div className="studioOptions studioFlex">
              <button
                className="btn"
                onClick={() => {
                  monthTo(day.slice(0, 7));
                  if (!work(day, base.data.calendar)) showRest(true);
                  seek({ day });
                }}
              >
                今天
              </button>
              <span className="studioStats">
                {layout.order.length} 项 · {layout.batches.length} 批 ·{" "}
                {layout.fixed.length} 项固定
              </span>
              <label>
                <input
                  type="checkbox"
                  checked={!!(rest || axis.natural || axis.win.closed)}
                  disabled={axis.win.closed}
                  onChange={(e) => {
                    if (canMove) date(currentStart);
                    if (!e.target.checked) axis.hideRest();
                    showRest(e.target.checked);
                  }}
                />
                休息日
              </label>
              <label>
                <input
                  type="checkbox"
                  aria-label="只看相关连线"
                  checked={focused}
                  onChange={(e) => only(e.target.checked)}
                />
                <span>
                  <span className="studioExtra">只看</span>相关连线
                </span>
              </label>
              <button
                className="btn"
                disabled={!enabled || !focus}
                onClick={() => openPanel({ kind: "features" })}
              >
                <Layers3 />
                选特性
              </button>
              <button
                className="btn"
                onClick={() => openPanel({ kind: "edges" })}
              >
                <Link2 />
                依赖 {ctx.edges.length}
              </button>
              <button
                className={linking ? "primary" : "btn studioLinkToggle"}
                aria-pressed={linking}
                disabled={!enabled}
                onClick={() => {
                  clear();
                  setLinking(!linking);
                }}
              >
                <GitBranch />
                {linking ? "结束连线" : "连依赖"}
              </button>
            </div>{" "}
          </div>
          {focus ? (
            boardReady && (
              <StudioBoard
                ctx={ctx}
                view={view}
                enabled={enabled}
                focus={focus}
                selected={chosen}
                axis={axis}
                collapsed={collapsed}
                toggleBatch={toggleBatch}
                destination={destination}
                connecting={connecting}
                source={source}
                start={start}
                ghost={ghost && !pending}
                onlyFocus={focused}
                actions={actions}
                cancelRef={cancel}
              />
            )
          ) : (
            <div className="studioEmpty">
              项目还没有执行项。请先在特性树中添加工作。
            </div>
          )}
          {item && (
            <div className="studioBottom studioFlex">
              <div className="studioSummary">
                <b>
                  {connecting
                    ? source
                      ? "已选前置 · " + ctx.label(source, true)
                      : "请选择前置执行项"
                    : chosen.length
                      ? "选中 " +
                        chosen.length +
                        " 项 · " +
                        fmt(chosen.reduce((n, id) => n + task(id).days, 0)) +
                        " 人日"
                      : batchText +
                        "　" +
                        ctx.person(item.task.owner) +
                        (stages ? "　" + stages : "")}
                </b>
                <small>
                  {connecting
                    ? "点选两项或拖出依赖，前置始终排在上方"
                    : chosen.length
                      ? studioRanges(layout.order, chosen).length +
                        " 个连续区间"
                      : ctx.label(focus) +
                        (previewStart
                          ? "　" +
                            (ghost ? "预计 " : "") +
                            md(previewStart) +
                            " – " +
                            md(previewEnd ?? "")
                          : "")}
                </small>
              </div>
              {connecting ? (
                <button
                  className="btn"
                  onClick={() => {
                    clear();
                    setLinking(false);
                  }}
                >
                  取消连线
                </button>
              ) : chosen.length ? (
                <button className="btn" onClick={clear}>
                  取消选择
                </button>
              ) : (
                <div className="studioFlex studioOps">
                  <button
                    className="btn"
                    disabled={!enabled}
                    onClick={() => openPanel({ kind: "manage" })}
                  >
                    {batch ? "管理批次" : "单项操作"}
                  </button>
                  {fixed.has(focus) ? (
                    <button
                      className="btn"
                      onClick={() => fix(focus)}
                      disabled={!eligible}
                    >
                      编辑固定投入
                    </button>
                  ) : canMove ? (
                    <>
                      <input
                        type="date"
                        aria-label="批次起点"
                        value={start}
                        disabled={!startEditable}
                        onChange={(e) => actions.setStart?.(e.target.value)}
                      />
                      <button
                        className="btn"
                        disabled={!placementEnabled}
                        onClick={() => place(start)}
                      >
                        {baseStart ? "整体平移" : "确认落位"}
                      </button>
                      {!!baseStart && (
                        <button
                          className="btn"
                          disabled={!placementEnabled}
                          onClick={() => place(start, true)}
                        >
                          按余量重排
                        </button>
                      )}
                    </>
                  ) : (
                    !item.task.owner && (
                      <button
                        className="btn"
                        disabled={!eligible}
                        onClick={() => actions.assign(focus)}
                      >
                        分配负责人
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          )}
          <div
            className={
              "studioStatus studioFlex" +
              (error || freezeNotice ? " hasMessage" : "") +
              (error || issue || simulated.error || freezeNotice
                ? " isError"
                : "")
            }
            role="status"
          >
            {risks.length > 0 && (
              <button onClick={() => show({ kind: "risks" })}>
                <AlertTriangle size={15} />
                {risks.length} 项需核对
              </button>
            )}
            <span title={status}>
              {status ||
                (edit
                  ? axis.overview
                    ? "点击日期或任务条放大后拖动排期。点击余量可定位到该时段人力最紧张的一天。"
                    : "左侧划选连续任务，Shift 扩选，⌘ 或 Ctrl 加选。拖动批次到日期，拖任务条末端圆点可连依赖。"
                  : "只读 · 可查看排期、人力与前后依赖。")}
            </span>
          </div>
        </div>
        {panel && (
          <>
            {panel.kind !== "pick" && (
              <div
                className="studioScrim"
                onClick={() => {
                  if (!saving) closePanel();
                }}
              />
            )}
            <section
              className={"studioPanel " + panel.kind}
              role="region"
              aria-label="试排操作"
            >
              <div className="studioFlex panelTitle">
                <strong>
                  {
                    {
                      pick: "选择负责人",
                      features: "按特性选择执行项",
                      manage: batchText,
                      fixed: "固定投入 · " + ctx.label(focus, true),
                      changes: "保存前核对",
                      restart: "退出沉浸排期",
                      rebase: "重新试排",
                      rebaseOrder: "核对连线引起的调序",
                      receipt: "之前撤销的操作已保存",
                      edges: "前置依赖",
                      order: "先调整优先级",
                      risks: ghost ? "试排风险 · 尚未确认落位" : "需核对的排期",
                    }[panel.kind]
                  }
                </strong>
                <button
                  className="icon"
                  aria-label="关闭操作面板"
                  disabled={saving}
                  onClick={closePanel}
                >
                  <X />
                </button>
              </div>
              <div className="studioPanelBody">
                {(error || saveError) && (
                  <div className="studioWarn" role="alert">
                    {error || saveError}
                  </div>
                )}
                {newerVersion &&
                  (panel.kind === "receipt" ||
                    panel.kind === "rebase" ||
                    panel.kind === "rebaseOrder") && (
                    <p className="studioWarn" role="alert">
                      {newerVersion}
                      后续版本可能已更改或撤销上次提交的内容。重算以当前计划为准，只处理未保存的草稿。
                    </p>
                  )}
                {panel.kind === "pick" && (
                  <AssignPanel
                    key={JSON.stringify(panel.ids)}
                    ctx={ctx}
                    ids={panel.ids}
                    firstDay={days[0]}
                    requested={draft.starts}
                    startFor={keepRequest(panel.ids) ? focus : undefined}
                    start={
                      sameBatch(panel.ids) || keepRequest(panel.ids)
                        ? baseStart || start
                        : suggestDay(ctx, panel.ids, days[0])
                    }
                    apply={apply}
                    fix={fix}
                  />
                )}
                {panel.kind === "fixed" && (
                  <FixedForm
                    key={focus}
                    ctx={ctx}
                    id={focus}
                    month={month}
                    apply={apply}
                  />
                )}
                {panel.kind === "features" && (
                  <FeatureSelection ctx={ctx} onChoose={openAssign} />
                )}
                {panel.kind === "edges" && (
                  <Relations
                    ctx={ctx}
                    pairs={panel.pairs}
                    enabled={enabled}
                    apply={apply}
                  />
                )}
                {panel.kind === "risks" && (
                  <RiskList ctx={view} choose={locateRisk} />
                )}
                {panel.kind === "changes" && (
                  <Changes
                    original={original}
                    ctx={ctx}
                    disabled={!enabled}
                    save={save}
                  />
                )}
                {panel.kind === "rebaseOrder" && (
                  <>
                    <p>
                      按最新计划重新连线时，以下执行项的优先级需要调整。确认后只更新试排草稿。
                    </p>
                    {panel.changes.map((c) => (
                      <div
                        key={JSON.stringify([c.step, c.id])}
                        className="studioPair"
                      >
                        第 {c.step} 步 · {c.name}
                        <b>
                          {c.from} → {c.to}
                        </b>
                      </div>
                    ))}
                    <div className="studioActions">
                      <button className="btn" onClick={clear}>
                        取消
                      </button>
                      <button
                        className="primary"
                        disabled={!edit || saving}
                        onClick={() => reset(true)}
                      >
                        {panel.revision !== current.revision ||
                        panel.day !== current.day
                          ? "重新核对最新版本"
                          : "调序并连线"}
                      </button>
                    </div>
                  </>
                )}
                {panel.kind === "order" && (
                  <>
                    <p>
                      前置任务必须排在后续任务上方。以下调整保留当前日期和投入。
                    </p>
                    {linkedPreview.map(
                      (id, k) =>
                        ranks.get(id) !== k && (
                          <div key={id} className="studioPair">
                            {ctx.label(id, true)}
                            <b>
                              {ranks.get(id)! + 1} → {k + 1}
                            </b>
                          </div>
                        ),
                    )}
                    <div className="studioActions">
                      <button className="btn" onClick={clear}>
                        取消
                      </button>
                      <button
                        className="primary"
                        disabled={!enabled}
                        onClick={() => apply(panel.command, true)}
                      >
                        调序并连线
                      </button>
                    </div>
                  </>
                )}
                {panel.kind === "manage" && item && (
                  <>
                    <b>{ctx.label(focus)}</b>
                    <p>
                      {ctx.blocked.get(focus) ||
                        ids.map((id) => ctx.label(id, true)).join("、")}
                    </p>
                    <div className="studioFlex">
                      <button
                        disabled={!enabled || !prev}
                        className="btn"
                        onClick={() =>
                          apply({ kind: "priority", id: focus, target: prev })
                        }
                      >
                        <ArrowUp />
                        提高优先级
                      </button>
                      <button
                        disabled={!enabled || !next}
                        className="btn"
                        onClick={() =>
                          apply({ kind: "priority", id: focus, target: next })
                        }
                      >
                        <ArrowDown />
                        降低优先级
                      </button>
                    </div>
                    {!fixed.has(focus) && (
                      <button
                        className="studioListBtn"
                        disabled={!eligible}
                        onClick={() => actions.assign(focus)}
                      >
                        更改负责人
                      </button>
                    )}
                    <button
                      className="studioListBtn"
                      disabled={!eligible || !!item.task.delivery}
                      onClick={() => fix(focus)}
                    >
                      {fixed.has(focus) ? "编辑固定投入" : "将本项设为固定投入"}
                    </button>
                    {batch && (
                      <>
                        {batch.length > 1 && (
                          <button
                            className="studioListBtn"
                            disabled={!enabled}
                            onClick={() =>
                              apply({ kind: "split", id: focus, mode: "one" })
                            }
                          >
                            将本项独立成批
                          </button>
                        )}
                        <button
                          className="studioListBtn"
                          disabled={!enabled}
                          onClick={() =>
                            apply({ kind: "split", id: focus, mode: "detach" })
                          }
                        >
                          移出批次，保留人选和日期
                        </button>
                        {batch.length > 1 && (
                          <button
                            className="studioListBtn"
                            disabled={!enabled}
                            onClick={() =>
                              apply({ kind: "split", id: focus, mode: "all" })
                            }
                          >
                            全部拆为单项
                          </button>
                        )}
                        {compatible.map((id) => {
                          const { conflict } = mergeRequests(focus, id);
                          return (
                            <React.Fragment key={id}>
                              <button
                                className="studioListBtn"
                                disabled={!enabled || !!conflict}
                                onClick={() =>
                                  apply({
                                    kind: "merge",
                                    id: focus,
                                    target: id,
                                  })
                                }
                              >
                                与相邻的 {code(ctx.numbers.get(id)!)} 批合并
                              </button>
                              {conflict && (
                                <p className="studioWarn">{conflict}</p>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </>
                    )}
                    <button
                      className="studioListBtn red"
                      disabled={!eligible}
                      onClick={() => apply({ kind: "release", ids })}
                    >
                      清除{batch ? "整批" : "本项"}日期与人选，保留依赖
                    </button>
                  </>
                )}
                {panel.kind === "restart" && (
                  <>
                    <p>
                      {confirmedPrefix.length
                        ? "上次提交已保存，关闭只会放弃后续草稿。"
                        : unconfirmed
                          ? "上次保存结果尚未确认，退出不会撤回已发出的请求。"
                          : "当前草稿尚未写入正式计划。"}
                      {!cached
                        ? "未能完整暂存，关闭页面后无法恢复。"
                        : cached && !stale
                          ? "保留后可在本标签页重新打开，版本或日期变化后不自动恢复。"
                          : "关闭后无法自动恢复，请先核对更改。"}
                    </p>
                    <div className="studioActions">
                      <button className="btn red" onClick={() => exit(false)}>
                        {dirty ? "放弃草稿" : "确认退出"}
                      </button>
                      {cached && !stale && (
                        <button className="btn" onClick={() => exit(true)}>
                          保留并退出
                        </button>
                      )}
                      <button
                        className="primary"
                        data-initial-focus
                        onClick={clear}
                      >
                        继续编辑
                      </button>
                    </div>
                  </>
                )}
                {panel.kind === "receipt" && (
                  <>
                    <p className="studioWarn" role="alert">
                      网络恢复后已确认，上次提交中有{" "}
                      {confirmedPrefix.length - divergedAt}{" "}
                      步在本地撤销前已发出，已写入计划 V{receiptVersion}。
                      {!newerVersion &&
                        "继续重算将保留这些操作，仅重算之后的草稿。若要撤销已保存的操作，请在重算后手动调整。"}
                    </p>
                    <ul>
                      {confirmedPrefix.slice(divergedAt).map((cmd, i) => {
                        const targets =
                          "ids" in cmd
                            ? cmd.ids
                            : "target" in cmd
                              ? [cmd.id, cmd.target]
                              : [cmd.id];
                        const label = {
                          priority: "调整优先级",
                          merge: "合并批次",
                          split: "拆分批次",
                          move: "调整日期",
                          fix: "设置固定投入",
                          release: "清除日期与人选",
                          assign: "分配负责人",
                          link: "添加依赖",
                          unlink: "解除依赖",
                        }[cmd.kind];
                        return (
                          <li key={i}>
                            第 {(receipt?.stepOffset ?? 0) + divergedAt + i + 1}{" "}
                            步 · {label} ·{" "}
                            {targets.map((id) => ctx.label(id)).join("、")}
                          </li>
                        );
                      })}
                    </ul>
                    {!!receipt?.cascade?.length && (
                      <SavedCascade
                        data={base.data}
                        changes={receipt.cascade}
                      />
                    )}
                    <div className="studioActions">
                      <button className="btn" onClick={clear}>
                        返回草稿
                      </button>
                      <button className="primary" onClick={() => reset(true)}>
                        {newerVersion
                          ? `按 V${s.revision} 重算后续草稿`
                          : "保留已保存的操作并重算"}
                      </button>
                    </div>
                  </>
                )}
                {panel.kind === "rebase" && (
                  <>
                    <p>
                      {unconfirmed &&
                        !confirmedPrefix.length &&
                        "上次保存结果尚未确认。请先核对最新计划，避免重复操作。"}
                      在最新版本重新执行草稿操作，日期、冲突和人员余量可能变化。任意一步失败都会保留原草稿。
                      {confirmedPrefix.length
                        ? "关闭面板后可逐步撤销未保存的操作，已写入的步骤不受影响。"
                        : "若需撤销操作，可先关闭此面板，再从最后一步开始撤销。"}
                    </p>
                    {divergedAt < 0 && !!receipt?.cascade?.length && (
                      <SavedCascade
                        data={base.data}
                        changes={receipt.cascade}
                      />
                    )}
                    <div className="studioActions">
                      <button
                        className="btn"
                        disabled={saving || !edit}
                        onClick={() => reset(false)}
                      >
                        放弃草稿并刷新
                      </button>
                      <button
                        className="primary"
                        data-initial-focus
                        disabled={saving || !edit}
                        onClick={() => reset(true)}
                      >
                        {saving ? "正在核对上次保存…" : "重算并核对"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}
