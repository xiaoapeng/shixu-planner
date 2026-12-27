import { gapTotals, isGap, type GapLine } from "./gapReport.ts";
import {
  add,
  capacity,
  key,
  work,
  type Calendar,
  type Model,
  type Person,
} from "./plan.ts";
import { normalized } from "./staffing.ts";

function groupBy(lines: GapLine[], id: (line: GapLine) => string) {
  const map = new Map<string, GapLine[]>();
  for (const line of lines) {
    const k = id(line);
    const bucket = map.get(k);
    if (bucket) bucket.push(line);
    else map.set(k, [line]);
  }
  return map;
}

// Keep a single row even when a day's demand is partly covered by available
// capacity. Commitment dates and unestimated work are not days of effort.
export function gapCards(lines: GapLine[]) {
  const cards = groupBy(lines, (l) => l.item.task.id);
  return Array.from(cards, ([id, entries]) => {
    const { item, person, role } = entries[0];
    const dates = Array.from(
      groupBy(
        entries.filter((l) => isGap(l.kind)),
        (l) => l.day,
      ),
      ([day, parts]) => ({
        day,
        total: gapTotals(parts),
        detail: parts[0].detail,
      }),
    ).sort((a, b) => a.day.localeCompare(b.day));
    return {
      id,
      item,
      person,
      role,
      dates,
      total: gapTotals(entries),
      commitment: entries.find((l) => l.kind === "noCommitment"),
    };
  }).sort(
    (a, b) =>
      b.total.gap - a.total.gap ||
      (a.dates[0]?.day ?? "").localeCompare(b.dates[0]?.day ?? "") ||
      a.id.localeCompare(b.id),
  );
}

export function gapRoles(lines: GapLine[], model: Model) {
  const byRole = groupBy(
    lines.filter(
      (l) => isGap(l.kind) || (l.kind === "undated" && !l.item.task.owner),
    ),
    (l) => normalized(l.role),
  );
  const pool = new Map<string, Person[]>();
  for (const person of model.people.values()) {
    const id = normalized(person.role ?? "");
    if (!id || !byRole.has(id)) continue;
    if (!pool.has(id)) pool.set(id, []);
    pool.get(id)!.push(person);
  }
  return Array.from(byRole, ([id, entries]) => ({
    id,
    role: entries[0].role,
    people: pool.get(id) ?? [],
    lines: entries,
    total: gapTotals(entries),
  })).sort(
    (a, b) =>
      b.total.gap - a.total.gap ||
      b.total.undated - a.total.undated ||
      a.id.localeCompare(b.id),
  );
}

// Advisory interval balance for the selected role. Never subtract this
// from unassigned work. Only same-day spare capacity can cover a slot.
export function roleAvailability(
  people: Person[],
  model: Model,
  calendar: Calendar,
  from: string,
  to: string,
) {
  let free = 0;
  for (let day = from; day <= to; day = add(day, 1)) {
    if (work(day, calendar))
      for (const p of people) {
        free += Math.max(
          0,
          Math.round(capacity(p, day) * 100) -
            Math.round((model.cells.get(key(p.id, day))?.used ?? 0) * 100),
        );
      }
    if (day === to) break;
  }
  return free / 100;
}
