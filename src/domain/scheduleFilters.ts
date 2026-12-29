import { forecastDue, type Item } from "./plan.ts";
import type { Progress } from "./execution.ts";
import { executionValues } from "./execution.ts";

export type ScheduleRow = {
  id: string;
  completion?: string;
  schedule: string;
  type: string;
  owner?: string;
  flags: string[];
  progress?: string[];
};
export type Dimension = Exclude<keyof ScheduleRow, "id">;
export type Filter = Partial<Record<Dimension, string[]>>;
export function toggleOption(
  filter: Filter,
  field: Dimension,
  value: string,
): Filter {
  const options = filter[field] ?? [];
  const result = { ...filter };
  const next = options.includes(value)
    ? options.filter((v) => v !== value)
    : [...options, value];
  if (next.length) result[field] = next;
  else delete result[field];
  return result;
}
export function facetValues(row: ScheduleRow, field: Dimension) {
  const value = row[field];
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}
export function filterItems(
  rows: ScheduleRow[],
  filter: Filter,
  except?: Dimension,
) {
  const fields = (Object.keys(filter) as Dimension[]).filter(
    (k) => k !== except && filter[k]?.length,
  );
  if (!fields.length) return rows;
  const selected = fields.map((field) => ({
    field,
    values: new Set(filter[field]),
  }));
  return rows.filter((row) =>
    selected.every(({ field, values }) =>
      facetValues(row, field).some((value) => values.has(value)),
    ),
  );
}
export function scheduleRow(
  item: Item,
  day: string,
  conflict: boolean,
  dependency: string[] | undefined,
  feedback: boolean,
  progress?: Progress,
): ScheduleRow {
  const { task: t, start, end, overhead } = item;
  const flags: string[] = [];
  if (!t.actual && conflict) flags.push("人力冲突");
  const due = forecastDue(t, end);
  if (!t.actual && due && due < day) flags.push("已逾期");
  if (dependency) flags.push(...dependency);
  if (t.locked) flags.push("锁定排期");
  return {
    id: t.id,
    schedule: t.mode === "unknown" ? "待估算" : start ? "已排期" : "未排期",
    type: overhead
      ? "公共投入"
      : t.mode === "event"
        ? "事件"
        : t.mode === "wait"
          ? "等待"
          : "工作",
    completion: overhead ? undefined : t.actual ? "已完成" : "未完成",
    owner: t.owner || "",
    progress:
      feedback && !overhead && !t.actual
        ? executionValues(t, progress)
        : undefined,
    flags,
  };
}
