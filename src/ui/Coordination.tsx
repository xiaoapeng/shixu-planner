import { historyKeys } from "./shortcuts";
import { projectBaseline, baselineNode } from "../domain/baselines";
import { baselineComparison, ImpactList } from "./Impact";
import { varianceLabel } from "../domain/timeline";
import { groupRisks } from "../domain/dependencies";
import React, {
  useMemo,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
} from "react";
import {
  ArrowUp,
  ArrowDown,
  Copy,
  LockKeyhole,
  RotateCcw,
  Undo2,
  Redo2,
} from "lucide-react";
import {
  analyze,
  forecastDue,
  md,
  compareDue,
  add,
  work,
  type Item,
  type State,
} from "../domain/plan";
import { today } from "../runtime";
import {
  applyProfiles,
  protectedReason,
  recommend,
  trial,
  type Strategy,
} from "../domain/scenarios";
import { Dialog, Select, usePlan } from "./common";
import { useDraftUndo } from "./useDraftUndo";

function commitment(s: State, item: Item) {
  return baselineNode(projectBaseline(s, item.project), item.task.id);
}
const strategyLabels: Record<Strategy, string> = {
  保交期: "优先保障交期",
  少延期: "减少延期",
  少调整: "减少调整",
};
function strategyName(strategy?: Strategy) {
  return strategy ? strategyLabels[strategy] : "自定义";
}
type Choice = { linked?: boolean; ids: string[]; strategy?: Strategy };
const letter = (i: number) => String.fromCharCode(i + 65);
function Plot({
  original,
  candidate,
  dates,
}: {
  original: Item;
  candidate: Item;
  dates: Map<string, number>;
}) {
  const index = dates;
  const oldDue = forecastDue(original.task, original.end),
    newDue = forecastDue(candidate.task, candidate.end);
  function wave(i: Item) {
    return i.slots
      .map((s) => "M" + index.get(s.day) + " 22v-" + 20 * s.load + "h1V22Z")
      .join("");
  }
  return (
    <div className="trialChart">
      <svg
        viewBox={"0 0 " + dates.size + " 24"}
        role="img"
        aria-label={"原交期 " + oldDue + "，方案交期 " + newDue}
        preserveAspectRatio="none"
      >
        <title>
          {original.task.name} · 原交期 {oldDue} · 方案交期 {newDue}
        </title>
        <path
          d={wave(candidate)}
          fill={oldDue < newDue ? "#e69b48" : "#357aea"}
        />
        <path
          d={wave(original)}
          fill="#5368841a"
          stroke="#496589"
          strokeWidth="1"
          strokeDasharray="3 2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}
export function Coordination({ owner }: { owner: string }) {
  const { s, open, change } = usePlan();
  const [base, setBase] = useState<State>(s);
  const [choices, set] = useState<Choice[]>([{ ids: [] }]);
  const [active, pick] = useState(0);
  const [note, explain] = useState<{
    choice: Choice;
    target: string;
    date: string;
    text: string;
  }>();
  const [busy, wait] = useState(false),
    [review, confirm] = useState(false),
    [error, fail] = useState(""),
    [notice, inform] = useState("");
  const [target, aim] = useState(""),
    [selectedDate, due] = useState<string>();

  const risks = useMemo(() => groupRisks(base.data), [base]);
  const m = useMemo(() => analyze(base.data), [base]);
  const priority = m.items.get(target);
  const defaultDate = useMemo(() => {
    const item = m.items.get(target);
    return item
      ? commitment(base, item)?.due || forecastDue(item.task, item.end)
      : "";
  }, [base, m, target]);
  const date = selectedDate ?? defaultDate;
  const [now, setDay] = useState(today),
    choice = choices[active],
    ids = choice.ids;
  // Each edit (including a rebase) replaces the immutable choice. Merely
  // leaving review keeps the reason for the very same proposal.
  const reason =
    note?.choice === choice && note.target === target && note.date === date
      ? note.text
      : "";
  const linked = useMemo(
    () =>
      choice.linked
        ? { editable: base.me.manager ? undefined : base.me.projects }
        : undefined,
    [choice.linked, base],
  );
  const stale =
    base.revision !== s.revision || base.id !== s.id || now !== today();
  const root = useRef<HTMLDivElement>(null);
  const history = useDraftUndo(
    { choices, active, target, selectedDate },
    (snapshot) => {
      set(snapshot.choices);
      pick(snapshot.active);
      aim(snapshot.target);
      due(snapshot.selectedDate);
      explain(undefined);
      fail("");
    },
    {
      enabled: !busy && !review && !stale && !!s.planning,
      scope: JSON.stringify([s.id, s.me.id, owner, base.revision, now]),
      root,
    },
  );
  const items = [...m.items.values()].filter(
    (i) => i.task.owner === owner && i.end && !i.task.mode,
  );
  const name = m.people.get(owner)?.name ?? "成员";
  const conflicts = m.conflicts.filter((c) => c.person.id === owner);
  const allowed = (i: Item, state: State) =>
    state.me.manager || state.me.projects.includes(i.project.id);
  const lock = (i: Item) =>
    !allowed(i, base) ? "只读" : protectedReason(i, now);
  const rows = [
    ...ids.map((id) => m.items.get(id)!),
    ...items
      .filter((i) => !ids.includes(i.task.id))
      .sort(
        (a, b) =>
          Number(m.errors.has(b.task.id)) - Number(m.errors.has(a.task.id)),
      ),
  ];
  const hasGoals = items.some((i) => {
    if (i.overhead || i.task.actual) return false;
    const node = commitment(base, i);
    return node?.due || (i.task.delivery && node?.release);
  });
  // Keep one full model resident. Other scenario cards only need totals.
  const result = useMemo(
    () =>
      trial(
        base.data,
        m,
        owner,
        ids,
        now,
        target,
        date,
        linked,
        base.baselines,
      ),
    [base, m, owner, ids, now, target, date, linked],
  );
  const plans = useMemo(
    () =>
      choices.map((x, i) => {
        const v =
          i === active
            ? result
            : trial(
                base.data,
                m,
                owner,
                x.ids,
                now,
                target,
                date,
                x.linked
                  ? { editable: base.me.manager ? undefined : base.me.projects }
                  : undefined,
                base.baselines,
              );
        let last = "";
        for (const task of v.changes.values()) {
          const end = forecastDue(task, v.model.items.get(task.id)!.end);
          if (end > last) last = end;
        }
        return {
          last,
          error: v.error,
          count: v.changes.size,
          remaining: v.remaining,
          delay: v.delay,
          breaches: v.breaches,
          group: v.model.conflicts.length,
        };
      }),
    [choices, active, result, base, m, owner, now, target, date],
  );
  const cards = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const reasonField = useRef<HTMLInputElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const compareScroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    const button = reviewButton.current;
    const dialog = button?.closest("dialog");
    if (!dialog || !button || compareScroll.current === null) return;
    if (review) {
      // Review starts with the impact, not the form at the end of the list.
      dialog.scrollTop = 0;
      summary.current?.focus({ preventScroll: true });
    } else {
      dialog.scrollTop = compareScroll.current;
      compareScroll.current = null;
      button.focus({ preventScroll: true });
    }
  }, [review]);
  useEffect(() => {
    const box = cards.current,
      card = box?.children[active + 1] as HTMLElement | undefined;
    if (box && card)
      box.scrollLeft =
        card.offsetLeft -
        box.offsetLeft -
        (box.firstElementChild?.clientWidth ?? 0) -
        10;
  }, [active, stale]);
  const { dates, from, to } = useMemo(() => {
    const range = [
      ...[...m.items.values()]
        .filter(
          (i) =>
            (i.task.owner === owner || result.changes.has(i.task.id)) && i.end,
        )
        .flatMap((i) => [i.start, i.end]),
      ...plans.map((x) => x.last).filter(Boolean),
    ].sort();
    const from = range[0],
      to = range.at(-1);

    const axis = new Map<string, number>();
    if (from && to)
      for (let day = from; day <= to; day = add(day, 1)) {
        if (work(day, base.data.calendar)) axis.set(day, axis.size);
      }
    return { dates: axis, from, to };
  }, [plans, m, owner, base, result]);
  function update(v: string[], strategy?: Strategy) {
    if (
      strategy === choice.strategy &&
      v.length === ids.length &&
      v.every((id, i) => id === ids[i])
    )
      return;
    history.record(true);
    set(
      choices.map((x, i) =>
        i === active ? { ids: v, strategy, linked: x.linked } : x,
      ),
    );
    fail("");
  }
  function move(index: number, by: number) {
    const v = [...ids];
    v.splice(index + by, 0, ...v.splice(index, 1));
    update(v);
  }
  function select(i: number) {
    if (i === active && i < choices.length) return;
    pick(i);
    fail("");
  }
  function refresh() {
    history.clear();
    const day = today();
    const latest = analyze(s.data);
    const removed = new Set<string>();
    const hasRules = [...groupRisks(s.data).values()].some(
      (r) => r.rules.length,
    );
    set(
      choices.map((c) => ({
        linked: hasRules && c.linked,
        ids: c.ids.filter((id) => {
          const i = latest.items.get(id);
          const keep =
            !!i &&
            i.task.owner === owner &&
            allowed(i, s) &&
            !protectedReason(i, day);
          if (!keep) removed.add(id);
          return keep;
        }),
      })),
    );
    inform(
      removed.size
        ? "重新计算时已从方案中移除 " +
            removed.size +
            " 项无法调整的任务，请核对剩余选择。"
        : "",
    );
    setBase(s);
    setDay(day);
    confirm(false);
    explain(undefined);
    fail("");
    const goal = latest.items.get(target);
    if (
      !goal?.end ||
      goal.task.owner !== owner ||
      goal.task.actual ||
      goal.task.mode ||
      goal.overhead
    ) {
      aim("");
      due(undefined);
    }
  }
  function suggest(strategy: Strategy) {
    const best = recommend(
      base.data,
      m,
      owner,
      ids,
      now,
      strategy,
      target,
      date,
      linked,
      base.baselines,
    );
    if (best.error) return fail(best.error);
    history.record(true);
    set([...choices, { ids: best.ids, strategy, linked: choice.linked }]);
    select(choices.length);
  }
  const blocked =
    busy || stale || !!result.error || !result.changes.size || !s.planning;
  const dirty =
    !!target ||
    !!reason.trim() ||
    choices.length > 1 ||
    !!ids.length ||
    !!choice.linked;
  const needsReason = review && !reason.trim();
  function proceed(button: HTMLButtonElement) {
    if (!review) {
      compareScroll.current = button.closest("dialog")!.scrollTop;
      confirm(true);
    } else if (needsReason) {
      reasonField.current?.focus();
    } else {
      void publish();
    }
  }
  async function publish() {
    if (blocked || !review || !reason.trim()) return;
    if (now !== today()) {
      fail("日期已更新，请重新计算");
      return;
    }
    wait(true);
    const ok = await change(
      reason.trim(),
      (d) => applyProfiles(d, result.changes),
      false,
      "publish",
    );
    wait(false);
    if (!ok) fail("发布失败，请核对权限、冻结期和版本后重试。");
  }
  const visible = review
    ? [...result.changes.keys()].map((id) => m.items.get(id)!)
    : rows;
  const goal = result.model.items.get(target);
  const dueDate = goal ? forecastDue(goal.task, goal.end) : "";
  const overTarget = !!date && dueDate > date;
  const unresolved = result.model.errors.has(target);
  const pending = result.model.conflicts.filter((c) => c.person.id === owner);
  return (
    <Dialog
      title={"协调排期 · " + name}
      close={() => {
        if (!busy) {
          if (review) confirm(false);
          else open();
        }
      }}
      wide
    >
      <div className="body trial" ref={root} data-draft={dirty || undefined}>
        {stale ? (
          <div className="trialWarning" role="alert">
            计划版本或日期已更新（V{base.revision} → V{s.revision}
            ）。保留仍可调整的任务，重新核对后再发布。
            <button className="btn" onClick={refresh}>
              重新计算
            </button>
          </div>
        ) : !s.planning ? (
          <p>服务版本较旧，请升级服务后重新进入。</p>
        ) : (
          <>
            <div className="trialIntro">
              <strong>
                {review ? "发布前核对 · 方案 " + letter(active) : "方案比较"}
              </strong>
              <small>
                基于 V{base.revision} ·{" "}
                {review ? "只提交以下变化" : "草稿仅在当前窗口有效"}
              </small>
              {!review && (
                <div className="trialTools push">
                  <button
                    className="icon"
                    aria-label="撤销试排调整"
                    title={"撤销试排调整（" + historyKeys.undoLabel + "）"}
                    aria-keyshortcuts={historyKeys.undo}
                    disabled={!history.canUndo}
                    onClick={history.undo}
                  >
                    <Undo2 />
                  </button>
                  <button
                    className="icon"
                    aria-label="重做试排调整"
                    title={"重做试排调整（" + historyKeys.redoLabel + "）"}
                    aria-keyshortcuts={historyKeys.redo}
                    disabled={!history.canRedo}
                    onClick={history.redo}
                  >
                    <Redo2 />
                  </button>
                  <button
                    className="btn"
                    disabled={choices.length >= 6}
                    onClick={() => {
                      history.record(true);
                      set([
                        ...choices,
                        { ids: [...ids], linked: choice.linked },
                      ]);
                      select(choices.length);
                    }}
                  >
                    <Copy />
                    复制方案
                  </button>
                </div>
              )}
            </div>
            {notice && !review && (
              <p className="trialWarning" role="status">
                {notice}
              </p>
            )}
            {review && (
              <div
                className="trialGood"
                role="status"
                ref={summary}
                tabIndex={-1}
              >
                <strong>即将发布 {result.changes.size} 项调整</strong>
                <p>
                  涉及 {new Set(visible.map((i) => i.project.id)).size} 个项目、
                  {
                    new Set(visible.map((i) => i.task.owner).filter(Boolean))
                      .size
                  }{" "}
                  位负责人。全组超载 {m.conflicts.length} →{" "}
                  {result.model.conflicts.length} 人次。
                </p>
                <p>
                  仅调整以下任务的日期或逐日投入，原负责人、工作量和基线不变。其他成员将看到新排期。
                </p>
              </div>
            )}
            {items.some((i) => i.overhead) && (
              <p>试排保留公共投入。如需调整，请前往「项目人力」。</p>
            )}
            <div className="trialChoices" ref={cards}>
              <div>
                <strong>原计划</strong>
                <span>{conflicts.length} 天超载</span>
                <small>全组超载 {m.conflicts.length} 次</small>
              </div>
              {plans.map((v, j) => (
                <button
                  key={j}
                  aria-pressed={active === j}
                  disabled={review}
                  onClick={() => select(j)}
                >
                  <strong>
                    方案 {letter(j)} · {strategyName(choices[j].strategy)}
                  </strong>
                  <span>
                    {v.error
                      ? "需调整"
                      : v.remaining + " 天超载 · " + v.count + " 项变化"}
                  </span>
                  <small>
                    全组超载 {v.group} 次 · 合计延期 {v.delay} 日
                  </small>
                  {!v.error && (hasGoals || !!v.breaches) && (
                    <small>
                      相对基线新增延期或延期加重 {v.breaches} 个节点
                    </small>
                  )}
                </button>
              ))}
            </div>
            {result.breaches > 0 && (
              <p className="trialWarning" role="status">
                较原计划，{result.breaches}{" "}
                个准出或交付节点相对基线新增延期或延期加重，合计增加{" "}
                {result.breachDays} 工作日。按各项目的基线日历计算。
              </p>
            )}
            {!review && (
              <div className="trialOptions">
                {[...risks.values()].some((r) => r.rules.length) && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!choice.linked}
                      onChange={(e) => {
                        history.record(true);
                        fail("");
                        set(
                          choices.map((x, i) =>
                            i === active
                              ? { ids: x.ids, linked: e.target.checked }
                              : x,
                          ),
                        );
                      }}
                    />
                    同时顺延受影响的下游（含其他成员和项目）
                  </label>
                )}
                <div className="trialAim">
                  <Select
                    aria-label="优先保障的任务"
                    value={target}
                    onChange={(e) => {
                      history.record(true);
                      aim(e.target.value);
                      due(undefined);
                    }}
                  >
                    <option value="">选择优先任务（可选）</option>
                    {items
                      .filter((i) => !i.task.actual && !i.overhead)
                      .map(({ task: t }) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                  </Select>
                  {target && (
                    <input
                      type="date"
                      aria-label="优先交期"
                      min="2000-01-01"
                      max="2099-12-31"
                      value={date}
                      onChange={(e) => {
                        history.record();
                        due(e.target.value);
                      }}
                    />
                  )}
                </div>
                {priority ? (
                  <small>
                    优先交期默认取
                    {commitment(base, priority)?.due
                      ? "项目基线"
                      : "原计划交期"}{" "}
                    {defaultDate}。
                    {selectedDate !== undefined && (
                      <button
                        type="button"
                        className="plain blue"
                        onClick={() => {
                          history.record(true);
                          due(undefined);
                        }}
                      >
                        恢复默认日期
                      </button>
                    )}
                  </small>
                ) : (
                  hasGoals && (
                    <small>
                      未指定优先交期时，「优先保障交期」会兼顾各项目的准出和完整交付基线。
                    </small>
                  )
                )}
                <div className="trialTools">
                  <button
                    className="plain blue"
                    onClick={() =>
                      update(
                        items
                          .filter((i) => !lock(i) && m.errors.has(i.task.id))
                          .map((i) => i.task.id),
                      )
                    }
                  >
                    选中冲突项
                  </button>
                  <button className="plain" onClick={() => update([])}>
                    <RotateCcw />
                    清空
                  </button>
                  {choices.length > 1 && (
                    <button
                      className="plain"
                      onClick={() => {
                        history.record(true);
                        set(choices.filter((_, j) => j !== active));
                        select(Math.max(0, active - 1));
                      }}
                    >
                      移除方案
                    </button>
                  )}
                </div>
                <div className="trialTools">
                  <small>根据所选任务生成方案</small>
                  {(["保交期", "少延期", "少调整"] as const).map((k) => (
                    <button
                      key={k}
                      className="btn"
                      disabled={
                        !ids.length ||
                        choices.length >= 6 ||
                        (k === "保交期" && (target ? !date : !hasGoals))
                      }
                      onClick={() => suggest(k)}
                    >
                      {strategyLabels[k]}
                    </button>
                  ))}
                </div>
                {choice.strategy && (
                  <small>
                    先减少个人超载天数，再
                    {choice.strategy === "保交期"
                      ? target
                        ? "优先满足指定交期，再减少基线延期节点"
                        : "减少新增或加重的基线延期节点"
                      : choice.strategy === "少延期"
                        ? hasGoals
                          ? "减少相对基线新增的延期天数，再比较相对原计划的延期天数"
                          : "减少延期总天数"
                        : "减少变更任务数，保留原负责人"}
                    。仅比较所选任务的组合与顺序。任务较多时采用抽样比较。
                  </small>
                )}
              </div>
            )}
            {goal && date && !result.error && (
              <div
                className={
                  result.gap || overTarget || unresolved
                    ? "trialWarning"
                    : "trialGood"
                }
              >
                {goal.task.name} · 目标 {date} ·{" "}
                {result.gap
                  ? "仍缺 " +
                    result.gap +
                    " 人日。请调整试排范围，或在执行项的「自动排期」中查找可用成员"
                  : overTarget
                    ? "研发投入已安排，预计完整交付日为 " +
                      dueDate +
                      "，请核对准出与测试周期"
                    : unresolved
                      ? "交期内仍有冲突，请先调整人力分配"
                      : "按当前投入可按期完成"}
              </div>
            )}
            {result.order.some((id, i) => id !== ids[i]) && (
              <p className="trialGood">
                已按依赖调整试排顺序 ·{" "}
                {result.order
                  .map((id) => m.items.get(id)!.task.name)
                  .join(" → ")}
              </p>
            )}
            {result.error && (
              <p role="alert" className="trialWarning">
                {result.error}
              </p>
            )}
            {!!result.cascade.size && (
              <div className="dependencyHint">
                {result.error ? (
                  "存在受阻任务。以下结果仅供预览，当前方案无法发布。"
                ) : (
                  <>
                    本方案包含 {result.cascade.size}{" "}
                    项下游顺延，保留负责人和投入曲线。
                    {!review && "取消联动可重新试排。"}
                  </>
                )}
                <ImpactList
                  rows={[...result.cascade.values()]}
                  data={base.data}
                />
              </div>
            )}
            <div className="trialLegend">
              <span>
                <i />
                原投入
              </span>
              <span>
                <i />
                方案
              </span>
              <span>
                <i />
                延期
              </span>
              <small>{from && to && from + " 至 " + to} · 工作日</small>
            </div>
            {!review && (
              <small>
                优先安排前置任务，其余任务按勾选顺序分配可用人力。
                {choice.linked
                  ? "允许必要的下游顺延，自动避让已安排的人力。"
                  : "未选任务的排期保持不变。"}
                保留历史及冻结投入。全组超载按每人每天一次计。
              </small>
            )}
            <div className="trialRows">
              {visible.map((i) => {
                const { task: t, project: p } = i,
                  id = t.id,
                  index = ids.indexOf(id),
                  j = result.model.items.get(id)!,
                  why = lock(i),
                  initial = forecastDue(t, i.end),
                  end = forecastDue(t, j.end);
                const bases = baselineComparison(base, p, t, j.end, j.release);
                const diff = compareDue(initial, end, base.data.calendar);
                const deadline = risks.get(id)?.deadlines[0];
                const mark = risks
                  .get(t.id)
                  ?.marks.slice()
                  .sort((a, b) => a.date.localeCompare(b.date))[0];
                return (
                  <div className="trialRow" data-selected={index >= 0} key={id}>
                    <label>
                      {!review && !why && (
                        <input
                          type="checkbox"
                          aria-label={t.name}
                          checked={index >= 0}
                          onChange={(e) =>
                            update(
                              e.target.checked
                                ? [...ids, id]
                                : ids.filter((x) => x !== id),
                            )
                          }
                        />
                      )}
                      <span>
                        <strong>
                          {index >= 0 ? index + 1 + ". " : ""}
                          {t.name}
                        </strong>
                        <small>
                          {p.name} · {m.people.get(t.owner)?.name || "待分配"} ·{" "}
                          {t.days} 人日
                        </small>
                        {!!risks.get(id)?.rules.length && (
                          <small>
                            前置 ·{" "}
                            {risks
                              .get(id)
                              ?.rules.map(
                                (r) =>
                                  (r.source.phase
                                    ? r.source.path
                                    : r.source.name) +
                                  (r.gate ? " · 准出 " : " ") +
                                  r.type +
                                  (r.lag ? " +" + r.lag + " 工作日" : ""),
                              )
                              .join("、")}
                          </small>
                        )}
                        {t.delivery && (
                          <small>含修复预留 {t.delivery.repair} 人日</small>
                        )}
                        {p.freezeUntil && <small>冻结至 {p.freezeUntil}</small>}
                      </span>
                    </label>
                    <Plot original={i} candidate={j} dates={dates} />
                    <div
                      className="trialDue"
                      title={"原预计 " + initial + " · 方案 " + end}
                    >
                      {t.delivery && (
                        <small>
                          {t.delivery.actual
                            ? "实际准出 " + t.delivery.actual
                            : "准出 " +
                              (i.release === j.release
                                ? j.release
                                : i.release + " → " + j.release)}
                        </small>
                      )}
                      <b>
                        {t.delivery && "交付 "}
                        {t.actual
                          ? "实际 " + end
                          : initial.slice(0, 4) === end.slice(0, 4)
                            ? md(initial) + " → " + md(end)
                            : initial + " → " + end}{" "}
                        <span
                          className={(diff.delta ?? 0) > 0 ? "red" : "blue"}
                        >
                          {initial === end ? "不变" : varianceLabel(diff)}
                        </span>
                      </b>
                      {!i.overhead &&
                        (bases.length ? (
                          bases.map(({ text, late }) => (
                            <small key={text} className={late ? "red" : ""}>
                              {text}
                            </small>
                          ))
                        ) : (
                          <small>
                            {commitment(base, i)?.relation === "added"
                              ? "基线后新增"
                              : projectBaseline(base, p)
                                ? "基线未排期"
                                : "未设项目基线"}
                          </small>
                        ))}
                      {end > p.to && (
                        <small className="red">超出项目结束日 {p.to}</small>
                      )}
                      {deadline && (
                        <small className={end > deadline.date ? "red" : ""}>
                          阶段截止「{deadline.name}」{deadline.date}
                        </small>
                      )}
                      {mark && end > mark.date && (
                        <small className="red">
                          晚于{mark.name} {mark.date}
                        </small>
                      )}
                    </div>
                    {!review && (
                      <div className="trialSort">
                        {why ? (
                          <small>
                            <LockKeyhole />
                            {why}
                          </small>
                        ) : index >= 0 ? (
                          <>
                            <button
                              className="icon"
                              aria-label={"上移" + t.name}
                              disabled={index === 0}
                              onClick={() => move(index, -1)}
                            >
                              <ArrowUp />
                            </button>
                            <button
                              className="icon"
                              aria-label={"下移" + t.name}
                              disabled={index === ids.length - 1}
                              onClick={() => move(index, 1)}
                            >
                              <ArrowDown />
                            </button>
                          </>
                        ) : (
                          result.model.errors.has(id) && (
                            <small className="red">仍有冲突</small>
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {!!pending.length && (
              <small>
                仍有超载 ·{" "}
                {pending
                  .slice(0, 6)
                  .map((x) => md(x.day))
                  .join("、")}
                {pending.length > 6 ? " 等" : ""}
                。请核对未选任务、冻结期与只读项目。
              </small>
            )}

            {review && (
              <details className="trialDaily">
                <summary>核对每日投入变化（人日）</summary>
                {visible.map((i) => {
                  const j = result.model.items.get(i.task.id)!;
                  const original = new Map(i.slots.map((x) => [x.day, x.load]));
                  const next = new Map(j.slots.map((x) => [x.day, x.load]));
                  return (
                    <div key={i.task.id}>
                      <b>{i.task.name}</b>
                      <div>
                        {[...new Set([...original.keys(), ...next.keys()])]
                          .sort()
                          .filter(
                            (day) =>
                              (original.get(day) ?? 0) !== (next.get(day) ?? 0),
                          )
                          .map((day) => (
                            <span key={day}>
                              {day}　{original.get(day) ?? 0} →{" "}
                              {next.get(day) ?? 0}
                            </span>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </details>
            )}
            {review && (
              <label>
                发布原因
                <input
                  ref={reasonField}
                  placeholder="请说明优先保障的交付目标及相关项目的调整安排"
                  maxLength={100}
                  value={reason}
                  onChange={(e) =>
                    explain({ choice, target, date, text: e.target.value })
                  }
                />
              </label>
            )}
            {error && (
              <p role="alert" className="red">
                {error}
              </p>
            )}
          </>
        )}
      </div>
      <footer>
        <button
          className="btn"
          disabled={busy}
          onClick={() => (review ? confirm(false) : open())}
        >
          {review ? "返回调整" : "取消"}
        </button>
        <button
          className="primary push"
          ref={reviewButton}
          disabled={blocked}
          onClick={(event) => proceed(event.currentTarget)}
        >
          {needsReason
            ? "填写发布原因"
            : (review ? "确认发布" : "核对变更") +
              " · " +
              result.changes.size +
              " 项"}
        </button>
      </footer>
    </Dialog>
  );
}
