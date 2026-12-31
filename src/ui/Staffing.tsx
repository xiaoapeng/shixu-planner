import { baselineComparison } from "./Impact";
import { projectBaseline, baselineNode } from "../domain/baselines";
import React, { useId, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { CalendarCheck, Plus, X } from "lucide-react";
import { schedule, validDate, type Skill, type Task } from "../domain/plan";
import { today } from "../runtime";
import { proposeDate } from "../domain/autoSchedule";
import { draftRisk } from "../domain/dependencies";
import { criticalTasks, recommend } from "../domain/staffing";
import { Avatar, Select, usePlan } from "./common";
import { milestoneLabels } from "./taskLabels";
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
        <small>点击「添加」将技能加入草稿。</small>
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
  const { s, p, m } = usePlan();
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
              : "指派给 " + m.memberNames.get(patch.owner)}
            ，将替换可调整的逐日投入，保存后生效。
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
  appliedDay,
  checkDependencies,
  parent,
  task,
  update,
  can,
}: {
  active: boolean;
  appliedDay?: string;
  checkDependencies: () => void;
  task: Task;
  update: (task: Task, day?: string) => boolean;
  parent?: string;
  can: boolean;
}) {
  const { s, p, m } = usePlan();
  const now = today();
  const entry = useSkillEntry();
  const roles = useId();
  const risk = useMemo(
    () => (active ? draftRisk(s.data, p, task, parent) : undefined),
    [active, s.data, p, task, parent],
  );
  const milestone = risk?.marks
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const deadline = risk?.deadlines[0];
  const [targetDate, setTarget] = useState<string>();
  const base = projectBaseline(s, p);
  const node = baselineNode(base, task.id);
  const useMilestone = !!milestone && (!node?.due || milestone.date < node.due);
  const originalTarget = useMilestone ? milestone.date : node?.due || p.to;
  const useStage = !!deadline && deadline.date <= originalTarget;
  const defaultDate = useStage ? deadline.date : originalTarget;
  const markId = useMilestone && !useStage ? milestone.id : "";
  const markName = useMemo(
    () => (markId ? milestoneLabels(p.marks)(markId, true) : ""),
    [p.marks, markId],
  );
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
  const unassigned = s.resources && !task.owner && !task.mode;
  const earliest = unassigned && now > p.from ? now : p.from;
  const from = fromDate ?? (unassigned ? earliest : task.start || p.from);
  const staffFrom =
    unassigned && validDate(from) && from < p.from ? p.from : from;
  const [expired, setExpired] = useState(false);
  const stale = !!appliedDay && appliedDay !== now;
  const dates = useMemo(
    () =>
      active && unassigned
        ? proposeDate(s.data, p, task, { today: now, from, parent })
        : null,
    [active, unassigned, s.data, p, task, now, from, parent],
  );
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
            {
              today: now,
              from: staffFrom,
              target,
              releaseTarget,
              continuous,
              parent,
            },
            critical,
          )
        : null,
    [
      s.data,
      m,
      p,
      task,
      now,
      staffFrom,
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
  // The quick choice uses the same feasibility checks and ranking as
  // the full comparison. Never silently replace an existing assignee.
  const pick = task.owner
    ? feasible.find((c) => c.person.id === task.owner)
    : feasible[0];
  const suggestion =
    pick?.earliest &&
    pick.earliest.end <= result.target &&
    (!releaseTarget ||
      (pick.earliest.release && pick.earliest.release <= releaseTarget))
      ? pick.earliest
      : pick?.latest;
  const alreadyChosen =
    suggestion &&
    task.owner === suggestion.patch.owner &&
    task.start === suggestion.patch.start &&
    JSON.stringify(task.profile ?? []) ===
      JSON.stringify(suggestion.patch.profile ?? []);
  function apply(patch: Partial<Task>) {
    if (today() !== now) {
      setExpired(true);
      return false;
    }
    setExpired(false);
    const next = { ...task, ...patch };
    if (!update(next, now)) return false;
    setApplied(next);
    return true;
  }
  return (
    <div className="staffing">
      {(expired || stale) && (
        <p className="red" role="alert">
          日期已变，已重新计算。请核对后再次应用。
        </p>
      )}
      {dates && (
        <section className="autoDates" aria-label="仅安排日期">
          <div className="dateHeading">
            <CalendarCheck />
            <strong>仅安排日期，保留未指派状态</strong>
          </div>
          <div role="status">
            {dates.blocked ? (
              <p>{dates.blocked}</p>
            ) : (
              <>
                <div className="dateProposal">
                  <span>
                    开始<b>{dates.start}</b>
                  </span>
                  {dates.release && (
                    <span>
                      开发准出<b>{dates.release}</b>
                    </span>
                  )}
                  <span>
                    {dates.release ? "完整交付" : "预计完成"}
                    <b>{dates.end}</b>
                  </span>
                </div>
                <p>{dates.reason}</p>
                {dates.warnings.map((text, i) => (
                  <p className="red" key={i}>
                    {text}
                  </p>
                ))}
                {baselineComparison(
                  s,
                  p,
                  task,
                  dates.end,
                  dates.release || "",
                ).map(
                  ({ text, laterDate }) =>
                    laterDate && (
                      <p key={text} className="red">
                        {text}
                      </p>
                    ),
                )}
                {targetDate && dates.end > target && (
                  <p className="red">晚于试算目标 {target}</p>
                )}
                <small>保留 {task.days} 人日和投入曲线，不占用成员人力。</small>
              </>
            )}
          </div>
          {dates.blocked ? (
            dates.blocked.includes("阶段截止") ? (
              <button type="button" className="btn" onClick={checkDependencies}>
                检查项目阶段
              </button>
            ) : (
              /前置|依赖/.test(dates.blocked) && (
                <button
                  type="button"
                  className="btn"
                  onClick={checkDependencies}
                >
                  检查前置依赖
                </button>
              )
            )
          ) : !can ? (
            <small>仅预览，当前不可应用。</small>
          ) : task.start === dates.start && !stale ? (
            <b role="status">
              {applied === task
                ? "已应用到草稿，保存后生效。"
                : "与当前开始日期一致"}
            </b>
          ) : (
            <>
              <small>
                以上是建议日期，尚未应用。
                {stale
                  ? "草稿仍保留 " + task.start + "，请核对后重新应用。"
                  : task.start
                    ? "直接保存会保留原开始日期 " + task.start + "。"
                    : "直接保存会保留未排期状态。"}
              </small>
              <div className="flex wrap">
                <button
                  className="btn"
                  type="button"
                  onClick={() => apply({ start: dates.start })}
                >
                  应用日期到草稿
                </button>
                <button
                  className="primary"
                  type="button"
                  onClick={(e) => {
                    const form = e.currentTarget.form;
                    let accepted = false;
                    // Commit the draft edit first so native validation, dependency
                    // review and save recovery all see the same chosen date.
                    flushSync(() => {
                      accepted = apply({ start: dates.start });
                    });
                    if (accepted && form?.isConnected) form.requestSubmit();
                  }}
                >
                  采用 {dates.start} 开始并保存
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {!task.mode && (
        <>
          <div className="staffDates">
            <label>
              最早开始日期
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

          {!stale && applied === task && task.owner && (
            <strong className="earlier" role="status">
              已应用到草稿 · {m.memberNames.get(task.owner)} · 保存后生效
            </strong>
          )}
          {pick &&
            suggestion &&
            !dates?.blocked &&
            (!alreadyChosen || stale) && (
              <div className="quickStaff">
                <strong>
                  {task.owner ? "按当前负责人排期" : "同时选择负责人"}
                </strong>
                <p>
                  {m.memberNames.get(pick.person.id)} ·{" "}
                  {pick.person.role || "未设角色"}
                  {!pick.roleMatch && "（角色不同）"}
                </p>
                <p>
                  {suggestion.start} 至 {suggestion.end}
                  {suggestion.release && " · 准出 " + suggestion.release}
                </p>
                {!task.role && !task.skills?.length && !task.owner && (
                  <small>未限定角色和技能，建议先核对候选人。</small>
                )}
                {(suggestion.start < p.from || suggestion.end > p.to) && (
                  <p className="red">
                    超出项目周期 {p.from} 至 {p.to}
                  </p>
                )}
                <small>
                  根据全组可用时间重新分配逐日投入，保存后占用人力。
                </small>
                {can && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => apply(suggestion.patch)}
                  >
                    {task.owner ? "应用负责人排期" : "采用推荐人选和日期"}
                  </button>
                )}
              </div>
            )}
          <strong className="staffCompare">按技能和可用时间匹配成员</strong>
        </>
      )}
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
            ? "可先填写角色与技能。补充工作量后即可自动排期。"
            : "此项不占用人力，请在「投入排期」设置日期和跟进人。"}
        </p>
      ) : (
        <>
          <small>
            默认交期取
            {useStage
              ? "阶段截止「" + deadline.path + "」"
              : useMilestone
                ? "里程碑「" + markName + "」"
                : node?.due
                  ? label
                  : "项目结束日"}{" "}
            {defaultDate}。
            {!useStage &&
              useMilestone &&
              node?.due &&
              "该里程碑早于" + label + " 的交付日 " + node.due + "。"}
            {deadline && target > deadline.date && (
              <span className="red">
                目标晚于阶段截止日，按 {deadline.date} 核对完整交付。
              </span>
            )}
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
            {task.delivery && "开发阶段"}连续投入（最后一天按剩余工作量计算）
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
                  {release && "最早可于 " + release + " 开工。"}
                  {result.finish && "完成日不能早于 " + result.finish + "。"}
                  {fixed > 0 &&
                    "已保留 " + fixed + " 人日，仅调整原负责人的剩余工作量。"}
                  {result.target < first && "目标交期早于可开工日期。"}
                </p>

                {!can && <b>只读 · 可试算</b>}
              </div>
              <small>
                优先显示可按期承接的成员，再依次比较技能达标情况、人力缺口、角色匹配度、熟练度、关键任务投入、并行项目数和可投入量。可用人力已按工作日扣除全组其他任务的投入。
                {continuous
                  ? "可投入量取最长连续投入。"
                  : "允许暂停，按每日余量分配。"}
              </small>
              {!candidates.length && <p>请先在人力池添加成员。</p>}
              {candidates.map((c) => (
                <div key={c.person.id} className="staffRow">
                  <div className="staffName">
                    <Avatar p={c.person} size={22} />
                    <strong>{m.memberNames.get(c.person.id)}</strong>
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
                      。可取消勾选「兼顾开发准出」后重新计算。
                    </p>
                  ) : (
                    !c.latest &&
                    !c.gap && (
                      <p className="red">
                        {result.finish &&
                          "前置要求最早 " + result.finish + " 完成。"}
                        {task.delivery
                          ? "可用人力总量充足，但开发、测试和修复无法在目标交期内完成。请核对测试周期和修复安排，或调整目标交期。"
                          : continuous
                            ? "连续投入无法在允许的日期内完成，可尝试取消连续投入或延后交期。"
                            : result.finish
                              ? "空闲人力集中在前置允许完成之前，符合要求的收尾日没有可用余量。请调整目标交期或更换负责人。"
                              : "目标交期内无法完成排期，请核对可用日期和每日投入上限。"}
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
                    <small>无法在允许的工期和日期范围内完成排期。</small>
                  )}
                  {(["latest", "earliest"] as const).map((key) => {
                    const option = c[key];
                    if (!option) return null;
                    return (
                      <Preview
                        key={key + s.revision + target + from + continuous}
                        task={task}
                        option={option}
                        label={key === "latest" ? "最晚开工" : "尽早开工"}
                        can={can}
                        apply={() => apply(option.patch)}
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
