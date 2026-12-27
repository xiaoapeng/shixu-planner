import { phaseRangeProblem } from "../domain/phaseBand";
import { MarkerRows } from "./MarkerRows";
import {
  markerError,
  readyMarkers,
  suggestDate,
  type MarkerBatch,
  type MarkerKind,
} from "./markerDraft";
import { historyKeys } from "./shortcuts";
import { useDraftUndo } from "./useDraftUndo";
import { projectBaseline, baselineNode } from "../domain/baselines";
import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2, X, Undo2, Redo2 } from "lucide-react";
import { issueDraft } from "../integrations/issues";
import { Description } from "./Description";
import { DraftReview, useDraft } from "./DraftReview";
import "./DraftReview.css";
import { applyNodeDraft, draftTarget, nodeKind, taskToSave } from "./draft";
import { canMoveTo, indexTree, type TreeNode } from "../domain/tree";
import { pathOf } from "../domain/treeActions";
import { varianceLabel } from "../domain/timeline";
import { PhaseSummary } from "./PhaseFields";
import { DependencyFields, useRelatedEditor } from "./Dependencies";
import { Staffing, SkillFields } from "./Staffing";
import { phaseRate } from "../domain/overhead";
import { taskMeasure } from "./taskLabels";
import { canSeeExecution, duplicateNames } from "./Binding";
import { executionLabel } from "../domain/execution";
import { Allocation } from "./Allocation";
import { DeliveryChoice, DeliveryOptions } from "./DualDelivery";
import {
  defaultDelivery,
  deliveryWarning,
  initialRepairs,
  repairBalance,
} from "./deliveryDraft";
import { usePlan, Colors, Dialog, Select, ErrorLine } from "./common";
import {
  add,
  compareDue,
  containers,
  forecastDue,
  duration,
  MAX_WORKDAYS,
  DESCRIPTION_LIMIT,
  schedule,
  type Project,
  type Feature,
  type Task,
  type Person,
  type Mark,
} from "../domain/plan";
import { uid, today } from "../runtime";
const nodeKinds = ["L1", "L2", "L3", "子任务"];

function KindField({
  value,
  change,
}: {
  value: string;
  change: (kind: string) => void;
}) {
  const [typing, setTyping] = useState(false);
  const custom = typing || !nodeKinds.includes(value);
  return (
    <>
      <label>
        节点类型
        <Select
          value={custom ? "" : value}
          onChange={(e) => {
            setTyping(!e.target.value);
            change(e.target.value);
          }}
        >
          {nodeKinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
          <option value="">自定义</option>
        </Select>
      </label>
      {custom && (
        <label>
          自定义类型
          <input
            required
            maxLength={20}
            value={value}
            placeholder="1–20 个字符"
            onChange={(e) => change(e.target.value)}
          />
        </label>
      )}
    </>
  );
}

function OwnerField({
  value,
  change,
}: {
  value: string;
  change: (owner: string) => void;
}) {
  const { s, m } = usePlan();
  const duplicates = duplicateNames(s.data.people);
  return (
    <label>
      负责人
      <Select value={value} onChange={(e) => change(e.target.value)}>
        <option value="">未指派</option>
        {value && !m.people.has(value) && (
          <option value={value} disabled>
            原负责人已移除
          </option>
        )}
        {s.data.people.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} · {a.rate}
            {duplicates.has(a.name) && " · " + a.id}
          </option>
        ))}
      </Select>
    </label>
  );
}

function subtreeSize(node: TreeNode): number {
  return (
    1 + node.children.reduce((total, child) => total + subtreeSize(child), 0)
  );
}

function DateField({
  value,
  onChange,
  required = false,
  max = "2099-12-31",
}: {
  value: string;
  onChange: (d: string) => void;
  required?: boolean;
  max?: string;
}) {
  return (
    <input
      type="date"
      min="2000-01-01"
      max={max}
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
// Match the single-column breakpoint in allocation.css, including small tablets.
const stackedQuery = "(max-width: 830px)";
function observeStacked(onChange: () => void) {
  const media = window.matchMedia(stackedQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
export function Editor() {
  const stacked = React.useSyncExternalStore(
    observeStacked,
    () => window.matchMedia(stackedQuery).matches,
    () => false,
  );
  const {
    s,
    p,
    modal: { kind, id, sub, at },
    open,
    edit,
    manager,
    m,
    change,
    project,
  } = usePlan();
  const [err, error] = useState(""),
    [deletionRevision, remove] = useState<number | null>(null),
    [busy, wait] = useState(false);
  const deleting = deletionRevision !== null;
  const [expanded, setExpanded] = useState(false);
  const returnTo = useRef<{
    button: HTMLButtonElement;
    offset: number;
    scroll: number;
    pinned: boolean;
  } | null>(null);
  function expand(button: HTMLButtonElement | null) {
    // The phone tab can open fullscreen before Description has even mounted.
    const dialog = button?.closest("dialog");
    if (button && dialog) {
      returnTo.current = {
        button,
        scroll: dialog.scrollTop,
        pinned: !!button.closest(".plannerHead"),
        offset:
          button.getBoundingClientRect().top -
          dialog.getBoundingClientRect().top,
      };
    }
    setExpanded(!!button);
  }
  useLayoutEffect(() => {
    if (expanded || !returnTo.current) return;
    const { button, offset, scroll, pinned } = returnTo.current;
    returnTo.current = null;
    const dialog = button.closest("dialog");
    if (!dialog?.open) return;
    // The fields above the tab may have moved while the document was open.
    button.focus({ preventScroll: true });
    if (pinned) {
      dialog.scrollTop = scroll;
      return;
    }
    dialog.scrollTop +=
      button.getBoundingClientRect().top -
      dialog.getBoundingClientRect().top -
      offset;
  }, [expanded]);
  const close = () => {
    if (expanded) expand(null);
    else if (!busy) open();
  };
  const allowed =
    kind === "person" ? manager : kind === "project" && !id ? manager : edit;
  const general = s.featureTree === true;
  const tree = useMemo(() => indexTree(p), [p]);
  const current = id ? tree.byId.get(id) : undefined;
  const [type, setType] = useState(kind),
    [selection, setParent] = useState(() =>
      id
        ? (current?.parentId ?? "")
        : general
          ? (sub ?? "")
          : sub || p.features[0]?.id || "",
    );
  const parent = !general && type === "feature" ? "" : selection;
  const [origin] = useState({
    revision: s.revision,
    group: s.id,
    user: s.me.id,
    project: p.id,
    parent,
    general,
    resources: s.resources,
    phaseDeadlines: s.phaseDeadlines,
    dualDelivery: s.dualDelivery,
    allowed,
  });
  const updated = origin.revision !== s.revision;
  const isFeature = type === "feature" || type === "task";
  const latestTask =
    type === "task" && id
      ? draftTarget(p, origin.project, id, origin.parent)
      : undefined;
  const latestL2 =
    type === "feature" && id
      ? draftTarget(p, origin.project, id, origin.parent, "feature")
      : undefined;
  const unavailable =
    origin.group !== s.id ||
    origin.user !== s.me.id ||
    (type !== "person" &&
      !(type === "project" && !id) &&
      origin.project !== p.id) ||
    (id && isFeature && !latestTask && !latestL2);
  const modeChanged =
    isFeature &&
    (origin.general !== general ||
      origin.resources !== s.resources ||
      origin.phaseDeadlines !== s.phaseDeadlines ||
      origin.dualDelivery !== s.dualDelivery);
  const can = allowed && !unavailable && !modeChanged;
  const options = type === "phase" ? p.phases : p.marks;
  const taskDraft = useDraft<Task>(latestTask, () => ({
    id: uid(),
    name: "",
    owner: "",
    days: 3,
    ...(s.dualDelivery && p.dualDefault
      ? { delivery: defaultDelivery(3) }
      : {}),
    rate: 1,
    start: at === "staffing" ? "" : at || "",
  }));
  const featureDraft = useDraft<Feature>(latestL2, () => ({
    id: uid(),
    name: "",
    color: p.features.length % 7,
    tasks: [],
  }));
  const { draft: task } = taskDraft;
  const [repairFocus, focusRepair] = useState<{
    index: number;
    profile?: number[];
  }>();
  const canRepair = can && !deleting && !busy && !task.actual && !task.locked;
  function openRepair(day: string) {
    const d = task.delivery;
    if (!canRepair || !d) return;
    const index =
      scheduleInfo.timeline.findIndex((slot) => slot.day === day) -
      scheduleInfo.timeline.findIndex(
        (slot) => slot.day > scheduleInfo.release,
      );
    if (index < 0) return;
    const profile = d.profile ?? initialRepairs(task, s.data.calendar);
    if (d.strategy !== "custom")
      T({ ...task, delivery: { ...d, strategy: "custom", profile } });
    focusRepair({ index, profile });
  }
  const [separateEstimate, estimateSeparately] = useState(false);
  // Only the saved assignee can confer access. A local draft may name anyone.
  const execution =
    !unavailable && latestTask && canSeeExecution(s, latestTask, edit)
      ? latestTask
      : undefined;
  const progress =
    execution && s.work?.progress.find((v) => v.task === execution.id);
  // Switching modes is reversible while the current draft is still based on the same revision.
  const [previousModes, remember] = useState<{
    revision: number;
    effort?: Task;
    wait?: Task;
    start?: string;
  }>({ revision: s.revision });
  function switchMode(mode: Task["mode"]) {
    const previous =
      previousModes.revision === s.revision
        ? previousModes
        : { revision: s.revision };
    const snapshot = {
      ...previous,
      ...(!task.mode ? { effort: task } : {}),
      ...(task.mode === "wait" ? { wait: task } : {}),
      ...(task.mode !== "unknown" ? { start: task.start } : {}),
    };
    remember(snapshot);
    T({
      ...task,
      mode,
      start: mode === "unknown" ? "" : (snapshot.start ?? ""),
      days: mode ? 0 : snapshot.effort?.days || 3,
      rate: mode ? 1 : snapshot.effort?.rate || 1,
      profile: mode ? undefined : snapshot.effort?.profile,
      delivery: mode ? undefined : snapshot.effort?.delivery,
      waitDays: mode === "wait" ? snapshot.wait?.waitDays || 1 : undefined,
      waitUnit: mode === "wait" ? snapshot.wait?.waitUnit || "work" : undefined,
    });
  }
  const { draft: l2 } = featureDraft;
  const active = type === "task" ? taskDraft : featureDraft;
  const [person, setPerson] = useState<Person>(
    () =>
      m.people.get(id || "") || {
        id: uid(),
        name: "",
        role: "",
        color: s.data.people.length % 7,
        rate: 1,
        windows: [],
      },
  );
  const [mark, setMark] = useState<Mark>(
    () =>
      options.find((v) => v.id === id) || {
        id: uid(),
        name: "",
        date: at || p.from,
        color: options.length % 7,
      },
  );
  const [proj, setProj] = useState<Project>(() =>
    id
      ? p
      : {
          id: uid(),
          name: "",
          from: today(),
          to: add(today(), 60),
          features: [],
          phases: [],
          marks: [],
        },
  );
  const [preset, setPreset] = useState(true);
  const creatingMarker =
    !id && (type === "phase" || type === "mark") ? type : undefined;
  const [batch, setBatch] = useState<MarkerBatch>(() => {
    const rows: MarkerBatch = { phase: [], mark: [] };
    if (creatingMarker)
      rows[creatingMarker].push({
        ...mark,
        date: at || suggestDate(creatingMarker, p, [], s.data.calendar),
      });
    return rows;
  });
  const phases = readyMarkers(batch.phase),
    marks = readyMarkers(batch.mark);
  const additions = phases.length + marks.length;
  const markerProject = type === "project" ? proj : p;
  const title = (
    {
      task: general ? "执行项" : "L3 特性",
      feature: general ? "汇总节点" : "L2 特性",
      phase: "项目阶段",
      mark: "里程碑",
      person: "成员",
      project: "项目",
    } as Record<string, string>
  )[type];
  const obj =
    type === "task"
      ? task
      : type === "feature"
        ? l2
        : type === "person"
          ? person
          : type === "project"
            ? proj
            : mark;
  const scheduleInfo = schedule(task, s.data.calendar);
  const [tab, showTab] = useState(at === "staffing" ? 3 : 0);
  function goToPanel(index: 2 | 3) {
    const dialog = formRef.current?.closest("dialog");
    showTab(index);
    if (!dialog) return;
    dialog.scrollTop = 0;
    dialog
      .querySelectorAll<HTMLButtonElement>(".taskTabs button")
      [index]?.focus({ preventScroll: true });
  }
  const descriptionTab = tab === 1;
  const formRef = useRef<HTMLFormElement>(null);
  // Keep one chronological history for a form, including changes made in
  // child panels. Markdown has its own undo manager and is never replayed.
  const history = useDraftUndo(
    {
      task,
      l2,
      person,
      mark,
      proj,
      batch,
      selection,
      type,
      preset,
      previousModes,
      tab,
    },
    (entry) => {
      error("");
      setBatch(entry.batch);
      if (isFeature) {
        const description = active.draft.description;
        taskDraft.update({ ...entry.task, description });
        featureDraft.update({ ...entry.l2, description });
        setType(entry.type);
        setParent(entry.selection);
        remember(entry.previousModes);
        showTab(entry.tab);
      } else if (type === "person") setPerson(entry.person);
      else if (type === "project") {
        setProj(entry.proj);
        setPreset(entry.preset);
      } else setMark(entry.mark);
    },
    {
      root: formRef,
      scope: JSON.stringify([s.id, s.me.id, s.revision, active.conflicts]),
      enabled:
        can &&
        !deleting &&
        !expanded &&
        !descriptionTab &&
        !busy &&
        (!updated || isFeature) &&
        !active.conflicts.length,
    },
  );
  function track<V>(write: (v: V) => void) {
    return (value: V) => {
      history.record();
      write(value);
    };
  }
  const T = track(taskDraft.update),
    L = track(featureDraft.update),
    P = track(setPerson),
    Q = track(setProj),
    M = track(setMark);
  const undoRepair =
    history.canUndo &&
    history.previous?.task.delivery?.strategy === "custom" &&
    history.previous.task.delivery.profile !== task.delivery?.profile
      ? history.undo
      : undefined;
  const undoAllocation =
    history.canUndo && history.previous?.task.profile !== task.profile
      ? history.undo
      : undefined;
  // Existing nested data is preserved. Only new markers join this draft.
  const input =
    type === "project"
      ? [
          proj.name,
          proj.from,
          proj.to,
          proj.freezeUntil,
          !!proj.dualDefault,
          preset,
        ]
      : type === "person"
        ? { ...person, skills: person.skills ?? [] }
        : obj;
  const [initial] = useState(input);
  const dirty =
    additions > 0 ||
    (isFeature
      ? active.dirty ||
        ((general || type === "task") && parent !== origin.parent)
      : JSON.stringify(input) !== JSON.stringify(initial));
  const parents = useMemo(
    () =>
      isFeature
        ? tree.rows
            .filter(
              (n) => n.feature && (!general || canMoveTo(tree, id ?? "", n.id)),
            )
            .map((n) => ({
              id: n.id,
              path: general ? pathOf(tree, n.id) : n.name,
            }))
        : [],
    [isFeature, tree, general, id],
  );
  const parentMissing =
    isFeature &&
    (parent
      ? !parents.some((n) => n.id === parent)
      : !general && type === "task");
  const ownerMissing =
    isFeature && !!active.draft.owner && !m.people.has(active.draft.owner);
  const tooLong =
    isFeature &&
    !deleting &&
    (active.draft.description?.length ?? 0) > DESCRIPTION_LIMIT;
  const phaseUsers = useMemo(
    () =>
      type === "phase" && id
        ? s.data.projects.flatMap((q) =>
            [...q.features, ...containers(q).flatMap((f) => f.tasks)].flatMap(
              (n) => {
                const uses = [
                  n.predecessors?.some((e) => e.id === id) && "阶段条件",
                  n.phaseDeadline?.id === id && "阶段截止",
                ].filter(Boolean);
                return uses.length
                  ? [q.name + " / " + n.name + "（" + uses.join("、") + "）"]
                  : [];
              },
            ),
          )
        : [],
    [s.data.projects, type, id],
  );
  const linkedOverheads =
    deleting && id && (type === "person" || type === "phase")
      ? (type === "person" ? s.data.projects : [p]).flatMap((project) =>
          (project.overheads ?? [])
            .filter((entry) =>
              type === "person"
                ? entry.owner === id
                : entry.phaseId === id || phaseRate(entry, id) > 0,
            )
            .map((entry) => ({ project: project.name, ...entry })),
        )
      : [];
  const blocked =
    (deleting && phaseUsers.length > 0) ||
    linkedOverheads.length > 0 ||
    tooLong ||
    !can ||
    busy ||
    !!active.conflicts.length ||
    (!isFeature && updated) ||
    (deleting && deletionRevision !== s.revision) ||
    (!deleting && (parentMissing || ownerMissing));
  const due = forecastDue(task, scheduleInfo.end);
  const source = projectBaseline(s, p);
  const target = id && isFeature ? baselineNode(source, id) : undefined;
  const baseline = target?.due ?? "";
  const sourceLabel =
    source &&
    (source.revision === p.review?.original ? "立项" : "批准") +
      "基线 V" +
      source.revision;
  const baselineSummary = source && id && isFeature && (
    <div className="summaryOwners">
      <small>{sourceLabel}</small>
      <strong>
        {target?.relation === "added" ? "基线后新增" : baseline || "基线未排期"}
      </strong>
    </div>
  );
  const comparison = compareDue(
    baseline,
    due,
    source?.calendar ?? s.data.calendar,
  );
  const { delta } = comparison;
  const label = !can ? "查看" : id ? "编辑" : "新建";
  function switchLevel(next: "task" | "feature") {
    if (type === next) return;
    const {
      name,
      description,
      kind,
      predecessors,
      milestoneId,
      phaseDeadline,
    } = active.draft;
    const shared = {
      name,
      description,
      ...(general ? { kind, predecessors, milestoneId, phaseDeadline } : {}),
    };
    if (next === "task") T({ ...task, ...shared });
    else
      L({
        ...l2,
        ...shared,
        ...(general ? { owner: undefined } : {}),
      });
    setType(next);
  }
  function nameChange(v: string) {
    if (type === "task") T({ ...task, name: v });
    else if (type === "feature") L({ ...l2, name: v });
    else if (type === "person") P({ ...person, name: v });
    else if (type === "project") Q({ ...proj, name: v });
    else M({ ...mark, name: v });
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (blocked || expanded) return;
    if (!deleting && (type === "project" || creatingMarker)) {
      if (creatingMarker && !additions) return;
      for (const k of ["phase", "mark"] as const) {
        const invalid = batch[k].find((v) =>
          markerError(k, markerProject, batch[k], v),
        );
        if (invalid) {
          const field = formRef.current?.querySelector<HTMLInputElement>(
            '[data-new-marker="' + invalid.id + '"] input[type=date]',
          );
          field?.focus({ preventScroll: true });
          field?.closest(".newMarker")?.scrollIntoView({ block: "center" });
          return;
        }
      }
    }
    if (isFeature && !deleting && !nodeKind(active.draft).trim())
      return error("请输入 1–20 个字符的节点类型");
    // Inactive panels unmount their inputs. Recheck both offsets before saving.
    if (isFeature && !deleting) {
      const invalid = (v: number) =>
        !Number.isSafeInteger(v) || v < 0 || v > 365;
      const issue = phaseRangeProblem(
        active.base,
        active.draft,
        s.data,
        parent,
      );
      const end = active.draft.phaseDeadline;
      if (
        issue ||
        (end && invalid(end.advance)) ||
        active.draft.predecessors?.some((e) => invalid(e.lag))
      ) {
        if (type === "task") goToPanel(2);
        else
          formRef.current
            ?.querySelector("details.summaryDependencies")
            ?.setAttribute("open", "");
        return error(issue || "请在「依赖」中填写 0–365 之间的整数工作日。");
      }
    }
    if (
      type === "project" &&
      !deleting &&
      proj.phases.some((v) => v.date < proj.from || v.date > proj.to)
    )
      return error("已有阶段超出新的项目周期，请先调整阶段开始日期");
    if (type === "task" && !deleting && deliveryWarning(task)) {
      showTab(0);
      if (
        task.delivery?.strategy === "custom" &&
        repairBalance(task.delivery) !== 0 &&
        !deliveryWarning(task, false)
      ) {
        const form = e.currentTarget;
        requestAnimationFrame(() =>
          form.querySelector(".repairFix")?.scrollIntoView({ block: "center" }),
        );
        return error("");
      }
      return error(deliveryWarning(task));
    }
    if (type === "project" && proj.to < proj.from)
      return error("结束日期不能早于开始日期");
    if (
      type === "person" &&
      deleting &&
      ([...m.items.values()].some((i) => i.task.owner === id) ||
        s.data.projects.some((q) => q.features.some((f) => f.owner === id)))
    )
      return error("该成员仍负责部分特性，请先重新指派");
    if (
      type === "person" &&
      person.windows.some(
        (w, i) =>
          w.from > w.to ||
          person.windows.some(
            (a, j) => i !== j && a.to >= w.from && a.from <= w.to,
          ),
      )
    )
      return error("时段有重叠或起止日期有误");
    if (
      type === "phase" &&
      !creatingMarker &&
      !deleting &&
      (p.phases.some((v) => v.date === mark.date && v.id !== id) ||
        mark.date < p.from ||
        mark.date > p.to)
    )
      return error(
        "阶段开始日期须在项目周期内，且不得与其他阶段的开始日期相同",
      );
    if (
      type === "task" &&
      !deleting &&
      task.actual &&
      (!scheduleInfo.end || task.actual > today())
    )
      return error("请先设置排期，实际完成日期不得晚于今天（北京时间）");
    if (
      !s.resources &&
      type === "task" &&
      task.start &&
      !task.owner &&
      !deleting
    )
      return error("请先指定负责人，或清空日期后保存为待排期");
    if (
      type === "task" &&
      !deleting &&
      (duration(task) > MAX_WORKDAYS || (task.start && !scheduleInfo.end))
    )
      return error(
        task.mode
          ? "排期超出 2099 年底，请核对开始日期和时长"
          : "排期超过 3600 个工作日或超出 2099 年底，请调整投入",
      );
    const coordinate =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "coordinate";
    wait(true);
    error("");
    const ok = await change(
      creatingMarker
        ? "新增" + additions + "个" + title + " · " + p.name
        : (deleting ? "删除" : label) +
            title +
            " · " +
            obj.name +
            (!deleting && additions
              ? " · 新增" +
                phases.length +
                "个阶段、" +
                marks.length +
                "个里程碑"
              : ""),
      (d) => {
        const q = d.projects.find((v) => v.id === p.id)!;
        function put<V extends { id: string }>(a: V[], v: V) {
          const i = a.findIndex((t) => t.id === v.id);
          if (deleting) {
            if (i !== -1) a.splice(i, 1);
          } else if (i === -1) a.push(v);
          else a[i] = v;
        }
        if (type === "project") {
          const current = id ? q : proj;
          const addedPhases =
            !id && preset && !phases.length
              ? [{ id: uid(), date: proj.from, name: "项目执行", color: 0 }]
              : phases;
          put(d.projects, {
            ...current,
            name: proj.name,
            from: proj.from,
            to: proj.to,
            freezeUntil: proj.freezeUntil,
            dualDefault: proj.dualDefault,
            phases: [...current.phases, ...addedPhases],
            marks: [...current.marks, ...marks],
          });
        } else if (creatingMarker) {
          q.phases.push(...phases);
          q.marks.push(...marks);
        } else if (type === "person") put(d.people, person);
        else if (isFeature) {
          const draft =
            type === "task"
              ? taskToSave(task, latestTask, scheduleInfo.start)
              : l2;
          applyNodeDraft(q, draft, {
            tree: general,
            original: id ? origin.parent : undefined,
            parent,
            deleting,
          });
        } else {
          if (type === "phase" && deleting) {
            for (const entry of q.overheads ?? []) {
              if (entry.rates?.[mark.id] === 0) delete entry.rates[mark.id];
            }
          }
          put(type === "phase" ? q.phases : q.marks, mark);
        }
      },
    );
    wait(false);
    if (ok && type === "task" && coordinate) open("coordinate", task.owner);
    if (ok && type === "project") project(deleting ? "" : proj.id);
  }
  function rowsFor(k: MarkerKind) {
    return (
      <MarkerRows
        key={k}
        kind={k}
        project={markerProject}
        standalone={!!creatingMarker}
        can={can}
        disabled={busy || updated || deleting}
        rows={batch[k]}
        change={(rows, discrete) => {
          if (!can || busy || updated || deleting) return;
          error("");
          history.record(discrete);
          setBatch({ ...batch, [k]: rows });
        }}
      />
    );
  }
  const related = useRelatedEditor(obj.name, dirty);
  const phaseSummary = type === "task" &&
    tab === 0 &&
    s.phaseDependencies &&
    !deleting && (
      <PhaseSummary task={task} parent={parent} edit={() => goToPanel(2)} />
    );
  const tabs = type === "task" && !deleting && (
    <div className="segments taskTabs" role="group" aria-label="执行项详情">
      {[
        "投入排期",
        "特性描述" + (task.description ? " •" : ""),
        ...(s.planning ? ["依赖", "自动排期"] : []),
      ].map((v, i) => (
        <button
          key={i}
          type="button"
          className={tab === i ? "on" : ""}
          disabled={busy}
          aria-pressed={tab === i}
          onClick={({ currentTarget }) => {
            // Fullscreen is temporary. Keep the underlying panel and its inputs mounted.
            if (i === 1 && window.matchMedia("(max-width: 680px)").matches) {
              expand(currentTarget);
              return;
            }
            if (tab === i) return;
            if (stacked) currentTarget.closest("dialog")!.scrollTop = 0;
            focusRepair(undefined);
            showTab(i);
          }}
        >
          {v}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <Dialog
        title={label + title}
        close={close}
        planner={type === "task"}
        tabs={stacked && tabs}
      >
        <form
          ref={formRef}
          onSubmit={submit}
          data-draft={dirty || undefined}
          data-deleting-node={(isFeature && deleting) || undefined}
          inert={busy}
        >
          {/* Keep Enter in a field equivalent to saving, even with the coordination action. */}
          {type === "task" && can && (
            <button type="submit" hidden disabled={blocked} />
          )}
          <div className={type === "task" ? "body taskLayout" : "body"}>
            {unavailable ? (
              <ErrorLine text="原项目或特性已删除、移动，或当前账号已变更。草稿只读，无法保存。" />
            ) : modeChanged ? (
              <ErrorLine text="服务支持的排期版本已变更，请复制草稿后重新打开。" />
            ) : !allowed && origin.allowed ? (
              <ErrorLine text="编辑权限已撤回。草稿只读，无法保存。" />
            ) : updated && !isFeature ? (
              <ErrorLine text="计划已更新。为避免覆盖其他修改，请复制需要保留的内容后重新打开。" />
            ) : deleting && deletionRevision !== s.revision ? (
              <ErrorLine text="计划已更新，请取消删除，核对最新内容后重新确认。" />
            ) : updated && can ? (
              <p className="hint" role="status">
                已合并最新计划中无冲突的修改。
                {dirty && "草稿尚未保存。"}
                {type === "task" &&
                  "请根据最新工作日历和可用人力核对排期与交期。"}
              </p>
            ) : null}
            {!can && dirty && isFeature && (
              <label>
                可手动复制草稿原文
                <textarea
                  readOnly
                  value={
                    active.draft.name +
                    "\n\n" +
                    (active.draft.description ?? "")
                  }
                />
              </label>
            )}
            {can && active.conflicts.length > 0 && <DraftReview {...active} />}
            {can && parentMissing && (
              <ErrorLine text="上级节点已删除或层级不可用，请重新选择。" />
            )}
            {can && ownerMissing && (
              <ErrorLine text="负责人已移除，请重新选择。" />
            )}
            {isFeature && !general && (
              <small>
                当前服务仅支持 L2 和 L3。升级服务后可自定义类型和层级。
              </small>
            )}
            {!id &&
              can &&
              (kind === "task" || (general && kind === "feature")) && (
                <div className="segments">
                  <button
                    type="button"
                    className={type === "task" ? "on" : ""}
                    onClick={() => switchLevel("task")}
                  >
                    {general ? "执行项" : "L3 特性"}
                  </button>
                  <button
                    type="button"
                    className={type === "feature" ? "on" : ""}
                    onClick={() => switchLevel("feature")}
                  >
                    {general ? "汇总节点" : "L2 特性"}
                  </button>
                </div>
              )}
            {stacked && phaseSummary}
            <fieldset disabled={!can || deleting}>
              {creatingMarker ? (
                rowsFor(creatingMarker)
              ) : (
                <label>
                  {type === "person"
                    ? "姓名"
                    : general && isFeature
                      ? "名称"
                      : title + "名称"}
                  <input
                    required
                    autoFocus={!stacked}
                    maxLength={80}
                    placeholder={"输入" + title + "名称"}
                    value={obj.name}
                    onChange={(e) => nameChange(e.target.value)}
                  />
                </label>
              )}
              {isFeature && (general || type === "task") && (
                <div className="nodeSettings">
                  <label>
                    {general ? "上级节点" : "所属 L2"}
                    <Select
                      value={parent}
                      onChange={(e) => track(setParent)(e.target.value)}
                    >
                      {general && <option value="">项目根</option>}
                      {parentMissing && (
                        <option value={parent} disabled>
                          原上级不可用
                        </option>
                      )}
                      {parents.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.path}
                        </option>
                      ))}
                    </Select>
                  </label>
                  {general && (
                    <KindField
                      value={nodeKind(active.draft)}
                      change={(kind) =>
                        type === "task"
                          ? T({ ...task, kind })
                          : L({ ...l2, kind })
                      }
                    />
                  )}
                </div>
              )}
              {general &&
                isFeature &&
                id &&
                !parentMissing &&
                parent !== origin.parent && (
                  <small className="nodeMoveHint">
                    保存后将{type === "feature" && "连同全部下级节点一起"}移到「
                    {pathOf(tree, parent) || "项目根"}」末尾。
                  </small>
                )}
              {type === "task" && (
                <>
                  {execution && (
                    <div className="savedExecution">
                      <strong>
                        执行状态 · {executionLabel(execution, progress)}
                      </strong>
                      {progress &&
                        (task.owner !== execution.owner ||
                          task.actual ||
                          (!task.start && progress.status === "review") ||
                          (task.mode && progress.remaining !== undefined)) && (
                          <p className="modeWarning" role="alert">
                            {task.owner !== execution.owner
                              ? "改派或取消指派后，原负责人的反馈将失效。"
                              : "保存本次排期变更后，已有执行反馈将失效。"}
                            撤销计划也无法恢复反馈。
                          </p>
                        )}
                    </div>
                  )}
                  {task.delivery?.actual && !task.actual && (
                    <p className="waveHint">
                      已准出，开发计划已锁定。可调整测试周期与修复预留。
                    </p>
                  )}
                  {task.locked && (
                    <small>已锁定排期，可在「依赖」中解除并保存。</small>
                  )}
                  <fieldset
                    disabled={
                      !!task.actual || !!task.locked || !!task.delivery?.actual
                    }
                  >
                    {s.dualDelivery && !task.mode && (
                      <DeliveryChoice
                        task={task}
                        update={T}
                        previous={latestTask?.delivery}
                      />
                    )}
                    {s.resources && (
                      <label className="modeChoice">
                        排期方式
                        <Select
                          value={task.mode ?? ""}
                          onChange={(e) =>
                            switchMode(
                              (e.target.value || undefined) as Task["mode"],
                            )
                          }
                        >
                          <option value="">工作量 · 按人日投入</option>
                          <option value="event">事件 · 当日完成</option>
                          <option value="wait">等待 · 按时长</option>
                          <option value="unknown">待估算 · 暂无工作量</option>
                        </Select>
                      </label>
                    )}
                    <div className="two">
                      <OwnerField
                        value={task.owner}
                        change={(owner) =>
                          T({
                            ...task,
                            owner,
                            ...(!owner && !s.resources ? { start: "" } : {}),
                          })
                        }
                      />
                      {task.mode !== "unknown" && (
                        <label>
                          开始日期（选填）
                          <DateField
                            value={task.start}
                            onChange={(start) => T({ ...task, start })}
                          />
                        </label>
                      )}
                    </div>
                    {task.mode === "wait" && (
                      <div className="two">
                        <label>
                          等待时长
                          <input
                            type="number"
                            required
                            min="1"
                            max={MAX_WORKDAYS}
                            step="1"
                            value={task.waitDays || ""}
                            onChange={(e) =>
                              T({ ...task, waitDays: +e.target.value })
                            }
                          />
                        </label>
                        <label>
                          等待单位
                          <Select
                            value={task.waitUnit}
                            onChange={(e) =>
                              T({
                                ...task,
                                waitUnit: e.target.value as Task["waitUnit"],
                              })
                            }
                          >
                            <option value="work">工作日</option>
                            <option value="calendar">自然日</option>
                          </Select>
                        </label>
                      </div>
                    )}
                    {!task.mode && (
                      <div className="two">
                        <label>
                          {task.delivery
                            ? "总工作量（人日）"
                            : "工作量（人日）"}
                          <input
                            required
                            type="number"
                            min={s.resources ? 0.01 : 0.5}
                            max="3000"
                            step=".01"
                            readOnly={!!task.delivery && separateEstimate}
                            value={task.days || ""}
                            onChange={(e) =>
                              T({ ...task, days: +e.target.value })
                            }
                          />
                        </label>
                        <label>
                          默认投入 / 日
                          <input
                            required
                            type="number"
                            min=".01"
                            max="1"
                            step=".01"
                            value={task.rate || ""}
                            onChange={(e) =>
                              T({ ...task, rate: +e.target.value })
                            }
                          />
                        </label>
                      </div>
                    )}
                  </fieldset>
                  {!task.delivery && (
                    <div className="two">
                      {task.mode !== "unknown" && (
                        <label>
                          实际完成
                          <DateField
                            value={task.actual || ""}
                            max={today()}
                            onChange={(v) =>
                              T({ ...task, actual: v || undefined })
                            }
                          />
                        </label>
                      )}
                      {baselineSummary}
                    </div>
                  )}
                  {can &&
                    !task.delivery &&
                    (task.actual || scheduleInfo.end) && (
                      <div className="deliveryActions">
                        <button
                          type="button"
                          className="plain blue"
                          onClick={() =>
                            T({
                              ...task,
                              actual: task.actual ? undefined : today(),
                            })
                          }
                        >
                          {task.actual ? "撤回完成" : "今天完成"}
                        </button>
                      </div>
                    )}
                  {!task.delivery && delta !== null && (
                    <strong
                      className={
                        "deliverySummary " +
                        (delta > 0 ? "later" : delta < 0 ? "earlier" : "")
                      }
                    >
                      {task.actual ? "实际" : "预计"} {due} ·{" "}
                      {varianceLabel(comparison)}
                    </strong>
                  )}
                  {task.actual ? (
                    <p className="waveHint">
                      {task.actual < scheduleInfo.start
                        ? "实际完成早于计划开始，请核对。"
                        : ""}
                      {task.delivery
                        ? "已完整交付。可在「交付与实际投入」中查看历史。"
                        : "实际完成只记录交付日期，保留原计划人力。撤回完成后可调整排期。"}
                    </p>
                  ) : (
                    <>
                      {!task.mode && !task.delivery && (
                        <p className="waveHint">
                          {scheduleInfo.variable
                            ? "逐日投入 · 移动排期时保留投入顺序。"
                            : "均匀投入 · 最后一天仅计入剩余工作量。"}
                        </p>
                      )}
                      {task.start &&
                        !task.delivery?.actual &&
                        can &&
                        !task.locked && (
                          <button
                            type="button"
                            className="plain blue"
                            onClick={() => T({ ...task, start: "" })}
                          >
                            移回待排期
                          </button>
                        )}
                    </>
                  )}
                  {manager && can && !s.data.people.length && (
                    <button
                      type="button"
                      className="plain blue"
                      onClick={() => open("person")}
                    >
                      请先在人力池中添加成员
                    </button>
                  )}
                </>
              )}
              {type === "feature" && general && (
                <>
                  <div className="two">
                    <div className="summaryOwners">
                      <small>执行负责人 · 下级汇总</small>
                      <strong>
                        {[
                          ...new Set(
                            current?.leaves.map(
                              (t) => m.people.get(t.owner)?.name || "未指派",
                            ),
                          ),
                        ].join("、") || "暂无执行项"}
                      </strong>
                    </div>
                    {baselineSummary}
                  </div>
                  <small>
                    请在叶子节点修改负责人和排期。
                    {l2.owner && (
                      <>
                        原协调人 · {m.people.get(l2.owner)?.name}
                        {can && (
                          <button
                            type="button"
                            className="plain blue"
                            onClick={() => L({ ...l2, owner: undefined })}
                          >
                            清除原协调人
                          </button>
                        )}
                      </>
                    )}
                  </small>
                </>
              )}
              {type === "feature" && (
                <label>
                  时间轴颜色
                  <Colors
                    value={l2.color}
                    onChange={(color) => L({ ...l2, color })}
                  />
                </label>
              )}
              {type === "project" && (
                <>
                  <div className="two">
                    <label>
                      项目开始
                      <DateField
                        required
                        value={proj.from}
                        onChange={(from) => Q({ ...proj, from })}
                      />
                    </label>
                    <label>
                      项目结束
                      <DateField
                        required
                        value={proj.to}
                        onChange={(to) => Q({ ...proj, to })}
                      />
                    </label>
                  </div>
                  {s.planning && (
                    <label>
                      冻结至（含当天）
                      <DateField
                        value={proj.freezeUntil ?? ""}
                        onChange={(v) =>
                          Q({ ...proj, freezeUntil: v || undefined })
                        }
                      />
                      <small>
                        保护截止日及以前的逐日投入。清空并保存后解除保护。
                      </small>
                    </label>
                  )}
                  {s.dualDelivery && (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!!proj.dualDefault}
                        onChange={(e) =>
                          Q({
                            ...proj,
                            dualDefault: e.target.checked || undefined,
                          })
                        }
                      />
                      新执行项默认双阶段交付
                    </label>
                  )}
                  {!id && !phases.length && (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={preset}
                        onChange={(e) => track(setPreset)(e.target.checked)}
                      />
                      添加默认执行阶段
                    </label>
                  )}
                </>
              )}
              {!creatingMarker && (type === "phase" || type === "mark") && (
                <>
                  <label>
                    {type === "phase" ? "阶段开始日期" : "里程碑日期"}
                    <DateField
                      required
                      value={mark.date}
                      onChange={(date) => M({ ...mark, date })}
                    />
                  </label>
                  {type === "phase" && (
                    <>
                      <Colors
                        value={mark.color}
                        onChange={(color) => M({ ...mark, color })}
                      />
                      <small>自动延续至下一阶段开始前一天或项目结束日。</small>
                    </>
                  )}
                </>
              )}
              {type === "person" && (
                <>
                  <div className="two">
                    <label>
                      岗位
                      <input
                        value={person.role}
                        maxLength={60}
                        onChange={(e) => P({ ...person, role: e.target.value })}
                      />
                    </label>
                    <label>
                      默认可用人力
                      <input
                        required
                        type="number"
                        min="0"
                        max="1"
                        step=".01"
                        value={person.rate}
                        onChange={(e) =>
                          P({ ...person, rate: +e.target.value })
                        }
                      />
                    </label>
                  </div>
                  {s.planning && (
                    <SkillFields
                      skills={person.skills}
                      onChange={(skills) => P({ ...person, skills })}
                      can={can && !deleting}
                    />
                  )}
                  <Colors
                    value={person.color}
                    onChange={(color) => P({ ...person, color })}
                  />
                  <strong>分时段可用人力</strong>
                  <small>
                    指定时段的可用人力优先于默认值。若仅在指定时段投入，请将默认值设为
                    0。请假时段可设为 0。
                  </small>
                  {person.windows.map((w, i) => {
                    const editW = (value: Partial<typeof w>) =>
                      P({
                        ...person,
                        windows: person.windows.map((v, j) =>
                          j === i ? { ...v, ...value } : v,
                        ),
                      });
                    return (
                      <div className="window" key={i}>
                        <DateField
                          required
                          value={w.from}
                          onChange={(from) => editW({ from })}
                        />
                        <DateField
                          required
                          value={w.to}
                          onChange={(to) => editW({ to })}
                        />
                        <input
                          type="number"
                          required
                          min="0"
                          max="1"
                          step=".01"
                          value={w.rate}
                          onChange={(e) => editW({ rate: +e.target.value })}
                        />
                        <button
                          type="button"
                          className="icon"
                          onClick={() =>
                            P({
                              ...person,
                              windows: person.windows.filter((_, j) => i !== j),
                            })
                          }
                        >
                          <X />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    className="plain blue"
                    onClick={() =>
                      P({
                        ...person,
                        windows: [
                          ...person.windows,
                          { from: today(), to: today(), rate: 0.5 },
                        ],
                      })
                    }
                  >
                    <Plus />
                    添加时段
                  </button>
                </>
              )}
            </fieldset>
            {type === "feature" && s.dependencyTree && !deleting && (
              <details className="summaryDependencies">
                <summary>
                  依赖
                  <span>
                    {l2.predecessors?.filter(
                      (e) =>
                        !s.data.projects.some((q) =>
                          q.phases.some((v) => v.id === e.id),
                        ),
                    ).length ?? 0}{" "}
                    个直接前置 · 里程碑
                  </span>
                  {s.phaseDependencies && (
                    <PhaseSummary task={l2} parent={parent} />
                  )}
                </summary>
                <DependencyFields
                  inspect={related.inspect}
                  task={l2}
                  update={L}
                  parent={parent}
                  can={can}
                />
              </details>
            )}
            {type === "feature" && (
              <Description
                expanded={expanded}
                expand={expand}
                draft={issueDraft(origin.group, origin.project, {
                  ...l2,
                  parentId: parent,
                })}
                can={can && !deleting}
                change={(description) =>
                  featureDraft.update({ ...l2, description })
                }
              />
            )}
            {type === "task" && (
              <div className="taskPanels">
                {(tab === 2 || tab === 3) && (
                  <strong className="mobileTaskName">
                    {task.name || "新执行项"} · {taskMeasure(task)}
                  </strong>
                )}
                {!stacked && tabs}
                {!stacked && phaseSummary}
                {s.dualDelivery && execution && !deleting && tab === 0 && (
                  <div className="dualWork">
                    <span>{executionLabel(execution, progress)}</span>
                    {dirty && <small>请先保存修改</small>}
                    <button
                      type="button"
                      className="plain blue"
                      disabled={busy || dirty || !!active.conflicts.length}
                      onClick={() => open("execution", execution.id, p.id)}
                    >
                      交付与实际投入 ›
                    </button>
                  </div>
                )}
                {(descriptionTab || expanded) && (
                  <Description
                    expanded={expanded}
                    expand={expand}
                    draft={issueDraft(
                      origin.group,
                      origin.project,
                      parent,
                      task,
                    )}
                    can={can && !deleting}
                    change={(description) =>
                      taskDraft.update({ ...task, description })
                    }
                  />
                )}
                {/* Keep local filters and trial inputs for this edit only.
                    Inactive panels skip calculations and render no form controls. */}
                <DependencyFields
                  active={tab === 2}
                  autoSchedule={
                    s.resources &&
                    !task.owner &&
                    !task.mode &&
                    !task.locked &&
                    !task.actual &&
                    !task.delivery?.actual
                      ? () => goToPanel(3)
                      : undefined
                  }
                  inspect={related.inspect}
                  parent={parent}
                  task={task}
                  update={T}
                  can={can && !deleting}
                />
                <Staffing
                  active={tab === 3}
                  checkDependencies={() => goToPanel(2)}
                  parent={parent}
                  task={task}
                  update={T}
                  can={
                    !blocked &&
                    !deleting &&
                    !task.actual &&
                    !task.delivery?.actual &&
                    !task.locked
                  }
                />
                <div hidden={tab !== 0}>
                  {task.delivery && tab === 0 && (
                    <DeliveryOptions
                      independent={separateEstimate}
                      setIndependent={estimateSeparately}
                      task={task}
                      plan={scheduleInfo}
                      update={T}
                      can={canRepair}
                      request={repairFocus}
                      undoRepair={undoRepair}
                    />
                  )}
                  {task.mode ? (
                    <section className="modePreview" aria-live="polite">
                      <strong>{taskMeasure(task)}</strong>
                      {task.mode !== "unknown" && (
                        <p>
                          预计完成　<b>{scheduleInfo.end || "待排期"}</b>
                        </p>
                      )}
                      <p>
                        {task.mode === "unknown"
                          ? "可先填写目标交期、角色和技能。完成估算后，切换至工作量模式安排日期。"
                          : task.mode === "event"
                            ? "事件日期可设为休息日。负责人仅跟进进度，不占用人力。"
                            : "等待时长包含首日，不占用人力。" +
                              (task.waitUnit === "work"
                                ? "从首个工作日起计算。"
                                : "周末及休息日计入等待。")}
                      </p>
                      {task.start &&
                        scheduleInfo.start &&
                        task.start !== scheduleInfo.start && (
                          <p>休息日顺延至 {scheduleInfo.start}</p>
                        )}
                      {scheduleInfo.end &&
                        (scheduleInfo.start < p.from ||
                          scheduleInfo.end > p.to) && (
                          <p className="red">
                            排期超出项目周期 {p.from} 至 {p.to}
                          </p>
                        )}
                      {latestTask && !latestTask.mode && (
                        <p className="modeWarning">
                          保存后将移除原工作量和逐日投入
                          {latestTask.delivery ? "、验收周期与修复设置" : ""}
                          {task.mode === "unknown" ? "及排期日期" : ""}
                          。保存前可切换至工作量模式恢复原设置。
                        </p>
                      )}
                    </section>
                  ) : (
                    <Allocation
                      undoProfile={undoAllocation}
                      onRepair={
                        canRepair && task.delivery && tab === 0
                          ? openRepair
                          : undefined
                      }
                      parent={parent}
                      task={task}
                      plan={scheduleInfo}
                      update={T}
                      can={
                        can &&
                        !deleting &&
                        !busy &&
                        !task.actual &&
                        !task.delivery?.actual &&
                        tab === 0 &&
                        !task.locked
                      }
                    />
                  )}
                </div>
              </div>
            )}
            {type === "project" && !unavailable && !deleting && (
              <>
                {rowsFor("phase")}
                {rowsFor("mark")}
              </>
            )}
            {!!phaseUsers.length && (
              <div
                className={deleting ? "error" : "hint"}
                role={deleting ? "alert" : undefined}
              >
                {deleting
                  ? "无法删除，请先在下列特性的「项目阶段」中解除阶段条件或阶段截止。"
                  : "以下 " + phaseUsers.length + " 个特性引用了本阶段"}
                <p>
                  {phaseUsers.slice(0, 5).join("、")}
                  {phaseUsers.length > 5 ? " 等" : ""}
                </p>
              </div>
            )}
            {linkedOverheads.length > 0 ? (
              <div className="error" role="alert">
                暂时无法删除「{obj.name}」。请先到以下项目的「项目人力 →
                公共投入」解除关联。
                {linkedOverheads.map((entry) => (
                  <p key={entry.id}>
                    {entry.project} · {entry.name} ·{" "}
                    {type === "person"
                      ? "更改负责人或改为待分配"
                      : entry.scope === "phase"
                        ? "更改覆盖范围或选择其他阶段"
                        : "将本阶段投入调为 0% 或更改投入方式"}
                  </p>
                ))}
              </div>
            ) : (
              deleting &&
              !phaseUsers.length && (
                <p className="error" role="alert">
                  确认删除「{current?.name ?? obj.name}」及其下所有关联内容？
                  {type === "person" &&
                    s.work?.accounts?.some((a) => a.person === id) &&
                    "删除将解除账号关联，已有执行反馈将失效。撤销计划无法恢复关联和反馈。"}
                  {s.work &&
                    (isFeature || type === "project") &&
                    "删除范围内的执行反馈将失效，撤销计划也无法恢复反馈。"}
                  {current?.feature &&
                    type === "feature" &&
                    !!current.children.length && (
                      <>
                        将同时删除全部 {subtreeSize(current) - 1}{" "}
                        个下级节点，包括 {current.leaves.length}{" "}
                        个执行项及其排期和描述。历史快照保留。
                      </>
                    )}
                  {type === "project" &&
                    (s.projectUndo
                      ? "删除会同时移除该项目编辑授权，立即撤销可一并恢复。"
                      : "当前服务版本会永久移除项目编辑授权，撤销只能恢复计划。建议先更新服务。")}
                </p>
              )
            )}
            {tooLong && type === "task" && !descriptionTab && (
              <ErrorLine text="特性描述超过 10000 个字符，请精简后保存。" />
            )}
            <ErrorLine text={err} />
          </div>
          <footer>
            {can &&
              !deleting &&
              !descriptionTab &&
              !active.conflicts.length &&
              (history.canUndo || history.canRedo) && (
                <div className="draftHistory">
                  <button
                    type="button"
                    className="icon"
                    aria-keyshortcuts={historyKeys.undo}
                    title={"撤销草稿修改（" + historyKeys.undoLabel + "）"}
                    aria-label="撤销草稿修改"
                    disabled={!history.canUndo}
                    onClick={history.undo}
                  >
                    <Undo2 />
                  </button>
                  <button
                    type="button"
                    className="icon"
                    aria-keyshortcuts={historyKeys.redo}
                    title={"重做草稿修改（" + historyKeys.redoLabel + "）"}
                    aria-label="重做草稿修改"
                    disabled={!history.canRedo}
                    onClick={history.redo}
                  >
                    <Redo2 />
                  </button>
                </div>
              )}
            {can && active.conflicts.length > 0 && !deleting && (
              <button
                type="button"
                className="plain blue"
                onClick={(e) =>
                  e.currentTarget.form
                    ?.querySelector<HTMLTextAreaElement>(
                      ".draftReview textarea",
                    )
                    ?.focus()
                }
              >
                核对冲突
              </button>
            )}
            {id &&
              can &&
              (type !== "project" || manager) &&
              (!active.conflicts.length || deleting) && (
                <button
                  className="plain red"
                  type="button"
                  disabled={!deleting && !isFeature && updated}
                  onClick={() => remove(deleting ? null : s.revision)}
                >
                  <Trash2 />
                  {deleting ? "取消删除" : "删除"}
                </button>
              )}
            <div className="push" />
            {creatingMarker && additions > 0 && (
              <small className="markerCount">共 {additions} 项</small>
            )}
            <button className="btn" type="button" onClick={close}>
              {can ? "取消" : "关闭"}
            </button>
            {can && (
              <button
                className={"primary" + (deleting ? " danger" : "")}
                disabled={blocked || (!!creatingMarker && !additions)}
              >
                {deleting ? "确认删除" : "保存"}
              </button>
            )}
          </footer>
        </form>
      </Dialog>
      {related.dialog}
    </>
  );
}
