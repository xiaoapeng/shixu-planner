import {
  developmentCents,
  reserved,
  minimumTail,
  repairCurve,
  repairSearch,
  type Delivery,
} from "./delivery.ts";
export type { Delivery } from "./delivery.ts";
import { memberLabels, phaseNames } from "./names.ts";
import { overheadItems, phaseRanges, type Overhead } from "./overhead.ts";

import {
  add,
  diff,
  range,
  validDate,
  work,
  natural,
  phaseDeadlineDate,
  type Calendar,
} from "./calendar.ts";
export * from "./calendar.ts";
export type WindowRate = { from: string; to: string; rate: number };
export type Skill = { name: string; level: number };
export type Person = {
  skills?: Skill[];
  id: string;
  name: string;
  role: string;
  rate: number;
  windows: WindowRate[];
  color: number;
};
export const DESCRIPTION_LIMIT = 10000;
export type DependencyType = "FS" | "SS" | "FF" | "SF";
export type Predecessor = {
  id: string;
  lag: number;
  gate?: "release";
  type?: DependencyType;
};
export type PhaseDeadline = { id: string; advance: number };
export type Task = {
  /** Current work identity first, followed by its predecessors. */
  lineage?: string[];
  splitFrom?: string;
  mergedFrom?: string;
  delivery?: Delivery;
  // No mode means ordinary effort, with or without an assigned person.
  mode?: "event" | "wait" | "unknown";
  waitDays?: number;
  waitUnit?: "work" | "calendar";
  role?: string;
  locked?: boolean;
  predecessors?: Predecessor[];
  milestoneId?: string;
  phaseDeadline?: PhaseDeadline;
  skills?: Skill[];
  kind?: string;
  order?: number;
  description?: string;
  id: string;
  name: string;
  owner: string;
  start: string;
  days: number;
  rate: number;
  baseline?: string;
  actual?: string;
  // Indexed by working day from start. Null and missing entries use rate.
  profile?: (number | null)[];
};
export type Feature = {
  /** Work represented here before conversion to a summary. */
  lineage?: string[];
  splitFrom?: string;
  predecessors?: Predecessor[];
  milestoneId?: string;
  phaseDeadline?: PhaseDeadline;
  parentId?: string;
  kind?: string;
  order?: number;
  owner?: string;
  baseline?: string;
  description?: string;
  id: string;
  name: string;
  color: number;
  tasks: Task[];
};
export type Mark = { id: string; name: string; date: string; color: number };
// Priority and batch membership belong to execution items, not tree nodes.
// Task dates and effort remain the single source of resource reservations.
export type StudioLayout = {
  order: string[];
  batches: string[][];
  fixed: { id: string; from: string; to: string; rate: number }[];
};
export type Project = {
  studio?: StudioLayout;
  dualDefault?: boolean;
  review?: { original?: number; baseline?: number; actual?: string };
  overheads?: Overhead[];
  freezeUntil?: string;
  id: string;
  name: string;
  from: string;
  to: string;
  phases: Mark[];
  marks: Mark[];
  features: Feature[];
  rootTasks?: Task[];
};
export type Data = {
  people: Person[];
  projects: Project[];
  calendar: Calendar;
};
export function containers(p: Project): Feature[] {
  if (!p.rootTasks?.length) return p.features;
  return [
    ...p.features,
    { id: "", name: p.name, color: 0, tasks: p.rootTasks },
  ];
}

export function hasTreeData(data: Data): boolean {
  return data.projects.some(
    (p) =>
      p.rootTasks !== undefined ||
      p.features.some(
        (f) =>
          f.parentId !== undefined ||
          f.kind !== undefined ||
          f.order !== undefined ||
          f.owner !== undefined ||
          f.baseline !== undefined ||
          f.tasks.some((t) => t.kind !== undefined || t.order !== undefined),
      ),
  );
}

export type User = { id: string; name: string };
export type Member = User & { manager: boolean; projects: string[] };
export type State = {
  studio?: boolean;
  baselines?: import("./baselines.ts").BaselineMap;
  dualDelivery?: boolean;
  work?: import("./execution.ts").WorkState;
  resources?: boolean;
  planning?: boolean;
  dependencyTree?: boolean;
  phaseDependencies?: boolean;
  phaseDeadlines?: boolean;
  featureTree?: boolean;
  id: string;
  name: string;
  revision: number;
  data: Data;
  me: Member;
  members: Member[];
  admin: boolean;
  setup: boolean;
  mobile?: "read" | "edit" | "member";
  localAccounts?: boolean;
  projectUndo?: boolean;
  history: { by: string; at: number; action: string }[];
  /** Only present for the signed-in author of the current revision. */
  confirmedWrite?: string;
};
export function hasResources(data: Data) {
  return data.projects.some(
    (p) =>
      p.overheads !== undefined ||
      containers(p).some((f) =>
        f.tasks.some(
          (t) =>
            !!t.mode ||
            t.role !== undefined ||
            t.days < 0.5 ||
            (!!t.start && !t.owner),
        ),
      ),
  );
}

export const fmt = (n: number, months = false) =>
  +(months ? (n / 21.75).toFixed(3) : n.toFixed(2));
export function official() {
  const cal: Calendar = {};
  for (const [start, n] of [
    ["01-01", 3],
    ["02-05", 9],
    ["04-03", 3],
    ["05-01", 5],
    ["06-09", 1],
    ["09-15", 1],
    ["10-01", 7],
  ] as const)
    for (const i of range(n)) cal[add("2027-" + start, i)] = false;
  for (const d of ["01-31", "02-14", "05-08", "09-26", "10-09"])
    cal["2027-" + d] = true;
  return cal;
}
export function parseCalendar(csv: string, year: string) {
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (lines.shift() !== "date,type") throw Error("首行应为 date,type");
  const result: Calendar = {};
  for (const row of lines) {
    const [d, t, ...rest] = row.trim().split(",");
    if (
      rest.length ||
      !validDate(d) ||
      !d.startsWith(year + "-") ||
      !["work", "rest"].includes(t) ||
      Object.hasOwn(result, d)
    )
      throw Error("重复日期、年份或格式有误 · " + row);
    result[d] = t === "work";
  }
  if (lines.length !== diff(+year + 1 + "-01-01", year + "-01-01"))
    throw Error("请导入完整一年的日期");
  return result;
}
export function capacity(p: Person, d: string) {
  return p.windows.find((w) => w.from <= d && w.to >= d)?.rate ?? p.rate;
}
export type Slot = { day: string; load: number };
export const MAX_WORKDAYS = 3600;
const cents = (value: number) => Math.round(value * 100);

export function usesCalendarDays(t: Task) {
  return t.mode === "event" || (t.mode === "wait" && t.waitUnit === "calendar");
}

export function duration(t: Task, calendar?: Calendar): number {
  if (t.delivery && !t.mode) {
    if (calendar && t.start) {
      const p = schedule(t, calendar);
      return p.end ? p.timeline.length : MAX_WORKDAYS + 1;
    }
    return (
      duration({ ...t, delivery: undefined, days: developmentCents(t) / 100 }) +
      minimumTail(t)
    );
  }
  if (t.mode === "event") return 1;
  if (t.mode === "wait") return t.waitDays ?? 0;
  if (t.mode === "unknown") return 0;
  const step = cents(t.rate);
  if (step < 1 || t.days < 0.01) return 0;
  let left = cents(t.days),
    count = 0;
  for (const value of t.profile ?? []) {
    if (left <= 0) break;
    left -= cents(value ?? t.rate);
    count++;
  }
  return count + Math.ceil(Math.max(left, 0) / step);
}

export function* workingDays(
  start: string,
  calendar: Calendar,
  limit = MAX_WORKDAYS,
) {
  if (!validDate(start)) return;
  let count = 0;
  for (let d = start; d <= "2099-12-31" && count < limit; d = add(d, 1)) {
    if (!work(d, calendar)) continue;
    count++;
    yield d;
  }
}

export function schedule(t: Task, c: Calendar) {
  const timeline: Slot[] = [],
    slots: Slot[] = [];
  if (t.mode) {
    // Events and waits occupy dates only. Never synthesize a booking, even
    // when a contact is assigned. Unknown estimates have no inferred dates.
    const length: number = duration(t);
    let start = "",
      end = "";
    if (
      validDate(t.start) &&
      Number.isInteger(length) &&
      length > 0 &&
      length <= MAX_WORKDAYS
    ) {
      if (usesCalendarDays(t)) {
        start = t.start;
        const last = add(start, length - 1);
        if (validDate(last)) end = last;
      } else if (t.waitUnit === "work") {
        let remaining = length;
        for (const day of workingDays(t.start, c)) {
          start ||= day;
          if (!--remaining) {
            end = day;
            break;
          }
        }
      }
    }
    return {
      slots,
      timeline,
      variable: false,
      start,
      end,
      release: "",
      repairSlots: [] as Slot[],
    };
  }
  let left = developmentCents(t);
  let variable = false;
  if (t.start && t.rate >= 0.01 && left > 0) {
    for (const day of workingDays(t.start, c)) {
      const used = Math.min(
        left,
        cents(t.profile?.[timeline.length] ?? t.rate),
      );
      if (used !== Math.min(left, cents(t.rate))) variable = true;
      const slot = { day, load: used / 100 };
      timeline.push(slot);
      if (used > 0) slots.push(slot);
      left -= used;
      if (!left) break;
    }
  }
  const last = !left ? (slots.at(-1)?.day ?? "") : "";
  const release = t.delivery ? last : "";
  const curve = release
    ? repairCurve(t, release, c, MAX_WORKDAYS - timeline.length)
    : null;
  const repairSlots = curve?.repairSlots ?? [];
  if (curve) {
    timeline.push(...curve.timeline);
    slots.push(...repairSlots);
  }
  return {
    slots,
    timeline,
    variable: variable || !!t.delivery,
    start: timeline[0]?.day ?? "",
    end: t.delivery ? (curve?.end ?? "") : last,
    release,
    repairSlots,
  };
}
export type Item = ReturnType<typeof schedule> & {
  overhead?: Overhead;
  task: Task;
  project: Project;
  feature: Feature;
};
export type Cell = {
  person: Person;
  day: string;
  used: number;
  limit: number;
  items: { item: Item; load: number }[];
};
export const key = (id: string, d: string) => id + "/" + d;
export function analyze(data: Data, planFor = schedule) {
  const members = data.people;
  const people = new Map(members.map((p) => [p.id, p]));
  let labels: ReturnType<typeof memberLabels> | undefined;
  const items = new Map<string, Item>(),
    cells = new Map<string, Cell>(),
    errors = new Map<string, Cell[]>();
  function record(item: Item) {
    const { task } = item;
    items.set(task.id, item);
    const person = people.get(task.owner);
    if (!person) return;
    for (const { day, load } of item.slots) {
      if (!reserved(task, item.release, day)) continue;
      const k = key(person.id, day);
      let cell = cells.get(k);
      if (!cell) {
        cell = {
          person,
          day,
          used: 0,
          limit: capacity(person, day),
          items: [],
        };
        cells.set(k, cell);
      }
      cell.used = fmt(cell.used + load);
      cell.items.push({ item, load });
    }
  }
  for (const project of data.projects) {
    for (const feature of containers(project))
      for (const task of feature.tasks)
        record({ project, feature, task, ...planFor(task, data.calendar) });
    if (project.overheads?.length)
      for (const item of overheadItems(project, data.calendar)) record(item);
  }
  const conflicts = [...cells.values()]
    .filter((c) => c.used > c.limit)
    .sort((a, b) => a.day.localeCompare(b.day));
  for (const c of conflicts)
    for (const { item } of c.items) {
      // Completed bookings still consume capacity. Only actionable items get alerts.
      if (item.task.actual) continue;
      const id = item.task.id;
      if (!errors.has(id)) errors.set(id, []);
      errors.get(id)!.push(c);
    }
  return {
    items,
    people,
    // Capacity simulations only use the numeric ledger. Resolve labels
    // once, and only for models that actually render member names.
    get memberNames() {
      return (labels ??= memberLabels(members));
    },
    cells,
    errors,
    conflicts,
    calendar: data.calendar,
    projects: data.projects,
  };
}
export type Model = ReturnType<typeof analyze>;
export function projectConflicts(
  model: Model,
  project: string,
  featuresOnly = false,
) {
  return model.conflicts.filter((c) =>
    c.items.some(
      ({ item }) =>
        item.project.id === project &&
        !item.task.actual &&
        (!featuresOnly || !item.overhead),
    ),
  );
}
// Remove the original booking, including when the draft changes owner or date.
export function availability(t: Task, m: Model, day: string) {
  const person = m.people.get(t.owner);
  const limit = person ? capacity(person, day) : 0;
  const others =
    m.cells
      .get(key(t.owner, day))
      ?.items.filter((e) => e.item.task.id !== t.id) ?? [];
  const used = others.reduce((n, e) => n + cents(e.load), 0);
  const balance = cents(limit) - used;
  return {
    others,
    limit,
    used: used / 100,
    free: Math.max(0, balance) / 100,
    excess: Math.max(0, -balance) / 100,
  };
}

export function overloads(t: Task, m: Model, slots: Slot[]) {
  if (!t.owner || t.mode) return [];
  return slots.filter(({ day, load }) => load > availability(t, m, day).free);
}

export function trimProfile(profile: (number | null)[]) {
  while (profile.length && profile.at(-1) === null) profile.pop();
  return profile.length ? profile : undefined;
}

// A dated proposal does not consume personal capacity. An explicit freeze
// still protects it against assigning a different owner.
export function frozenProposal(item: Item | undefined) {
  const until = item?.project.freezeUntil;
  return !!(
    item &&
    !item.task.owner &&
    until &&
    item.slots.some((s) => s.day <= until)
  );
}

export type PhaseLimit = {
  name: string;
  path?: string;
  date: string;
  source?: { project: Project };
};

// Low-level capacity functions also accept a saved model without a dependency
// graph. Include empty projects, whose phases can be referenced by other teams.
export function savedPhaseLimit(t: Task, m: Model, calendar: Calendar) {
  const item = m.items.get(t.id);
  let feature: Feature | undefined = item?.feature;
  if (!t.phaseDeadline && !feature?.phaseDeadline && !feature?.parentId) return;
  const gates = t.phaseDeadline ? [t.phaseDeadline] : [];
  const seen = new Set<string>();
  while (feature && !seen.has(feature.id)) {
    seen.add(feature.id);
    if (feature.phaseDeadline) gates.push(feature.phaseDeadline);
    const parent = feature.parentId;
    feature = parent
      ? item?.project.features.find((f) => f.id === parent)
      : undefined;
  }
  if (!gates.length) return;
  const projects = m.projects ?? [
    ...new Set([...m.items.values()].map((i) => i.project)),
  ];
  const phases = new Map(
    projects.flatMap((project) =>
      phaseRanges(project).map(
        (phase) => [phase.id, { phase, project }] as const,
      ),
    ),
  );
  let earliest: (PhaseLimit & { id: string }) | undefined;
  for (const { id, advance } of gates) {
    const source = phases.get(id);
    if (!source) return { name: id, date: "" };
    const date = phaseDeadlineDate(source.phase.to, advance, calendar);
    if (!earliest || earliest.date > date)
      earliest = { id, name: source.phase.name, date, source };
  }
  if (earliest)
    return { ...earliest, path: phaseNames(projects).get(earliest.id)!.path };
}

export function phaseLimitLabel(limit: PhaseLimit) {
  const path =
    limit.path ??
    (limit.source ? limit.source.project.name + " / " : "") + limit.name;
  return "阶段截止「" + path + "」" + limit.date;
}

export function phaseLimitError(limit: PhaseLimit, end: string) {
  if (!limit.date)
    return "无法计算" + phaseLimitLabel(limit) + "，请核对阶段设置。";
  return (
    phaseLimitLabel(limit) +
    "，预计超期至 " +
    end +
    "。请调整排期或核对阶段设置。"
  );
}

export function protectedStartConflict(
  item: Item | undefined,
  protect: string,
  minStart: string,
) {
  const first = item?.task.owner && item.slots[0]?.day;
  return !!first && first <= protect && first < minStart;
}

// Earliest finish with other commitments fixed. Never return a partial plan.
export function fitCapacity(
  t: Task,
  m: Model,
  calendar: Calendar,
  policy?: {
    // A planning window only restricts mutable effort. A dependency also
    // constrains the first positive booking, even when it is protected.
    first?: string;
    minStart?: string;
    protect: string;
    finish?: string;
    deadline?: string;
  },
) {
  if (
    t.actual ||
    t.delivery?.actual ||
    t.mode ||
    t.locked ||
    m.items.get(t.id)?.overhead ||
    !m.people.has(t.owner) ||
    t.days < 0.01 ||
    t.rate < 0.01 ||
    t.rate > 1
  )
    return null;
  const existing = m.items.get(t.id);
  if (frozenProposal(existing) || existing?.task.delivery?.actual) return null;
  const protect = [
    existing?.project.freezeUntil ?? "",
    policy?.protect ?? "",
  ].sort()[1];
  const minStart = policy?.minStart ?? "";
  if (protectedStartConflict(existing, protect, minStart)) return null;
  const first = [policy?.first ?? "", minStart].sort()[1];
  if (existing?.release && existing.task.owner && existing.release <= protect)
    return null;
  const fixed = existing?.task.owner
    ? existing.slots.filter((slot) => slot.day <= protect)
    : [];
  if (
    fixed.length &&
    (existing?.task.owner !== t.owner ||
      (!!t.delivery &&
        fixed.reduce((n, s) => n + cents(s.load), 0) >= developmentCents(t)) ||
      existing.start !== schedule(t, calendar).start ||
      fixed.at(-1)!.day === existing.end ||
      fixed.reduce((n, s) => n + cents(s.load), 0) >= cents(t.days))
  )
    return null;
  const deadline =
    policy?.deadline !== undefined
      ? policy.deadline || undefined
      : savedPhaseLimit(t, m, calendar)?.date;
  const fit = allocate(
    t,
    calendar,
    (day) => (day < first ? 0 : availability(t, m, day).free),
    (day, index) =>
      day <= protect
        ? cents(fixed.length ? (existing?.timeline[index]?.load ?? 0) : 0)
        : undefined,
    policy?.finish,
  );
  return fit && deadline !== undefined && fit.end > deadline ? null : fit;
}

export function allocate(
  t: Task,
  calendar: Calendar,
  free: (day: string) => number,
  fixed?: (day: string, index: number) => number | undefined,
  finish = "",
) {
  const profile: (number | null)[] = [];
  let left = developmentCents(t);
  if (left <= 0) return null;
  const step = cents(t.rate);
  let backfill = -1;
  const forecast = t.delivery
    ? repairSearch(t, workingDays(t.start, calendar), MAX_WORKDAYS, free)
    : null;
  for (const day of workingDays(t.start, calendar)) {
    const need = Math.min(left, step);
    const reserved = fixed?.(day, profile.length);
    let used = reserved ?? Math.min(need, cents(free(day)));
    // A day that could finish early can cover any shortfall on the first
    // legal FF/SF finish day. Only mutable days can be used for this split.
    // A dual task can finish development only if the chosen repair curve
    // also fits. Keep the strategy, wait length and repair budget immutable.
    if (forecast && used > 0 && (used === left || backfill >= 0)) {
      const end = forecast(profile.length);
      if (end && end >= finish) {
        if (used < left) profile[backfill] = (left - used) / 100;
        if (reserved !== undefined && reserved !== need)
          profile.push(used / 100);
        return { profile: trimProfile(profile), end };
      }
      if (reserved !== undefined) return null;
      if (used === left) backfill = profile.length;
      used = 0;
    }
    if (!t.delivery && day < finish && used === left) {
      if (reserved !== undefined) return null;
      backfill = profile.length;
      used = 0;
    } else if (
      !t.delivery &&
      day >= finish &&
      backfill >= 0 &&
      used > 0 &&
      used < left
    ) {
      profile[backfill] = (left - used) / 100;
      // The default rate consumes exactly the remaining 'used' on this day.
      return { profile: trimProfile(profile), end: day };
    }
    profile.push(used === need ? null : used / 100);
    left -= used;
    if (!left) return { profile: trimProfile(profile), end: day };
  }
  return null;
}

// Reserve everything outside the selection before taking turns in priority order.
export function coordinate(
  owner: string,
  ids: string[],
  m: Model,
  calendar: Calendar,
  protection?: {
    today: string;
    deadline?: (id: string) => PhaseLimit | undefined;
    onLate?: (id: string, message: string) => void;
    limits: (
      id: string,
      placed: ReadonlyMap<
        string,
        { first: string; due: string; release: string }
      >,
    ) => { start: string; finish: string } | null;
  },
) {
  const placed = new Map<
    string,
    { first: string; due: string; release: string }
  >();
  const person = m.people.get(owner);
  if (!person || new Set(ids).size !== ids.length) return null;
  const used = new Map<string, number>();
  const load = (day: string) =>
    used.get(day) ?? cents(m.cells.get(key(owner, day))?.used ?? 0);
  const balance = (day: string) => cents(capacity(person, day)) - load(day);
  const changes = new Map<string, { profile: Task["profile"]; end: string }>();
  const fixed = (item: Item, day: string) =>
    day < (protection?.today ?? "") || day <= (item.project.freezeUntil ?? "");
  for (const id of ids) {
    const item = m.items.get(id);
    if (
      !item ||
      item.overhead ||
      item.task.mode ||
      item.task.actual ||
      item.task.delivery?.actual ||
      (item.release && fixed(item, item.release)) ||
      item.task.locked ||
      item.task.owner !== owner ||
      !item.start
    )
      return null;
    for (const slot of item.slots)
      if (!fixed(item, slot.day))
        used.set(slot.day, load(slot.day) - cents(slot.load));
  }
  for (const id of ids) {
    const item = m.items.get(id)!;
    const { task, timeline } = item;
    const limits = protection?.limits(id, placed);
    if (limits === null) return null;
    const fit = allocate(
      task,
      calendar,
      (day) =>
        day < (limits?.start ?? "") ? 0 : Math.max(0, balance(day)) / 100,
      (day, index) =>
        fixed(item, day) ? cents(timeline[index]?.load ?? 0) : undefined,
      limits?.finish,
    );
    if (!fit) return null;
    const limit = protection?.deadline
      ? protection.deadline(id)
      : savedPhaseLimit(task, m, calendar);
    if (limit && fit.end > limit.date) {
      protection?.onLate?.(id, phaseLimitError(limit, fit.end));
      return null;
    }
    changes.set(id, fit);
    const { slots, release, end } = schedule(
      { ...task, profile: fit.profile },
      calendar,
    );
    if (!end || end !== fit.end || !slots.length) return null;
    placed.set(id, {
      first: slots[0].day,
      due: fit.end,
      release: release || fit.end,
    });
    for (const slot of slots)
      if (!fixed(item, slot.day))
        used.set(slot.day, load(slot.day) + cents(slot.load));
  }
  const remaining = m.conflicts
    .filter((c) => c.person.id === owner && balance(c.day) < 0)
    .map((c) => c.day);
  return { changes, remaining };
}

// Count each leaf once, regardless of how many slots or conflicts it produced.
export function projectEffort(items: Item[]) {
  let total = 0,
    scheduled = 0;
  for (const { task, end } of items) {
    const value = cents(task.days);
    total += value;
    if (task.owner && end) scheduled += value;
  }
  const units = (value: number) => ({
    days: value / 100,
    months: fmt(value / 100, true),
  });
  return {
    total: units(total),
    scheduled: units(scheduled),
    pending: units(total - scheduled),
  };
}

// Workdays in (earlier, later]. Count complete weeks and apply only overrides in range.
export function workdayDelta(from: string, to: string, calendar: Calendar) {
  return workdayDistance(from, to, calendar);
}

function workdayAdjustment(day: string, calendar: Calendar) {
  return Number(work(day, calendar)) - Number(natural(day));
}

// An inclusive counter for a single pass over many intervals in one calendar.
export function workdayCounter(calendar: Calendar) {
  return indexedWorkdays(calendar, "inclusive");
}

function indexedWorkdays(calendar: Calendar, mode: "inclusive" | "delta") {
  const dates = Object.keys(calendar).sort();
  const counts = new Map<string, number>();
  // Lazy range sums over explicit dates. Overlapping intervals share whole
  // subtrees, and short intervals never read overrides outside their bounds.
  const sums = new Map<number, number>();
  function adjustments(
    a: string,
    b: string,
    left = 0,
    right = dates.length - 1,
    node = 1,
  ): number {
    if (left > right || dates[left] > b || dates[right] <= a) return 0;
    const whole = dates[left] > a && dates[right] <= b;
    const cached = whole ? sums.get(node) : undefined;
    if (cached !== undefined) return cached;
    const mid = (left + right) >>> 1;
    const sum =
      left === right
        ? workdayAdjustment(dates[left], calendar)
        : adjustments(a, b, left, mid, node * 2) +
          adjustments(a, b, mid + 1, right, node * 2 + 1);
    if (whole) sums.set(node, sum);
    return sum;
  }
  return (from: string, to: string) => {
    const interval = from + "/" + to;
    let count = counts.get(interval);
    if (count === undefined) {
      const start = mode === "inclusive" ? add(from, -1) : from;
      count = workdayDistance(start, to, calendar, adjustments);
      counts.set(interval, count);
    }
    return count;
  };
}

function workdayDistance(
  from: string,
  to: string,
  calendar: Calendar,
  adjustments?: (a: string, b: string) => number,
) {
  if (from === to) return 0;
  const [a, b] = from < to ? [from, to] : [to, from];
  const days = diff(b, a);
  let n = Math.floor(days / 7) * 5;
  for (let k = 0; k < days % 7; k++) if (natural(add(b, -k))) n++;
  if (adjustments) n += adjustments(a, b);
  else {
    for (const d in calendar)
      if (d > a && d <= b) n += workdayAdjustment(d, calendar);
  }
  return n && from > to ? -n : n;
}
export function forecastDue(t: Task, end: string) {
  const release = t.delivery?.actual;
  return t.actual || (release && release > end ? release : end);
}

// A calendar date can move without crossing any working days. Keep both
// dates for the UI and use the signed workday distance for lateness totals.
export function compareDue(
  baseline: string | undefined,
  due: string | undefined,
  calendar: Calendar,
) {
  return comparison(baseline, due, (a, b) => workdayDelta(a, b, calendar));
}

function comparison(
  baseline: string | undefined,
  due: string | undefined,
  distance: (from: string, to: string) => number,
) {
  const delta = baseline && due ? distance(baseline, due) : null;
  return { baseline: baseline || "", due: due || "", delta };
}

// Scope the index to one snapshot. Unchanged or missing dates need no index.
export function dueComparator(calendar: Calendar) {
  let count: ReturnType<typeof indexedWorkdays> | undefined;
  function distance(from: string, to: string) {
    if (from === to) return 0;
    count ??= indexedWorkdays(calendar, "delta");
    return count(from, to);
  }
  return (baseline: string | undefined, due: string | undefined) =>
    comparison(baseline, due, distance);
}

function gateDates(
  items: Item[],
  calendar: Calendar,
  parentBaseline: string | undefined,
  release: boolean,
) {
  function latest(get: (item: Item) => string | undefined) {
    let last = "";
    for (const item of items) {
      const d = get(item);
      if (!d) return "";
      if (d > last) last = d;
    }
    return last;
  }
  // A single-stage sibling contributes its delivery date to either gate.
  const baseline =
    parentBaseline ??
    latest(({ task }) =>
      release && task.delivery ? task.delivery.releaseBaseline : task.baseline,
    );
  const actual = latest(({ task }) =>
    release && task.delivery ? task.delivery.actual : task.actual,
  );
  const due =
    actual ||
    latest((i) =>
      release && i.task.delivery
        ? i.task.delivery.actual || i.release
        : forecastDue(i.task, i.end),
    );
  return { ...compareDue(baseline, due, calendar), actual };
}

export function deliveryDates(
  items: Item[],
  calendar: Calendar,
  parentBaseline?: string,
) {
  return gateDates(items, calendar, parentBaseline, false);
}
export function releaseDates(
  items: Item[],
  calendar: Calendar,
  parentBaseline?: string,
) {
  return gateDates(items, calendar, parentBaseline, true);
}
export function baselineCandidates(items: Item[]) {
  return items.filter(
    (i) => !i.overhead && i.end && !i.task.baseline && !i.task.actual,
  );
}
export function completion(list: Item[]) {
  return list.length && list.every((i) => i.end)
    ? list
        .map((i) => i.end)
        .sort()
        .at(-1)!
    : "";
}
export function pack(items: Item[]) {
  const lanes: Item[][] = [];
  const left = (i: Item) =>
    [
      i.start,
      i.task.baseline || i.start,
      i.task.actual || i.start,
      i.task.delivery?.releaseBaseline || i.start,
      i.task.delivery?.actual || i.start,
    ].sort()[0];
  const right = (i: Item) =>
    [
      i.end,
      i.task.baseline || "",
      i.task.actual || "",
      i.task.delivery?.releaseBaseline || "",
      i.task.delivery?.actual || "",
    ].sort()[4];
  for (const item of [...items].sort((a, b) =>
    left(a).localeCompare(left(b)),
  )) {
    const lane = lanes.find(
      (l) => item.start && l.at(-1)!.end && right(l.at(-1)!) < left(item),
    );
    if (lane) lane.push(item);
    else lanes.push([item]);
  }
  return lanes;
}
export function phaseStart(p: Project, phase: Mark, target: string) {
  let min = p.from,
    max = p.to;
  for (const { date } of p.phases) {
    if (date < phase.date && date >= min) min = add(date, 1);
    if (date > phase.date && date <= max) max = add(date, -1);
  }
  return target < min ? min : target > max ? max : target;
}
export function bounds(p: Project, m: Model) {
  const items = containers(p).flatMap((f) =>
    f.tasks.map((t) => m.items.get(t.id)!),
  );
  const dates = [
    p.from,
    p.to,
    ...p.marks.map((x) => x.date),
    ...(p.overheads ?? []).flatMap((o) =>
      o.scope === "custom" ? [o.from || "", o.to || ""] : [],
    ),
    ...p.features.map((f) => f.baseline || ""),
    ...items.flatMap((i) => [
      i.start,
      i.end,
      i.task.baseline || "",
      i.task.actual || "",
      i.task.delivery?.actual || "",
      i.task.delivery?.releaseBaseline || "",
    ]),
  ]
    .filter(Boolean)
    .sort();
  return { start: dates[0], end: dates.at(-1)! };
}

// Look for a contiguous set of working days, charging only the remainder on the last one.
export function nextAvailable(
  task: Task,
  model: Model,
  calendar: Calendar,
  draftDeadline?: string,
) {
  const p = model.people.get(task.owner);
  if (
    !p ||
    task.actual ||
    task.delivery?.actual ||
    task.mode ||
    task.locked ||
    model.items.get(task.id)?.overhead ||
    task.profile?.length ||
    !validDate(task.start) ||
    task.rate < 0.01 ||
    task.days < 0.01
  )
    return "";
  const deadline =
    draftDeadline !== undefined
      ? draftDeadline || undefined
      : savedPhaseLimit(task, model, calendar)?.date;
  const limit = add(task.start, 365);
  if (task.delivery) {
    for (const start of workingDays(task.start, calendar)) {
      if (start > limit) break;
      const shifted = schedule({ ...task, start }, calendar);
      if (deadline !== undefined && shifted.end > deadline) break;
      if (shifted.end && !overloads(task, model, shifted.slots).length)
        return start;
    }
    return "";
  }
  const amount = Math.round(task.days * 100),
    step = Math.round(task.rate * 100);
  let remaining = amount,
    from = "";
  if (Math.ceil(amount / step) > MAX_WORKDAYS) return "";
  for (const day of workingDays(task.start, calendar, Infinity)) {
    if ((!from && day > limit) || (deadline && day > deadline)) return "";
    const need = Math.min(step, remaining);
    if (need > cents(availability(task, model, day).free)) {
      from = "";
      remaining = amount;
      continue;
    }
    from ||= day;
    remaining -= need;
    if (!remaining) return from;
  }
  return "";
}
