import React, { useState, useRef, useMemo, useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import {
  PanelLeft,
  Undo2,
  Redo2,
  X,
  ChevronLeft,
  ChevronRight,
  Link2,
  GitBranch,
  Ellipsis,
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
  type DraftLog,
  type SavedDraft as SessionDraft,
  type StudioSubmission,
} from "./storage";
import { usePlan } from "../common";
import { dependencyTaskLabel } from "../taskLabels";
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
import { studioRanges } from "../../domain/studioOrder";
import {
  StudioBoard,
  focusStudioControl,
  type BoardActions,
} from "./StudioBoard";
import { createPreviewSession } from "./previewSession";
import { receiptAction } from "./receipt";
import { TaskMenu, type MenuPoint } from "./TaskMenu";
import { TaskInspector } from "./TaskInspector";
import { wireKey } from "./studioWires";
import { FixedForm, type FixedInput } from "./FixedForm";
import { EffortForm, type EffortInput } from "./EffortForm";
import { AssignPanel } from "./AssignPanel";
import {
  revisedDates,
  assignmentMonth,
  assignmentHistory,
  assignmentRequests,
  previewBatchStart,
  placementAt,
  suggestionMonth,
  placementReplay,
  priorPlacement,
  assignmentWindows,
  restoreBatchStarts,
} from "./assignment";
import {
  code,
  canResumeEffort,
  canResumeFixed,
  captureIntent,
  recordResult,
  rebaseActions,
  samePlacement,
  riskDate,
  monthDays,
  monthEnd,
  suggestDay,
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
  RiskList,
} from "./StudioDetails";
import { Relations } from "./StudioRelations";
import "./PlanningStudio.css";
import "./StudioBoard.css";
import { useStudioAxis, StudioZoom, taskTimelineControl } from "./StudioAxis";

type AssignEntry =
  | { id: string; control: "owner" }
  | { id: string; control: "pick"; anchor?: string };
type Panel =
  | { kind: "pick"; ids: string[]; entry?: AssignEntry; dockLeft?: boolean }
  | { kind: "manage"; point?: MenuPoint }
  | { kind: "fixed"; id: string; restored?: FixedInput }
  | { kind: "effort"; id: string; restored?: EffortInput }
  | {
      kind: "features" | "changes" | "restart" | "receipt" | "rebase" | "risks";
    }
  | { kind: "edges"; pairs?: ReadonlySet<string>; fromTask?: boolean }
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
  const key = studioKey(s.me.id, s.id, projectId);
  const project =
    plan.p.id === projectId
      ? s.data.projects.find((p) => p.id === projectId)
      : undefined;
  // A stale link has no base to work from. A mounted session does, even
  // while its project is temporarily absent from a later group revision.
  const [activeKey, setActiveKey] = useState(project ? key : "");
  const session = project || activeKey === key ? key : "";
  if (session !== activeKey) setActiveKey(session);
  if (!session) return <MissingProject close={() => open()} />;
  return <Workspace key={key} projectId={projectId} liveProject={project} />;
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
function panelTarget(root: HTMLElement) {
  return (
    root.querySelector<HTMLElement>("[data-initial-focus]:enabled") ??
    root.querySelector<HTMLElement>(
      ".studioPanelBody :is(input,select):enabled, .studioPanelBody button:enabled",
    ) ??
    root.querySelector<HTMLElement>(".panelTitle button:enabled")
  );
}

function Workspace({
  projectId,
  liveProject,
}: {
  projectId: string;
  liveProject?: Project;
}) {
  const {
    s,
    m,
    day,
    modal,
    edit: canEdit,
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
  // The app can temporarily fall back to another project. Never borrow its
  // edit permission, current version or task selection.
  const available = !!liveProject;
  const edit = available && canEdit;
  const key = studioKey(s.me.id, s.id, projectId);
  useLayoutEffect(() => {
    const host = dialog.current!;
    const discard = () => forgetDraft(key);
    const resume = () => {
      const target =
        panelTarget(host) ??
        host.querySelector<HTMLElement>(".studioFlash button:enabled") ??
        host.querySelector<HTMLElement>(
          ".studioTop .icon:enabled, .body > button:enabled",
        );
      target?.focus({ preventScroll: true });
    };
    host.addEventListener("discarddraft", discard);
    host.addEventListener("resumedraft", resume);
    return () => {
      host.removeEventListener("discarddraft", discard);
      host.removeEventListener("resumedraft", resume);
    };
  }, [key]);
  const current: Base = {
    data: s.data,
    pid: projectId,
    day,
    revision: s.revision,
  };
  const [base, setBase] = useState(current);
  const original = base.data.projects.find((p) => p.id === base.pid)!;
  const project = liveProject ?? original;
  const [log] = useState<DraftLog>({});
  const [draft, setDraft] = useState<SessionDraft>(() =>
    edit ? readDraft(key, base, log) : replay(base, []),
  );
  const [cached, setCached] = useState(() =>
    fitsStorage(draft.actions, draft.attempts),
  );
  const [resume] = useState(() => {
    if (modal.sub) return;
    const order = draft.project.studio?.order;
    // Older drafts only recorded the row used for placement.
    const task = draft.selected ?? draft.placement?.id;
    if (task && order?.includes(task)) return { id: task };
    // The selected task can disappear on rebase while other edits survive.
    const last = draft.actions.at(-1);
    if (!last) return;
    const id =
      "ids" in last
        ? last.ids[0]
        : last.kind === "link"
          ? last.target
          : last.id;
    if (order?.includes(id)) return { id, fallback: !!task };
  });
  const [message, setMessage] = useState(() =>
    resume?.fallback
      ? "已恢复本标签页的试排草稿。原任务已失效，已定位最近调整的任务"
      : draft.actions.length
        ? "已恢复本标签页的试排草稿"
        : "",
  );
  const [finishDay, setFinishDay] = useState("");
  function say(text: string, day = "") {
    setMessage(text);
    setFinishDay(day);
  }
  const [error, fail] = useState("");
  const [inspector, inspectItem] = useState<{
    id: string;
    keyboard: boolean;
  }>();
  const [opened, show] = useState<Panel | null>(null);
  const [chosen, selectMany] = useState<string[]>([]);
  const [selected, select] = useState(modal.sub ?? resume?.id ?? "");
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
  const [navigation, navigate] = useState(
    () =>
      draft.navigation ?? {
        month: (
          (selected && m.items.get(selected)?.start) ||
          (day >= project.from && day <= project.to ? day : project.from)
        ).slice(0, 7),
      },
  );
  function goToDate(d: string, row?: string) {
    if (d) navigateMonth(d.slice(0, 7));
    reveal(d, row);
  }
  const [rest, showRest] = useState(false),
    [focused, only] = useState(false);
  const stale = s.revision !== base.revision || day !== base.day;
  const enabled = edit && !saving && !stale;
  const inspecting = opened?.kind === "risks" || opened?.kind === "edges";
  const reviewing =
    opened?.kind === "rebaseOrder" ||
    opened?.kind === "receipt" ||
    opened?.kind === "rebase" ||
    opened?.kind === "restart" ||
    inspecting;
  const panel = !available || ((stale || !edit) && !reviewing) ? null : opened;
  const overlay = panel && panel.kind !== "pick" ? panel.kind : null;
  // Block all controls while a panel is open, but leave the decorative SVG
  // under its scrim alone. Inert on the whole board restyles every wire.
  const blocked = !!overlay;
  // Rotation can change the sticky column while the board is inert. Use
  // the current size without restarting the panel's focus effect on resize.
  const restoreControl = React.useEffectEvent((previous: HTMLElement) =>
    focusStudioControl(previous, axis.size),
  );
  const panelOpener = useRef<{
    control: HTMLElement;
    row: HTMLElement | null;
  } | null>(null);
  useLayoutEffect(() => {
    const root = dialog.current!;
    if (!overlay) {
      // Return focus after the panel has been removed. On WebKit a pointer
      // click focuses the dialog and can override focus set during cleanup.
      const previous = panelOpener.current;
      panelOpener.current = null;
      if (!previous) return;
      const { control, row } = previous;
      if (root.contains(control)) restoreControl(control);
      else if (row && root.contains(row)) {
        // Moving a fixed interval outside this window replaces its bar
        // with a date link. Keep the same task and the current time scale.
        const replacement = taskTimelineControl(row);
        if (replacement) restoreControl(replacement);
      }
      return;
    }
    const active = document.activeElement;
    if (
      !panelOpener.current &&
      active instanceof HTMLElement &&
      root.contains(active)
    )
      panelOpener.current = {
        control: active,
        row: active.closest<HTMLElement>("[data-studio-task]"),
      };
    const initial = panelTarget(root);
    initial?.focus({ preventScroll: true });
    if (overlay === "effort" && initial instanceof HTMLInputElement)
      initial.select();
  }, [overlay]);
  // A revision can unmount the focused input in any editing panel. The
  // impact dialog can also close before the save button is enabled again.
  // Applying a pending date replaces the controls inside the same panel.
  const panelInterrupted = available && !!opened && !panel;
  useLayoutEffect(() => {
    const root = dialog.current;
    if (
      (panelInterrupted || panel?.kind === "changes") &&
      !saving &&
      root?.open &&
      (document.activeElement === document.body ||
        document.activeElement === root)
    ) {
      const target = root.querySelector<HTMLElement>(
        stale
          ? ".studioFlash button:enabled"
          : ".studioPanel.changes .studioActions button:enabled",
      );
      (
        target ?? root.querySelector<HTMLElement>(".studioTop .icon:enabled")
      )?.focus({
        preventScroll: true,
      });
    }
  }, [panelInterrupted, panel, saving, stale, edit]);
  const generation = useRef(0);
  // Keep in-progress text out of undo, tab storage and submitted commands.
  // Only the first edit needs to render the board behind the form.
  const pendingInput = useRef<FixedInput | EffortInput | undefined>(undefined);
  const [editing, setEditing] = useState("");
  function trackInput(input?: FixedInput | EffortInput) {
    if (input) generation.current++;
    pendingInput.current = input;
    setEditing(!input ? "" : "days" in input ? "工作量" : "固定投入");
  }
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
  const session = useMemo(
    () => createPreviewSession(base.data, original, base.day),
    [base.data, original, base.day],
  );
  const changed = useMemo(
    () => draft.actions.length > 0 && session.changed(draft.project),
    [draft.actions.length, draft.project, session],
  );
  // A first-time layout can still be kept as a tab-local draft for undo.
  const dirty = changed || (!original.studio && draft.actions.length > 0);
  const awaiting = unconfirmed && !confirmedPrefix.length;
  const protectExit = dirty || awaiting || confirmedPrefix.length > 0;
  // Opposite moves can leave a live undo stack without a draft to keep.
  // Never restore it after an unprompted exit, browser back, or reload.
  useLayoutEffect(() => {
    if (!protectExit && draft.actions.length) {
      forgetDraft(key);
      log.saved = undefined;
    }
  }, [protectExit, draft.actions, key, log]);
  const pageOnly = edit && (dirty || awaiting) && !cached;
  const ctx = useMemo(
    () => session.board(draft.project),
    [session, draft.project],
  );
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
    missingSelection = !!selected && selected !== focus,
    item = focus ? ctx.model.items.get(focus) : undefined;
  const focusAfterRebase = useRef(false);
  useLayoutEffect(() => {
    // A restored form owns focus until it is closed or applied. Resolve
    // the row then, since applying a reservation may also split its batch.
    if (!focusAfterRebase.current || overlay || !available || stale) return;
    focusAfterRebase.current = false;
    const button = dialog.current?.querySelector<HTMLElement>(
      '.studioName[aria-current="true"]',
    );
    if (button) focusStudioControl(button);
  }, [base, overlay, available, stale]);
  const batch = batches.get(focus),
    ids = useMemo(() => batch ?? (focus ? [focus] : []), [batch, focus]);
  const number = ctx.numbers.get(focus);
  const busy = !!moving;
  const connecting = linking || !!source;
  // A wide view can already contain the new placement. Follow its actual
  // schedule, even after a calendar rebase, independently of camera motion.
  // Keep all steps retained for first-layout undo or late receipts.
  const activePlacement = dirty
    ? draft.placement
    : placementAt(draft.placement, 0);
  const followed =
    activePlacement?.navigation === navigation ? activePlacement : undefined;
  const placement =
    followed && ranks.has(followed.id)
      ? ctx.model.items.get(followed.id)
      : undefined;
  // Typing a proposed start updates draft.starts, not the placement history.
  const month = useMemo(
    () =>
      suggestionMonth(
        navigation,
        followed,
        { actions: draft.actions, stepOffset: draft.stepOffset },
        original,
        ctx,
      ),
    [navigation, followed, draft.actions, draft.stepOffset, original, ctx],
  );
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
  const start = missingSelection
    ? ""
    : (startDate?.value ?? (baseStart || proposedStart(ids)));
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
    enabled &&
    !missingSelection &&
    canMove &&
    !ctx.freezeNotice &&
    !connecting &&
    !chosen.length;
  const startValid = validDate(start);
  const startOutOfRange = startEditable && !!start && !startValid;
  const placementEnabled = startEditable && startValid;
  // The risk list and dependency details describe the same dates as the
  // visible wires. Editing commands still run against the unplaced draft.
  const ghost =
    placementEnabled && !baseStart && (!panel || inspecting) && !moving;
  const auto = useMemo<Command | null>(
    () => (ghost ? { kind: "move", ids, start } : null),
    [ghost, ids, start],
  );
  const preview = moving ?? auto;
  const simulated = useMemo(() => {
    if (!preview) return { view: ctx };
    try {
      return { view: session.preview(ctx, preview) };
    } catch (e) {
      return { view: ctx, error: errorText(e) };
    }
  }, [ctx, preview, session]);
  const { view } = simulated;
  const [boardReady, setBoardReady] = useState(false);
  const axis = useStudioAxis(
    moving ? ctx : view,
    month,
    rest,
    missingSelection ? "" : focus,
    available && boardReady && !!focus,
    cancel,
    key,
  );
  const { month: displayMonth, cancelGesture } = axis;
  // A keyboard command can remove the captured row or replace the date
  // window before pointer-up. Stop both gestures before dispatching it.
  function interruptDrag() {
    const active = cancelGesture();
    const stop = cancel.current;
    stop?.();
    return active || !!stop;
  }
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
    date(!missingSelection && ids.includes(id) ? currentStart : undefined);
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
  function hideInspector() {
    inspectItem(undefined);
    const opener = dialog.current?.querySelector<HTMLElement>(
      '.studioName[aria-current="true"]',
    );
    if (opener) focusStudioControl(opener);
  }
  function clear() {
    inspectItem(undefined);
    if (panel?.kind === "fixed" || panel?.kind === "effort") trackInput();
    show(null);
    selectMany([]);
    setSource("");
    setMove(null);
    say("");
    fail("");
    clearSaveError();
  }
  function closePanel(fromButton = false) {
    // WebKit can focus the dialog instead of the clicked close button.
    // Escape from another row must still leave the keyboard cursor there.
    if (
      panel?.kind === "pick" &&
      ((fromButton && panel.entry) ||
        document.activeElement === document.body ||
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
    if (inspecting) show(null);
    else clear();
  }
  function navigateMonth(month: string) {
    const origin = { month };
    navigate(origin);
    if (cached && enabled && protectExit) cache(draft, base, origin, true);
  }
  function updateStarts(starts: Map<string, string>) {
    const next = { ...draft, starts };
    setDraft(next);
    if (protectExit) cache(next, base, navigation, true);
  }
  function restore(next: SessionDraft, fromHistory = false) {
    // Undo can run between pointer down and the first drag movement.
    interruptDrag();
    generation.current++;
    clear();
    date(undefined);
    setDraft(next);
    cache(next, base, navigation, fromHistory, next.selected);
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
      restore(
        {
          ...snapshot,
          // An explicitly empty snapshot predates the first assignment. Only
          // rebuilt snapshots missing this field may inherit surviving months.
          startMonths:
            "startMonths" in snapshot
              ? snapshot.startMonths
              : assignmentWindows(draft.startMonths, snapshot.project),
          starts: restoreBatchStarts(
            ctx,
            draft.starts,
            snapshot.project,
            snapshot.starts,
          ),
        },
        true,
      ),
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
  // Suggestions stay local to this tab and never enter submitted commands.
  function cache(
    next: SessionDraft,
    snapshot = base,
    origin = navigation,
    partial = false,
    target = selected || focus,
  ) {
    const complete = remember(
      key,
      snapshot,
      next.actions,
      attempts.current,
      next.stepOffset,
      {
        navigation: origin,
        selected: target,
        placement: next.placement,
        startMonths: next.startMonths,
        starts: next.starts,
        past: snapshot === base ? [...history.past, draft] : next.past,
      },
      log,
      partial,
    );
    setCached(complete);
    return complete;
  }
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
      const pendingForm = keep ? pendingInput.current : undefined;
      attempts.current = [];
      restored.current = null;
      setReceipt(undefined);
      setUnconfirmed(false);
      generation.current++;
      clear();
      setLinking(false);
      history.clear();
      setBase(current);
      const rebuilt: SessionDraft = {
        ...next,
        past: assignmentHistory(
          history.past,
          past,
          steps,
          next.actions,
          placements.current,
        ),
        placement: placements.current,
        starts: keep
          ? restoreBatchStarts(ctx, draft.starts, next.project)
          : undefined,
        startMonths: keep
          ? assignmentWindows(draft.startMonths, next.project)
          : undefined,
      };
      setDraft(rebuilt);
      date(
        keep &&
          (!pendingForm || pendingForm.id === focus) &&
          startDate?.manual &&
          baseStart &&
          !missingSelection &&
          samePlacement(ctx, ids, next.project)
          ? startDate
          : undefined,
      );
      // Keep the actual task, including an implicitly focused first row.
      // Its rank and batch letter may have changed in the new version.
      focusAfterRebase.current = keep;
      select(keep ? pendingForm?.id || selected || focus : "");
      cache(rebuilt, current);
      if (pendingForm && "days" in pendingForm) {
        const { id, days } = pendingForm;
        if (canResumeEffort(pendingForm, next.project, current)) {
          show({ kind: "effort", id, restored: pendingForm });
        } else {
          trackInput();
          fail(
            "任务或排期已变化，未应用原工作量。请重新核对「" +
              ctx.label(id, true) +
              "」 · " +
              (days || "未填") +
              " 人日",
          );
        }
        return;
      }
      const pendingFix = pendingForm;
      if (pendingFix && canResumeFixed(pendingFix, next.project, current)) {
        show({ kind: "fixed", id: pendingFix.id, restored: pendingFix });
        return;
      }
      trackInput();
      if (pendingFix) {
        const { id, owner, from, to, rate } = pendingFix;
        fail(
          "任务、排期或可用人选已变化，未套用原固定投入。请重新选择并核对。" +
            ctx.label(id, true) +
            " · " +
            ctx.person(owner) +
            " · " +
            (from || "未填") +
            " 至 " +
            (to || "未填") +
            " · " +
            (rate || "未填") +
            " 人日/工作日",
        );
        return;
      }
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
  const restoreProject = React.useEffectEvent(() => {
    // Only an exact restoration may re-run the draft without a separate
    // review. This does not save anything or acknowledge a pending request.
    if (
      edit &&
      !saving &&
      base.day === day &&
      !receipt &&
      !unconfirmed &&
      !attempts.current.length &&
      JSON.stringify(base.data) === JSON.stringify(s.data)
    )
      void reset(true);
    else
      dialog.current
        ?.querySelector<HTMLButtonElement>(".studioFlash button:enabled")
        ?.focus();
  });
  const suspended = useRef(false);
  useLayoutEffect(() => {
    if (!available) {
      suspended.current = true;
      cancel.current?.();
      dialog.current?.querySelector("button")?.focus();
    } else if (suspended.current) {
      suspended.current = false;
      restoreProject();
    }
  }, [available]);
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
    if (interruptDrag() || saving) return;
    if (!available) {
      open();
      return;
    }
    if (panel) {
      closePanel();
      return;
    }
    if (inspector) {
      hideInspector();
      return;
    }
    if (connecting || chosen.length) {
      clear();
      setLinking(false);
      return;
    }
    if (protectExit || editing) {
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
    if (keep) {
      // Leave a single complete snapshot, also readable by older tabs.
      if (!cache(draft)) return;
      parkStudio();
    } else forgetDraft(key);
    dialog.current
      ?.querySelector("[data-draft]")
      ?.removeAttribute("data-draft");
    open();
  }
  function mergeRequests(id: string, target: string) {
    return assignmentRequests(
      ctx,
      [...(batches.get(id) ?? [id]), ...(batches.get(target) ?? [target])],
      draft.starts,
    );
  }
  function apply(command: Command, approved = false, origin = focus) {
    if (!enabled) return;
    try {
      const raw = command;
      command = captureIntent(raw, layout, ctx.project);
      const next = session.resolve(ctx, raw.kind === "move" ? raw : command);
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
      if (command.kind === "assign" && panel?.kind === "pick") closePanel(true);
      if (
        next === draft.project ||
        session.signature(draft.project) === session.signature(next)
      ) {
        clear();
        if (command.kind === "move") {
          date(undefined);
          say("日期和投入未变化，已保留原排期");
        }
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
        selected: id,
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
                  : followed,
                step: (draft.stepOffset ?? 0) + draft.actions.length + 1,
              }
            : followed,
        stepOffset:
          (draft.stepOffset ?? 0) + (dirty ? 0 : draft.actions.length),
        actions: [...(dirty ? draft.actions : []), recordResult(command, next)],
      });
      if (
        command.kind === "effort" ||
        (reassign && !(command.kind === "assign" && command.refit && baseStart))
      )
        date(currentStart);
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
        const result = command.refit
          ? revisedDates(
              ctx,
              session.board(next).data,
              command.ids,
              command.owner,
            )
          : null;
        const changes = result
          ? [result.range, result.loads].filter(Boolean).join(" · ")
          : dated
            ? "已排期的 " + dated + " 项保留原日期"
            : "";
        say(
          [
            "已分给 " + ctx.person(command.owner),
            changes,
            dated < command.ids.length ? "待排项可拖动或选择起点后落位" : "",
          ]
            .filter(Boolean)
            .join(" · "),
          result?.end,
        );
      }
      if (command.kind === "split")
        say(
          (command.mode === "all"
            ? "已解散，" + ids.length + " 项可独立排期"
            : "已将「" + ctx.label(command.id, true) + "」移出本组") +
            "，人选和日期不变，可撤销",
        );
      if (command.kind === "merge")
        say(
          "已合并 " +
            (next.studio?.batches.find((group) => group.includes(id))?.length ??
              0) +
            " 项，人选和日期不变，可撤销",
        );
      if (command.kind === "link" || command.kind === "unlink")
        say(
          (command.kind === "link" ? "已连接 " : "已解除依赖 ") +
            dependencyTaskLabel(ctx.label(command.id, true)) +
            " → " +
            dependencyTaskLabel(ctx.label(command.target, true)) +
            (command.kind === "unlink"
              ? "，可撤销"
              : linking
                ? "，可继续连线"
                : ""),
        );
      if (command.kind === "fix") say("已单独预留固定投入，批次移动不影响此项");
      if (command.kind === "effort")
        say(
          ctx.label(id, true) +
            " · 工作量 " +
            task(id).days +
            " → " +
            command.days +
            " 人日",
          session.board(next).model.items.get(id)?.end,
        );
      if (command.kind === "priority")
        say("已调整独立优先级，原特性树顺序和日期不变");
    } catch (e) {
      setSource("");
      fail(errorText(e));
    }
  }
  function openAssign(list: string[], entry?: AssignEntry) {
    if (!enabled) return;
    inspectItem(undefined);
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
    const bar =
      entry?.control === "owner" &&
      dialog.current
        ?.querySelector(
          '[data-studio-task="' + CSS.escape(entry.id) + '"] .studioBar',
        )
        ?.getBoundingClientRect();
    const dockLeft =
      !!bar &&
      bar.left > axis.size.left + 420 &&
      bar.right > axis.size.width - 430;
    show({ kind: "pick", ids: ordered, entry, dockLeft });
  }
  function pick(
    first: string,
    last: string,
    extend: boolean,
    append: boolean,
    final: boolean,
    tap = false,
  ) {
    // Only the current range can supply a Shift anchor. Opening an owner
    // or switching to feature selection ends the previous range.
    const anchor =
      panel?.kind === "pick" && panel.entry?.control === "pick"
        ? panel.entry.anchor
        : undefined;
    const origin = extend && anchor && ranks.has(anchor) ? anchor : first;
    const a = ranks.get(origin)!,
      b = ranks.get(last)!,
      list: string[] = [];
    for (let k = a; k >= 0 && k < layout.order.length; k += a <= b ? 1 : -1) {
      const id = layout.order[k];
      if (batches.has(id) || (ctx.blocked.get(id) && !fixed.has(id))) break;
      if (!fixed.has(id)) list.push(id);
      if (k === b) break;
    }
    // Taps toggle check marks within a selection. A group opened via its
    // owner is a reassignment, never a starting set for a new selection.
    const previous =
      panel?.kind === "pick" &&
      (append || (tap && !extend && panel.entry?.control === "pick")) &&
      !panel.ids.some((id) => batches.has(id))
        ? panel.ids
        : [];
    const all = new Set([...previous, ...list]);
    if (first === last && previous.includes(first)) {
      all.delete(first);
      // Explicitly removing this standalone item also withdraws its pending
      // assignment date. Merely working on another row does not.
      if (final && draft.starts?.has(first)) {
        const starts = new Map(draft.starts);
        starts.delete(first);
        updateStarts(starts);
        if (first === focus) date(undefined);
      }
    }
    const next = layout.order.filter((id) => all.has(id));
    selectMany(next);
    fail("");
    say("");
    if (final) {
      if (next.length)
        openAssign(next, {
          id: last,
          control: "pick",
          anchor: all.has(origin) ? origin : undefined,
        });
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
    if (!enabled || ctx.fixedBlock(id)) return;
    clear();
    setLinking(false);
    focusRow(id);
    show({ kind: "fixed", id });
  }
  function choose(id: string) {
    clear();
    focusRow(id);
    const prior = ctx.risks.get(id)?.rules;
    if (prior?.length)
      say(
        "前置 · " +
          prior.map((rule) => ctx.predecessorLabel(id, rule)).join("、") +
          " → " +
          dependencyTaskLabel(ctx.label(id, true)),
      );
  }
  function locateRisk(id: string) {
    const group = batches.get(id);
    if (group && collapsed.includes(group[0])) toggleBatch(group[0]);
    // Navigation hands focus to the destination row. Only dismissing the
    // risk list without making a choice should return to its opener.
    panelOpener.current = null;
    choose(id);
    goToDate(riskDate(view, id), id);
  }
  const inspect = React.useCallback(
    (pairs: ReadonlySet<string>) => show({ kind: "edges", pairs }),
    [],
  );
  function setStart(d: string) {
    inspectItem(undefined);
    interruptDrag();
    // A late receipt must not close the board over a new or cleared start,
    // even though the request is not a placement command yet.
    generation.current++;
    // Keep the active date control editable while the year is being typed.
    // Elsewhere an out-of-range date must behave like an explicit clear.
    const value = validDate(d) ? d : "";
    date({ value: d, month, manual: true });
    if (!baseStart) {
      updateStarts(new Map(draft.starts).set(ids[0], value));
    }
    fail("");
    say(
      value ? "选定 " + value + "，确认后调整日期" : "请选择完整的批次起点日期",
    );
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
    details(id, keyboard) {
      choose(id);
      inspectItem({ id, keyboard });
    },
    seek(id, d) {
      choose(id);
      goToDate(d, id);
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
    // A preview only changes the check marks. Restore those from the
    // pointer-down render, leaving any existing picker and search intact.
    cancelPick: () => selectMany(chosen),
    setStart: startEditable ? setStart : undefined,
    inspect,
  };
  function openPanel(next: Panel) {
    clear();
    setLinking(false);
    show(next);
  }
  function openTaskMenu(event: React.MouseEvent | React.KeyboardEvent) {
    if (panel || connecting || saving || !available) return;
    const row = (event.target as Element).closest<HTMLElement>(
      "[data-studio-task]",
    );
    const id = row?.dataset.studioTask;
    if (
      !row ||
      !id ||
      !ranks.has(id) ||
      row.classList.contains("studioPlaceholder")
    )
      return;
    event.preventDefault();
    interruptDrag();
    const source =
      (event.target as Element).closest<HTMLElement>("button:enabled") ??
      row.querySelector<HTMLElement>(".studioName")!;
    source.focus({ preventScroll: true });
    if (!enabled) {
      if (collapsed.includes(id)) toggleBatch(id);
      actions.details(id, true);
      return;
    }
    const bounds = source.getBoundingClientRect();
    const point =
      "clientX" in event && (event.clientX || event.clientY)
        ? { x: event.clientX, y: event.clientY }
        : { x: bounds.left, y: bounds.bottom };
    focusRow(id);
    openPanel({ kind: "manage", point });
  }
  function monthTo(m: string, day?: string) {
    if (!validDate(m + "-01")) return;
    interruptDrag();
    if (canMove) date(currentStart);
    axis.navigate(m, day);
    navigateMonth(m);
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
      : code(number) + " 组 · " + ids.length + " 项一起调整";
  const freezeNotice =
    canMove && !connecting && !chosen.length && ctx.freezeNotice;
  const status =
    error ||
    (startOutOfRange && "批次起点须在 2000-01-01 至 2099-12-31 之间") ||
    simulated.error ||
    freezeNotice ||
    [message, issue].filter(Boolean).join(" · ");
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
      { action: "沉浸排期 · " + project.name, previewDay: base.day },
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
          cache(draft);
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
  const eligible =
    !!focus && !missingSelection && enabled && !ctx.blocked.get(focus);
  const editEffort =
    eligible && !fixed.has(focus)
      ? () => {
          if (inspector) hideInspector();
          openPanel({ kind: "effort", id: focus });
        }
      : undefined;
  const fixedReason = item ? ctx.fixedBlock(focus) : "";
  // A timeline shortcut targets a stable task, including in a restored draft.
  // Open the same controls as a click in the board, never submit from the menu.
  const positionOnOpen = React.useEffectEvent(() => {
    if (missingSelection || !item || !available) return;
    const d = item.start;
    if (!modal.sub) {
      // Show the saved task without changing the month used for suggestions.
      if (d && !work(d, base.data.calendar)) showRest(true);
      if (d && (d < axis.win.first || d > axis.win.last)) axis.showFinish(d);
      seek({ day: d, row: focus });
      return;
    }
    if (d && !axis.win.dates.includes(d)) goToDate(d, focus);
    else seek({ day: d, row: focus });
    if (!enabled || !modal.at) return;
    if (modal.at === "link") actions.arm(focus);
    if (modal.at === "fixed" && eligible && fixed.has(focus)) fix(focus);
    if (modal.at === "assign") {
      const saved = original.studio?.batches.find(
        (group) => group.length > 1 && group.includes(focus),
      );
      if (!eligible || fixed.has(focus) || !sameBatch(saved ?? [focus]))
        say("草稿中的分组或排期已变化，请核对后重新选择");
      else actions.assign(focus);
    }
  });
  useLayoutEffect(() => {
    if (!boardReady || (!modal.sub && !resume)) return;
    // Only explicit operations (assign, link, fixed) need to open their
    // controls. Ordinary timeline entry and draft restore must not steal
    // the first key if focus moved while the board was being measured.
    const initial = document.activeElement;
    const frame = requestAnimationFrame(() => {
      if (modal.at) positionOnOpen();
      else if (document.activeElement === initial)
        flushSync(() => positionOnOpen());
    });
    return () => cancelAnimationFrame(frame);
  }, [boardReady, modal.sub, modal.at, resume]);
  const prev = layout.order[ranks.get(ids[0])! - 1],
    next = layout.order[ranks.get(ids.at(-1)!)! + 1];
  const folded = !!batch && collapsed.includes(batch[0]);
  const groupSummary = folded && focus === batch?.[0];
  // An anchor can be a rest day, or have no available capacity. Locate
  // the first actual booking in the same simulation that draws the bars.
  const trial = useMemo(() => {
    if (!ghost || pending) return;
    let first: { day: string; id: string } | undefined;
    for (const id of ids) {
      const day = view.model.items.get(id)?.slots[0]?.day;
      if (day && (!first || day < first.day)) first = { day, id };
    }
    return first;
  }, [ghost, pending, ids, view]);
  function showTrial() {
    if (!trial) return;
    interruptDrag();
    // Looking at the proposal must not move the scheduling origin, even
    // for a subsequent batch that has no manually entered date.
    if (axis.overview) axis.drill(trial.day);
    else if (trial.day < axis.win.first || trial.day > axis.win.last)
      axis.showFinish(trial.day);
    seek({ day: trial.day, row: folded ? ids[0] : trial.id });
  }
  const returningToPlace = useRef("");
  const locateUnplaced = React.useEffectEvent((id: string) => {
    if (id !== focus || !enabled) return;
    if (trial) showTrial();
    else seek({ day: "", row: folded ? ids[0] : focus });
  });
  useLayoutEffect(() => {
    const id = returningToPlace.current;
    if (!id || panel) return;
    returningToPlace.current = "";
    // The preview panel hides the ghost. Wait for its row and dates to
    // be drawn again, including when returning to a different batch.
    const frame = requestAnimationFrame(() => locateUnplaced(id));
    return () => cancelAnimationFrame(frame);
  }, [panel]);
  const merges =
    !canMove || missingSelection
      ? []
      : [prev, next].flatMap((id) => {
          if (
            !id ||
            fixed.has(id) ||
            ctx.blocked.get(id) ||
            task(id).owner !== item?.task.owner ||
            !!task(id).start !== !!item?.start
          )
            return [];
          const other = batches.get(id) ?? [id];
          const label =
            "和" +
            (id === prev ? "上方" : "下方") +
            (other.length > 1
              ? " " + code(ctx.numbers.get(id)!) + " 组"
              : "任务") +
            "合并";
          const conflict = draft.starts?.size
            ? mergeRequests(focus, id).conflict
            : undefined;
          return [{ id, label, count: ids.length + other.length, conflict }];
        });
  function expandForSelection() {
    clear();
    toggleBatch(ids[0]);
    say("已展开，请点击要单独调整的任务");
  }
  const linkedPreview = panel?.kind === "order" ? panel.next.studio!.order : [];
  if (!available) {
    const hasDraft = protectExit || editing;
    return (
      <dialog
        ref={mountDialog}
        aria-label="沉浸排期"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <div
          className="body"
          data-draft={hasDraft ? "studio" : undefined}
          data-save-pending={awaiting || undefined}
        >
          <p role="alert">项目已更改，请返回时间轴，或等待原项目恢复。</p>
          {hasDraft && (
            <p>未保存的修改仍保留在当前窗口。项目恢复后可继续核对。</p>
          )}
          {awaiting && <p>上次保存结果尚未确认，关闭不会撤回已发出的请求。</p>}
          <button className="btn" disabled={saving} onClick={close}>
            关闭
          </button>
        </div>
      </dialog>
    );
  }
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
        data-draft={protectExit || editing ? "studio" : undefined}
        data-save-pending={awaiting || undefined}
        aria-busy={saving}
        onContextMenu={openTaskMenu}
        onPointerDownCapture={(e) => {
          if (inspector && !(e.target as Element).closest(".studioInspector"))
            inspectItem(undefined);
        }}
        onKeyDownCapture={(e) => {
          if (e.nativeEvent.isComposing || e.defaultPrevented) return;
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            if (!e.repeat) openTaskMenu(e);
            return;
          }
          // A single held key can outlive the button that opened a panel.
          // In particular, preview moves focus to the save confirmation.
          if (
            e.repeat &&
            (e.key === "Enter" ||
              (e.key === " " && e.target instanceof HTMLButtonElement))
          ) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (e.key === "Escape") {
            // Cancel the drag before a focused search field clears its text.
            if (e.repeat || interruptDrag()) {
              e.preventDefault();
              e.stopPropagation();
            }
          } else if (
            e.key.startsWith("Arrow") ||
            ["Enter", " ", "+", "=", "-"].includes(e.key)
          ) {
            interruptDrag();
          }
        }}
      >
        <div
          className="studioMain"
          data-reviewing-edges={overlay === "edges" || undefined}
          onFocusCapture={(event) => {
            if (inspector && !(event.target as Element).closest(".studioName"))
              inspectItem(undefined);
          }}
        >
          <div className="studioTop" inert={blocked}>
            <div className="studioFlex studioTitle">
              <PanelLeft />
              <strong>排期助手</strong>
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
            <div className="studioFlash" role="alert" inert={blocked}>
              {newerVersion ||
                (confirmedPrefix.length
                  ? "上次提交已保存，请核对后续修改。"
                  : verificationFailed &&
                      awaiting &&
                      s.revision === base.revision
                    ? "暂时无法核对上次保存。请保留当前页面，联网后再核对。"
                    : "计划或日期已更新，请重新核对。")}
              {editing && "未应用的" + editing + "仅保留在当前页面。"}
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
          <div className="studioTools studioFlex" inert={blocked}>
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
                  monthTo(day.slice(0, 7), day);
                  if (!work(day, base.data.calendar)) showRest(true);
                  seek({ day });
                }}
              >
                今天
              </button>
              <span className="studioStats">
                {layout.order.length} 项 · {layout.batches.length} 组 ·{" "}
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
                inert={blocked}
                enabled={enabled}
                focus={missingSelection ? "" : focus}
                pickEntry={panel?.kind === "pick" ? panel.entry?.id : undefined}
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
            <div className="studioBottom studioFlex" inert={blocked}>
              <div
                className="studioSummary"
                role={missingSelection ? "alert" : undefined}
              >
                <b className={trial ? "studioTrialHeading" : undefined}>
                  <span>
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
                        : missingSelection
                          ? "请重新选择任务"
                          : batchText +
                            "　" +
                            ctx.person(item.task.owner) +
                            (stages ? "　" + stages : "")}
                  </span>
                  {trial && (
                    <button
                      type="button"
                      title={"定位首次投入日 " + trial.day + "，不改变起点"}
                      onClick={showTrial}
                    >
                      查看试排
                    </button>
                  )}
                </b>
                {trial ? (
                  <small className="studioTrialDates">
                    <span>{groupSummary ? "整组" : ctx.label(focus)}</span>
                    <span>
                      {!work(start, ctx.data.calendar) &&
                        md(start) + " 休息 · "}
                      首次投入 {md(trial.day)} · 预计完成 {md(previewEnd)}
                    </span>
                  </small>
                ) : (
                  <small>
                    {connecting
                      ? "点选两项或拖出依赖，前置始终排在上方"
                      : chosen.length
                        ? studioRanges(layout.order, chosen).length +
                          " 个连续区间"
                        : missingSelection
                          ? "原选中任务已移出项目"
                          : (groupSummary ? "整组" : ctx.label(focus)) +
                            (batch &&
                            !folded &&
                            view.model.items.get(focus)?.start
                              ? "　这项 " +
                                md(view.model.items.get(focus)!.start) +
                                " – " +
                                md(view.model.items.get(focus)!.end)
                              : "") +
                            (previewStart
                              ? "　" +
                                (batch && !groupSummary ? "整组 " : "") +
                                (ghost ? "预计 " : "") +
                                md(previewStart) +
                                " – " +
                                md(previewEnd ?? "")
                              : "")}
                  </small>
                )}
              </div>
              {!connecting &&
                !chosen.length &&
                !missingSelection &&
                item.task.owner &&
                !fixed.has(focus) && (
                  <div className="studioQuick">
                    {batch && (
                      <button
                        className="btn"
                        disabled={!enabled}
                        title={
                          folded
                            ? "展开后选择要调整的任务"
                            : "把「" +
                              ctx.label(focus, true) +
                              "」移出组，保留人选和日期"
                        }
                        onClick={() =>
                          folded
                            ? expandForSelection()
                            : apply({
                                kind: "split",
                                id: focus,
                                mode: "detach",
                              })
                        }
                      >
                        {folded ? "展开选任务" : "单独排期"}
                      </button>
                    )}
                    {merges.map(({ id, label, count, conflict }) => (
                      <button
                        key={id}
                        disabled={!enabled || !!conflict}
                        title={conflict || label + "，共 " + count + " 项"}
                        className="btn studioJoin"
                        onClick={() =>
                          apply({ kind: "merge", id: focus, target: id })
                        }
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      className="btn"
                      disabled={!eligible}
                      onClick={() => actions.assign(focus)}
                    >
                      {batch ? "整组换人" : "换人"}
                    </button>
                  </div>
                )}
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
                <div
                  className="studioFlex studioOps"
                  data-group={batch ? true : undefined}
                >
                  <button
                    className="btn"
                    data-placement={canMove || undefined}
                    disabled={!enabled || missingSelection}
                    aria-label={batch ? "管理批次" : "单项操作"}
                    title={batch ? "更多操作，包括解散" : "更多操作"}
                    onClick={() => openPanel({ kind: "manage" })}
                  >
                    <Ellipsis />
                  </button>
                  {fixed.has(focus) ? (
                    <button
                      className="btn"
                      onClick={() => fix(focus)}
                      disabled={!eligible || !!fixedReason}
                      title={fixedReason || undefined}
                    >
                      编辑固定投入
                    </button>
                  ) : canMove ? (
                    <>
                      <input
                        type="date"
                        aria-label="批次起点"
                        min="2000-01-01"
                        max="2099-12-31"
                        aria-invalid={startOutOfRange || undefined}
                        data-proposed={
                          (startValid && start !== baseStart) || undefined
                        }
                        onKeyDown={(e) => {
                          if (
                            e.key === "Enter" &&
                            !e.nativeEvent.isComposing &&
                            placementEnabled
                          ) {
                            e.preventDefault();
                            place(start);
                          }
                        }}
                        value={start}
                        disabled={!startEditable}
                        onChange={(e) => actions.setStart?.(e.target.value)}
                      />
                      <button
                        className={
                          !baseStart || baseStart !== start ? "primary" : "btn"
                        }
                        disabled={!placementEnabled}
                        title={
                          baseStart
                            ? "从所选日期开始，保留原来的逐日投入"
                            : "将虚线显示的日期加入草稿"
                        }
                        onClick={() => place(start)}
                      >
                        {baseStart ? "整体平移" : "确认落位"}
                      </button>
                      {!!baseStart && (
                        <button
                          className="btn"
                          disabled={!placementEnabled}
                          title="从所选日期开始，按负责人每天剩余的人力重新分配工作"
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
            inert={blocked}
            className={
              "studioStatus studioFlex" +
              (error || startOutOfRange || freezeNotice ? " hasMessage" : "") +
              (error ||
              startOutOfRange ||
              issue ||
              simulated.error ||
              freezeNotice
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
                    : window.matchMedia("(pointer: coarse)").matches
                      ? "点按划选可多选，拖动可连续选。点「…」管理分组。"
                      : "点任务名看详情，点负责人换人，拖任务条改期。右键可解散分组。"
                  : "只读 · 可查看排期、人力与前后依赖。")}
            </span>
            {finishDay &&
              !error &&
              !simulated.error &&
              !freezeNotice &&
              (finishDay < axis.win.first || finishDay > axis.win.last) && (
                <button
                  onClick={() => {
                    axis.showFinish(finishDay);
                    seek({ day: finishDay });
                  }}
                >
                  查看完工日
                </button>
              )}
          </div>
        </div>
        {inspector &&
          !panel &&
          inspector.id === focus &&
          !missingSelection &&
          !connecting &&
          !chosen.length && (
            <TaskInspector
              key={focus}
              ctx={ghost && !pending ? view : ctx}
              provisional={ghost && !pending}
              id={focus}
              keyboard={inspector.keyboard}
              close={hideInspector}
              effort={editEffort}
              owner={
                eligible && !fixed.has(focus)
                  ? () => actions.assign(focus)
                  : undefined
              }
              date={
                startEditable
                  ? () => {
                      inspectItem(undefined);
                      dialog.current
                        ?.querySelector<HTMLInputElement>(
                          '.studioOps input[type="date"]',
                        )
                        ?.focus();
                    }
                  : fixed.has(focus) && eligible
                    ? () => fix(focus)
                    : undefined
              }
              relations={() => {
                hideInspector();
                show({
                  kind: "edges",
                  fromTask: true,
                  pairs: new Set(
                    ctx.edges
                      .filter((e) => e.id === focus || e.target === focus)
                      .map(wireKey),
                  ),
                });
              }}
            />
          )}
        {panel?.kind === "manage" && item && (
          <>
            <div
              className={"studioScrim" + (panel.point ? " transparent" : "")}
              onContextMenu={(e) => {
                e.preventDefault();
                closePanel();
              }}
              onClick={() => closePanel()}
            />
            <TaskMenu
              ctx={ctx}
              id={focus}
              point={panel.point}
              folded={folded}
              previous={prev}
              next={next}
              merges={merges}
              close={() => closePanel(true)}
              enabled={enabled}
              details={() => {
                panelOpener.current = null;
                actions.details(focus, true);
              }}
              expand={expandForSelection}
              assign={() => actions.assign(focus)}
              editEffort={editEffort}
              editDate={
                startEditable
                  ? () => {
                      const control =
                        dialog.current?.querySelector<HTMLElement>(
                          '.studioOps input[type="date"]',
                        );
                      if (control) panelOpener.current = { control, row: null };
                      clear();
                    }
                  : undefined
              }
              planFixed={() => fix(focus)}
              link={() => {
                clear();
                setSource(focus);
              }}
              apply={apply}
              error={error || saveError || ""}
            />
          </>
        )}
        {panel && panel.kind !== "manage" && (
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
              className={
                "studioPanel " +
                panel.kind +
                (panel.kind === "pick" && panel.dockLeft ? " dockLeft" : "")
              }
              role="region"
              aria-label="试排操作"
            >
              <div className="studioFlex panelTitle">
                <strong>
                  {
                    {
                      pick: "选择负责人",
                      features: "按特性选择执行项",
                      effort: "改工作量",
                      fixed:
                        panel.kind === "fixed" &&
                        "固定投入 · " + ctx.label(panel.id, true),
                      changes: "保存前核对",
                      restart: "退出沉浸排期",
                      rebase: "重新试排",
                      rebaseOrder: "核对连线引起的调序",
                      receipt: "之前撤销的操作已保存",
                      edges:
                        ghost && !pending
                          ? "前置依赖 · 尚未确认落位"
                          : "前置依赖",
                      order: "先调整优先级",
                      risks: ghost ? "试排风险 · 尚未确认落位" : "需核对的排期",
                    }[panel.kind]
                  }
                </strong>
                <button
                  className="icon"
                  aria-label="关闭操作面板"
                  disabled={saving}
                  onClick={() => closePanel(true)}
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
                    focusSearch={panel.entry?.control === "owner"}
                    key={
                      panel.entry?.control === "pick"
                        ? "pick"
                        : JSON.stringify(panel.ids)
                    }
                    picking={panel.entry?.control === "pick"}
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
                    key={panel.id}
                    ctx={ctx}
                    id={panel.id}
                    month={month}
                    restored={panel.restored}
                    onEdit={trackInput}
                    apply={apply}
                  />
                )}
                {panel.kind === "effort" && (
                  <EffortForm
                    key={panel.id}
                    ctx={ctx}
                    id={panel.id}
                    restored={panel.restored}
                    onEdit={trackInput}
                    apply={apply}
                    cancel={() => closePanel(true)}
                  />
                )}
                {panel.kind === "features" && (
                  <FeatureSelection ctx={ctx} onChoose={openAssign} />
                )}
                {panel.kind === "edges" && (
                  <Relations
                    ctx={view}
                    pairs={panel.pairs}
                    fromTask={panel.fromTask}
                    enabled={enabled}
                    apply={apply}
                  />
                )}
                {panel.kind === "risks" && (
                  <RiskList ctx={view} choose={locateRisk} />
                )}
                {panel.kind === "changes" && !changed && (
                  <>
                    <p role="status">已恢复原排期，没有需要保存的改动。</p>
                    <div className="studioActions">
                      <button
                        className="primary"
                        onClick={() => closePanel(true)}
                      >
                        返回排期
                      </button>
                    </div>
                  </>
                )}
                {panel.kind === "changes" && changed && (
                  <Changes
                    original={session.board(original)}
                    ctx={ctx}
                    disabled={!enabled}
                    onReturnToPlace={(id) => {
                      panelOpener.current = null;
                      returningToPlace.current = id;
                      choose(id);
                    }}
                    pendingShift={
                      placementEnabled &&
                      baseStart &&
                      startDate?.manual &&
                      start !== baseStart
                        ? {
                            label:
                              ids.length > 1
                                ? batchText
                                : ctx.label(focus, true),
                            from: baseStart,
                            to: start,
                            reassignmentOnly:
                              ids.length === 1 &&
                              draft.actions.every(
                                (step) =>
                                  step.kind === "assign" &&
                                  !step.refit &&
                                  step.ids.length === 1 &&
                                  step.ids[0] === focus,
                              ),
                            apply() {
                              // Shift through the same validation and undo
                              // path as the board, then show the actual draft.
                              place(start);
                              show({ kind: "changes" });
                            },
                          }
                        : undefined
                    }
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
                {panel.kind === "restart" && (
                  <>
                    <p>
                      {confirmedPrefix.length
                        ? "上次提交已保存，关闭只会放弃后续草稿。"
                        : unconfirmed
                          ? "上次保存结果尚未确认，退出不会撤回已发出的请求。"
                          : "当前草稿尚未写入正式计划。"}
                      {editing
                        ? editing + "尚未应用，退出会丢失表单输入。"
                        : !cached
                          ? "未能完整暂存，关闭页面后无法恢复。"
                          : cached && !stale
                            ? "保留后可在本标签页重新打开，版本或日期变化后不自动恢复。"
                            : "关闭后无法自动恢复，请先核对更改。"}
                    </p>
                    <div className="studioActions">
                      <button className="btn red" onClick={() => exit(false)}>
                        {dirty ? "放弃草稿" : "确认退出"}
                      </button>
                      {cached && !stale && !editing && (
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
                      {confirmedPrefix.slice(divergedAt).map((cmd, i) => (
                        <li key={i}>
                          第 {(receipt?.stepOffset ?? 0) + divergedAt + i + 1}{" "}
                          步 · {receiptAction(cmd, ctx.label)}
                        </li>
                      ))}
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
                      {editing &&
                        "重算后请核对未应用的" +
                          editing +
                          "。放弃草稿会清除表单输入。"}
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
