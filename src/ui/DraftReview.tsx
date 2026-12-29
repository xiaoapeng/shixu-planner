import { useId, useMemo, useState } from "react";
import {
  dependencyLabels,
  releasedCapacityLabels,
  taskMeasure,
} from "./taskLabels";
import { dependencyGraph } from "../domain/relations";
import { phaseLabels } from "../domain/phaseBand";
import { usePlan } from "./common";
import {
  scheduleChoice,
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
  invalidSchedule = false,
  freezeUntil?: string,
) {
  const { s } = usePlan();
  const phaseIds = useMemo(
    () => new Set(s.data.projects.flatMap((q) => q.phases.map((v) => v.id))),
    [s.data.projects],
  );
  const [state, set] = useState(() => {
    const draft = latest ?? initial();
    return {
      base: draft,
      draft,
      conflicts: [] as Field[],
      submitted: [] as Field[],
    };
  });
  const { base, draft, conflicts } = state;
  const changedFields = draftChanges(base, draft, phaseIds);
  const reviewSchedule = conflicts.includes("schedule");
  const choice =
    reviewSchedule ||
    (latest && freezeUntil && changedFields.includes("schedule"))
      ? scheduleChoice(
          base,
          draft,
          invalidSchedule,
          freezeUntil
            ? { until: freezeUntil, calendar: s.data.calendar }
            : undefined,
        )
      : undefined;
  if (latest && latest !== base) {
    set({
      base: latest,
      ...mergeDraft(
        base,
        draft,
        latest,
        conflicts,
        phaseIds,
        invalidSchedule,
        state.submitted,
      ),
      submitted: [],
    });
  }
  function update(value: T) {
    const changed = draftChanges(base, value, phaseIds);
    set({
      ...state,
      draft: value,
      conflicts: conflicts.filter(
        (k) => changed.includes(k) || (k === "schedule" && invalidSchedule),
      ),
    });
  }
  function resolve(field: Field, useLatest: boolean) {
    const next = useLatest
      ? restoreField(draft, base, field, phaseIds)
      : field === "schedule"
        ? choice?.keep
        : draft;
    if (!next) return;
    set({
      ...state,
      draft: next,
      conflicts: conflicts.filter((k) => k !== field),
    });
  }
  return {
    ...state,
    choice,
    // A project can become frozen without any change to this task's fields.
    conflicts:
      choice && !choice.keep && !reviewSchedule
        ? [...conflicts, "schedule" as const]
        : conflicts,
    update,
    resolve,
    // Keep the union until the next merge, including when a new node has
    // to be explicitly linked to its saved counterpart first.
    rememberSubmission() {
      set((current) => ({
        ...current,
        submitted: [...new Set([...current.submitted, ...changedFields])],
      }));
    },
    rebaseAfterConfirmation() {
      set((current) => ({ ...current, base: draft, submitted: [] }));
    },
    dirty: changedFields.length > 0 || state.submitted.length > 0,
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
  choice,
  invalidInput,
  resolve,
}: {
  draft: Draft;
  base: Draft;
  conflicts: Field[];
  choice?: { keep?: Draft; notice?: string };
  invalidInput?: string;
  resolve: (field: Field, useLatest: boolean) => void;
}) {
  const { m, p, s } = usePlan();
  const reviewId = useId();
  const showRelations =
    conflicts.includes("constraints") || conflicts.includes("phaseDeadline");
  const relations = useMemo(() => {
    if (!showRelations) return;
    const { sources } = dependencyGraph(s.data.projects);
    return { sources, ...dependencyLabels(sources, p.marks) };
  }, [showRelations, s.data.projects, p.marks]);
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
    if (field === "phaseDeadline" && relations) {
      const phaseName = (id: string) => {
        if (relations.sources.get(id)?.phase) return relations.path(id);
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
    if (field === "constraints" && relations)
      return (
        [
          ...(d.predecessors ?? [])
            .filter((e) => !relations.sources.get(e.id)?.phase)
            .map(
              (e) =>
                relations.path(e.id) +
                " " +
                (e.type ?? "FS") +
                (e.gate === "release" ? " 开发准出" : "") +
                " +" +
                e.lag +
                " 工作日",
            ),
          d.milestoneId && "里程碑 · " + relations.mark(d.milestoneId),
        ]
          .filter(Boolean)
          .join("\n") || "无"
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
            ...releasedCapacityLabels(d.delivery),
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
        {choice?.notice ?? "同一项存在不同修改，请逐项确认后保存。"}
      </strong>
      {conflicts.map((field) => (
        <div key={field}>
          <strong>{labels[field]}</strong>
          <div className="draftOptions">
            {[false, true].map((latest) => {
              const preview = display(latest ? base : draft, field);
              const value =
                !latest && field === "schedule" && invalidInput
                  ? "待修正 · " + invalidInput + "\n当前试算 · " + preview
                  : preview;
              const title = latest ? "最新值" : "我的修改";
              const id =
                reviewId + "-" + field + (latest ? "-latest" : "-local");
              return (
                <div key={title}>
                  <label htmlFor={id}>{title}</label>
                  <textarea
                    id={id}
                    readOnly
                    rows={field === "description" ? 6 : 3}
                    value={value}
                  />
                  {(latest || field !== "schedule" || choice?.keep) && (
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
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
