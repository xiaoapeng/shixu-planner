import { shiftWorkingDays, phaseDeadlineDate } from "./calendar.ts";
import type { Data, Feature, Task, Predecessor } from "./plan.ts";
import { dependencyGraph, type Graph, type Source } from "./relations.ts";
import { phaseRanges } from "./overhead.ts";

type Sources = ReadonlyMap<string, Source>;

// A band is a view of the original constraints. Never infer a new constraint
// just because a task happens to be scheduled inside a phase.
export function phaseBand(node: Feature | Task, sources: Sources) {
  const edges = (node.predecessors ?? []).filter(
    (e) => sources.get(e.id)?.phase,
  );
  const end = node.phaseDeadline;
  const first = edges[0];
  const start = first && sources.get(first.id);
  const selected: string[] = [];
  if (edges.length === 1 && first.type === "SS" && start?.phase && end) {
    const list = phaseRanges(start.project);
    const i = list.findIndex((v) => v.id === first.id);
    if (end.id === first.id) selected.push(first.id);
    else if (i >= 0 && list[i + 1]?.id === end.id)
      selected.push(first.id, end.id);
  }
  return {
    edges,
    selected,
    custom: !selected.length && (!!edges.length || !!end),
  };
}

export function selectPhase<T extends Feature | Task>(
  node: T,
  sources: Sources,
  id: string,
  replaceCustom = false,
): T {
  const { edges, selected, custom } = phaseBand(node, sources);
  if (custom && !replaceCustom) throw Error("请确认是否替换自定义阶段条件");
  const predecessors: Predecessor[] = (node.predecessors ?? []).filter(
    (e) => !sources.get(e.id)?.phase,
  );
  let next: string[] = [];
  if (id) {
    const source = sources.get(id);
    if (!source?.phase) throw Error("请选择有效的项目阶段");
    if (selected.includes(id)) next = selected.filter((v) => v !== id);
    else {
      const stages = phaseRanges(source.project).map((v) => v.id);
      const i = stages.indexOf(id),
        old = stages.indexOf(selected[0]);
      next =
        selected.length === 1 && old >= 0 && Math.abs(i - old) === 1
          ? stages.slice(Math.min(i, old), Math.max(i, old) + 1)
          : [id];
    }
  }
  if (next.length)
    predecessors.push({
      id: next[0],
      type: "SS",
      lag: selected.length ? edges[0].lag : 0,
    });
  return {
    ...node,
    predecessors: predecessors.length ? predecessors : undefined,
    phaseDeadline: next.length
      ? { id: next[next.length - 1], advance: node.phaseDeadline?.advance ?? 0 }
      : undefined,
  };
}

export const phaseLabels = {
  SS: "阶段开始后开工",
  FS: "阶段结束后开工",
  FF: "阶段结束后完成",
  SF: "阶段开始后完成",
};

type Bounds = {
  start: string;
  direct: string;
  earliest: string;
  finish: string;
  cutoff: string;
  invalid: boolean;
};

// Only fixed phase conditions can make the window itself impossible.
// A task's actual dates or movable predecessors remain reviewable risks.
export function phaseWindows(graph: Graph, calendar: Data["calendar"]) {
  const cache = new Map<string, Bounds>();
  function read(node: Feature | Task, parentId: string): Bounds {
    const parent = graph.nodes.get(parentId);
    let inherited = cache.get(parentId);
    if (parent && !inherited) {
      inherited = read(parent.value, parent.parentId);
      cache.set(parentId, inherited);
    }
    const end = node.phaseDeadline;
    const phase = end && graph.sources.get(end.id)?.phase;
    const direct =
      phase && end ? phaseDeadlineDate(phase.to, end.advance, calendar) : "";
    const limit = inherited?.cutoff || "";
    const cutoff = limit && (!direct || limit < direct) ? limit : direct;
    let invalid = !!inherited?.invalid || !!(end && !direct);
    let start = "",
      finish = inherited?.finish ?? "";
    for (const edge of node.predecessors ?? []) {
      const source = graph.sources.get(edge.id)?.phase;
      if (!source) continue;
      const type = edge.type ?? "FS";
      const from = type[0] === "S" ? source.from : source.to;
      const date =
        edge.lag >= 0 && edge.lag <= 365
          ? shiftWorkingDays(from, edge.lag + Number(type === "FS"), calendar)
          : "";
      if (!date) invalid = true;
      if (type[1] === "S") {
        if (date > start) start = date;
      } else if (date > finish) finish = date;
    }
    const earliest =
      inherited && inherited.earliest > start ? inherited.earliest : start;
    return { start, direct, earliest, finish, cutoff, invalid };
  }
  return read;
}

function sameWindow(a: Bounds, b: Bounds) {
  return (
    a.earliest === b.earliest &&
    a.finish === b.finish &&
    a.cutoff === b.cutoff &&
    a.invalid === b.invalid
  );
}

export function phaseProblem(bounds: Bounds) {
  const { earliest, finish, cutoff, invalid } = bounds;
  if (invalid) return "请填写 0–365 之间的整数工作日，并核对阶段日期。";
  if (!cutoff) return "";
  const lower =
    earliest > cutoff
      ? "最早开工 " + earliest
      : finish > cutoff
        ? "最早完成 " + finish
        : "";
  return lower
    ? lower + " 晚于最晚交付 " + cutoff + "，请减少间隔或扩展阶段范围。"
    : "";
}

export function phaseRangeProblem(
  before: Feature | Task,
  node: Feature | Task,
  data: Data,
  parent?: string,
) {
  const graph = dependencyGraph(data.projects);
  const read = phaseWindows(graph, data.calendar);
  const previous = graph.nodes.get(before.id)?.parentId ?? "";
  const bounds = read(node, parent ?? previous);
  return sameWindow(bounds, read(before, previous)) ? "" : phaseProblem(bounds);
}

// Check the final tree, including descendants of edited summaries and users
// of phases in other projects. Do not invalidate unrelated edits to old plans.
export function phaseChangeProblem(
  before: Data,
  after: Data,
  graph: Graph,
  prior?: Graph,
) {
  const read = phaseWindows(graph, after.calendar);
  let original: ReturnType<typeof phaseWindows> | undefined;
  for (const node of graph.nodes.values()) {
    const bounds = read(node.value, node.parentId);
    const issue = phaseProblem(bounds);
    if (!issue) continue;
    prior ??= dependencyGraph(before.projects);
    const old = prior.nodes.get(node.id);
    original ??= phaseWindows(prior, before.calendar);
    if (old && sameWindow(bounds, original(old.value, old.parentId))) continue;
    return "「" + node.path + "」" + issue;
  }
  return "";
}
