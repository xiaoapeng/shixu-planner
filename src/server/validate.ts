import { z } from "zod";
import { validDate, diff, type Data, type Member } from "../domain/plan.ts";
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const name = z.string().trim().min(1).max(80);
const date = z.string().refine(validDate);
const color = z.number().int().min(0).max(7);
const decimal = z
  .number()
  .refine((x) => Math.abs(Math.round(x * 100) - x * 100) < 1e-6);
const rate = z.number().min(0).max(1).and(decimal);
const mark = z.object({ id, name, date, color });
const task = z
  .object({
    id,
    name,
    owner: z.union([id, z.literal("")]),
    start: z.union([date, z.literal("")]),
    rate: z.number().min(0.01).and(rate),
    days: z.number().min(0.5).max(3000).and(decimal),
  })
  .refine((t) => Math.ceil(t.days / t.rate) <= 3600);
const person = z.object({
  id,
  name,
  role: z.string().max(60),
  color,
  rate,
  windows: z.array(z.object({ from: date, to: date, rate })).max(300),
});
const schema = z.object({
  people: z.array(person).max(1000),
  calendar: z.record(date, z.boolean()),
  projects: z
    .array(
      z.object({
        id,
        name,
        from: date,
        to: date,
        phases: z.array(mark),
        marks: z.array(mark),
        features: z.array(z.object({ id, name, color, tasks: z.array(task) })),
      }),
    )
    .max(200),
});
export function check(
  test: unknown,
  message: string,
  status = 400,
): asserts test {
  if (!test) throw Object.assign(Error(message), { status });
}
export function validate(body: unknown) {
  const parsed = schema.safeParse(body);
  check(
    parsed.success,
    "数据有误，请检查名称、日期、投入与人天（至少 0.5 人天，最多两位小数，工期上限 3600 工作日）",
  );
  const data = parsed.data;
  check(
    new TextEncoder().encode(JSON.stringify(data)).length < 900000,
    "组数据超过 900 KB，请拆分工作组",
  );
  const ids = new Set<string>();
  function unique(id: string) {
    check(!ids.has(id), "编号重复，请重新导入");
    ids.add(id);
  }
  const people = new Set(data.people.map((p) => p.id));
  for (const p of data.people) {
    unique(p.id);
    let end = "";
    for (const w of [...p.windows].sort((a, b) =>
      a.from.localeCompare(b.from),
    )) {
      check(w.from > end && w.to >= w.from, "成员时段重叠或日期无效");
      end = w.to;
    }
  }
  let total = 0;
  for (const p of data.projects) {
    unique(p.id);
    check(
      p.from <= p.to && diff(p.to, p.from) <= 3653,
      "项目结束日需在开始日之后，跨度不超过 10 年",
    );
    const dates = new Set<string>();
    for (const s of p.phases) {
      unique(s.id);
      check(
        s.date >= p.from && s.date <= p.to && !dates.has(s.date),
        "阶段起点必须在项目内且不能重叠",
      );
      dates.add(s.date);
    }
    for (const m of p.marks) unique(m.id);
    for (const f of p.features) {
      unique(f.id);
      for (const t of f.tasks) {
        unique(t.id);
        check(!t.start || t.owner, "请先指定负责人，或清空开始日期");
        check(
          !t.owner || people.has(t.owner),
          "该成员仍有关联特性，请先重新指派",
        );
        if (t.start) total += Math.ceil(t.days / t.rate);
      }
    }
  }
  check(total <= 120000, "单组累计工期过大，请拆分为多个组");
  return data;
}
export function authorize(old: Data, next: Data, me: Member) {
  if (me.manager) return;
  const restricted = (d: Data) => [
    d.people,
    d.calendar,
    d.projects.map((p) => (me.projects.includes(p.id) ? p.id : p)),
  ];
  check(
    me.projects.length &&
      JSON.stringify(restricted(old)) === JSON.stringify(restricted(next)),
    "当前账号没有该操作的编辑权限",
    403,
  );
}
