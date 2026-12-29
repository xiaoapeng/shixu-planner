import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { gapCards } from "../domain/gapCards";
import type { GapLine } from "../domain/gapReport";
import { amount, usePlan } from "./common";
import "./GapCards.css";

type Card = ReturnType<typeof gapCards>[number];
function detailText(detail: GapLine["detail"], months: boolean) {
  if (typeof detail === "string") return detail;
  const value = (days: number) => amount(days, months);
  if ("person" in detail) {
    const { person, used, done, limit, over, projects } = detail;
    return (
      person +
      " 当日共排 " +
      value(used) +
      (done ? "（已完成占用 " + value(done) + "）" : "") +
      "，可用 " +
      value(limit) +
      "，需协调 " +
      value(over) +
      "。涉及 " +
      projects.join("、")
    );
  }
  const { demand, free, shortage } = detail;
  return (
    "当日全组同岗位未指派 " +
    value(demand) +
    "，余量 " +
    value(free) +
    (shortage ? "，余量不足 " + value(shortage) : "，可优先核对同岗人选")
  );
}

function Daily({
  dates,
  shortageOnly,
  months,
}: {
  dates: Card["dates"];
  shortageOnly: boolean;
  months: boolean;
}) {
  const [expanded, show] = useState(false);
  const [limit, setLimit] = useState(12);
  if (!dates.length) return null;
  return (
    <details className="gapDaily" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>逐日明细 · {dates.length} 天</summary>
      {expanded && (
        <>
          {dates.slice(0, limit).map(({ day, total, detail }) => (
            <div className="gapDayRow" key={day}>
              <b>{day}</b>
              <span>
                {shortageOnly
                  ? "同岗余量不足"
                  : total.conflict
                    ? "本项需协调"
                    : "未指派"}{" "}
                {amount(total.gap, months)}
              </span>
              <small>{detailText(detail, months)}</small>
            </div>
          ))}
          {limit < dates.length && (
            <button
              type="button"
              className="plain blue"
              onClick={() => setLimit(limit + 12)}
            >
              查看更多日期（剩余 {dates.length - limit} 天）
            </button>
          )}
        </>
      )}
    </details>
  );
}

function GapCard({
  card,
  projectName,
  duplicate,
  shortageOnly,
  months,
}: {
  card: Card;
  projectName: string;
  duplicate: boolean;
  shortageOnly: boolean;
  months: boolean;
}) {
  const { open, p, jump } = usePlan();
  const { person, role, total, dates, item, commitment } = card;
  const { task, overhead, project, feature } = item;
  const first = dates[0]?.day;
  const last = dates.at(-1)?.day;
  const date = first ? (first === last ? first : first + " 至 " + last) : "";
  const who = [person, role || (!person && "岗位待确认")]
    .filter(Boolean)
    .join(" · ");
  const pending = total.unassigned > 0;
  const action = overhead
    ? "查看公共投入"
    : project.id === p.id
      ? "查看执行项"
      : "定位至时间轴";
  const target = () =>
    overhead
      ? open("overhead", task.id, project.id)
      : project.id === p.id
        ? open("task", task.id, feature.id)
        : jump(task.id, first);
  return (
    <article className="gapCard" data-task-id={task.id}>
      <div className="gapCardInfo">
        <small>
          {projectName}
          {overhead ? " / 公共投入" : feature.id ? " / " + feature.name : ""}
          {duplicate && " · 编号 " + task.id}
        </small>
        <button
          type="button"
          className="gapCardLink"
          title={action}
          aria-label={
            action +
            " · " +
            projectName +
            " / " +
            task.name +
            (duplicate ? " · 编号 " + task.id : "")
          }
          onClick={target}
        >
          {task.name}
          <ChevronRight size={15} />
        </button>
        <span className="gapCardContext">
          {who && <span>{who}</span>}
          {date && <span>{date}</span>}
        </span>
      </div>
      <div
        className="gapCardValue"
        data-kind={total.conflict ? "conflict" : pending ? "pending" : "check"}
      >
        {total.gap > 0 && (
          <b>
            {shortageOnly ? "同岗余量不足" : pending ? "未指派" : "需协调"}{" "}
            {amount(total.gap, months)}
          </b>
        )}
        {!shortageOnly && total.shortage > 0 && (
          <small>其中同岗余量不足 {amount(total.shortage, months)}</small>
        )}
        {!!total.undated && (
          <small>未排期 {amount(total.undated, months)}</small>
        )}
        {!!total.unknown && <small>工作量待估算</small>}
        {commitment && (
          <small>
            交期待确认 · {item.end ? "预计 " + commitment.day : "暂无法推算"}
          </small>
        )}
      </div>
      <Daily dates={dates} shortageOnly={shortageOnly} months={months} />
    </article>
  );
}

export function GapCards({
  lines,
  initial = 6,
  shortageOnly = false,
  months = false,
}: {
  lines: GapLine[];
  initial?: number;
  shortageOnly?: boolean;
  months?: boolean;
}) {
  const { s } = usePlan();
  const [limit, more] = useState(initial);
  const cards = useMemo(() => gapCards(lines), [lines]);
  const projects = useMemo(() => {
    const names = new Map<string, number>();
    for (const p of s.data.projects)
      names.set(p.name, (names.get(p.name) ?? 0) + 1);
    return new Map(
      s.data.projects.map((p) => [
        p.id,
        p.name + (names.get(p.name)! > 1 ? "（" + p.id + "）" : ""),
      ]),
    );
  }, [s.data.projects]);
  const label = ({ item }: Card) =>
    JSON.stringify([item.project.id, item.task.name]);
  const names = new Map<string, number>();
  for (const card of cards) {
    const key = label(card);
    names.set(key, (names.get(key) ?? 0) + 1);
  }
  return (
    <div className="gapCards">
      {cards.slice(0, limit).map((card) => (
        <GapCard
          key={card.id}
          card={card}
          duplicate={names.get(label(card))! > 1}
          shortageOnly={shortageOnly}
          months={months}
          projectName={
            projects.get(card.item.project.id) ?? card.item.project.name
          }
        />
      ))}
      {cards.length > limit && (
        <button
          type="button"
          className="plain blue"
          onClick={() => more(limit + 8)}
        >
          查看更多事项（剩余 {cards.length - limit} 项）
        </button>
      )}
    </div>
  );
}
