import { fmt, type Item } from "./plan.ts";
import { memberLabels, pathLabeler, visibleText } from "./names.ts";
import type { Retrospective } from "./retrospective.ts";
import { comparedWorkLabels } from "./workLabels.ts";
import { monthSpan } from "./timeline.ts";
import { indexTree } from "./tree.ts";

type Name = { id: string; name: string };
type Work = ReturnType<typeof describe>;
type Group = {
  before?: Work;
  after: Work[];
  kind: NonNullable<Retrospective["rows"][number]["relation"]> | "removed";
};
type WorkLabels = ReturnType<typeof comparedWorkLabels>[0];
type Tree = ReturnType<typeof indexTree>;
type Branch = Name & { parentId: string; ids: string; path: string };

// A whole subtree can move while every leaf keeps its immediate parent.
// Compare the IDs separately from the names shown in the two snapshots.
function comparedBranches(base: Tree, current: Tree) {
  function branches(tree: Tree) {
    const result = new Map<string, Branch>();
    for (const { id, name, parentId, feature } of tree.rows) {
      if (!feature) continue;
      const parent = result.get(parentId);
      result.set(id, {
        id,
        name,
        parentId,
        ids: (parent?.ids ?? "") + "/" + id,
        path: parent ? parent.path + " / " + name : name,
      });
    }
    return result;
  }
  const trees = [branches(base), branches(current)];
  const label = pathLabeler([...trees[0].values(), ...trees[1].values()]);
  // Resolve collisions before formatting. Parents precede their descendants.
  for (const tree of trees) {
    for (const branch of tree.values()) {
      const parent = tree.get(branch.parentId);
      branch.path = (parent ? parent.path + " / " : "") + label(branch).name;
    }
  }
  return trees;
}

function describe(
  item: Item,
  labels: WorkLabels,
  people: Map<string, string>,
  branches: Map<string, Branch>,
) {
  const { task } = item;
  const label = labels.get(task.id)!;
  const branch = !item.overhead ? branches.get(item.feature.id) : undefined;
  return {
    id: task.id,
    name: label.name,
    rawName: task.name,
    parent: branch?.path ?? label.parent.slice(item.project.name.length + 3),
    parentIds: branch?.ids ?? "",
    path: branch
      ? item.project.name + " / " + branch.path + " / " + label.name
      : label.path,
    owner: task.owner,
    who: task.owner
      ? (people.get(task.owner) ?? "成员 · 编号 " + task.owner)
      : "待分配",
    days: task.days,
    unknown: task.mode === "unknown",
    start: item.start,
    end: item.end,
    slots: item.slots,
  };
}
function firstDifference(a: Work, b: Work) {
  for (let i = 0; i < a.slots.length || i < b.slots.length; i++) {
    const left = a.slots[i],
      right = b.slots[i];
    if (left?.day === right?.day && left?.load === right?.load) continue;
    const day = !right || (left && left.day < right.day) ? left.day : right.day;
    return {
      day,
      base: left?.day === day ? left.load : 0,
      current: right?.day === day ? right.load : 0,
    };
  }
}
function difference(base: number, current: number) {
  const delta = fmt(current - base);
  return { base, current, delta };
}
function summarize({ before, after, kind }: Group) {
  const amount = difference(
    before?.days ?? 0,
    fmt(after.reduce((n, x) => n + x.days, 0)),
  );
  const ownerChanged = !!before && after.some((x) => x.owner !== before.owner);
  const rescheduled =
    !!before &&
    after.some((x) => x.start !== before.start || x.end !== before.end);
  const renamed =
    !!before &&
    after.length === 1 &&
    visibleText(before.rawName) !== visibleText(after[0].rawName);
  const moved =
    !!before &&
    kind === "same" &&
    after.some(
      (x) =>
        x.parentIds !== before.parentIds ||
        visibleText(x.parent) !== visibleText(before.parent),
    );
  const firstLoadChange =
    before && after.length === 1 && !rescheduled && !amount.delta
      ? firstDifference(before, after[0])
      : undefined;
  const estimateChanged =
    !!before && after.some((x) => x.unknown !== before.unknown);
  const changed =
    kind !== "same" ||
    !!amount.delta ||
    ownerChanged ||
    rescheduled ||
    renamed ||
    moved ||
    !!firstLoadChange ||
    estimateChanged;
  return {
    before,
    after,
    kind,
    ...amount,
    ownerChanged,
    rescheduled,
    renamed,
    moved,
    firstLoadChange,
    estimateChanged,
    changed,
  };
}
// Roll up each tree independently. A transfer between groups moves the
// budget between two roots without creating or removing any project work.
function rootEfforts(base: Tree, current: Tree) {
  function roots(tree: Tree) {
    return new Map(
      tree.roots.map((root) => [
        root.id,
        {
          id: root.id,
          name: root.name,
          days: fmt(root.leaves.reduce((n, t) => n + t.days, 0)),
          unknown: root.leaves.some((t) => t.mode === "unknown"),
        },
      ]),
    );
  }
  const a = roots(base),
    b = roots(current);
  const left = memberLabels([...a.values()], [...b.values()]),
    right = memberLabels([...b.values()], [...a.values()]);
  return Array.from(new Set([...a.keys(), ...b.keys()]), (id) => {
    const old = a.get(id),
      now = b.get(id);
    return {
      id,
      old: left.get(id),
      now: right.get(id),
      unknown: old?.unknown || now?.unknown,
      ...difference(old?.days ?? 0, now?.days ?? 0),
    };
  }).sort((l, r) => Math.abs(r.delta) - Math.abs(l.delta));
}
export type ReviewChange = ReturnType<typeof summarize>;
function biggest(
  a: { delta: number; changed: boolean },
  b: { delta: number; changed: boolean },
) {
  return (
    Math.abs(b.delta) - Math.abs(a.delta) ||
    Number(b.changed) - Number(a.changed)
  );
}

// reviewProject already resolved the nearest original work identity. Group
// split children under that identity before computing any per-item variances.
export function reviewChanges(
  report: Retrospective,
  past: Name[],
  people: Name[],
) {
  const { base, current } = report;
  if (!base) return null;
  const oldTree = indexTree(base.project);
  const tree = indexTree(current.project);
  const [oldBranches, branches] = comparedBranches(oldTree, tree);
  const [oldLabels, labels] = comparedWorkLabels(
    { projects: [base.project] },
    { projects: [current.project] },
  );
  const oldNames = memberLabels(past, people),
    names = memberLabels(people, past);
  const groups = new Map<string, Group>();
  const overheads: ReviewChange[] = [];
  let added = 0,
    removed = 0;
  for (const row of report.rows) {
    const { item, old } = row;
    if (!item && !old) continue; // ledger-only records are not plan assignments
    const before = old && describe(old, oldLabels, oldNames, oldBranches);
    const now = item && describe(item, labels, names, branches);
    const kind = !item ? "removed" : (row.relation ?? "same");
    if (item?.overhead || old?.overhead) {
      overheads.push(summarize({ before, after: now ? [now] : [], kind }));
      continue;
    }
    if (kind === "added" && now) added += now.days;
    if (kind === "removed" && before) removed += before.days;
    const key = row.source || before?.id || "new:" + row.id;
    const group = groups.get(key) ?? { before, after: [], kind };
    if (now) group.after.push(now);
    groups.set(key, group);
  }
  const total = difference(base.days, current.days);
  const overhead = fmt(current.totals.overhead - base.totals.overhead);
  return {
    total: {
      ...total,
      percent: base.days ? fmt((100 * total.delta) / base.days) : null,
    },
    drivers: {
      added: fmt(added),
      removed: fmt(-removed) || 0,
      revised: fmt(total.delta - added + removed - overhead),
      overhead,
    },
    features: Array.from(groups.values(), summarize).sort(biggest),
    memberNames: { base: oldNames, current: names },
    roots: oldBranches.size || branches.size ? rootEfforts(oldTree, tree) : [],
    publicDays: difference(base.totals.overhead, current.totals.overhead),
    overheads: overheads.sort(biggest),
    from:
      base.project.from < current.project.from
        ? base.project.from
        : current.project.from,
    to:
      base.project.to > current.project.to
        ? base.project.to
        : current.project.to,
    undated: difference(base.unscheduled, current.unscheduled),
  };
}
export type PlanChanges = NonNullable<ReturnType<typeof reviewChanges>>;
export type ReviewUnit = "month" | "quarter";
function period(day: string, unit: ReviewUnit) {
  return unit === "month"
    ? day.slice(0, 7)
    : day.slice(0, 5) + "Q" + Math.ceil(+day.slice(5, 7) / 3);
}
function eachWork(
  changes: PlanChanges,
  visit: (item: Work, side: "base" | "current", group: ReviewChange) => void,
) {
  for (const list of [changes.features, changes.overheads])
    for (const group of list) {
      if (group.before) visit(group.before, "base", group);
      for (const now of group.after) visit(now, "current", group);
    }
}

// Use the slots from each plan's own work calendar, including public costs.
// Keep empty months visible and include work outside the project's dates.
export function planPeriods(changes: PlanChanges, unit: ReviewUnit) {
  let { from, to } = changes;
  const totals = new Map<string, { base: number; current: number }>();
  eachWork(changes, (item, side) => {
    if (!item.end) return;
    for (const { day, load } of item.slots) {
      if (day < from) from = day;
      if (day > to) to = day;
      const key = period(day, unit);
      const row = totals.get(key) ?? { base: 0, current: 0 };
      row[side] += Math.round(load * 100);
      totals.set(key, row);
    }
  });
  const result = [];
  const stride = unit === "month" ? 1 : 3;
  let start = monthSpan(from, -((+from.slice(5, 7) - 1) % stride)).first;
  while (start <= to) {
    const key = period(start, unit);
    const row = totals.get(key);
    result.push({
      key,
      ...difference((row?.base ?? 0) / 100, (row?.current ?? 0) / 100),
    });
    if (key === period(to, unit)) break;
    start = monthSpan(start, stride).first;
  }
  return result;
}
type Contribution = Pick<Work, "id" | "path" | "days">;
type Detail = {
  group: ReviewChange;
  base: number;
  current: number;
  before?: Contribution;
  after: Contribution[];
};
export function byMember(changes: PlanChanges, key = "") {
  type Person = {
    id: string;
    name: string;
    prior: string;
    details: Map<ReviewChange, Detail>;
  };
  const people = new Map<string, Person>();
  const unit = key.includes("Q") ? "quarter" : "month";
  eachWork(changes, (item, side, group) => {
    const days = !key
      ? item.days
      : key === "undated"
        ? !item.end
          ? item.days
          : 0
        : item.end
          ? fmt(
              item.slots.reduce(
                (n, s) => (period(s.day, unit) === key ? n + s.load : n),
                0,
              ),
            )
          : 0;
    if (!days) return;
    const id = item.owner;
    // A period filters effort, not the two names attached to this member ID.
    const person = people.get(id) ?? {
      id,
      name: changes.memberNames.current.get(id) ?? item.who,
      prior: changes.memberNames.base.get(id) ?? "",
      details: new Map<ReviewChange, Detail>(),
    };
    const detail: Detail = person.details.get(group) ?? {
      group,
      base: 0,
      current: 0,
      after: [],
    };
    // Keep the original commitment as the comparison unit, but attribute
    // only the parts this member contributed in the selected period.
    const part = { id: item.id, path: item.path, days };
    if (side === "base") detail.before = part;
    else detail.after.push(part);
    detail[side] = fmt(detail[side] + days);
    person.details.set(group, detail);
    people.set(id, person);
  });
  return Array.from(people.values(), ({ id, name, prior, details }) => {
    let base = 0,
      current = 0;
    const works = Array.from(details.values(), (row) => {
      base += row.base;
      current += row.current;
      return {
        ...row,
        ...difference(row.base, row.current),
        changed: row.current !== row.base,
      };
    }).sort(biggest);
    return {
      id,
      name,
      prior,
      works,
      ...difference(fmt(base), fmt(current)),
      changed: works.some((w) => w.changed),
    };
  }).sort(biggest);
}
