import { baselineComparison } from "./Impact";
import { projectBaseline, baselineNode } from "../domain/baselines";
import React, { useId, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { schedule, type Skill, type Task } from "../domain/plan";
import { today } from "../runtime";
import { draftRisk } from "../domain/dependencies";
import { criticalTasks, recommend } from "../domain/staffing";
import { Avatar, Select, usePlan } from "./common";
import "./Staffing.css";

function useSkillEntry() {
  const [text, setText] = useState("");
  const [level, setLevel] = useState(3);
  return { text, setText, level, setLevel };
}
export function SkillFields({
  skills = [],
  onChange,
  can,
  required = false,
  entry,
}: {
  entry?: ReturnType<typeof useSkillEntry>;
  skills?: Skill[];
  onChange: (skills: Skill[]) => void;
  can: boolean;
  required?: boolean;
}) {
  const { s } = usePlan();
  const local = useSkillEntry();
  const { text, setText, level, setLevel } = entry ?? local;
  const list = useId();
  const name = text.trim();
  const duplicate = skills.some(
    (k) => k.name.toLowerCase() === name.toLowerCase(),
  );
  const options = new Set(
    s.data.people.flatMap((p) => p.skills?.map((k) => k.name) ?? []),
  );
  function add() {
    if (!can || !name || duplicate || skills.length >= 20) return;
    onChange([...skills, { name, level }]);
    setText("");
  }
  return (
    <div className="skillFields">
      <strong>
        {required ? "技能要求 · 最低等级" : "技能 · 熟练度"}（1–5）
      </strong>
      {skills.map((k, i) => (
        <div className="skillEntry" key={k.name}>
          <span>{k.name}</span>
          <Select
            aria-label={k.name + " 等级"}
            value={k.level}
            disabled={!can}
            onChange={(e) =>
              onChange(
                skills.map((v, j) =>
                  i === j ? { ...v, level: +e.target.value } : v,
                ),
              )
            }
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} 级
              </option>
            ))}
          </Select>
          {can && (
            <button
              type="button"
              className="icon"
              aria-label={"移除技能 " + k.name}
              onClick={() => onChange(skills.filter((_, j) => j !== i))}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      {can && skills.length < 20 && (
        <div className="skillEntry">
          <input
            type="text"
            aria-label="技能名称"
            placeholder="输入或选择技能"
            list={list}
            maxLength={30}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                add();
              }
            }}
          />
          <datalist id={list}>
            {[...options].map((k) => (
              <option key={k} value={k} />
            ))}
          </datalist>
          <Select
            aria-label="新增技能等级"
            value={level}
            onChange={(e) => setLevel(+e.target.value)}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} 级
              </option>
            ))}
          </Select>
          <button
            type="button"
            className="btn"
            aria-label="添加技能"
            disabled={!name || duplicate}
            onClick={add}
          >
            <Plus />
            添加
          </button>
        </div>
      )}
      {duplicate ? (
        <small className="red">已添加该技能，可直接调整等级。</small>
      ) : name ? (
        <small>点「添加」将技能加入草稿。</small>
      ) : (
        !skills.length && (
          <small>{required ? "不限技能" : "尚未登记技能"}</small>
        )
      )}
    </div>
  );
}

type Candidate = ReturnType<typeof recommend>["candidates"][number];
type Choice = NonNullable<Candidate["latest"]>;

function Preview({
  task,
  option,
  label,
  can,
  apply,
}: {
  task: Task;
  option: Choice;
  label: string;
  can: boolean;
  apply: () => void;
}) {
  const { s, p } = usePlan();
  const [shown, setShown] = useState(false);
  const { patch, start, end } = option;
  const plan = shown ? schedule({ ...task, ...patch }, s.data.calendar) : null;
  return (
    <div className="staffPreview">
      <button
        type="button"
        className="plain blue"
        onClick={() => setShown(!shown)}
        aria-expanded={shown}
      >
        {shown ? "收起" : "预览"}
        {label} · {start} 至 {end}
      </button>
      {plan && (
        <>
          {task.delivery && (
            <p>
              开发准出 {plan.release} · 完整交付 {plan.end}，含修复预留{" "}
              {task.delivery.repair} 人日
            </p>
          )}
          {baselineComparison(s, p, task, plan.end, plan.release).map(
            ({ text, late }) => (
              <p key={text} className={late ? "red" : ""}>
                {text}
              </p>
            ),
          )}
          <div
            className="staffProfile"
            tabIndex={0}
            aria-label="逐日投入（人日）"
          >
            {plan.timeline.map((v) => (
              <span key={v.day}>
                {v.day}
                <b>
                  {plan.release && v.day > plan.release
                    ? v.load
                      ? "修复 " + v.load
                      : "等待"
                    : v.load || "暂停"}
                </b>
              </span>
            ))}
          </div>
          {(end > p.to || start < p.from) && (
            <p className="red">
              超出项目周期 {p.from} 至 {p.to}
            </p>
          )}
          <p>
            将
            {task.owner === patch.owner
              ? "保留负责人"
              : "指派给 " +
                s.data.people.find((person) => person.id === patch.owner)?.name}
            ，替换可调整的逐日投入。点保存后生效。
          </p>
          {can && (
            <button type="button" className="btn" onClick={apply}>
              确认应用到草稿
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function Staffing({
  active,
  parent,
  task,
  update,
  can,
}: {
  active: boolean;
  task: Task;
  update: (task: Task) => void;
  parent?: string;
  can: boolean;
}) {
  const { s, p, m } = usePlan();
  const now = today();
  const entry = useSkillEntry();
  const roles = useId();
  const milestone = useMemo(
    () =>
      active
        ? draftRisk(s.data, p, task, parent)?.marks.sort((a, b) =>
            a.date.localeCompare(b.date),
          )[0]
        : undefined,
    [active, s.data, p, task, parent],
  );
  const [targetDate, setTarget] = useState<string>();
  const base = projectBaseline(s, p);
  const node = baselineNode(base, task.id);
  const useMilestone = !!milestone && (!node?.due || milestone.date < node.due);
  const defaultDate = useMilestone ? milestone.date : node?.due || p.to;
  const target = targetDate ?? defaultDate;
  const [relaxRelease, relax] = useState(false);
  const releaseTarget =
    (!relaxRelease && task.delivery && node?.release) || undefined;
  const label = base
    ? (base.revision === p.review?.original ? "立项基线" : "批准基线") +
      " V" +
      base.revision
    : "";
  const [fromDate, setFrom] = useState<string>();
  const from = fromDate ?? (task.start || p.from);
  const [continuous, setContinuous] = useState(false);
  const [applied, setApplied] = useState<Task>();
  const critical = useMemo(
    () => (active ? criticalTasks(s.data) : null),
    [active, s.data],
  );
  const result = useMemo(
    () =>
      critical
        ? recommend(
            s.data,
            m,
            p,
            task,
            { today: now, from, target, releaseTarget, continuous, parent },
            critical,
          )
        : null,
    [
      s.data,
      m,
      p,
      task,
      now,
      from,
      target,
      releaseTarget,
      continuous,
      critical,
      parent,
    ],
  );
  if (!result) return null;
  const { candidates, blocked, first, release, fixed, remaining } = result;
  const feasible = candidates.filter((c) => c.latest);
  return (
    <div className="staffing">
      {s.resources && (
        <label>
          所需角色（优先匹配）
          <input
            value={task.role || ""}
            list={roles}
            disabled={!can}
            maxLength={30}
            placeholder="不限，可输入或选择角色"
            onChange={(e) =>
              update({ ...task, role: e.target.value || undefined })
            }
          />
          <datalist id={roles}>
            {[
              ...new Set(
                s.data.people.map((person) => person.role).filter(Boolean),
              ),
            ].map((role) => (
              <option value={role} key={role} />
            ))}
          </datalist>
        </label>
      )}
      <SkillFields
        entry={entry}
        skills={task.skills}
        onChange={(skills) =>
          update({ ...task, skills: skills.length ? skills : undefined })
        }
        can={can}
        required
      />
      {task.mode ? (
        <p role="status">
          {task.mode === "unknown"
            ? "可先填写角色与技能。补充工作量后再匹配人选和倒排。"
            : "此项不占用人力，无需倒排。可在负责人栏指定跟进人。"}
        </p>
      ) : (
        <>
          <div className="staffDates">
            <label>
              起算日
              <input
                type="date"
                min="2000-01-01"
                max="2099-12-31"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              目标交期
              <input
                type="date"
                min="2000-01-01"
                max="2099-12-31"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </label>
          </div>
          <small>
            默认交期取
            {useMilestone
              ? "里程碑「" + milestone.name + "」"
              : node?.due
                ? label
                : "项目结束日"}{" "}
            {defaultDate}。
            {useMilestone &&
              node?.due &&
              "该里程碑早于" + label + " 的交付日 " + node.due + "。"}
            {node?.relation === "added" && "此项为基线后新增。"}
            {targetDate !== undefined && (
              <button
                type="button"
                className="plain blue"
                onClick={() => setTarget(undefined)}
              >
                恢复默认交期
              </button>
            )}
          </small>
          {task.delivery && node?.release && (
            <label className="check">
              <input
                type="checkbox"
                checked={!relaxRelease}
                onChange={(e) => relax(!e.target.checked)}
              />
              兼顾开发准出 {node.release}（{label}）
            </label>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={continuous}
              onChange={(e) => setContinuous(e.target.checked)}
            />
            {task.delivery && "开发阶段"}连续投入（除末日外每天按默认投入排满）
          </label>
          {blocked ? (
            <p role="status" className="red">
              {blocked}
            </p>
          ) : (
            <>
              <div className="staffResult" role="status">
                <strong>
                  {remaining} 人日待排 · {feasible.length} 人可按期承接
                </strong>
                <p>
                  最早从 {first} 起算，{task.delivery && "开发阶段"}每工作日最多{" "}
                  {task.rate} 人日。
                  {task.delivery &&
                    (releaseTarget
                      ? "同时检查开发准出和完整交付。"
                      : "按完整交付核对目标日期，保留测试周期和修复曲线。")}
                  {result.frozenThrough >= from &&
                    "保留 " + result.frozenThrough + " 及之前的投入。"}
                  {release && "前置限制至 " + release + " 才能开工。"}
                  {result.finish && "完成日不能早于 " + result.finish + "。"}
                  {fixed > 0 &&
                    "已保留 " + fixed + " 人日，仅重排原负责人余量。"}
                  {target < first && "目标交期早于可开工日期。"}
                </p>
                {applied === task && <b>已应用到草稿，尚未保存。</b>}
                {!can && <b>只读 · 可试算</b>}
              </div>
              <small>
                优先显示可按期承接的人选，再按技能达标、缺口小、角色匹配、熟练度高、关键任务占用少、并行项目少、可投入量大依次排序。按工作日扣除全组其他任务。
                {continuous
                  ? "可投入量取最长连续投入。"
                  : "允许暂停，按每日余量分配。"}
              </small>
              {!candidates.length && <p>请先在人力池添加成员。</p>}
              {candidates.map((c) => (
                <div key={c.person.id} className="staffRow">
                  <div className="staffName">
                    <Avatar p={c.person} size={22} />
                    <strong>{c.person.name}</strong>
                    {c.person.role}
                    {task.role && (
                      <small>{c.roleMatch ? "角色匹配" : "角色不同"}</small>
                    )}
                    {c.person.id === task.owner && <small>当前负责人</small>}
                    <b className={c.latest ? "earlier" : "red"}>
                      {c.latest
                        ? "可按期"
                        : c.gap
                          ? "缺 " + c.gap + " 人日"
                          : "无法按期"}
                    </b>
                  </div>
                  <p>
                    {task.skills?.length
                      ? task.skills
                          .map(
                            (k) =>
                              k.name +
                              " " +
                              (c.person.skills?.find(
                                (s) =>
                                  s.name.toLowerCase() === k.name.toLowerCase(),
                              )?.level ?? 0) +
                              "/" +
                              k.level +
                              " 级",
                          )
                          .join(" · ")
                      : "不限技能"}
                    {c.missing.length > 0 && (
                      <span className="red"> · 技能未达标，余量不可用</span>
                    )}
                  </p>
                  <p>
                    截至目标日{c.latest ? "可投入" : "空闲"} {c.available} 人日
                    · 并行 {c.projects} 个项目 · 关键占用 {c.keyLoad} 人日
                  </p>
                  {releaseTarget &&
                  c.earliest?.release &&
                  c.earliest.release > releaseTarget ? (
                    <p className="red">
                      最早准出 {c.earliest.release}，晚于基线 {releaseTarget}
                      。可取消兼顾准出后再试算。
                    </p>
                  ) : (
                    !c.latest &&
                    !c.gap && (
                      <p className="red">
                        {result.finish &&
                          "前置要求最早 " + result.finish + " 完成。"}
                        {task.delivery
                          ? "可用总量够，但无法在目标日前排完开发、测试和修复。请核对测试周期、修复安排或调整目标日。"
                          : continuous
                            ? "连续投入无法在允许的日期内完成，可尝试取消连续投入或延后交期。"
                            : "从这天到目标日都没有空闲人力，请换人或延后交期。"}
                      </p>
                    )
                  )}
                  {(c.unavailable > 0 || c.busy > 0) && (
                    <small>
                      不可用 {c.unavailable} 天 · 余量低于每日投入 {c.busy} 天
                    </small>
                  )}
                  <p>
                    预计最早完成 {c.earliest?.end || "—"} ·{" "}
                    {fixed ? "剩余工作最晚" : "最晚"}开工{" "}
                    {c.latest?.start || "—"}
                  </p>
                  {!c.earliest && !c.missing.length && (
                    <small>在工期和日期上限内无法排完。</small>
                  )}
                  {(["latest", "earliest"] as const).map((key) => {
                    const option = c[key];
                    if (!option) return null;
                    return (
                      <Preview
                        key={key + s.revision + target + from + continuous}
                        task={task}
                        option={option}
                        label={key === "latest" ? "倒排" : "尽早开工"}
                        can={can}
                        apply={() => {
                          const next = { ...task, ...option.patch };
                          update(next);
                          setApplied(next);
                        }}
                      />
                    );
                  })}
                </div>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
