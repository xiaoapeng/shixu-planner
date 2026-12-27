import React, { useMemo, useState } from "react";
import { Plus, ChevronRight } from "lucide-react";
import { fmt, type Item } from "../domain/plan";
import { indexTree } from "../domain/tree";
import { pathOf } from "../domain/treeActions";
import {
  itemRole,
  resourceReport,
  type ResourceReport,
} from "../domain/resourceReport";
import { overheadRange } from "../domain/overhead";
import { usePlan, Avatar } from "./common";
import { MonthlyWave } from "./MonthlyWave";
import "./Resources.css";

function Effort({ days }: { days: number }) {
  return (
    <span className="effort">
      <strong>{fmt(days, true)} 人月</strong>
      <span>{days} 人日</span>
    </span>
  );
}

const tabs = [
  "人力总览",
  "特性投入",
  "公共投入",
  "待分配",
  "角色缺口",
  "月度波形",
] as const;
type Tab = (typeof tabs)[number];
const specialNames = { event: "事件", wait: "等待", unknown: "待估算" };

function overheadPlan(i: Item) {
  const o = i.overhead!;
  return o.mode === "fixed"
    ? "固定 " + o.days + " 人日"
    : o.mode === "phases"
      ? "按阶段设置"
      : fmt(o.rate! * 100) + "%";
}

function itemDates(i: Item) {
  const { from, to } = i.overhead
    ? overheadRange(i.overhead, i.project)
    : { from: i.start || i.task.start, to: i.end };
  if (!from) return "未排期";
  return !to || from === to ? from : from + " 至 " + to;
}

function Items({
  items,
  special = false,
}: {
  items: Item[];
  special?: boolean;
}) {
  const { m, open, edit, s, p } = usePlan();
  const tree = useMemo(() => indexTree(p), [p]);
  if (!items.length) return <p className="empty">此范围内暂无记录</p>;
  return (
    <div className="tableWrap">
      <table>
        <thead>
          <tr>
            <th>工作内容</th>
            <th>成员 / 角色</th>
            <th>计划日期</th>
            <th>{special ? "类型" : "工作量"}</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => {
            const { task: t, overhead: o } = i;
            const openEditor = () =>
              o
                ? open("overhead", o.id, p.id)
                : open("task", t.id, i.feature.id);
            const conflicts = m.errors.get(t.id);
            const scope =
              o?.scope === "phase"
                ? p.phases.find((ph) => ph.id === o.phaseId)?.name
                : o?.scope === "custom"
                  ? "自定义"
                  : "项目全周期";
            return (
              <tr key={t.id}>
                <td>
                  <button className="resourceLink" onClick={openEditor}>
                    {t.name}
                  </button>
                  <small>
                    {o
                      ? "公共投入 · " + scope + " · " + overheadPlan(i)
                      : i.feature.id
                        ? pathOf(tree, i.feature.id)
                        : "根执行项"}
                  </small>
                </td>
                <td data-label="成员 / 角色">
                  {m.people.get(t.owner)?.name ?? "待分配"}
                  <small>{itemRole(i, m) || "岗位待定"}</small>
                </td>
                <td data-label="计划日期">
                  {itemDates(i)}
                  {!t.owner && i.end && !special && (
                    <small>拟投入，不占用人力</small>
                  )}
                </td>
                <td data-label={special ? "类型" : "工作量"}>
                  {t.mode ? specialNames[t.mode] : <Effort days={t.days} />}
                </td>
                <td>
                  <div className="flex">
                    <button className="plain blue" onClick={openEditor}>
                      {edit && (!o || s.resources) ? "编辑" : "查看"}
                    </button>
                    {o &&
                      s.dualDelivery &&
                      s.work &&
                      (edit || (t.owner && s.work.person === t.owner)) && (
                        <button
                          className="plain blue"
                          onClick={() => open("costEntry", t.id, p.id)}
                        >
                          实际投入
                        </button>
                      )}
                    {conflicts && (
                      <button
                        className="plain red"
                        onClick={() => open("conflicts", t.id)}
                      >
                        冲突 {conflicts.length} 天
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Members({ report }: { report: ResourceReport }) {
  const { jump, open, p } = usePlan();
  const tree = useMemo(() => indexTree(p), [p]);
  const scheduled = report.effort.scheduled.days;
  return (
    <>
      <div className="tableWrap">
        <table>
          <thead>
            <tr>
              {[
                "成员",
                "已排工作量",
                "待落实",
                "已排占比",
                "峰值（人日）",
                "负责内容 · 每日投入",
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.owners.map((r) => (
              <tr key={r.person?.id ?? ""}>
                <td>
                  <span className="flex">
                    <Avatar p={r.person} />
                    {r.person?.name ?? "待分配"}
                  </span>
                </td>
                <td data-label="已排工作量">
                  <Effort days={r.effort.scheduled.days} />
                </td>
                <td data-label="待落实">
                  {r.effort.pending.days ? (
                    <Effort days={r.effort.pending.days} />
                  ) : (
                    "—"
                  )}
                </td>
                <td data-label="已排占比">
                  <progress
                    max={scheduled || 1}
                    value={r.effort.scheduled.days}
                  />{" "}
                  {scheduled
                    ? fmt((r.effort.scheduled.days * 100) / scheduled)
                    : 0}
                  %
                </td>
                <td data-label="峰值（人日）">
                  {fmt(r.peak)}
                  {!r.person && r.peak > 0 && "（拟）"}
                </td>
                <td data-label="负责内容 · 每日投入">
                  <div className="chips">
                    {r.tasks.map((i) => (
                      <button
                        key={i.task.id}
                        onClick={() =>
                          i.overhead
                            ? open("overhead", i.task.id, p.id)
                            : jump(i.task.id)
                        }
                        title={
                          i.overhead ? itemDates(i) : pathOf(tree, i.task.id)
                        }
                        className={
                          "chip c" + (i.overhead ? 2 : i.feature.color)
                        }
                      >
                        {i.overhead && "公共 · "}
                        {i.task.name} ·{" "}
                        {i.overhead
                          ? overheadPlan(i)
                          : i.start
                            ? i.variable
                              ? "逐日"
                              : i.task.rate
                            : "未排期"}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!report.owners.length && (
        <p className="empty">添加特性或公共投入后可查看人力投入</p>
      )}
      <p className="hint">
        总需求只计执行项与所选范围的公共投入。已排期投入须同时有成员和日期，占比以已排工作量为基数。峰值只统计当前范围，冲突按全组核对。已完成项保留原计划投入，不再标记人力冲突。
      </p>
    </>
  );
}

function RoleGaps({ report }: { report: ResourceReport }) {
  return (
    <>
      <p className="hint">
        {report.from} 至 {report.to} ·
        同岗位成员每日可用量扣除全组各项目已排投入后，逐日核对待分配需求。未排期需求单列，技能与依赖需另行核对。
      </p>
      {!report.roles.length ? (
        <p className="empty">没有待分配的工作</p>
      ) : (
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                {[
                  "需求角色",
                  "已排期需求",
                  "未排期需求",
                  "区间剩余可用",
                  "逐日缺口",
                  "缺口日期",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.roles.map((r) => (
                <tr key={r.role}>
                  <td>
                    {r.role || "岗位待定"}
                    <small>
                      {r.role
                        ? r.people.map((p) => p.name).join("、") ||
                          "暂无同岗成员"
                        : "填写角色后核对"}
                    </small>
                  </td>
                  <td data-label="已排期需求">
                    <Effort days={r.dated} />
                  </td>
                  <td data-label="未排期需求">
                    <Effort days={r.undated} />
                  </td>
                  <td data-label="区间剩余可用">
                    {r.free === null ? "—" : <Effort days={r.free} />}
                  </td>
                  <td data-label="逐日缺口" className={r.gap ? "red" : ""}>
                    {r.gap === null ? "—" : <Effort days={r.gap} />}
                  </td>
                  <td>
                    {r.shortages.length ? (
                      <details>
                        <summary>{r.shortages.length} 天有缺口</summary>
                        {r.shortages.map(([date, days]) => (
                          <div key={date}>
                            {date} · 缺 {days} 人日
                          </div>
                        ))}
                      </details>
                    ) : r.dated && r.role ? (
                      "暂无缺口"
                    ) : (
                      "待核对"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function ProjectPeople() {
  const { p, m, s, edit, open, setView } = usePlan();
  const tree = useMemo(() => indexTree(p), [p]);
  const [scope, chooseScope] = useState("");
  const [tab, selectTab] = useState<Tab>("人力总览");
  const [state, focus] = useState<number | null>(null);
  const onlyPublic = tab === "公共投入",
    onlyFeatures = tab === "特性投入";
  const branch =
    !onlyPublic && tree.byId.get(scope)?.feature
      ? tree.byId.get(scope)
      : undefined;
  const report = useMemo(() => {
    const leaves = branch ? branch.leaves : tree.roots.flatMap((r) => r.leaves);
    const entries = [
      ...(onlyPublic ? [] : leaves),
      ...(branch || onlyFeatures ? [] : (p.overheads ?? [])),
    ];
    return resourceReport(
      entries.map((t) => m.items.get(t.id)!),
      p,
      m,
      s.data.calendar,
    );
  }, [branch, tree, onlyPublic, onlyFeatures, p, m, s.data.calendar]);
  const { items, owners, special, states, effort } = report;
  const pending = items.filter((i) => !i.task.owner);
  const conflicts = items.filter((i) => m.errors.has(i.task.id));
  const publicItems = items.filter((i) => i.overhead);
  const featureDays = fmt(
    items.filter((i) => !i.overhead).reduce((n, i) => n + i.task.days, 0),
  );
  const repairDays = fmt(
    items.reduce((sum, i) => sum + (i.task.delivery?.repair ?? 0), 0),
  );
  const title = branch
    ? "所选分支总需求"
    : onlyPublic
      ? "公共投入总需求"
      : onlyFeatures
        ? "特性总需求"
        : "项目总需求";
  return (
    <section className="panel report projectDemand resourceReport">
      <header>
        <h2>项目人力{!edit && <small> · 只读</small>}</h2>
        {!onlyPublic && (
          <select
            aria-label="人力统计范围"
            className="effortScope"
            value={branch?.id ?? ""}
            onChange={(e) => {
              chooseScope(e.target.value);
              focus(null);
            }}
          >
            <option value="">
              整个项目 · {tree.roots.reduce((n, r) => n + r.leaves.length, 0)}{" "}
              个执行项
            </option>
            {tree.rows
              .filter((n) => n.feature)
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {pathOf(tree, n.id)} · {n.leaves.length} 项
                </option>
              ))}
          </select>
        )}
        <small>1 人月 = 21.75 人日</small>
      </header>
      <div className="resourceTabs">
        {tabs.map((name) => (
          <button
            key={name}
            aria-pressed={tab === name}
            onClick={() => {
              selectTab(name);
              focus(null);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="demandMetrics" data-compact={tab !== "人力总览"}>
        <div>
          <small>{title}</small>
          <Effort days={effort.total.days} />
        </div>
        <div>
          <small>已排期投入</small>
          <Effort days={effort.scheduled.days} />
        </div>
        <div>
          <small>待落实工作量</small>
          <Effort days={effort.pending.days} />
        </div>
        <div>
          <small>已排期成员</small>
          <strong>
            {owners.filter((r) => r.effort.scheduled.days > 0).length} 人
          </strong>
        </div>
        <div>
          <small>冲突{publicItems.length ? "事项" : "特性"}</small>
          <strong className={conflicts.length ? "red" : ""}>
            {conflicts.length} 项
          </strong>
        </div>
      </div>
      {items.some((i) => i.task.delivery) && (
        <div className="resourceIntro">
          <span>
            开发与联调 {fmt(featureDays - repairDays)} 人日 · 修复预留{" "}
            {repairDays} 人日 · 测试等待不占用研发人力
          </span>
          <button className="plain blue" onClick={() => setView("项目复盘")}>
            查看项目实际投入
          </button>
        </div>
      )}
      {tab === "人力总览" && (
        <>
          <div className="resourceIntro">
            <span>
              特性 {featureDays} 人日 ·{" "}
              {branch
                ? "分支不含公共投入"
                : "公共 " + fmt(effort.total.days - featureDays) + " 人日"}
            </span>
            <span>点击状态查看明细</span>
          </div>
          <div className="resourceStates">
            {states.map((row, index) => (
              <button
                key={row.label}
                onClick={() => focus(state === index ? null : index)}
                aria-pressed={index === state}
              >
                <span>{row.label}</span>
                <strong>{row.days} 人日</strong>
                <small>
                  {row.items.length} 项 <ChevronRight size={14} />
                </small>
              </button>
            ))}
          </div>
          {state === null ? (
            <Members report={report} />
          ) : (
            <>
              <div className="resourceIntro">
                <strong>{states[state].label}</strong>
                <button className="plain blue" onClick={() => focus(null)}>
                  返回成员汇总
                </button>
              </div>
              <Items items={states[state].items} />
            </>
          )}
        </>
      )}
      {onlyPublic && (
        <>
          <div className="resourceIntro">
            <span>
              整个项目 · 例会、管理、支持等日常工作，随项目或阶段调整。
            </span>
            {edit && s.resources && (
              <button
                className="primary"
                onClick={() => open("overhead", "", p.id)}
              >
                <Plus />
                添加公共投入
              </button>
            )}
          </div>
          {!s.resources && <p className="hint">服务升级后可编辑公共投入</p>}
          <Items items={items} />
        </>
      )}
      {onlyFeatures && <Items items={items} />}
      {(onlyFeatures || tab === "人力总览") && special.length > 0 && (
        <>
          <div className="resourceIntro">
            <strong>特殊项 · {special.length} 项</strong>
            <span>事件、等待和待估算单列，不计人日。</span>
          </div>
          <Items items={special} special />
        </>
      )}
      {tab === "待分配" && (
        <>
          <div className="resourceIntro">
            <span>
              {pending.length} 项未指定成员 · 有日期 {states[2].days} 人日 ·
              无日期 {states[3].days} 人日
            </span>
            <button
              className="plain blue"
              onClick={() => selectTab("角色缺口")}
            >
              核对全组余量
              <ChevronRight size={15} />
            </button>
          </div>
          <Items items={pending} />
        </>
      )}
      {tab === "角色缺口" && <RoleGaps report={report} />}
      {tab === "月度波形" && <MonthlyWave report={report} />}
    </section>
  );
}
