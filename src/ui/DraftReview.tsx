import { useMemo, useState } from "react";
import { taskMeasure } from "./taskLabels";
import { phaseLabels } from "../domain/phaseBand";
import { usePlan } from "./common";
import {
  draftChanges,
  mergeDraft,
  nodeKind,
  restoreField,
  type Draft,
  type Field,
} from "./draft";

// Each incoming snapshot becomes the base for the next comparison. A conflict
// remains pending until it is resolved or both sides converge.
export function useDraft<T extends Draft>(
  latest: T | undefined,
  initial: () => T,
) {
  const { s } = usePlan();
  const phaseIds = useMemo(
    () => new Set(s.data.projects.flatMap((q) => q.phases.map((v) => v.id))),
    [s.data.projects],
  );
  const [state, set] = useState(() => {
    const draft = latest ?? initial();
    return { base: draft, draft, conflicts: [] as Field[] };
  });
  const { base, draft, conflicts } = state;
  if (latest && latest !== base) {
    set({
      base: latest,
      ...mergeDraft(base, draft, latest, conflicts, phaseIds),
    });
  }
  function update(value: T) {
    const changed = draftChanges(base, value, phaseIds);
    set({
      ...state,
      draft: value,
      conflicts: conflicts.filter((k) => changed.includes(k)),
    });
  }
  function resolve(field: Field, useLatest: boolean) {
    set({
      base,
      draft: useLatest ? restoreField(draft, base, field, phaseIds) : draft,
      conflicts: conflicts.filter((k) => k !== field),
    });
  }
  return {
    ...state,
    update,
    resolve,
    dirty: draftChanges(base, draft, phaseIds).length > 0,
  };
}

const labels = {
  name: "名称",
  description: "Markdown 描述",
  color: "时间轴颜色",
  baseline: "历史手填交期",
  kind: "节点类型",
  owner: "负责人",
  schedule: "排期与实际完成",
  constraints: "依赖与里程碑",
  phaseDeadline: "项目阶段",
  skills: "技能要求",
  role: "所需角色",
  locked: "排期锁定",
};
export function DraftReview({
  draft,
  base,
  conflicts,
  resolve,
}: {
  draft: Draft;
  base: Draft;
  conflicts: Field[];
  resolve: (field: Field, useLatest: boolean) => void;
}) {
  const { m, p, s } = usePlan();
  function ownerName(owner?: string) {
    return owner
      ? (m.people.get(owner)?.name ?? "成员已移除") + " (" + owner + ")"
      : "未指派";
  }
  function display(d: Draft, field: Field) {
    if (field === "name" || field === "description")
      return d[field] || "（空）";
    if (field === "kind") return nodeKind(d) || "（空）";
    if (field === "owner") return ownerName(d.owner);
    if (field === "baseline") return d.baseline || "未设置";
    if (field === "phaseDeadline") {
      const phaseName = (id: string) => {
        for (const project of s.data.projects) {
          const phase = project.phases.find((v) => v.id === id);
          if (phase) return project.name + " / " + phase.name;
        }
      };
      const rule = d.phaseDeadline;
      const lines = (d.predecessors ?? []).flatMap((e) => {
        const name = phaseName(e.id);
        if (!name) return [];
        const type = e.type ?? "FS";
        return [
          name +
            " · " +
            phaseLabels[type] +
            (e.lag ? " · 间隔 " + e.lag + " 工作日" : ""),
        ];
      });
      if (rule)
        lines.push(
          (phaseName(rule.id) ?? "阶段已移除") +
            " · " +
            (rule.advance
              ? "提前 " + rule.advance + " 工作日截止"
              : "阶段末日截止"),
        );
      return lines.join("\n") || "未设置";
    }
    if ("tasks" in d && field !== "constraints")
      return ["蓝色", "紫色", "青色", "橙色", "粉色", "靛色", "绿色", "灰色"][
        d.color
      ];
    if (field === "constraints")
      return (
        [
          ...(d.predecessors ?? [])
            .filter(
              (e) =>
                !s.data.projects.some((q) =>
                  q.phases.some((v) => v.id === e.id),
                ),
            )
            .map(
              (e) =>
                (m.items.get(e.id)?.task.name ??
                  s.data.projects
                    .flatMap((q) => [...q.features, ...q.phases])
                    .find((f) => f.id === e.id)?.name ??
                  e.id) +
                " " +
                (e.type ?? "FS") +
                (e.gate === "release" ? " 开发准出" : "") +
                " +" +
                e.lag +
                " 工作日",
            ),
          p.marks.find((x) => x.id === d.milestoneId)?.name,
        ]
          .filter(Boolean)
          .join(" · ") || "无"
      );
    if ("tasks" in d) return "";
    if (field === "role") return d.role || "不限";
    if (field === "skills")
      return (
        d.skills?.map((k) => k.name + " " + k.level + " 级").join("、") || "无"
      );
    if (field === "locked") return d.locked ? "锁定" : "未锁定";
    if (d.mode)
      return [
        taskMeasure(d),
        ownerName(d.owner),
        d.start,
        d.actual && d.actual + " 完成",
      ]
        .filter(Boolean)
        .join(" · ");
    return [
      ownerName(d.owner),
      d.start || "待排期",
      d.days + " 人日",
      ...(d.delivery
        ? [
            "双阶段 · 修复预留 " + d.delivery.repair + " 人日",
            "测试 " +
              d.delivery.testDays +
              (d.delivery.unit === "work" ? " 工作日" : " 自然日"),
            { parallel: "伴随测试", after: "集中修复", custom: "自定义修复" }[
              d.delivery.strategy
            ] + (d.delivery.profile?.join("、") ?? ""),
            ...(d.delivery.releaseBaseline
              ? ["历史手填准出 " + d.delivery.releaseBaseline]
              : []),
            "实际准出 " + (d.delivery.actual ?? "未准出"),
            ...(d.delivery.repairing ? ["修复中"] : []),
          ]
        : []),
      "默认每日 " + d.rate + " 人日",
      d.actual ? d.actual + " 完成" : "未完成",
      d.profile
        ? "逐日投入（人日）" + d.profile.map((v) => v ?? "默认").join("、")
        : "均匀投入",
    ].join(" · ");
  }

  return (
    <section className="fields draftReview">
      <strong className="error" role="alert">
        同一项存在不同修改，请逐项确认后保存。
      </strong>
      {conflicts.map((field) => (
        <div key={field}>
          <strong>{labels[field]}</strong>
          <div className="draftOptions">
            {[false, true].map((latest) => {
              const value = display(latest ? base : draft, field);
              const title = latest ? "最新值" : "我的修改";
              return (
                <div key={title}>
                  <label>
                    {title}
                    <textarea
                      readOnly
                      rows={field === "description" ? 6 : 3}
                      value={value}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn"
                    aria-label={
                      labels[field] +
                      " · " +
                      (latest ? "采用最新值" : "保留我的修改")
                    }
                    onClick={() => resolve(field, latest)}
                  >
                    {latest ? "采用最新值" : "保留我的修改"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
