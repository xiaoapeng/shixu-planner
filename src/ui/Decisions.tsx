import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CalendarRange,
  ChartGantt,
  GitCompareArrows,
  History,
  Waypoints,
  UserRoundSearch,
} from "lucide-react";
import {
  analyze,
  containers,
  compareDue,
  forecastDue,
  type Data,
  type Model,
} from "../domain/plan";
import { actionableConflict } from "../domain/conflictGroups";
import { samePlanValue } from "../domain/planValue";
import { varianceLabel } from "../domain/timeline";
import {
  changedBatchPeers,
  compareVersionTrees,
  profileChanges,
  studioChanges,
  type BatchChange,
} from "../domain/versionTree";
import { comparedWorkLabels, type workLabels } from "../domain/workLabels";
import { memberLabels } from "../domain/names";
import {
  batchTaskLabel,
  releasedCapacityLabels,
  singleTaskLabel,
} from "./taskLabels";
import { dependencySignature } from "../domain/relations";
import { dependencyRisks } from "../domain/dependencies";
import { studioLabels } from "../domain/studioOrder";
import { indexTree } from "../domain/tree";
import { api, Dialog, Select, usePlan } from "./common";
import type { Revision } from "./api";
import "./Planning.css";
import { pendingTasks, scheduledUnassignedTasks } from "../domain/autoSchedule";
import { AutoPlan } from "./AutoPlan";

export function Decisions() {
  const { p, s, m, open } = usePlan();
  const count = new Map<string, number>();
  for (const c of m.conflicts)
    if (actionableConflict(c))
      count.set(c.person.id, (count.get(c.person.id) ?? 0) + 1);
  const assigned = new Set(
    [...m.items.values()]
      .filter((i) => i.end && !i.overhead && !i.task.mode && i.task.owner)
      .map((i) => i.task.owner),
  );
  const people = s.data.people
    .filter((x) => assigned.has(x.id))
    .sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0));
  const entries = containers(p).flatMap((f) =>
    f.tasks.map((t) => ({ t, sub: f.id })),
  );
  const taskLabel = useMemo(() => studioLabels(indexTree(p)), [p]);
  const pending = useMemo(() => pendingTasks(p).length, [p]);
  const dated = useMemo(() => scheduledUnassignedTasks(p).length, [p]);
  const canPlan = pending + dated > 0;
  const [preview, showPreview] = useState(false);
  const tasks = entries
    .filter((x) => !x.t.actual && !x.t.mode)
    .sort((a, b) => Number(!!a.t.owner) - Number(!!b.t.owner));
  const [who, setWho] = useState(""),
    [task, setTask] = useState("");
  const person = people.find((x) => x.id === who) ?? people[0];
  const item = tasks.find((x) => x.t.id === task) ?? tasks[0];
  const risks = useMemo(
    () => [...dependencyRisks(p, s.data.calendar, s.data.projects).values()],
    [p, s.data],
  );
  const phaseLate = risks.filter(
    (r) =>
      !r.task.actual &&
      r.due &&
      r.deadlines.length &&
      r.due > r.deadlines[0].date,
  ).length;
  if (preview) return <AutoPlan back={() => showPreview(false)} />;
  return (
    <Dialog wide title="排期工具" close={() => open()}>
      <div className="body decisions">
        <div className="decisionIntro">
          <strong>{p.name}</strong>
          <small>
            工作组 V{s.revision}
            {p.freezeUntil && " · 已冻结至 " + p.freezeUntil}
          </small>
        </div>
        {s.studio && (
          <section className="autoPlanEntry">
            <ChartGantt aria-hidden="true" />
            <div>
              <h3>排期助手</h3>
              <small>
                点任务名看详情，拖动改日期。换人时可按空闲时间安排，先看交期再保存。
              </small>
            </div>
            <button className="primary" onClick={() => open("studio", p.id)}>
              沉浸排期 <ArrowRight />
            </button>
          </section>
        )}
        <div className="decisionGrid">
          <section>
            <GitCompareArrows />
            <h3>解决人力冲突</h3>
            <small>
              全组 {count.size}{" "}
              人超载。选择成员，比较不同安排对各项目交期的影响。
            </small>
            {person && (
              <Select
                aria-label="试排成员"
                value={person.id}
                onChange={(e) => setWho(e.target.value)}
              >
                {people.map((x) => (
                  <option value={x.id} key={x.id}>
                    {m.memberNames.get(x.id)} · {count.get(x.id) ?? 0} 天超载
                  </option>
                ))}
              </Select>
            )}
            <button
              className="btn"
              disabled={!person}
              onClick={() => open("coordinate", person.id)}
            >
              {person ? "开始试排" : "暂无已排期成员"}
              <ArrowRight />
            </button>
          </section>
          <section>
            <Waypoints />
            <h3>检查交期风险</h3>
            <small>
              本项目有 {risks.filter((x) => x.status === "关键").length}{" "}
              项关键任务，{risks.filter((x) => x.status === "临近风险").length}{" "}
              项接近交期。
              {risks.some((r) => r.violations.length > 0) && (
                <b className="red">
                  {risks.filter((r) => r.violations.length > 0).length}{" "}
                  项任务存在依赖冲突或日期未定。
                </b>
              )}
              {phaseLate > 0 && (
                <b className="red">{phaseLate} 项未完成任务超出阶段截止。</b>
              )}
              查看延期对后续任务和里程碑的影响。
            </small>
            <button className="btn" onClick={() => open("risk")}>
              查看风险
              <ArrowRight />
            </button>
          </section>
          <section>
            <UserRoundSearch />
            <h3>单项排期</h3>
            <small>
              调整单个执行项的排期，或根据技能、可用时间和目标交期选择负责人。
            </small>
            {item && (
              <Select
                aria-label="待安排任务"
                value={item.t.id}
                onChange={(e) => setTask(e.target.value)}
              >
                {tasks.map(({ t }) => (
                  <option value={t.id} key={t.id}>
                    {singleTaskLabel(
                      taskLabel(t.id, true),
                      m.memberNames.get(t.owner),
                    )}
                  </option>
                ))}
              </Select>
            )}
            <button
              className="btn"
              disabled={!item}
              onClick={() => open("task", item.t.id, item.sub, "staffing")}
            >
              {item ? "打开排期" : "暂无待安排任务"}
              <ArrowRight />
            </button>
          </section>
          <section>
            <History />
            <h3>对比历史计划</h3>
            <small>
              对比两个版本的工作范围、人力和交期，也可保存本次评审结论。
            </small>
            <button className="btn" onClick={() => open("versions")}>
              查看历史版本
              <ArrowRight />
            </button>
          </section>
        </div>
        {s.resources && (
          <section
            className={
              s.studio ? "autoPlanEntry secondaryPlan" : "autoPlanEntry"
            }
          >
            <CalendarRange aria-hidden="true" />
            <div>
              <h3>批量安排任务</h3>
              <small>
                {canPlan
                  ? `未排期 ${pending} 项 · 已排期未指派 ${dated} 项。可安排新日期，也可保留原排期，仅指派负责人。`
                  : "暂无符合条件的执行项。可通过「单项排期」调整现有安排。"}
              </small>
            </div>
            <button
              className={canPlan && !s.studio ? "primary" : "btn"}
              disabled={!canPlan}
              onClick={() => showPreview(true)}
            >
              设置自动排期 <ArrowRight />
            </button>
          </section>
        )}
      </div>
    </Dialog>
  );
}

function curveDetails(
  label: string,
  days: number[],
  before: (number | null)[] | undefined,
  after: (number | null)[] | undefined,
  missing = "默认",
) {
  if (!days.length) return null;
  return (
    <div>
      {label}（人日） ·{" "}
      {days
        .slice(0, 3)
        .map(
          (day) =>
            `第 ${day + 1} 个工作日 ${before?.[day] ?? missing} → ${after?.[day] ?? missing}`,
        )
        .join("、")}
      {days.length > 3 && `，共 ${days.length} 天变化`}
    </div>
  );
}

function batchSummary(batch: BatchChange) {
  const [before, after] = batch.map((entry) =>
    entry ? `第 ${entry.rank} 批 · ${entry.size} 项` : "未分批",
  );
  return `批次成员调整（${before === after ? before : before + " → " + after}）`;
}

function BatchPeers({
  id,
  batch: [from, to],
  oldLabels,
  newLabels,
}: {
  id: string;
  batch: BatchChange;
  oldLabels: ReturnType<typeof workLabels>;
  newLabels: ReturnType<typeof workLabels>;
}) {
  const [expanded, expand] = useState(false);
  const limit = expanded ? Infinity : 3;
  const removed = changedBatchPeers(id, from, to, limit + 1);
  const added = changedBatchPeers(id, to, from, limit + 1);
  const more = removed.length > 3 || added.length > 3;
  function names(ids: string[], labels: typeof oldLabels) {
    const text = ids.slice(0, limit).map((key) => {
      const label = labels.get(key);
      return label?.repeated ? label.path : (label?.name ?? key);
    });
    return (
      text.map(batchTaskLabel).join("、") + (ids.length > limit ? "…" : "")
    );
  }
  return (
    <>
      {removed.length > 0 && (
        <div>
          {to ? "移出批次" : "原同批任务"}　{names(removed, oldLabels)}
        </div>
      )}
      {added.length > 0 && (
        <div>
          {from ? "加入批次" : "现同批任务"}　{names(added, newLabels)}
        </div>
      )}
      {more && (
        <button
          className="plain blue"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded ? "收起成员变化" : "展开全部成员变化"}
        </button>
      )}
    </>
  );
}

const Diff = React.memo(function Diff({
  before,
  after,
  first,
}: {
  before: Data;
  after: Data;
  first: Record<string, string>;
}) {
  const [all, show] = useState(false);
  const [a, b, oldMembers, newMembers] = useMemo(
    () =>
      [
        analyze(before),
        analyze(after),
        memberLabels(before.people, after.people),
        memberLabels(after.people, before.people),
      ] as const,
    [before, after],
  );
  const ids = [...new Set([...a.items.keys(), ...b.items.keys()])];
  const tree = useMemo(
    () => compareVersionTrees(before.projects, after.projects),
    [before, after],
  );
  const studio = useMemo(() => studioChanges(before, after), [before, after]);
  const [oldLabels, newLabels] = useMemo(
    () => comparedWorkLabels(before, after),
    [before, after],
  );
  function describe(
    m: Model,
    names: Model["memberNames"],
    id: string,
    showRate: boolean,
  ) {
    const i = m.items.get(id);
    if (!i) return "—";
    const t = i.task;
    const ref = i.project.review?.baseline ?? i.project.review?.original;
    return [
      names.get(t.owner) || "未指派",
      ...(t.role ? [t.role] : []),
      i.overhead
        ? "公共投入 " + t.days + " 人日"
        : t.mode === "unknown"
          ? "待估算"
          : t.mode === "event"
            ? "事件 · 0 人日"
            : t.mode === "wait"
              ? "等待 " +
                t.waitDays +
                (t.waitUnit === "work" ? " 个工作日" : " 个自然日")
              : t.days + " 人日",
      ...(showRate && !t.mode && !i.overhead ? [t.rate + " 人日/工作日"] : []),
      t.start || "未排期",
      t.actual ? "实际 " + t.actual : forecastDue(t, i.end) || "待定",
      ...(ref ? ["项目基线 V" + ref] : []),
      ...(t.baseline ? ["历史手动填写的交期 " + t.baseline] : []),
      ...(t.delivery
        ? [
            "开发准出 " +
              (t.delivery.actual
                ? "实际 " + t.delivery.actual
                : i.release || "未排期"),
            ...(t.delivery.releaseBaseline
              ? ["历史手动填写的准出 " + t.delivery.releaseBaseline]
              : []),
            "测试 " +
              t.delivery.testDays +
              (t.delivery.unit === "work" ? " 工作日" : " 自然日"),
            "修复预留 " + t.delivery.repair + " 人日",
            {
              parallel: "测试期间修复",
              after: "测试后集中修复",
              custom: "自定义修复波形",
            }[t.delivery.strategy],
            ...releasedCapacityLabels(t.delivery),
            ...(t.delivery.repairing ? ["修复中"] : []),
          ]
        : []),
    ].join(" · ");
  }
  const rows = ids.map((id) => {
    const l = a.items.get(id),
      r = b.items.get(id);
    const order = tree.reordered.get(id);
    const { priority, batch, fixed } = studio.get(id) ?? {};
    const oldKind = l?.task.kind || "L3",
      newKind = r?.task.kind || "L3";
    const curve = profileChanges(l?.task.profile, r?.task.profile);
    const repairs =
      l && r && (l.task.delivery?.profile || r.task.delivery?.profile)
        ? profileChanges(l.task.delivery?.profile, r.task.delivery?.profile)
        : [];
    const changes = !l
      ? ["新增"]
      : !r
        ? ["移除"]
        : [
            l.task.name !== r.task.name && "改名",
            oldKind !== newKind && `类型 ${oldKind} → ${newKind}`,
            order && `同级顺序（保留项）第 ${order[0]} → 第 ${order[1]}`,
            priority &&
              `排期优先级（保留项）第 ${priority[0]} → 第 ${priority[1]}`,
            batch && batchSummary(batch),
            fixed &&
              "固定投入 " +
                fixed
                  .map((f) =>
                    f
                      ? f.from + " 至 " + f.to + " · " + f.rate + " 人日/工作日"
                      : "无",
                  )
                  .join(" → "),
            l.project.id !== r.project.id && "项目",
            l.feature.id !== r.feature.id && "归属",
            l.task.owner !== r.task.owner && "负责人",
            l.task.role !== r.task.role && "需求角色",
            l.task.mode !== r.task.mode && "排期方式",
            (l.task.waitDays !== r.task.waitDays ||
              l.task.waitUnit !== r.task.waitUnit) &&
              "等待时长",
            !samePlanValue(l.overhead, r.overhead) && "公共投入",
            l.task.days !== r.task.days && "工作量",
            l.task.start !== r.task.start && "开工",
            l.task.actual !== r.task.actual && "实际完成",
            (l.release !== r.release ||
              !samePlanValue(l.task.delivery, r.task.delivery)) &&
              "双阶段交付",
            l.task.baseline !== r.task.baseline && "历史手动填写的交期",
            (l.project.review?.baseline ?? l.project.review?.original) !==
              (r.project.review?.baseline ?? r.project.review?.original) &&
              "项目基线",
            l.end !== r.end && "预计交期",
            curve.length
              ? "投入曲线"
              : (l.slots.length !== r.slots.length ||
                  l.slots.some(
                    (slot, i) =>
                      slot.day !== r.slots[i].day ||
                      slot.load !== r.slots[i].load,
                  )) &&
                "投入",
            repairs.length > 0 && "修复曲线",
            l.task.description !== r.task.description && "描述",
            !samePlanValue(l.task.skills, r.task.skills) && "技能",
            dependencySignature(l.task.predecessors) !==
              dependencySignature(r.task.predecessors) && "前置",
            !samePlanValue(l.task.phaseDeadline, r.task.phaseDeadline) &&
              "阶段截止",
            l.task.milestoneId !== r.task.milestoneId && "里程碑",
            l.task.locked !== r.task.locked && "锁定",
            l.task.rate !== r.task.rate && "日投入",
          ].filter(Boolean);
    const from = l && forecastDue(l.task, l.end),
      to = r && forecastDue(r.task, r.end);
    const oldLabel = oldLabels.get(id),
      newLabel = newLabels.get(id);
    return {
      id,
      path: newLabel?.path ?? oldLabel?.path ?? (r ?? l)!.task.name,
      oldPath:
        oldLabel &&
        newLabel &&
        (oldLabel.parent !== newLabel.parent || l?.task.name !== r?.task.name)
          ? oldLabel.path
          : undefined,
      showRate: l?.task.rate !== r?.task.rate,
      batch,
      changes,
      curve: l && r ? curve : [],
      repairs,
      variance:
        from !== to ? varianceLabel(compareDue(from, to, after.calendar)) : "",
    };
  });
  const changed = rows.filter((x) => x.changes.length);
  const conditions = [
    "工作日历",
    "成员与可用量",
    "项目、阶段或汇总节点",
  ].filter(
    (_, i) =>
      !samePlanValue(
        [before.calendar, before.people, tree.before][i],
        [after.calendar, after.people, tree.after][i],
      ),
  );
  return (
    <div className="versionDiff">
      <div className="flex">
        <strong>{changed.length} 项变化</strong>
        <small>
          全组超载 {a.conflicts.length} → {b.conflicts.length}{" "}
          次（每人每天一次）
        </small>
        <button className="plain blue push" onClick={() => show(!all)}>
          {all ? "只看变化" : "全部执行项"}
        </button>
      </div>
      {conditions.length > 0 && <p>另有变化 · {conditions.join("、")}</p>}
      {(all ? rows : changed).map(
        ({
          path,
          oldPath,
          id,
          changes,
          variance,
          curve,
          repairs,
          showRate,
          batch,
        }) => (
          <article key={id}>
            <b>{path}</b> <small>{changes.join("、") || "无变化"}</small>
            {oldPath && <div>原路径　{oldPath}</div>}
            {batch && (
              <BatchPeers
                id={id}
                batch={batch}
                oldLabels={oldLabels}
                newLabels={newLabels}
              />
            )}
            <div>原　{describe(a, oldMembers, id, showRate)}</div>
            <div>新　{describe(b, newMembers, id, showRate)}</div>
            {curveDetails(
              "开发逐日投入",
              curve,
              a.items.get(id)?.task.profile,
              b.items.get(id)?.task.profile,
            )}
            {curveDetails(
              "修复逐日投入",
              repairs,
              a.items.get(id)?.task.delivery?.profile,
              b.items.get(id)?.task.delivery?.profile,
              "无自定义值",
            )}
            <small>
              {Object.hasOwn(first, id) && "首次手动填写的交期 " + first[id]}
              {variance && " · " + variance + "（按右侧版本日历）"}
            </small>
          </article>
        ),
      )}
    </div>
  );
});
const versionPageSize = 50;
function mergeVersions(current: Revision[], page: Revision[]) {
  const byRevision = new Map(current.map((x) => [x.revision, x]));
  for (const item of page) byRevision.set(item.revision, item);
  return [...byRevision.values()].sort((a, b) => b.revision - a.revision);
}
export function Versions() {
  const { s, open, change, manager, saving } = usePlan();
  const [list, setList] = useState<{
    groupRevision: number;
    versions: Revision[];
    firstBaselines: Record<string, string>;
    cursor?: number;
  }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [left, L] = useState<number>(),
    [right, R] = useState<number>();
  const [pair, setPair] = useState<{
    a: number;
    b: number;
    before: Data;
    after: Data;
  }>();
  const [listError, setListError] = useState(""),
    [pageError, setPageError] = useState<{ cursor: number; message: string }>(),
    [pairError, setPairError] = useState<{
      a: number;
      b: number;
      message: string;
    }>(),
    [reason, setReason] = useState("");
  const [listRetry, refreshList] = useState(0);
  const [pairRetry, refreshPair] = useState(0);
  const [reviewVersion, reviewAt] = useState(s.revision);
  const [reviewRequest, requestReview] = useState<number>();
  const stale = !!reason && reviewVersion !== s.revision;
  const checking = stale && reviewRequest === s.revision;
  const group = s.id;
  useEffect(() => {
    let live = true;
    api("versions", { group, limit: versionPageSize })
      .then((x) => {
        if (!live) return;
        setListError("");
        setList((old) => {
          // A collaborator may add versions while we compare older snapshots.
          // Retain both selections, filling any gap from the new page boundary.
          const overlap =
            old &&
            x.versions.some((v) => v.revision === old.versions[0]?.revision);
          return {
            groupRevision: s.revision,
            firstBaselines: x.firstBaselines,
            versions: mergeVersions(old?.versions ?? [], x.versions),
            cursor: overlap
              ? old.cursor
              : x.hasMore
                ? x.versions.at(-1)?.revision
                : undefined,
          };
        });
      })
      .catch((e) => {
        if (live) setListError(e.message);
      });
    return () => {
      live = false;
    };
  }, [group, s.revision, listRetry]);
  async function loadEarlier() {
    const beforeRevision = list?.cursor;
    if (!beforeRevision || loadingMore) return;
    setLoadingMore(true);
    setPageError(undefined);
    try {
      const page = await api("versions", {
        group,
        limit: versionPageSize,
        beforeRevision,
      });
      setList((old) =>
        old?.cursor === beforeRevision
          ? {
              ...old,
              versions: mergeVersions(old.versions, page.versions),
              cursor: page.hasMore ? page.versions.at(-1)?.revision : undefined,
            }
          : old,
      );
    } catch (e) {
      setPageError({
        cursor: beforeRevision,
        message: e instanceof Error ? e.message : "未能读取更早版本",
      });
    } finally {
      setLoadingMore(false);
    }
  }
  const versions = list?.versions ?? [];
  const a = left ?? versions[1]?.revision ?? versions[0]?.revision,
    b = right ?? versions[0]?.revision;
  const comparisonFailed = pairError && pairError.a === a && pairError.b === b;
  // A feedback or membership update can advance the group without producing
  // a plan snapshot. Check the latest list request, not its first snapshot ID.
  const currentList = list?.groupRevision === s.revision && !listError;
  const selectedPair = pair?.a === a && pair?.b === b && !comparisonFailed;
  const ready = currentList && (!versions.length || selectedPair);
  if (checking && ready && left === undefined && right === undefined)
    reviewAt(s.revision);
  useEffect(() => {
    if (a === undefined || b === undefined) return;
    let live = true;
    Promise.all([a, b].map((revision) => api("version", { group, revision })))
      .then(([l, r]) => {
        if (!live) return;
        setPairError(undefined);
        setPair({ a, b, before: l.data, after: r.data });
      })
      .catch((e) => {
        if (live) setPairError({ a, b, message: e.message });
      });
    return () => {
      live = false;
    };
  }, [group, a, b, pairRetry]);
  const select = (label: string, value: number, set: (x: number) => void) => (
    <label>
      {label}
      <Select
        value={value}
        onChange={(e) => {
          requestReview(undefined);
          set(+e.target.value);
        }}
      >
        {versions.map((x) => (
          <option key={x.revision} value={x.revision}>
            V{x.revision} · {x.reason}
          </option>
        ))}
      </Select>
      {versions
        .filter((x) => x.revision === value)
        .map((x) => (
          <small key={x.revision}>
            {x.by} ·{" "}
            {new Date(x.at).toLocaleString("zh-CN", {
              timeZone: "Asia/Shanghai",
            })}{" "}
            · {x.reason}
          </small>
        ))}
    </label>
  );
  return (
    <Dialog wide title="历史版本与快照" pending={saving} close={() => open()}>
      <div className="body versions">
        {listError && (
          <div className="red" role="alert">
            版本列表加载失败 · {listError}{" "}
            <button
              className="btn"
              onClick={() => {
                setListError("");
                refreshList(listRetry + 1);
              }}
            >
              重试
            </button>
          </div>
        )}
        {versions.length > 0 && (
          <div className="two">
            {select("原版本", a, L)}
            {select("对比版本", b, R)}
          </div>
        )}
        {list?.cursor && (
          <button className="btn" disabled={loadingMore} onClick={loadEarlier}>
            {loadingMore ? "加载中…" : "加载更早版本"}
          </button>
        )}
        {pageError && pageError.cursor === list?.cursor && (
          <div className="red" role="alert">
            更早版本加载失败 · {pageError.message}。请重新点击「加载更早版本」。
          </div>
        )}
        {comparisonFailed && (
          <div className="red" role="alert">
            V{a} 与 V{b} 对比失败 · {pairError.message}{" "}
            <button
              className="btn"
              onClick={() => {
                setPairError(undefined);
                refreshPair(pairRetry + 1);
              }}
            >
              重试
            </button>
          </div>
        )}
        {currentList &&
          versions.length > 0 &&
          versions[0].revision < s.revision && (
            <small>
              工作组已更新至 V{s.revision}，最新计划快照仍为 V
              {versions[0].revision}。
            </small>
          )}
        {list && pair && selectedPair && (!checking || currentList) ? (
          <Diff
            before={pair.before}
            after={pair.after}
            first={list.firstBaselines}
          />
        ) : (
          !comparisonFailed &&
          !listError && (
            <small>
              {list && !versions.length ? "暂无版本记录" : "正在读取版本…"}
            </small>
          )
        )}
      </div>
      {(manager || s.me.projects.length > 0) && (
        <footer
          className="versionSave"
          data-draft={reason.trim() ? "true" : undefined}
        >
          {stale && (
            <button
              className="btn"
              disabled={saving || checking}
              onClick={() => {
                L(undefined);
                R(undefined);
                requestReview(s.revision);
              }}
            >
              {!checking
                ? "已更新，核对 V" + s.revision
                : listError || comparisonFailed
                  ? "核对未完成，请重试"
                  : "正在读取最新计划…"}
            </button>
          )}
          <input
            aria-label="评审结论"
            disabled={saving}
            maxLength={100}
            placeholder={"为正式计划 V" + s.revision + " 记录评审结论"}
            value={reason}
            onChange={(e) => {
              if (!reason) reviewAt(s.revision);
              setReason(e.target.value);
            }}
          />
          <button
            className="primary"
            disabled={!reason.trim() || saving || stale || !ready}
            onClick={() => change(reason.trim(), () => {}, false, "snapshot")}
          >
            保存评审快照
          </button>
        </footer>
      )}
    </Dialog>
  );
}
