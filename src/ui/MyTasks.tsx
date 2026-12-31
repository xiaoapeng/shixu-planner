import { Fragment, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  UserRoundPlus,
} from "lucide-react";
import {
  add,
  fmt,
  md,
  forecastDue,
  validDate,
  week,
  type Cell,
  type Item,
  type Person,
} from "../domain/plan";
import { executionLabel, planLabel } from "../domain/execution";
import {
  personalWork,
  tasksOn,
  teamFeedback,
  type WorkRow,
} from "../domain/myTasks";
import { shiftSpan, workload } from "../domain/timeline";
import { Avatar, usePlan } from "./common";
import { taskMeasure } from "./taskLabels";
import { useWorkLabels } from "./useWorkLabels";
import { LoadWave } from "./Workload";
import "./MyTasks.css";

function useOpenWork() {
  const { open, s } = usePlan();
  return ({ task, project, overhead }: Item, date?: string) =>
    open(
      overhead &&
        (!s.dualDelivery || s.me.manager || s.me.projects.includes(project.id))
        ? "overhead"
        : "execution",
      task.id,
      project.id,
      date,
    );
}

function OtherDays({
  cells,
  choose,
}: {
  cells: Cell[];
  choose: (day: string) => void;
}) {
  const [limit, show] = useState(0);
  return (
    <details
      className="mineOtherDays"
      onToggle={(e) => show(e.currentTarget.open ? 6 : 0)}
    >
      <summary>其他 {cells.length} 天超载</summary>
      {cells.slice(0, limit).map(({ day, used, limit }) => (
        <button key={day} className="plain blue" onClick={() => choose(day)}>
          {day} · 超载 {fmt(used - limit)} 人日 <ChevronRight size={14} />
        </button>
      ))}
      {limit > 0 && cells.length > limit && (
        <button className="plain blue" onClick={() => show(limit + 6)}>
          查看更多日期
        </button>
      )}
    </details>
  );
}

function WorkList({
  labels,
  rows,
  now,
  daily,
  team = false,
}: {
  labels: ReturnType<typeof useWorkLabels>;
  rows: (WorkRow & { load?: number })[];
  now: string;
  daily?: { date?: string; choose: (day: string) => void };
  team?: boolean;
}) {
  const { m, s, manager } = usePlan();
  const openWork = useOpenWork();
  if (!rows.length)
    return (
      <p className="mineEmpty">
        {team ? "可编辑项目中暂无相应反馈" : "当前范围内暂无任务"}
      </p>
    );
  return (
    <div className="mineList">
      {rows.map(({ item, progress, risks, load }) => {
        const { task, project, overhead, start, end } = item;
        const label = labels.get(task.id)!;
        const day = daily?.date ?? now;
        const conflicts = daily && m.errors.get(task.id);
        const other = conflicts?.filter((cell) => cell.day !== day);
        const warnings = conflicts
          ? risks.flatMap((r) =>
              r !== "人力超载"
                ? [r]
                : conflicts.some((c) => c.day === day)
                  ? ["当日超载"]
                  : [],
            )
          : risks;
        const readOnly =
          s.mobile === "read" ||
          (overhead &&
            !s.dualDelivery &&
            !manager &&
            !s.me.projects.includes(project.id));
        return (
          <Fragment key={task.id}>
            <button
              className="mineEntry"
              onClick={() => openWork(item, daily?.date)}
            >
              <span className="mineItem">
                <small>
                  {team && (m.memberNames.get(task.owner) ?? "未指派") + " · "}
                  {label.parent}
                </small>
                <strong>{label.name}</strong>
                <span className="mineDates">
                  {planLabel(item, now)}
                  {start && " · " + start + (start !== end ? " 至 " + end : "")}
                </span>
                {task.delivery && (
                  <small>
                    开发准出 {task.delivery.actual || item.release || "待排"}
                    {task.delivery.actual && " ✓"} · 完整交付{" "}
                    {forecastDue(task, item.end) || "待排"}
                  </small>
                )}
                {item.slots.length > 0 && item.slots[0].day !== start && (
                  <small>首次投入 {item.slots[0].day}</small>
                )}
                {warnings.length > 0 && (
                  <span className="mineRisk">{warnings.join(" · ")}</span>
                )}
                {progress?.note && (
                  <span className="mineNote">{progress.note}</span>
                )}
              </span>
              <span className="mineFacts">
                <span data-state={task.actual ? "done" : progress?.status}>
                  {overhead
                    ? "公共投入"
                    : "执行 · " + executionLabel(task, progress)}
                </span>
                <span>
                  {load ? "当日 " + load + " 人日" : taskMeasure(task)}
                </span>
                {task.actual ? (
                  <small>完成于 {task.actual}</small>
                ) : (
                  progress?.remaining != null && (
                    <small>剩余 {progress.remaining} 人日</small>
                  )
                )}
                <small className="blue">
                  {readOnly
                    ? "只读详情"
                    : overhead || task.actual
                      ? "查看详情"
                      : team
                        ? "查看反馈"
                        : "详情与反馈"}{" "}
                  ›
                </small>
              </span>
            </button>
            {daily && !!other?.length && (
              <OtherDays key={day} cells={other} choose={daily.choose} />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

function PersonalSchedule({
  person,
  now,
  labels,
}: {
  person: Person;
  now: string;
  labels: ReturnType<typeof useWorkLabels>;
}) {
  const { s, m } = usePlan();
  const openWork = useOpenWork();
  const dateInput = useRef<HTMLInputElement>(null);
  const { data, work } = s;
  const groups = useMemo(
    () =>
      personalWork(data, m, person.id, work?.progress ?? [], now, s.baselines),
    [data, m, person.id, work, now, s.baselines],
  );
  const [tab, choose] = useState<"按日" | keyof typeof groups>("按日");
  const [selection, select] = useState<{ date: string; first: string }>();
  const day = selection?.date ?? now;
  const span = shiftSpan({ first: selection?.first ?? now, count: 7 }, 0);
  const { cells } = workload({ ...data, people: [person] }, m, span)[0];
  const peak = Math.max(1, ...cells.map((c) => Math.max(c.value, c.cap)));
  const chosen = cells.find((c) => c.d === day)!;
  const daily = cells.map(
    (c) =>
      new Map(
        tasksOn(groups.全部, c.d, data.calendar).map((r) => [
          r.item.task.id,
          r,
        ]),
      ),
  );
  const entries = [...daily[cells.indexOf(chosen)].values()];
  const tracks = groups.全部.filter((r) =>
    daily.some((map) => map.has(r.item.task.id)),
  );
  function focus(date: string, first = date) {
    if (!validDate(date)) return;
    select({ date, first });
    choose("按日");
  }
  function step(offset: number) {
    const date = add(day, offset);
    focus(date, cells.some((c) => c.d === date) ? span.first : date);
  }
  const [expanded, expand] = useState(false);
  const tabs = { 按日: entries, ...groups };
  const hint = {
    即将开始: "未来 7 个自然日计划首次投入或开始的任务",
    即将到期: "今天至 " + add(now, 7) + " 预计准出或交付的任务",
    按日: day + " 的计划投入与跟进事项",
    公共投入: "公共投入计入个人负荷，无需反馈进度",
    风险: "未完成任务的风险与公共投入超载",
    待排: "未排期或待估算的任务",
    已完成: "已记录实际完成日的任务，未释放的预留仍计入负荷",
    全部: "当前工作组内分配给本人的任务与公共投入",
  }[tab];
  return (
    <div className="mineLayout">
      <section className="panel mineLoad" aria-label="个人日负荷">
        <div className="mineControls">
          <button
            className="icon"
            aria-label="上一天"
            disabled={day === "2000-01-01"}
            onClick={() => step(-1)}
          >
            <ChevronLeft />
          </button>
          <input
            type="date"
            ref={dateInput}
            aria-label="个人时间轴日期"
            value={day}
            min="2000-01-01"
            max="2099-12-31"
            onChange={(e) => focus(e.target.value)}
          />
          <button
            className="icon"
            aria-label="下一天"
            disabled={day === "2099-12-31"}
            onClick={() => step(1)}
          >
            <ChevronRight />
          </button>
          <button
            className="btn"
            onClick={() => {
              select(undefined);
              choose("按日");
            }}
          >
            今天
          </button>
        </div>
        <div className="mineSummary" role="status">
          <strong>
            {day === now ? "今日" : md(day) + " "}安排 {chosen.value} 人日
          </strong>
          <span>可用 {chosen.cap} 人日</span>
          {chosen.over > 0 && (
            <strong className="mineRisk">超载 {chosen.over} 人日</strong>
          )}
        </div>
        <button
          className="mineToggle"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          个人时间轴与日负荷 <ChevronDown />
        </button>
        <div className="mineWeek">
          <button
            className="icon"
            aria-label="上一周"
            disabled={span.first === "2000-01-01"}
            onClick={() => focus(shiftSpan(span, -7).first)}
          >
            <ChevronLeft />
          </button>
          <strong>
            {span.first} 至 {cells.at(-1)?.d}
          </strong>
          <button
            className="icon"
            aria-label="下一周"
            disabled={cells.at(-1)?.d === "2099-12-31"}
            onClick={() => focus(shiftSpan(span, 7).first)}
          >
            <ChevronRight />
          </button>
        </div>
        <div className="mineWave">
          <LoadWave cells={cells} peak={peak} />
          {cells.map(({ d, value, cap, over }) => (
            <button
              key={d}
              aria-pressed={day === d}
              onClick={() => focus(d, span.first)}
              aria-label={
                d +
                " · 已安排 " +
                value +
                " / 可用 " +
                cap +
                " 人日" +
                (over ? " · 超载 " + over + " 人日" : "")
              }
            >
              <strong className={over ? "mineRisk" : ""}>{value}</strong>
              <span>
                {md(d)}
                <br />
                {now === d ? "今天" : "周" + "日一二三四五六"[week(d)]}
              </span>
            </button>
          ))}
        </div>
        <div className="mineLegend">
          <span>计划投入</span>
          <span>可用上限</span>
          <span>超载</span>
        </div>
        <strong className="mineTrackTitle">
          个人时间轴 · {tracks.length} 项
        </strong>
        <div className="mineTracks">
          {tracks.map(({ item, item: { task } }) => (
            <button
              key={task.id}
              onClick={(e) =>
                openWork(
                  item,
                  (e.target as HTMLElement).dataset.date ?? selection?.date,
                )
              }
            >
              <span>
                {labels.get(task.id)!.name}{" "}
                <small>· {labels.get(task.id)!.parent}</small>
              </span>
              <span className="mineStrip">
                {daily.map((map, i) => {
                  const row = map.get(task.id);
                  return (
                    <span
                      key={cells[i].d}
                      data-date={cells[i].d}
                      title={
                        cells[i].d +
                        (row?.load ? " · " + row.load + " 人日" : "")
                      }
                      className={
                        row
                          ? cells[i].over && row.load
                            ? "over"
                            : "booked"
                          : ""
                      }
                    >
                      {row
                        ? row.load || (task.mode === "event" ? "事件" : "等待")
                        : ""}
                    </span>
                  );
                })}
              </span>
            </button>
          ))}
          {!tracks.length && <small>所选时段暂无安排</small>}
        </div>
      </section>
      <section className="panel mineWork" aria-label="个人任务清单">
        <div className="mineTabs">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => {
            const label =
              key === "按日" ? (day === now ? "今日" : md(day)) : key;
            return (
              <button
                key={key}
                aria-label={label}
                aria-pressed={key === tab}
                onClick={() => choose(key)}
              >
                {label}
                <strong
                  className={
                    key === "风险" && tabs[key].length ? "mineRisk" : ""
                  }
                >
                  {tabs[key].length}
                </strong>
              </button>
            );
          })}
        </div>
        <p className="mineHint">{hint}</p>
        <WorkList
          labels={labels}
          rows={tabs[tab]}
          now={now}
          daily={
            tab === "按日"
              ? {
                  date: selection?.date,
                  choose(date) {
                    focus(
                      date,
                      cells.some((c) => c.d === date) ? span.first : date,
                    );
                    dateInput.current?.focus();
                  },
                }
              : undefined
          }
        />
        {tab === "按日" && !entries.length && groups.全部.length > 0 && (
          <button className="btn mineAll" onClick={() => choose("全部")}>
            查看全部 {groups.全部.length} 项
          </button>
        )}
      </section>
    </div>
  );
}

export function MyTasks() {
  const labels = useWorkLabels();
  const { s, m, manager, setView, day: now } = usePlan();
  const [team, showTeam] = useState(false);
  const [review, filterReview] = useState(false);
  const person = m.people.get(s.work?.person ?? "");
  const canReview = manager || s.me.projects.length > 0;
  const feedback = teamFeedback(m, s.me, s.work?.progress ?? []);
  const pending = feedback.filter(
    (r) => !r.item.task.actual && r.progress?.status === "review",
  );
  return (
    <div className="minePage">
      <div className="mineHead">
        <div>
          <h1>我的任务</h1>
          <small>北京时间 {now}</small>
        </div>
        {person && (
          <strong>
            <Avatar p={person} />
            {m.memberNames.get(person.id)}
          </strong>
        )}
        {canReview && (
          <button
            className="btn"
            aria-label={team ? "返回个人任务" : "执行反馈"}
            onClick={() => showTeam(!team)}
          >
            {team
              ? "返回个人任务"
              : "执行反馈" +
                (pending.length ? " · " + pending.length + " 待验收" : "")}
          </button>
        )}
      </div>
      {canReview && team ? (
        <section className="panel mineTeam">
          <div className="flex wrap">
            <h2>可编辑项目的执行反馈</h2>
            <div className="segments">
              <button
                className={!review ? "on" : ""}
                onClick={() => filterReview(false)}
              >
                全部反馈 {feedback.length}
              </button>
              <button
                className={review ? "on" : ""}
                aria-label="待验收"
                onClick={() => filterReview(true)}
              >
                待验收 {pending.length}
              </button>
            </div>
          </div>
          <WorkList
            labels={labels}
            rows={review ? pending : feedback}
            now={now}
            team
          />
        </section>
      ) : person ? (
        <PersonalSchedule
          labels={labels}
          key={s.id + "/" + person.id}
          person={person}
          now={now}
        />
      ) : (
        <section className="panel mineUnbound">
          <UserRoundPlus size={32} />
          <h2>账号尚未关联成员</h2>
          <p>
            {manager
              ? "请在「人力管理 → 人力池」中选择成员，点击「关联账号」并选择当前账号。"
              : "请联系工作组管理员，将当前账号与人力池中的成员关联。"}
          </p>
          <p>
            关联后，「我的任务」将自动显示该成员在当前工作组中的现有任务和后续安排。
          </p>
          {manager && (
            <button className="primary" onClick={() => setView("人力管理")}>
              前往人力管理
            </button>
          )}
        </section>
      )}
    </div>
  );
}
