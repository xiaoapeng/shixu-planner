export type Calendar = Record<string, boolean>;
export type WindowRate = { from: string; to: string; rate: number };
export type Person = {
  id: string;
  name: string;
  role: string;
  rate: number;
  windows: WindowRate[];
  color: number;
};
export type Task = {
  id: string;
  name: string;
  owner: string;
  start: string;
  days: number;
  rate: number;
};
export type Feature = {
  id: string;
  name: string;
  color: number;
  tasks: Task[];
};
export type Mark = { id: string; name: string; date: string; color: number };
export type Project = {
  id: string;
  name: string;
  from: string;
  to: string;
  phases: Mark[];
  marks: Mark[];
  features: Feature[];
};
export type Data = {
  people: Person[];
  projects: Project[];
  calendar: Calendar;
};
export type User = { id: string; name: string };
export type Member = User & { manager: boolean; projects: string[] };
export type State = {
  id: string;
  name: string;
  revision: number;
  data: Data;
  me: Member;
  members: Member[];
  admin: boolean;
  setup: boolean;
  history: { by: string; at: number; action: string }[];
};
export const dayNumber = (d: string) => Date.parse(d + "T00:00:00Z") / 86400000;
export const add = (d: string, n: number) =>
  new Date((dayNumber(d) + n) * 86400000).toISOString().slice(0, 10);
export const diff = (a: string, b: string) =>
  Math.round(dayNumber(a) - dayNumber(b));
export const week = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();
export const today = () =>
  new Date(Date.now() + 28800000).toISOString().slice(0, 10);
export const md = (d: string) =>
  d ? Number(d.slice(5, 7)) + "/" + Number(d.slice(8)) : "—";
export const range = (n: number) =>
  Array.from({ length: Math.max(0, n) }, (_, i) => i);
export const validDate = (d: string) =>
  /^20\d\d-\d\d-\d\d$/.test(d) &&
  Number.isFinite(dayNumber(d)) &&
  add(d, 0) === d;
export const natural = (d: string) => week(d) !== 0 && week(d) !== 6;
export const work = (d: string, c: Calendar) => c[d] ?? natural(d);
export const fmt = (n: number, months = false) =>
  +(months ? (n / 21.75).toFixed(3) : n.toFixed(2));
export const uid = () => crypto.randomUUID();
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
export function schedule(t: Task, c: Calendar) {
  const slots: Slot[] = [];
  if (t.start && validDate(t.start) && t.rate > 0 && t.days >= 0.5) {
    let left = Math.round(t.days * 100),
      step = Math.round(t.rate * 100);
    for (let d = t.start, n = 0; left > 0 && n < 18000; d = add(d, 1), n++) {
      if (!work(d, c)) continue;
      const used = Math.min(left, step);
      slots.push({ day: d, load: used / 100 });
      left -= used;
    }
  }
  return { slots, start: slots[0]?.day || "", end: slots.at(-1)?.day || "" };
}
export type Item = ReturnType<typeof schedule> & {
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
export function analyze(data: Data) {
  const people = new Map(data.people.map((p) => [p.id, p]));
  const items = new Map<string, Item>(),
    cells = new Map<string, Cell>(),
    errors = new Map<string, Cell[]>();
  for (const project of data.projects)
    for (const feature of project.features)
      for (const task of feature.tasks) {
        const item = {
          project,
          feature,
          task,
          ...schedule(task, data.calendar),
        };
        items.set(task.id, item);
        const person = people.get(task.owner);
        if (!person) continue;
        for (const { day, load } of item.slots) {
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
  const conflicts = [...cells.values()]
    .filter((c) => c.used > c.limit)
    .sort((a, b) => a.day.localeCompare(b.day));
  for (const c of conflicts)
    for (const { item } of c.items) {
      const id = item.task.id;
      if (!errors.has(id)) errors.set(id, []);
      errors.get(id)!.push(c);
    }
  return { items, people, cells, errors, conflicts };
}
export type Model = ReturnType<typeof analyze>;
export function completion(list: Item[]) {
  return list.length && list.every((i) => i.end && i.task.owner)
    ? list
        .map((i) => i.end)
        .sort()
        .at(-1)!
    : "";
}
export function pack(items: Item[]) {
  const lanes: Item[][] = [];
  for (const item of [...items].sort((a, b) =>
    a.start.localeCompare(b.start),
  )) {
    const lane = lanes.find(
      (l) => item.start && l.at(-1)!.end && l.at(-1)!.end < item.start,
    );
    if (lane) lane.push(item);
    else lanes.push([item]);
  }
  return lanes;
}
export function bounds(p: Project, m: Model) {
  const items = p.features.flatMap((f) =>
    f.tasks.map((t) => m.items.get(t.id)!),
  );
  const dates = [
    p.from,
    p.to,
    ...p.marks.map((x) => x.date),
    ...items.flatMap((i) => [i.start, i.end]),
  ]
    .filter(Boolean)
    .sort();
  return { start: dates[0], end: dates.at(-1)! };
}

// Look for a contiguous set of working days, charging only the remainder on the last one.
export function nextAvailable(task: Task, model: Model, calendar: Calendar) {
  const p = model.people.get(task.owner);
  if (!p || !validDate(task.start) || task.rate < 0.01 || task.days < 0.5)
    return "";
  const amount = Math.round(task.days * 100),
    step = Math.round(task.rate * 100);
  let remaining = amount,
    from = "";
  for (let i = 0; i <= 365 + Math.ceil(amount / step) * 2 && i < 10000; i++) {
    const day = add(task.start, i);
    if (!work(day, calendar)) continue;
    const used =
      model.cells
        .get(key(p.id, day))
        ?.items.filter((e) => e.item.task.id !== task.id)
        .reduce((n, e) => n + Math.round(e.load * 100), 0) || 0;
    const need = Math.min(step, remaining);
    if (used + need > Math.round(capacity(p, day) * 100)) {
      from = "";
      remaining = amount;
      continue;
    }
    if (!from) {
      if (i > 365) return "";
      from = day;
    }
    remaining -= need;
    if (!remaining) return from;
  }
  return "";
}
