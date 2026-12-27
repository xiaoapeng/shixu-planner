import { type Data, type Member } from "../domain/plan.ts";
import { today } from "../runtime.ts";
import { reviewProject } from "../domain/retrospective.ts";
import { visibleWork, type loadWork } from "./execution.ts";
import { check } from "./validate.ts";

type Work = ReturnType<typeof loadWork>;
const allowed = new Set([
  "op",
  "project",
  "revision",
  "viewer",
  "group",
  "dualDelivery",
  "workSummary",
  "secure",
  "resources",
  "dependencyTree",
  "featureTree",
  "planning",
]);
export function verifyEffort(
  work: Work,
  data: Data,
  members: Member[],
  me: Member,
  b: Record<string, unknown>,
  now: number,
) {
  check(b.dualDelivery === true, "请刷新后再核对项目投入", 409);
  check(
    !!b.group &&
      typeof b.group === "string" &&
      Object.keys(b).every((k) => allowed.has(k)),
    "请核对项目投入参数",
  );
  const p = data.projects.find((p) => p.id === b.project);
  check(p, "找不到本组项目");
  check(me.manager || me.projects.includes(p.id), "需要项目编辑权限", 403);
  const r = reviewProject(
    data,
    p.id,
    visibleWork(work, members, me).ledger ?? [],
  );
  check(r.canVerify, "请确认项目交付、完成估算，补齐各项投入后再核对");
  (work.events ??= []).push({
    project: p.id,
    task: p.id,
    day: today(),
    person: "",
    title: p.name,
    by: me.name,
    at: now,
    action: "核对项目投入",
  });
}
