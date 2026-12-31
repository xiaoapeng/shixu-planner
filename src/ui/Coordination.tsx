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
  Sparkles,
  ChevronRight,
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
  validDate,
  type Item,
  type State,
} from "../domain/plan";
import { today } from "../runtime";
import {
  applyProfiles,
  protectedReason,
  trial,
  type Strategy,
} from "../domain/scenarios";
import { Dialog, Select, usePlan } from "./common";
import { milestoneLabels } from "./taskLabels";
import { useDraftUndo } from "./useDraftUndo";
import { compareAsync } from "./recommendAsync";
import { ConflictDayReview } from "./ConflictDayReview";
import "./Coordination.css";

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
type Choice = {
  linked?: boolean;
  ids: string[];
  strategy?: Strategy;
  rowOrder?: string[];
};
type Suggestions = Awaited<ReturnType<typeof compareAsync>>;
type Suggestion = Suggestions[number];

// Associate the answer with its complete input. Even a response already in
// the event queue must not replace a newer draft or become selectable.
function useSuggestions(
  input: ((signal: AbortSignal) => Promise<Suggestions>) | null,
  attempt: number,
) {
  const [answer, receive] = useState<{
    input: typeof input;
    attempt: number;
    rows: Suggestions;
    error?: string;
  }>();
  useEffect(() => {
    if (!input) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const rows = await input(signal);
        if (!signal.aborted) receive({ input, attempt, rows });
      } catch {
        if (!signal.aborted)
          receive({
            input,
            attempt,
            rows: [],
            error: "自动比较失败，已保留手动方案。",
          });
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [input, attempt]);
  return input && answer?.input === input && answer.attempt === attempt
    ? answer
    : null;
}
const letter = (i: number) => String.fromCharCode(i + 65);
function sameOrder(a: string[], b: string[]) {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
function aboveViewport(panel: HTMLElement, dialog: HTMLDialogElement) {
  return panel.getBoundingClientRect().top < dialog.getBoundingClientRect().top;
}
function difference(row: Suggestion, current: ReturnType<typeof trial>) {
  if (current.error) return "可避开当前阻碍";
  const delta = row.delay - current.delay;
  const count = row.changes - current.changes.size;
  const days = row.remaining - current.remaining;
  return [
    days && (days > 0 ? "多超载 " : "少超载 ") + Math.abs(days) + " 天",
    delta && (delta > 0 ? "多延 " : "少延 ") + Math.abs(delta) + " 工作日",
    count && (count > 0 ? "多改 " : "少改 ") + Math.abs(count) + " 项",
  ]
    .filter(Boolean)
    .join("，");
}

function changedLoads(original: Item, proposed: Item) {
  const from = new Map(original.slots.map((s) => [s.day, s.load]));
  const to = new Map(proposed.slots.map((s) => [s.day, s.load]));
  return [...new Set([...from.keys(), ...to.keys()])]
    .sort()
    .map((day) => ({
      day,
      before: from.get(day) ?? 0,
      after: to.get(day) ?? 0,
    }))
    .filter((s) => s.before !== s.after);
}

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
    [reviewIndex, reviewAs] = useState<number>(),
    [error, fail] = useState(""),
    [notice, inform] = useState("");
  const [target, aim] = useState(""),
    [selectedDate, due] = useState<string>();

  const risks = useMemo(() => groupRisks(base.data), [base]);
  const markLabel = useMemo(
    () => milestoneLabels(base.data.projects.flatMap((p) => p.marks)),
    [base.data.projects],
  );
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
    review = reviewIndex !== undefined,
    current = reviewIndex ?? active,
    choice = choices[current],
    ids = choice.ids,
    editing = choices[active];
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
  const name = m.memberNames.get(owner) ?? "成员";
  const conflicts = m.conflicts.filter((c) => c.person.id === owner);
  const allowed = (i: Item, state: State) =>
    state.me.manager || state.me.projects.includes(i.project.id);
  const lock = (i: Item) =>
    !allowed(i, base) ? "只读" : protectedReason(i, now);
  const adjustable = items
    .filter(
      (i) =>
        !lock(i) &&
        m.errors
          .get(i.task.id)
          ?.some((c) => c.day >= now && c.day > (i.project.freezeUntil ?? "")),
    )
    .map((i) => i.task.id);
  // Changing a checkbox should not move any other checkbox under the finger.
  // Sort only for an explicit priority change or when loading a suggestion.
  const rowOrder = choice.rowOrder ?? ids;
  const rows = [
    ...rowOrder.map((id) => m.items.get(id)!),
    ...items
      .filter((i) => !rowOrder.includes(i.task.id))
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
  const [attempt, retry] = useState(0);
  const canCompare =
    !stale &&
    !!s.planning &&
    !!editing.ids.length &&
    (!target || validDate(date));
  const compare = useMemo(
    () =>
      canCompare
        ? (signal: AbortSignal) =>
            compareAsync(
              base.data,
              m,
              owner,
              editing.ids,
              now,
              linked,
              target,
              date,
              base.baselines,
              signal,
            )
        : null,
    [base, m, owner, editing.ids, now, linked, target, date, canCompare],
  );
  const answer = useSuggestions(compare, attempt);
  const suggestions = answer?.rows.filter(
    (row) => row.mode !== "保交期" || target || hasGoals,
  );
  const best = suggestions?.find((row) => !row.error);
  const recommended = suggestions?.find((row) => !row.error && row.changes);
  const problem = !best && suggestions?.[0]?.error;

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
          i === current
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
          remaining: v.remaining,
          delay: v.delay,
        };
      }),
    [choices, current, result, base, m, owner, now, target, date],
  );
  const cards = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLElement>(null);
  const comparisons = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef<number | null>(null);
  const pendingPanel = useRef<{
    input: typeof compare;
    top: number;
    scroll: number;
  } | null>(null);
  // The original tap and the worker response are two separate layout changes.
  // Anchor the list for both, without undoing any deliberate scrolling.
  useLayoutEffect(() => {
    const dialog = list.current?.closest("dialog");
    const before = pinned.current;
    pinned.current = null;
    const previous = pendingPanel.current;
    pendingPanel.current = null;
    if (!dialog || !list.current || review) return;
    const top = list.current.getBoundingClientRect().top + dialog.scrollTop;
    const panel = comparisons.current;
    if (before !== null) dialog.scrollTop += top - before;
    else if (
      answer &&
      previous?.input === compare &&
      panel &&
      (previous.scroll === dialog.scrollTop || aboveViewport(panel, dialog))
    )
      dialog.scrollTop += top - previous.top;
    if (compare && !answer)
      pendingPanel.current = {
        input: compare,
        top,
        scroll: before !== null ? dialog.scrollTop : -1,
      };
  }, [review, choice, answer, compare]);
  function showPreview() {
    pinned.current = null;
    pendingPanel.current = null;
    const dialog = root.current?.closest("dialog");
    if (dialog) dialog.scrollTop = 0;
    preview.current?.focus({ preventScroll: true });
  }
  const summary = useRef<HTMLDivElement>(null);
  const reasonField = useRef<HTMLInputElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const quickButton = useRef<HTMLButtonElement>(null);
  const compareScroll = useRef<{
    top: number;
    listTop?: number;
    quick: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    const button = reviewButton.current;
    const dialog = button?.closest("dialog");
    if (!dialog || !button || compareScroll.current === null) return;
    if (review) {
      // Review starts with the impact, not the form at the end of the list.
      dialog.scrollTop = 0;
      summary.current?.focus({ preventScroll: true });
    } else {
      // Results can arrive during review, and a new draft can add a tab.
      const { top, listTop, quick } = compareScroll.current;
      dialog.scrollTop =
        list.current && listTop !== undefined
          ? dialog.scrollTop +
            list.current.getBoundingClientRect().top -
            listTop
          : top;
      compareScroll.current = null;
      (quick && quickButton.current ? quickButton.current : button).focus({
        preventScroll: true,
      });
    }
  }, [review]);
  useEffect(() => {
    const box = cards.current;
    const card = box?.children[active] as HTMLElement | undefined;
    if (box && card) box.scrollLeft = card.offsetLeft - box.offsetLeft;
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
  function update(v: string[], keepRows = false) {
    if (!choice.strategy && sameOrder(v, ids)) return;
    if (keepRows && list.current) {
      const dialog = list.current.closest("dialog")!;
      pinned.current =
        list.current.getBoundingClientRect().top + dialog.scrollTop;
    }
    history.record(true);
    set(
      choices.map((x, i) =>
        i === active
          ? {
              ids: v,
              linked: x.linked,
              rowOrder: keepRows ? rowOrder : undefined,
            }
          : x,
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
    reviewAs(undefined);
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
  function existing(row: Suggestion) {
    return choices.findIndex(
      (c) =>
        c.strategy === row.mode &&
        !!c.linked === !!editing.linked &&
        sameOrder(c.ids, row.ids),
    );
  }
  function suggest(row: Suggestion, button?: HTMLButtonElement) {
    if (!row.changes || row.error || stale || now !== today()) return;
    let index = existing(row);
    if (index < 0) {
      if (choices.length >= 6) return;
      history.record(true);
      index = choices.length;
      set([
        ...choices,
        { ids: row.ids, strategy: row.mode, linked: editing.linked },
      ]);
    }
    if (button) {
      proceed(button, index);
      return;
    }
    select(index);
    showPreview();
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
  function proceed(button: HTMLButtonElement, index = active) {
    if (!review) {
      const dialog = button.closest("dialog")!;
      const panel = comparisons.current;
      compareScroll.current = {
        top: dialog.scrollTop,
        quick: button === quickButton.current,
        listTop:
          panel && aboveViewport(panel, dialog)
            ? list.current?.getBoundingClientRect().top
            : undefined,
      };
      reviewAs(index);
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
    await change(
      reason.trim(),
      (d) => applyProfiles(d, result.changes),
      false,
      "publish",
    );
    wait(false);
  }
  const visible = review
    ? [...result.changes.keys()].map((id) => m.items.get(id)!)
    : rows;
  const goal = result.model.items.get(target);
  const dueDate = goal ? forecastDue(goal.task, goal.end) : "";
  const overTarget = !!date && dueDate > date;
  const unresolved = result.model.errors.has(target);
  const pending = result.model.conflicts.filter((c) => c.person.id === owner);
  const changes = [...result.changes.values()];
  const canLink = [...risks.values()].some((r) => r.rules.length);
  const warning = problem || result.error;
  const rescued = !!result.error && !!recommended;
  const quickReview =
    !review && recommended && (choices.length < 6 || existing(recommended) >= 0)
      ? recommended
      : undefined;
  const rescueReview = blocked && quickReview;
  const highlight = rescued && !review ? recommended : undefined;
  const loadChanges = useMemo(() => {
    const rows = new Map<string, ReturnType<typeof changedLoads>>();
    if (review)
      for (const id of result.changes.keys())
        rows.set(
          id,
          changedLoads(m.items.get(id)!, result.model.items.get(id)!),
        );
    return rows;
  }, [review, m, result]);
  const onlyOverheads =
    conflicts.length > 0 &&
    conflicts.every((c) => c.items.every((x) => x.item.overhead));
  return (
    <Dialog
      title={"协调排期 · " + name}
      pending={busy}
      close={() => {
        if (!busy) {
          if (review) reviewAs(undefined);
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
                {review
                  ? "发布前核对 · 方案 "
                  : choice.strategy
                    ? "推荐草稿 "
                    : "手动草稿 "}
                {letter(current)}
              </strong>
              <span className="coordVersion">V{base.revision}</span>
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
                <strong>
                  {reviewIndex !== active ? "推荐方案 · " : ""}本次调整{" "}
                  {result.changes.size} 项
                </strong>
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
                  本人超载 {conflicts.length} → {result.remaining} 天，合计延期{" "}
                  {result.delay} 工作日。
                </p>
                <p>
                  仅调整以下任务的日期或逐日投入，原负责人、工作量和基线不变。其他成员将看到新排期。
                </p>
              </div>
            )}
            {review && (
              <ConflictDayReview
                before={m}
                after={result.model}
                owner={owner}
              />
            )}
            {!review && (
              <>
                <div className="trialChoices coordPlans" ref={cards}>
                  {plans.map((v, j) => (
                    <button
                      key={j}
                      aria-pressed={active === j}
                      onClick={() => select(j)}
                    >
                      <strong>
                        方案 {letter(j)} · {strategyName(choices[j].strategy)}
                      </strong>
                      <small>
                        {v.error
                          ? "需调整"
                          : "超载 " +
                            v.remaining +
                            " 天 · 延 " +
                            v.delay +
                            " 日"}
                      </small>
                    </button>
                  ))}
                </div>
                <section
                  className="coordResult"
                  aria-label="试排结果"
                  tabIndex={-1}
                  ref={preview}
                  aria-live="polite"
                >
                  {highlight && (
                    <strong className="coordRecommendation">
                      推荐方案 · 调整 {highlight.changes} 项
                    </strong>
                  )}
                  <div className="coordMetrics">
                    <div>
                      本人超载
                      <strong>
                        {conflicts.length} →{" "}
                        {highlight?.remaining ?? result.remaining} 天
                      </strong>
                    </div>
                    <div>
                      全组超载
                      <strong>
                        {m.conflicts.length} →{" "}
                        {highlight?.group ?? result.model.conflicts.length} 人次
                      </strong>
                    </div>
                    <div>
                      合计延期
                      <strong>{highlight?.delay ?? result.delay} 工作日</strong>
                    </div>
                  </div>
                  {highlight ? (
                    <p className="coordChanges">
                      {highlight.changedIds
                        .map((id) => m.items.get(id)?.task.name)
                        .join("、")}
                    </p>
                  ) : (
                    changes.length > 0 && (
                      <p className="coordChanges">
                        调整 {changes.length} 项 ·{" "}
                        {changes.map((v) => v.name).join("、")}
                      </p>
                    )
                  )}
                </section>
                {rescued ? (
                  <details className="coordHelp">
                    <summary>当前顺序受阻，已找到其他排法</summary>
                    {result.error}
                  </details>
                ) : (
                  warning && (
                    <div role="alert" className="trialWarning coordWarning">
                      <strong>
                        {problem ? "本次未找到可行方案" : "当前顺序受阻"}
                      </strong>
                      <p>{warning}</p>
                      {problem && (
                        <small>
                          已比较 {suggestions?.[0]?.examined} 种排法。
                          {canLink && !choice.linked
                            ? "可开启下游顺延，或改选其他任务。"
                            : "请改选其他任务后重试。"}
                        </small>
                      )}
                    </div>
                  )
                )}
                {!ids.length ? (
                  <div className="coordStart">
                    {adjustable.length > 0 ? (
                      <>
                        <button
                          className="primary"
                          onClick={() => update(adjustable)}
                        >
                          <Sparkles />
                          智能试排
                        </button>
                        <small>
                          比较 {adjustable.length} 项可调冲突。
                          <br />
                          仅预览，不会发布
                        </small>
                      </>
                    ) : (
                      <small>
                        {!items.length
                          ? "该成员暂无已排期的工作。"
                          : !items.some((i) => allowed(i, base))
                            ? "当前项目只读，请联系项目编辑者调整。"
                            : onlyOverheads
                              ? "超载全部来自固定投入，请在「项目人力 → 公共投入」调整。"
                              : conflicts.length
                                ? "超载日没有可调投入。请核对锁定、历史、冻结或只读任务。"
                                : "该成员没有超载，可勾选任务比较交期。"}
                      </small>
                    )}
                  </div>
                ) : (
                  <section
                    className="coordCompare"
                    ref={comparisons}
                    aria-label="自动比较"
                    aria-live="polite"
                    aria-busy={!!compare && !answer}
                  >
                    {!compare ? (
                      <p>请填写有效的优先交期。</p>
                    ) : !answer ? (
                      <small>正在比较 {ids.length} 项任务的组合和顺序…</small>
                    ) : answer.error ? (
                      <div role="alert" className="trialWarning">
                        {answer.error}
                        <button
                          className="plain blue"
                          onClick={() => retry(attempt + 1)}
                        >
                          重新比较
                        </button>
                      </div>
                    ) : best &&
                      !best.changes &&
                      !suggestions?.some((row) => row.changes) ? (
                      <small>
                        {best.remaining
                          ? "本次未找到能改善超载的调整。请检查冻结期和只读任务，或扩大勾选范围。"
                          : "原计划没有超载，无需生成新草稿。"}
                      </small>
                    ) : best ? (
                      <>
                        <div className="coordCaption">
                          <strong>自动比较 · 已选 {ids.length} 项</strong>
                          {quickReview && !blocked ? (
                            <button
                              className="btn coordQuick"
                              ref={quickButton}
                              onClick={(e) =>
                                suggest(quickReview, e.currentTarget)
                              }
                            >
                              核对推荐 · {quickReview.changes} 项
                            </button>
                          ) : (
                            <small>
                              {choices.length >= 6 && !quickReview
                                ? "已满 6 个方案，请先移除"
                                : "点选另存为草稿"}
                            </small>
                          )}
                        </div>
                        <div className="coordCandidates">
                          {suggestions?.map((row, i) => {
                            if (
                              suggestions.findIndex(
                                (other) => other.variant === row.variant,
                              ) !== i
                            )
                              return null;
                            const shared = suggestions.filter(
                              (other) =>
                                other !== row && other.variant === row.variant,
                            );
                            const trade = difference(row, result);
                            const title = row.changedIds
                              .map((id) => m.items.get(id)?.task.name)
                              .join("、");
                            return (
                              <button
                                key={row.mode}
                                className="coordOption"
                                data-recommended={
                                  quickReview === row || undefined
                                }
                                aria-label={strategyLabels[row.mode]}
                                aria-describedby={"comparison-" + row.mode}
                                disabled={
                                  !!row.error ||
                                  !row.changes ||
                                  (choices.length >= 6 && existing(row) < 0)
                                }
                                onClick={() => suggest(row)}
                                title={title}
                              >
                                <span>
                                  {quickReview === row && (
                                    <small className="coordPick">推荐</small>
                                  )}
                                  {strategyLabels[row.mode]}
                                  {shared.map((other) => (
                                    <small key={other.mode}>
                                      {strategyLabels[other.mode]}
                                    </small>
                                  ))}
                                </span>
                                <span id={"comparison-" + row.mode}>
                                  {row.error ? (
                                    "暂无方案"
                                  ) : !row.changes ? (
                                    "无需改动"
                                  ) : (
                                    <>
                                      超载 {row.remaining} 天 · 改 {row.changes}{" "}
                                      项 · 延 {row.delay} 工作日
                                      {row.remaining > 0 && (
                                        <small>仍超出 {row.excess} 人日</small>
                                      )}
                                      {row.group !== row.remaining && (
                                        <small>
                                          全组剩余超载 {row.group} 人次
                                        </small>
                                      )}
                                      {trade && (
                                        <small className="coordTrade">
                                          {result.error
                                            ? ""
                                            : "比 " + letter(active) + " "}
                                          {trade}
                                        </small>
                                      )}
                                      {target && (
                                        <small>
                                          交期 {row.targetDue || "待定"}
                                          {row.gap
                                            ? " · 缺 " + row.gap + " 人日"
                                            : ""}
                                        </small>
                                      )}
                                      {hasGoals && row.misses > 0 && (
                                        <small>
                                          新增或加重基线延期 {row.misses} 项
                                        </small>
                                      )}
                                    </>
                                  )}
                                </span>
                                <ChevronRight />
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : null}
                  </section>
                )}
              </>
            )}
            {result.breaches > 0 && (
              <p className="trialWarning" role="status">
                较原计划，{result.breaches}{" "}
                个准出或交付节点相对基线新增延期或延期加重，合计增加{" "}
                {result.breachDays} 工作日。按各项目的基线日历计算。
              </p>
            )}
            {!review && (
              <div className="trialOptions">
                {canLink && (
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
                    disabled={!adjustable.length}
                    onClick={() => update(adjustable)}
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
                  markLabel={markLabel}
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
              <details className="coordHelp">
                <summary>试排规则与策略说明</summary>
                <small>
                  按前置关系和勾选顺序分配人力，保留历史、冻结和公共投入。公共投入请在「项目人力」调整。
                  自动比较仅在勾选范围内尝试不同组合与顺序，允许保留部分任务原排期。仅开启联动时才会顺延其他任务。
                  先减少本人超载天数，再减少超出可用量的人日，最后按策略减少延期、减少改动项数或保障指定交期。延期按相对原计划增加的工作日求和，提前不抵扣。
                  全组超载按每人每天一次计。草稿仅在当前窗口有效。
                  {best &&
                    "本次已比较 " +
                      best.examined +
                      " 种排法" +
                      (best.exhaustive ? "。" : "，未穷举全部组合。")}
                </small>
              </details>
            )}
            <div className="trialRows" ref={list}>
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
                              true,
                            )
                          }
                        />
                      )}
                      <span>
                        <strong>
                          {!review && index >= 0 ? index + 1 + ". " : ""}
                          {t.name}
                        </strong>
                        <small>
                          {p.name} · {m.memberNames.get(t.owner) || "待分配"} ·{" "}
                          <span className="coordAmount">{t.days} 人日</span>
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
                          : review && initial === end
                            ? end
                            : initial.slice(0, 4) === end.slice(0, 4)
                              ? md(initial) + " → " + md(end)
                              : initial + " → " + end}{" "}
                        <span
                          className={(diff.delta ?? 0) > 0 ? "red" : "blue"}
                        >
                          {initial === end
                            ? review
                              ? "交期不变"
                              : "不变"
                            : varianceLabel(diff)}
                        </span>
                      </b>
                      {review && (
                        <small>
                          {loadChanges.get(id)?.length} 天的投入有变化
                        </small>
                      )}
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
                          阶段截止「{deadline.path}」{deadline.date}
                        </small>
                      )}
                      {mark && end > mark.date && (
                        <small className="red">
                          晚于{markLabel(mark.id)}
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
            {!review && !!pending.length && (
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
                  return (
                    <div key={i.task.id}>
                      <b>
                        {i.project.name} / {i.task.name}
                      </b>
                      <div>
                        {loadChanges
                          .get(i.task.id)
                          ?.map(({ day, before, after }) => (
                            <span key={day}>
                              {day}　{before} → {after}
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
                  disabled={busy}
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
          onClick={() => (review ? reviewAs(undefined) : open())}
        >
          {review ? "返回调整" : "取消"}
        </button>
        {!review && !stale && ids.length > 0 && (
          <button
            className={
              "plain coordJump " + (warning && !rescued ? "red" : "blue")
            }
            onClick={showPreview}
          >
            {warning && !rescued ? "查看受阻原因" : "比较方案"}
          </button>
        )}
        <button
          className="primary push"
          ref={reviewButton}
          disabled={blocked && !rescueReview}
          aria-label={
            !review && !rescueReview
              ? "核对变更 · " + result.changes.size + " 项"
              : undefined
          }
          onClick={(event) =>
            rescueReview
              ? suggest(rescueReview, event.currentTarget)
              : proceed(event.currentTarget)
          }
        >
          {rescueReview
            ? "核对推荐 · " + rescueReview.changes + " 项"
            : needsReason
              ? "填写发布原因"
              : (review ? "确认发布" : "核对 " + letter(active)) +
                " · " +
                result.changes.size +
                " 项"}
        </button>
      </footer>
    </Dialog>
  );
}
