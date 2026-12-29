import { checkDecimals, DecimalInput, validDecimal } from "./DecimalInput";
import { projectBaseline, baselineNode } from "../domain/baselines";
import { confirmDiscard } from "./discard";
import { useMemo, useState } from "react";
import { CheckCircle2, Clock3, CircleAlert, Play } from "lucide-react";
import { groupSchedule } from "../domain/dependencies";
import {
  acceptanceWarnings,
  executionLabel,
  planLabel,
  effortStages,
  workHistoryPageSize,
  type WorkEvent,
  type Progress,
} from "../domain/execution";
import { validDate } from "../domain/plan";
import { today } from "../runtime";
import { api, Dialog, usePlan } from "./common";
import { FeatureLink } from "./FeaturePeek";
import { taskMeasure } from "./taskLabels";
import { useWorkLabels } from "./useWorkLabels";
import { renderDescription } from "./markdown";
import { WorkLedger } from "./WorkLedger";
import { DeliveryProgress } from "./DeliveryProgress";
import "./Execution.css";

const options = [
  ["active", "确认开工", Play],
  ["blocked", "报告阻塞", CircleAlert],
  ["review", "申请完成", CheckCircle2],
] as const;

// Saving and reading a record can produce different JSON field orders.
function sameProgress(a?: Progress, b?: Progress) {
  return (
    a?.task === b?.task &&
    a?.at === b?.at &&
    a?.status === b?.status &&
    a?.note === b?.note &&
    a?.remaining === b?.remaining
  );
}

export function Execution() {
  const { s, m, modal, open, workAction, jump, day, clearSaveError } =
    usePlan();
  const item = m.items.get(modal.id ?? "");
  const labels = useWorkLabels();
  const plan = useMemo(() => groupSchedule(s.data), [s.data]);
  const progress = s.work?.progress.find((p) => p.task === modal.id);
  const [base, reset] = useState(() => ({
    revision: s.revision,
    group: s.id,
    account: s.me.id,
    person: s.work?.person,
    dual: !!item?.task.delivery,
    owner: item?.task.owner,
    mode: item?.task.mode,
    progress,
  }));
  const [status, setStatus] = useState<Progress["status"] | "idle">(
    progress?.status ?? "idle",
  );
  const [note, setNote] = useState(progress?.note ?? "");
  const [remaining, setRemaining] = useState(
    progress?.remaining?.toString() ?? "",
  );
  const [chosenDate, setChosenDate] = useState<string>();
  const actual = chosenDate ?? day;
  const [logging, setLogging] = useState(false);
  const [flow, setFlow] = useState(false);
  const [epoch, redraw] = useState(0);
  const [saving, wait] = useState(false);
  const editor =
    !!item && (s.me.manager || s.me.projects.includes(item.project.id));
  const own = !!item?.task.owner && s.work?.person === item.task.owner;
  const eligible =
    editor &&
    !item?.task.delivery &&
    !item?.task.actual &&
    progress?.status === "review";
  const warnings = useMemo(
    () =>
      eligible && modal.id && validDate(actual) && actual <= today()
        ? acceptanceWarnings(s.data, modal.id, actual)
        : [],
    [eligible, modal.id, actual, s.data],
  );
  const close = () => {
    if (!saving) open();
  };
  if (
    !s.work ||
    !item ||
    s.id !== base.group ||
    s.me.id !== base.account ||
    s.work.person !== base.person ||
    !!item.task.delivery !== base.dual ||
    item.task.mode !== base.mode ||
    item.project.id !== modal.sub ||
    item.task.owner !== base.owner ||
    (!editor && !own)
  )
    return (
      <Dialog title="任务详情" close={close}>
        <div className="body">
          人员关联、任务或权限已变更，原操作已失效。请返回查看最新安排。
        </div>
      </Dialog>
    );
  const { task: t, project } = item;
  const source = projectBaseline(s, project);
  const target = item.overhead ? undefined : baselineNode(source, t.id);
  const label = labels.get(t.id)!;
  const risk = plan.rows.get(t.id);
  const canReport = own && !t.actual && !item.overhead;
  const events =
    s.work.events?.filter((e) => e.project === project.id && e.task === t.id) ??
    [];
  const historyCount =
    s.work.historyCounts?.[project.id + "/" + t.id] ?? events.length;
  const busy = saving || logging || flow;
  const canAccept = eligible;
  const stale = base.revision !== s.revision;
  // Switching back to review hides the estimate without discarding it.
  // Compare only what this action sends, including legacy reviews with no estimate.
  const savedNote = status === "idle" ? undefined : note.trim() || undefined;
  const showRemaining = !t.mode && status !== "idle" && status !== "review";
  const invalidRemaining =
    showRemaining && !!remaining && !validDecimal(remaining, 0, 3000);
  const savedRemaining =
    t.mode || status === "idle"
      ? undefined
      : status === "review"
        ? 0
        : remaining
          ? Number(remaining)
          : undefined;
  const changed =
    invalidRemaining ||
    status !== (base.progress?.status ?? "idle") ||
    savedNote !== (base.progress?.note?.trim() || undefined) ||
    savedRemaining !==
      (base.progress?.status === "review" && !t.mode
        ? 0
        : base.progress?.remaining);
  const dirty = canReport && changed;
  // The identity and access checks above still apply. Acceptance on another
  // device ends editing, but does not discard this device's unsent text.
  const closedFeedback =
    stale && own && !item.overhead && !!t.actual && changed;
  const closedReview = stale && !canAccept && chosenDate !== undefined;
  const feedbackDraft = dirty || closedFeedback || chosenDate !== undefined;
  const hasDraft = feedbackDraft || logging || flow;
  const invalid =
    status === "blocked" && !note.trim()
      ? "请填写阻塞原因。"
      : status === "review" && !item.end
        ? "请先排期，再申请完成。"
        : invalidRemaining
          ? "剩余工作量应为 0 至 3000 人日，最多两位小数。"
          : "";
  async function reload() {
    if (
      hasDraft &&
      !(await confirmDiscard("载入最新记录会覆盖未保存的反馈和实际投入。"))
    )
      return;
    reset({ ...base, revision: s.revision, progress });
    clearSaveError();
    setStatus(progress?.status ?? "idle");
    setNote(progress?.note ?? "");
    setRemaining(progress?.remaining?.toString() ?? "");
    setChosenDate(undefined);
    setLogging(false);
    setFlow(false);
    redraw(epoch + 1);
  }
  async function submit(accept: boolean) {
    if (busy || stale || (accept ? dirty : chosenDate !== undefined)) return;
    wait(true);
    const common = { task: t.id, revision: base.revision };
    try {
      if (accept) await workAction({ ...common, op: "accept", actual });
      else
        await workAction({
          ...common,
          op: "progress",
          status,
          ...(status !== "idle" && {
            note: savedNote,
            remaining: savedRemaining,
          }),
        });
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog title="任务详情" close={close}>
      <form
        className="executionForm"
        data-draft={hasDraft ? "" : undefined}
        onSubmit={(e) => {
          e.preventDefault();
          if (canReport && dirty && !invalid) void submit(false);
        }}
      >
        <div className="body">
          <section>
            <small>{label.parent}</small>
            <h3>{label.name}</h3>
            <div className="executionFacts">
              <div>
                <small>计划状态</small>
                <strong>{planLabel(item, today())}</strong>
              </div>
              <div>
                <small>执行状态</small>
                <strong data-state={t.actual ? "done" : progress?.status}>
                  {item.overhead ? "公共投入" : executionLabel(t, progress)}
                </strong>
              </div>
            </div>
            <p>
              {item.start ? item.start + " 至 " + item.end : "尚未排期"} ·{" "}
              {taskMeasure(t)}
            </p>
            <p>
              {m.memberNames.get(t.owner) ?? "待分配"}
              {target?.due &&
                source &&
                " · " +
                  (source.revision === project.review?.original
                    ? "立项"
                    : "批准") +
                  "基线 V" +
                  source.revision +
                  " · " +
                  target.due}
              {target?.relation === "added" && " · 基线后新增"}
              {t.actual && " · 实际完成 " + t.actual}
            </p>
          </section>
          {stale && (
            <div role="alert" className="executionNotice">
              {closedFeedback || closedReview
                ? "工作组已更新。任务状态已变化，以下草稿仅供复制，无法提交。"
                : logging
                  ? "工作组已更新。请在「实际投入」核对当日记录，或取消输入。"
                  : "工作组已更新。请核对最新日期和执行反馈，再继续编辑。"}
              {closedFeedback && (
                <>
                  <label>
                    反馈说明
                    <textarea rows={3} readOnly value={note} />
                  </label>
                  {remaining && status !== "review" && (
                    <p>剩余工作量草稿 · {remaining} 人日</p>
                  )}
                </>
              )}
              {closedReview && (
                <p>实际完成日期草稿 · {chosenDate || "未填写"}</p>
              )}
              {dirty &&
                !closedReview &&
                base.mode === t.mode &&
                sameProgress(progress, base.progress) && (
                  <button
                    type="button"
                    className="plain blue"
                    onClick={() => {
                      reset({ ...base, revision: s.revision });
                      clearSaveError();
                    }}
                  >
                    保留输入继续编辑
                  </button>
                )}
              <button type="button" className="plain blue" onClick={reload}>
                载入最新记录
              </button>
            </div>
          )}
          {t.delivery && (
            <DeliveryProgress
              key={"flow" + epoch}
              item={item}
              disabled={stale || saving || logging || feedbackDraft}
              onDirty={setFlow}
            />
          )}
          {/* The ledger checks its own revision. A ledger write must never
              authorize a feedback draft based on another device's progress. */}
          <WorkLedger
            key={"ledger" + epoch}
            item={item}
            disabled={saving || flow || feedbackDraft}
            onDirty={setLogging}
            onSaved={(revision) => {
              if (sameProgress(progress, base.progress))
                reset({ ...base, revision });
            }}
          />
          {progress && (
            <div className="executionLog">
              <small>
                <Clock3 size={14} /> 最近反馈 ·{" "}
                {new Date(progress.at).toLocaleString("zh-CN", {
                  timeZone: "Asia/Shanghai",
                  hour12: false,
                })}{" "}
                北京时间
              </small>
              {progress.note && <p>{progress.note}</p>}
              {progress.remaining !== undefined && (
                <p>剩余 {progress.remaining} 人日</p>
              )}
            </div>
          )}
          {canAccept && (
            <section className="executionAccept">
              <label>
                实际完成日期
                <input
                  type="date"
                  min="2000-01-01"
                  max={today()}
                  value={actual}
                  onChange={(e) =>
                    setChosenDate(
                      e.target.value === day ? undefined : e.target.value,
                    )
                  }
                  disabled={busy || stale || dirty}
                />
              </label>
              {dirty && !stale && (
                <small role="status">
                  请先保存反馈，或将反馈改回原值，再登记验收日期。保存反馈不会自动验收。
                </small>
              )}
              {chosenDate !== undefined && !stale && (
                <div>
                  <button
                    className="plain blue"
                    type="button"
                    disabled={busy}
                    onClick={() => setChosenDate(undefined)}
                  >
                    恢复为今天
                  </button>
                  {canReport && (
                    <small>恢复默认日期后可编辑反馈，不会提交验收。</small>
                  )}
                </div>
              )}
              {actual && actual < item.start && (
                <p>早于计划开始日，请核实日期。</p>
              )}
              <small>
                验收后将登记实际完成日期并清除当前反馈，原排期和计划投入保持不变。
              </small>
              {!!warnings.length && (
                <div className="executionNotice" role="alert">
                  <strong>验收将影响 {warnings.length} 项约束</strong>
                  <ul>
                    {warnings.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                  相关任务不会自动改期，请在交付风险中核对。
                </div>
              )}
              <button
                type="button"
                className="primary"
                disabled={
                  stale ||
                  busy ||
                  dirty ||
                  !validDate(actual) ||
                  actual > today()
                }
                onClick={() => void submit(true)}
              >
                {warnings.length ? "保留风险并验收" : "确认验收"}
              </button>
            </section>
          )}
          {canReport && (
            <fieldset
              disabled={stale || busy || chosenDate !== undefined}
              className="executionActions"
            >
              <legend>我的反馈</legend>
              <div>
                {options
                  .filter(
                    ([id]) =>
                      id !== "review" ||
                      !t.delivery ||
                      (t.delivery.actual && !t.delivery.repairing && !editor),
                  )
                  .map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={status === id}
                      onClick={(e) => {
                        if (checkDecimals(e.currentTarget.form)) setStatus(id);
                      }}
                    >
                      <Icon size={16} />
                      {id === "active" && progress?.status === "blocked"
                        ? "恢复进行"
                        : id === "active" && progress?.status === "active"
                          ? "进行中"
                          : id === "active" && t.delivery?.actual
                            ? "更新进展"
                            : id === "review" && t.delivery
                              ? "申请交付"
                              : label}
                    </button>
                  ))}
              </div>
              {status !== "idle" && (
                <>
                  {showRemaining && (
                    <label>
                      剩余工作量（人日）
                      <DecimalInput
                        optional
                        keepInvalid
                        min={0}
                        max={3000}
                        value={remaining}
                        placeholder="未估算"
                        onValue={(v) => setRemaining(v)}
                      />
                    </label>
                  )}
                  <label>
                    反馈说明
                    <textarea
                      rows={3}
                      maxLength={500}
                      required={status === "blocked"}
                      placeholder={
                        status === "blocked"
                          ? "请说明阻塞原因和所需协助"
                          : "可选，记录进展或验收说明"
                      }
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <small>
                    {invalid ||
                      (status === "review"
                        ? "保存后，任务将转为「待验收」。项目编辑者验收后，系统将登记实际完成日期。"
                        : "仅本人和项目管理人员可查看反馈。提交反馈不会改变排期或人力安排。")}
                  </small>
                </>
              )}
              {base.progress &&
                (status !== "idle" ? (
                  <button
                    className="plain"
                    type="button"
                    onClick={() => setStatus("idle")}
                  >
                    撤回反馈
                  </button>
                ) : (
                  <p className="executionNotice">
                    保存后清空本次反馈。
                    {t.delivery?.actual
                      ? "保留交付阶段。"
                      : "执行状态恢复为未开始。"}
                  </p>
                ))}
            </fieldset>
          )}
          {events.length > 0 && (
            <details className="executionHistory">
              <summary>流转与投入记录 · {historyCount} 条</summary>
              <HistoryRows
                key={JSON.stringify([
                  s.id,
                  s.me.id,
                  s.work.person,
                  s.revision,
                  project.id,
                  t.id,
                ])}
                project={project.id}
                task={t.id}
                recent={events}
                count={historyCount}
              />
            </details>
          )}
          {t.description && (
            <details>
              <summary>特性描述</summary>
              <article
                className="mdPreview"
                dangerouslySetInnerHTML={{
                  __html: renderDescription(t.description),
                }}
              />
            </details>
          )}
          {risk?.deadlines[0] && (
            <section className="executionRules">
              <strong>阶段截止</strong>
              {risk.deadlines.map((d) => (
                <div key={d.target.id}>
                  {d.source.project.name} / {d.name} · {d.date}
                  {risk.due > d.date && (
                    <small className="red">超出阶段截止日</small>
                  )}
                </div>
              ))}
            </section>
          )}
          {!!risk?.rules.length && (
            <section className="executionRules">
              <strong>前置依赖</strong>
              {risk.rules.map((r) => (
                <div key={r.target.id + "/" + r.source.id}>
                  <FeatureLink node={r.source}>{r.source.path}</FeatureLink>
                  <small>
                    {r.gate === "release" ? "开发准出 · " : ""}
                    {r.type} +{r.lag} 工作日
                    {risk.violations.some((v) => v.rule === r) && " · 需核对"}
                  </small>
                </div>
              ))}
            </section>
          )}
          <button
            type="button"
            className="plain blue"
            disabled={saving}
            onClick={async () => {
              if (
                !hasDraft ||
                (await confirmDiscard("前往项目时间轴后，未保存的反馈将丢失。"))
              )
                jump(t.id);
            }}
          >
            在「{project.name}」查看排期
          </button>
        </div>
        <footer>
          <button
            type="button"
            className="btn"
            disabled={saving}
            onClick={close}
          >
            {dirty ? "取消" : "关闭详情"}
          </button>
          {canReport && (
            <button
              type="submit"
              className="primary push"
              disabled={
                !!invalid || !dirty || busy || stale || chosenDate !== undefined
              }
            >
              保存反馈
            </button>
          )}
        </footer>
      </form>
    </Dialog>
  );
}

// Keep the disclosure open on refresh, but never append pages fetched for a
// previous account or revision to the current task's history.
function HistoryRows({
  project,
  task,
  recent,
  count,
}: {
  project: string;
  task: string;
  recent: WorkEvent[];
  count: number;
}) {
  const { s } = usePlan();
  const [older, setOlder] = useState<WorkEvent[]>([]);
  const [loading, wait] = useState(false);
  const [error, fail] = useState("");
  // The summary can include one older workflow step for date validation.
  const rows = recent.slice(-workHistoryPageSize).reverse().concat(older);
  async function load() {
    if (loading) return;
    wait(true);
    fail("");
    try {
      const { events } = await api("workHistory", {
        group: s.id,
        viewer: s.me.id,
        revision: s.revision,
        project,
        task,
        offset: rows.length,
      });
      if (!events.length) throw Error("记录已更新，请重新打开任务。");
      setOlder(older.concat(events));
    } catch (e) {
      fail(e instanceof Error ? e.message : "读取失败，请重试。");
    } finally {
      wait(false);
    }
  }
  return (
    <div className="wlHistory">
      {rows.map((e, i) => (
        <div key={i}>
          <strong>
            {e.stage
              ? effortStages[e.stage] + " " + e.days + " 人日"
              : e.action}
          </strong>
          <span>{e.day}</span>
          <small>
            {e.by} ·{" "}
            {new Date(e.at).toLocaleString("zh-CN", {
              timeZone: "Asia/Shanghai",
              hour12: false,
            })}{" "}
            北京时间
          </small>
        </div>
      ))}
      {error && <small role="alert">{error}</small>}
      {rows.length < count && (
        <button type="button" className="btn" disabled={loading} onClick={load}>
          {loading ? "加载中…" : "加载更早记录"}
        </button>
      )}
    </div>
  );
}
