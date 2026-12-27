import { fmt, type Cell, type Item, type Person } from "./plan.ts";

export const actionableConflict = (cell: Cell) =>
  cell.used > cell.limit && cell.items.some(({ item }) => !item.task.actual);

export type ConflictItem = {
  item: Item;
  first: string;
  count: number;
  load: number;
};
type ConflictDay = { cell: Cell; done: number; excess: number };
export type ConflictGroup = {
  person: Person;
  days: ConflictDay[];
  items: ConflictItem[];
  done: number;
  excess: number;
};

// The model has one cell per person and date. Count excess exactly once per
// cell, even when several projects share it. Completed work still uses capacity.
export function groupConflicts(cells: readonly Cell[]): ConflictGroup[] {
  const byPerson = new Map<string, Cell[]>();
  for (const cell of cells) {
    if (!actionableConflict(cell)) continue;
    const id = cell.person.id;
    const list = byPerson.get(id) ?? [];
    list.push(cell);
    byPerson.set(id, list);
  }
  const groups: ConflictGroup[] = [];
  for (const list of byPerson.values()) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    const rows = new Map<string, ConflictItem>();
    let doneTotal = 0,
      excessTotal = 0;
    const days = list.map((cell) => {
      let done = 0;
      for (const { item, load } of cell.items) {
        if (item.task.actual) {
          done = fmt(done + load);
          continue;
        }
        const id = item.task.id;
        const row = rows.get(id) ?? {
          item,
          first: cell.day,
          count: 0,
          load: 0,
        };
        row.count++;
        row.load = fmt(row.load + load);
        rows.set(id, row);
      }
      const excess = fmt(cell.used - Math.max(done, cell.limit));
      doneTotal = fmt(doneTotal + done);
      excessTotal = fmt(excessTotal + excess);
      return { cell, done, excess };
    });
    groups.push({
      person: list[0].person,
      days,
      items: [...rows.values()],
      done: doneTotal,
      excess: excessTotal,
    });
  }
  return groups.sort(
    (a, b) =>
      b.excess - a.excess ||
      a.days[0].cell.day.localeCompare(b.days[0].cell.day),
  );
}
