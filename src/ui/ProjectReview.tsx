import { projectBaseline } from "../domain/baselines";
import { labelSearchKey } from "../domain/names";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Flag,
  GitCompareArrows,
  Search,
} from "lucide-react";
import { varianceLabel } from "../domain/timeline";
import { validDate, fmt, type Data } from "../domain/plan";
import {
  reviewProject,
  trend,
  type Period,
  type Retrospective,
} from "../domain/retrospective";
import { api, Dialog, Select, monthValue, usePlan } from "./common";
import type { Revision, VersionData } from "./api";
import { WorkLedger } from "./WorkLedger";
import { useWorkLabels } from "./useWorkLabels";
import { reviewChanges } from "../domain/reviewChanges";
import { FeatureComparison, ManpowerComparison } from "./ReviewChanges";
import "./ProjectReview.css";

const amount = (n: number | null | undefined) =>
  n == null ? "—" : n + " 人日";
const both = (n: number) => monthValue(n) + " 人月 · " + amount(n);
const signed = (n: number) => (n > 0 ? "+" : "") + n;
const comparison = (n: number) =>
  n === 0 ? "持平" : (n < 0 ? "少用 " : "多用 ") + Math.abs(n) + " 人日";

// Review and baseline management share requests only inside one authenticated
// state. A sync, sign-out or permission change gets a fresh scope.
const snapshots = new WeakMap<Data, Map<string, Promise<VersionData>>>();
export function useSnapshot(revision?: number) {
  const { s, p } = usePlan();
  const group = s.id,
    id = p.id,
    scope = s.data;
  const [value, set] = useState<{
    scope: Data;
    id: string;
    revision: number;
    data?: Data;
    projectOwners?: VersionData["projectOwners"];
    error?: string;
  }>();
  useEffect(() => {
    if (!revision) return;
    let active = true;
    const cache =
      snapshots.get(scope) ?? new Map<string, Promise<VersionData>>();
    snapshots.set(scope, cache);
    const key = JSON.stringify([group, id, revision]);
    const result =
      cache.get(key) ?? api("version", { group, revision, project: id });
    cache.set(key, result);
    if (cache.size > 4) cache.delete(cache.keys().next().value!);
    result
      .then(({ data, projectOwners }) => {
        if (active) set({ scope, id, revision, data, projectOwners });
      })
      .catch((e) => {
        if (cache.get(key) === result) cache.delete(key);
        if (active) set({ scope, id, revision, error: e.message });
      });
    return () => {
      active = false;
    };
  }, [scope, revision, group, id]);
  return revision &&
    value?.scope === scope &&
    value.id === id &&
    value.revision === revision
    ? value
    : undefined;
}
export function HistoryPicker({ close }: { close: () => void }) {
  const { p, s, change, saving } = usePlan();
  const [versions, set] = useState<Revision[]>([]);
  const [more, setMore] = useState(false);
  const [ref, select] = useState(0);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [revision] = useState(s.revision);
  const pinned = p.review?.original;
  const active = pinned && (p.review?.baseline ?? pinned);
  const stale = s.revision !== revision;
  useEffect(() => {
    let live = true;
    api("versions", { group: s.id, limit: 50 })
      .then((x) => {
        if (!live) return;
        set(x.versions);
        setMore(!!x.hasMore);
        select(x.versions[0]?.revision ?? 0);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [s.id]);
  const snapshot = useSnapshot(ref);
  const preview = useMemo(
    () =>
      snapshot?.data ? reviewProject(s.data, p.id, [], snapshot.data) : null,
    [p.id, s.data, snapshot],
  );
  const result = preview?.base;
  const additions = preview?.rows.filter(
    (row) => row.delivery && row.relation === "added",
  ).length;
  async function earlier() {
    wait(true);
    try {
      const page = await api("versions", {
        group: s.id,
        limit: 50,
        beforeRevision: versions.at(-1)?.revision,
      });
      set([...versions, ...page.versions]);
      setMore(!!page.hasMore);
      fail("");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog
      title={pinned ? "更新批准基线" : "选择立项基线"}
      close={close}
      pending={saving}
    >
      <div className="reviewForm">
        <p>
          {pinned
            ? "立项基线 V" + pinned + " 将永久保留。本次只更新批准版本。"
            : "选择一份已保存的正式计划作为立项承诺。确认后锁定立项版本，后续变更可另选批准版本。"}
        </p>
        <label>
          计划快照
          <Select
            value={ref}
            disabled={saving}
            onChange={(e) => select(+e.target.value)}
          >
            {versions.map((v) => (
              <option
                key={v.revision}
                value={v.revision}
                disabled={!!pinned && v.revision < pinned}
              >
                V{v.revision} ·{" "}
                {new Date(v.at).toLocaleDateString("zh-CN", {
                  timeZone: "Asia/Shanghai",
                })}{" "}
                · {v.reason}
              </option>
            ))}
          </Select>
        </label>
        {more && (
          <button
            className="plain blue"
            disabled={busy || saving}
            onClick={earlier}
          >
            加载更早版本
          </button>
        )}
        {result ? (
          <div className="rvNote">
            <b>
              {result.project.name} · V{ref}
            </b>
            <span>承诺交付 {result.project.to}</span>
            <span>研发预算 {both(result.days)}</span>
            <span>
              可对比的交付承诺 {preview.compared} 项 · 延期 {preview.late} 项 ·
              基线后新增 {additions} 项
            </span>
            {active === ref && <small>当前基线已采用此版本。</small>}
            {!!result.unknown && (
              <span>另有 {result.unknown} 项待估算，暂不计算投入偏差。</span>
            )}
          </div>
        ) : (
          <p role="status">{snapshot?.error || error || "读取快照中…"}</p>
        )}
        <small>
          时间轴、自动排期和项目复盘将采用所选快照的交期与日历，分别对比开发准出和完整交付日期。当前排期、实际完成日期和投入台账保持不变。
        </small>
        {error && result && <p role="alert">{error}</p>}
        {stale && <p role="alert">项目已更新，请关闭后重新核对。</p>}
        <div className="rvTools">
          <button className="btn" disabled={saving} onClick={close}>
            取消
          </button>
          <button
            className="primary"
            disabled={!result || busy || saving || stale || ref === active}
            onClick={() =>
              change(
                (pinned ? "更新批准基线 V" : "设立项目基线 V") + ref,
                (d) => {
                  const project = d.projects.find((x) => x.id === p.id)!;
                  project.review = {
                    ...project.review,
                    original: pinned ?? ref,
                    baseline: ref,
                  };
                },
              )
            }
          >
            {pinned ? "确认更新基线" : "设为立项基线"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
export function ReviewDialog() {
  const { s, p, m, open, modal, edit, change, workAction, saving, day } =
    usePlan();
  const [revision] = useState(s.revision);
  const [registered] = useState(p.review?.actual);
  const [chosen, setDate] = useState<string>();
  const initial = registered ?? day;
  const date = chosen ?? initial;
  const close = () => open();
  const item = m.items.get(modal.id ?? "");
  const label = useWorkLabels().get(modal.id ?? "");
  if (modal.kind === "costEntry") {
    return (
      <Dialog title={label?.name ?? "实际投入"} close={close}>
        <div className="reviewForm">
          {item &&
          item.project.id === modal.sub &&
          (s.me.manager ||
            s.me.projects.includes(item.project.id) ||
            (!!item.task.owner && s.work?.person === item.task.owner)) ? (
            <>
              <small>{label?.parent}</small>
              <WorkLedger item={item} />
            </>
          ) : (
            <p>工作内容或权限已变更，请重新查看。</p>
          )}
        </div>
      </Dialog>
    );
  }
  if (!edit || !s.dualDelivery || p.id !== modal.id)
    return (
      <Dialog title="项目复盘" close={close}>
        <p className="body">项目或权限已变更，请重新进入。</p>
      </Dialog>
    );
  if (modal.sub === "baseline") return <HistoryPicker close={close} />;
  const report = reviewProject(s.data, p.id, s.work?.ledger ?? []);
  const stale = revision !== s.revision;
  if (modal.sub === "verify")
    return (
      <Dialog title="核对实际投入" close={close} pending={saving}>
        <div className="reviewForm">
          <p>请按阶段和成员核对每日投入，确认没有遗漏。</p>
          <div className="rvNote">
            {report.stages.map((stage) => (
              <span key={stage.key}>
                {stage.label} · {amount(stage.actual)}
              </span>
            ))}
            <b>共 {both(report.actual ?? 0)}</b>
            {report.outside > 0 && (
              <span>其中，已移出项的投入为 {amount(report.outside)}</span>
            )}
          </div>
          <small>
            确认后可对比实际投入与基线预算。台账或交付状态变更后，请重新核对。
          </small>
          {stale && <p role="alert">项目已更新，请关闭后重新核对。</p>}
          <div className="rvTools">
            <button className="btn" disabled={saving} onClick={close}>
              返回检查
            </button>
            <button
              className="primary"
              disabled={saving || stale || !report.canVerify}
              onClick={() =>
                workAction({ op: "verifyEffort", project: p.id, revision })
              }
            >
              确认登记完整
            </button>
          </div>
        </div>
      </Dialog>
    );
  function save(actual?: string) {
    // Keep the date being submitted stable even if the request spans midnight.
    setDate(date);
    return change(
      actual ? "登记项目实际交付 " + actual : "撤回项目实际交付",
      (data) => {
        const project = data.projects.find((x) => x.id === p.id)!;
        project.review = { ...project.review, actual };
        if (!actual && !project.review.baseline && !project.review.original)
          delete project.review;
      },
    );
  }
  return (
    <Dialog
      title={p.review?.actual ? "核对项目交付" : "确认项目交付"}
      close={close}
      pending={saving}
    >
      <div
        className="reviewForm"
        data-draft={date !== initial ? "" : undefined}
      >
        <label>
          项目实际交付日
          <input
            type="date"
            disabled={saving}
            min="2000-01-01"
            max={day}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <div className="rvNote">
          <b>
            已交付 {report.delivered.done} / {report.delivered.count} 项
          </b>
          <span>
            已登记 {report.actual === null ? "—" : both(report.actual)}
          </span>
          {!!report.missing && (
            <span>{report.missing} 笔阶段投入尚未登记，暂不计算投入偏差。</span>
          )}
          {report.delivered.done < report.delivered.count && (
            <span>
              仍有 {report.delivered.count - report.delivered.done}{" "}
              项未完成，请确认是否影响本次交付。
            </span>
          )}
          {report.forecast && date < report.forecast && (
            <span>
              所选日期早于最后一项的预计交期 {report.forecast}，请核对。
            </span>
          )}
        </div>
        <small>
          该日期用于项目交期复盘。确认后，各特性的状态、资源占用和实际投入保持不变。
        </small>
        {stale && <p role="alert">项目已更新，请重新核对。</p>}
        <div className="rvTools">
          {p.review?.actual && (
            <button
              className="plain red"
              disabled={stale || saving}
              onClick={() => save()}
            >
              撤回项目交付
            </button>
          )}
          <button className="btn" disabled={saving} onClick={close}>
            取消
          </button>
          <button
            className="primary"
            disabled={
              saving ||
              stale ||
              date === p.review?.actual ||
              !validDate(date) ||
              date > day
            }
            onClick={() => save(date)}
          >
            确认交付日期
          </button>
        </div>
      </div>
    </Dialog>
  );
}

const periods = { day: "日", week: "周", month: "月" };
function Trend({
  report,
  visible,
}: {
  report: Retrospective;
  visible: boolean;
}) {
  const [period, select] = useState<Period>("month");
  const [cumulative, sum] = useState(false);
  const [selected, focus] = useState("");
  const [page, flip] = useState(0);
  const points = useMemo(
    () => trend(report, period, cumulative),
    [report, period, cumulative],
  );
  const pages = Math.ceil(points.length / 36);
  const index = Math.min(page, Math.max(0, pages - 1));
  const displayed = points.slice(index * 36, index * 36 + 36);
  const high =
    points.reduce((v, r) => Math.max(v, r.base, r.current, r.actual ?? 0), 0) ||
    1;
  const row = displayed.find((d) => d.date === selected) ?? displayed[0];
  return (
    <section className="panel rvPanel">
      <div className="rvHead">
        <h2>研发投入趋势</h2>
        <div className="rvTools">
          <div className="segments">
            {(Object.keys(periods) as Period[]).map((k) => (
              <button
                key={k}
                aria-pressed={period === k}
                className={period === k ? "on" : ""}
                onClick={() => {
                  select(k);
                  flip(0);
                  focus("");
                }}
              >
                按{periods[k]}
              </button>
            ))}
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={cumulative}
              onChange={(e) => sum(e.target.checked)}
            />
            累计
          </label>
        </div>
      </div>
      {row ? (
        <>
          <div className="rvLegend" data-actual={visible} aria-live="polite">
            <strong>
              {row.date}
              {period === "week" ? " 起" : ""}
            </strong>
            {report.base && <span>基线 {amount(row.base)}</span>}
            <span>计划 {amount(row.current)}</span>
            {visible && (
              <span>
                已登记 {row.actual === null ? "—" : amount(row.actual)}
              </span>
            )}
          </div>
          <div className="rvPlot" data-actual={visible} key={period + index}>
            {displayed.map((r) => (
              <button
                key={r.date}
                aria-pressed={r === row}
                onFocus={() => focus(r.date)}
                onClick={() => focus(r.date)}
                aria-label={
                  r.date +
                  " 计划 " +
                  amount(r.current) +
                  (visible ? " 已登记 " + amount(r.actual) : "")
                }
              >
                <span>
                  {report.base && (
                    <i style={{ height: (r.base / high) * 100 + "%" }} />
                  )}
                  <i style={{ height: (r.current / high) * 100 + "%" }} />
                  {visible && (
                    <i
                      style={{ height: ((r.actual ?? 0) / high) * 100 + "%" }}
                    />
                  )}
                </span>
                {period === "month" ? r.date : r.date.slice(5)}
              </button>
            ))}
          </div>
          {pages > 1 && (
            <div className="rvTools">
              <button
                aria-label="上页"
                disabled={!index}
                onClick={() => flip(index - 1)}
              >
                <ChevronLeft />
              </button>
              {index + 1} / {pages}
              <button
                aria-label="下页"
                disabled={index >= pages - 1}
                onClick={() => flip(index + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
          <small>
            仅显示有排期或实际投入记录的时段，每周从周一开始。未排期工作量{" "}
            {amount(report.current.unscheduled)} 另计。
            {visible && "「已登记」仅统计已确认的投入。"}
          </small>
        </>
      ) : (
        <small>排期或登记实际投入后可查看趋势。</small>
      )}
    </section>
  );
}

export const relationLabels = {
  added: "基线后新增",
  inherited: "继承原项",
  split: "原项拆分",
  merged: "合并原项",
};

export function CommitmentDates({
  row,
}: {
  row: Retrospective["rows"][number];
}) {
  return (
    <>
      {(
        [
          ["开发准出", row.release],
          ["完整交付", row.delivery],
        ] as const
      ).map(([label, date]) => {
        if (!date) return null;
        const variance = varianceLabel(date, "个工作日");
        return (
          <div className="rvCommitment" key={label}>
            <b>{label}</b>
            <span>基线 {date.baseline || "—"}</span>
            <span>计划 {date.expected || "待排期"}</span>
            {date.actual && <span>实际 {date.actual}</span>}
            {!date.actual &&
              date.forecast &&
              date.forecast !== date.expected && (
                <span>预计 {date.forecast}</span>
              )}
            {variance && (
              <strong
                className={
                  date.delta! > 0 ? "rvLate" : date.delta! < 0 ? "rvEarly" : ""
                }
              >
                {!date.actual && "预计"}
                {variance}
              </strong>
            )}
          </div>
        );
      })}
    </>
  );
}

function Breakdown({ r, visible }: { r: Retrospective; visible: boolean }) {
  const labels = useWorkLabels();
  const { s, p, m, open, edit } = usePlan();
  const [text, set] = useState("");
  const [missing, filter] = useState(false);
  const [limit, more] = useState(40);
  const query = labelSearchKey(text);
  const rows = r.rows.filter(
    (row) =>
      (!missing || !visible || row.pending.length) &&
      (!query ||
        labelSearchKey(labels.get(row.id)?.path ?? row.name).includes(query)),
  );
  return (
    <section className="panel rvPanel">
      <div className="rvHead">
        <h2>投入明细 · {rows.length} 项</h2>
        <div className="rvTools">
          {visible && (
            <label className="check">
              <input
                type="checkbox"
                checked={missing}
                onChange={(e) => filter(e.target.checked)}
              />
              仅看待补录
            </label>
          )}
          <label className="rvSearch">
            <Search />
            <input
              type="search"
              aria-label="搜索特性或公共投入"
              placeholder="搜索特性或公共投入"
              value={text}
              onChange={(e) => set(e.target.value)}
            />
          </label>
        </div>
      </div>
      {r.base && (
        <p className="rvScope">
          相对基线新增 {amount(r.added)} · 移出 {amount(r.removed)} ·
          保留项的估算变化{" "}
          {signed(fmt(r.current.days - r.base.days - r.added + r.removed))} 人日
        </p>
      )}
      {visible && r.outside > 0 && (
        <p>已移出项仍有 {amount(r.outside)} 历史投入，已计入实际总量。</p>
      )}
      {rows.slice(0, limit).map((row) => {
        const i = row.item;
        const label = i && labels.get(row.id);
        const owner = i?.task.owner;
        const detail =
          i &&
          !i.task.mode &&
          s.work &&
          (edit || (owner && s.work.person === owner));
        return (
          <details className="rvRow" key={row.id}>
            <summary>
              <span>
                <b>{label?.name ?? row.name}</b>
                {label?.repeated && <small>{label.parent}</small>}
                <small>
                  {!i
                    ? "已移出"
                    : (i.overhead
                        ? "公共投入"
                        : i.task.delivery
                          ? "双阶段"
                          : "单阶段") +
                      " · " +
                      (m.memberNames.get(owner ?? "") ?? "待分配")}
                  {row.relation &&
                    row.relation !== "same" &&
                    " · " + relationLabels[row.relation]}
                </small>
              </span>
              <span>
                {r.base && (
                  <small>
                    {row.relation === "split"
                      ? row.baselineDays == null
                        ? "共用拆分前预算"
                        : "拆分前合计 " + amount(row.baselineDays)
                      : "基线 " + amount(row.baselineDays)}
                  </small>
                )}
                计划 {amount(i?.task.days)}
              </span>
              {visible && (
                <span>
                  {row.actual === null
                    ? "未登记"
                    : "实际 " + amount(row.actual)}
                  {row.pending.length > 0 && (
                    <small>待补录 {row.pending.join("、")}</small>
                  )}
                </span>
              )}
            </summary>
            <div className="rvNote">
              <CommitmentDates row={row} />
              {!i && row.old && !row.old.overhead && (
                <span>原计划交付 {row.old.end || "未排期"}</span>
              )}
              {visible &&
                row.logs.map((l, k) => (
                  <span key={k}>
                    {l.day} ·{" "}
                    {m.memberNames.get(l.person) ??
                      (l.person ? "原成员" : "未分配")}{" "}
                    ·{" "}
                    {l.stage === "repair"
                      ? "修复"
                      : l.stage === "development"
                        ? "开发"
                        : "公共投入"}{" "}
                    {amount(l.days)}
                  </span>
                ))}
              <div className="rvTools">
                {i && (
                  <button
                    className="plain blue"
                    onClick={() =>
                      open(
                        i.overhead ? "overhead" : "task",
                        row.id,
                        i.overhead ? p.id : i.feature.id,
                      )
                    }
                  >
                    查看计划 <ArrowUpRight />
                  </button>
                )}
                {detail && (
                  <button
                    className="btn"
                    onClick={() => open("costEntry", row.id, p.id)}
                  >
                    登记实际投入
                  </button>
                )}
                {detail && i.task.delivery && (
                  <button
                    className="btn"
                    onClick={() => open("execution", row.id, p.id)}
                  >
                    交付进展
                  </button>
                )}
              </div>
            </div>
          </details>
        );
      })}
      {!rows.length && <small>没有符合条件的记录</small>}
      {limit < rows.length && (
        <button className="plain blue" onClick={() => more(limit + 40)}>
          查看更多
        </button>
      )}
    </section>
  );
}
export function ProjectReview() {
  const { s, p, edit, open } = usePlan();
  const [original, compare] = useState(false);
  const [weight, byDays] = useState(false);
  const first = p.review?.original,
    last = p.review?.baseline ?? first;
  const ref = (original ? first : last) ?? first ?? last;
  const snapshot = useSnapshot(ref);
  const selected = projectBaseline(s, p, !!first && ref === first);
  const visible = !!s.work && edit;
  const r = useMemo(
    () =>
      reviewProject(
        s.data,
        p.id,
        visible ? (s.work?.ledger ?? []) : [],
        snapshot?.data,
        visible ? s.work?.progress : [],
        selected,
      ),
    [
      s.data,
      p.id,
      visible,
      s.work?.ledger,
      s.work?.progress,
      snapshot?.data,
      selected,
    ],
  );
  const { base, current, deliveredOn, actual, eta } = r;
  const changes = useMemo(
    () =>
      reviewChanges(
        r,
        snapshot?.projectOwners ?? snapshot?.data?.people ?? [],
        s.data.people,
      ),
    [r, snapshot, s.data.people],
  );
  const lastEvent = s.work?.events?.findLast((e) => e.project === p.id);
  const verified = lastEvent?.action === "核对项目投入" && r.canVerify;
  const variance = verified ? r.variance : null;
  const dual = r.release.count > 0;
  const canChange = edit && s.dualDelivery && s.mobile !== "read";
  return (
    <div className="retrospective">
      <section className="panel rvPanel">
        <div className="rvHead">
          <h2>项目复盘</h2>
          <div className="rvTools">
            {first && last && first !== last && (
              <div className="segments">
                <button
                  aria-pressed={original}
                  className={original ? "on" : ""}
                  onClick={() => compare(true)}
                >
                  立项 V{first}
                </button>
                <button
                  aria-pressed={!original}
                  className={!original ? "on" : ""}
                  onClick={() => compare(false)}
                >
                  批准 V{last}
                </button>
              </div>
            )}
            {!canChange && (
              <button className="btn" onClick={() => open("baselines")}>
                <GitCompareArrows />
                查看项目基线
              </button>
            )}
            {canChange && (
              <>
                <button
                  className="btn"
                  onClick={() => open("projectReview", p.id, "baseline")}
                >
                  <GitCompareArrows />
                  {ref ? "更新基线" : "选择立项基线"}
                </button>
                <button
                  className="primary"
                  onClick={() => open("projectReview", p.id, "actual")}
                >
                  <Flag />
                  {deliveredOn ? "核对交付" : "登记项目交付"}
                </button>
              </>
            )}
          </div>
        </div>
        {!ref ? (
          <p className="rvScope">
            尚未设置基线。
            {canChange
              ? "选择立项时的评审快照，"
              : "请项目编辑者选择立项快照，"}
            即可对比项目总人月、特性人力和交期变化。
          </p>
        ) : !base ? (
          <p role="status">{snapshot?.error ?? "正在读取基线…"}</p>
        ) : (
          <small>
            对比 V{ref} · 承诺交付 {base.project.to}
          </small>
        )}
        {changes && base && (
          <>
            <ManpowerComparison
              changes={changes}
              version={(first === ref ? "立项基线 V" : "批准基线 V") + ref}
              unknown={[base.unknown, current.unknown]}
            />
            <FeatureComparison changes={changes} />
          </>
        )}
        {changes && <h2>交付与实际投入</h2>}
        <div className={"rvCards" + (changes ? " compared" : "")}>
          {!changes && (
            <div>
              <span>当前研发计划</span>
              <b>{monthValue(current.days)} 人月</b>
              <small>
                {amount(current.days)}
                {current.unknown
                  ? " · 另有 " + current.unknown + " 项待估算"
                  : ""}
              </small>
              <small>
                特性 {fmt(current.days - current.totals.overhead)} ＋ 公共投入{" "}
                {current.totals.overhead} 人日
              </small>
            </div>
          )}
          <div>
            <span>实际研发投入</span>
            <b>{visible ? amount(actual) : "权限受限"}</b>
            <small>
              {visible
                ? actual === null
                  ? "尚无确认记录"
                  : monthValue(actual) + " 人月"
                : "项目编辑者可查看汇总"}
            </small>
          </div>
          <div>
            <span>投入偏差</span>
            <b className={variance !== null && variance > 0 ? "rvLate" : ""}>
              {variance === null ? "待核对" : comparison(variance)}
            </b>
            <small>
              {!visible
                ? "无权查看实际投入"
                : !base
                  ? "请选择基线"
                  : r.missing
                    ? r.missing + " 项阶段投入待补录"
                    : !deliveredOn
                      ? "待确认项目交付"
                      : variance === null
                        ? r.canVerify && !verified
                          ? "请核对实际投入"
                          : "请核对估算与交付进度"
                        : base.days
                          ? "已登记投入较基线 " +
                            signed(fmt((variance * 100) / base.days)) +
                            "%"
                          : "基线为 0 人日"}
            </small>
          </div>
          <div>
            <span>{deliveredOn ? "实际交付" : "最后一项预计交期"}</span>
            <b>{deliveredOn ?? r.forecast ?? "暂无法预计"}</b>
            <small className={(eta.delta ?? 0) > 0 ? "rvLate" : ""}>
              {eta.delta !== null
                ? (deliveredOn ? "" : "预计") + varianceLabel(eta, "个工作日")
                : "当前项目结束日 " + p.to}
            </small>
          </div>
        </div>
        {visible &&
          r.canVerify &&
          (verified ? (
            <small>
              项目投入已由 {lastEvent?.by} 于 {lastEvent?.day} 核对
            </small>
          ) : (
            <div className="rvHead rvScope">
              <span>各阶段均有记录。确认投入登记完整后，可查看投入偏差。</span>
              {canChange && (
                <button
                  className="btn"
                  onClick={() => open("projectReview", p.id, "verify")}
                >
                  核对实际投入
                </button>
              )}
            </div>
          ))}
        {visible && !deliveredOn && (
          <details className="rvEstimate">
            <summary>
              预计完工投入　{r.estimate === null ? "待核对" : both(r.estimate)}
            </summary>
            <p>
              {r.estimate === null
                ? "仍有工作量待估算，或已结束的阶段缺少投入记录。补充完整后可查看预测。"
                : "已登记 " +
                  amount(actual ?? 0) +
                  " ＋ 预计剩余 " +
                  amount(r.remaining) +
                  "。"}
              剩余工作量优先采用成员反馈。未反馈时，以各阶段预算减去该阶段已登记的投入估算。预测不调整排期。
            </p>
          </details>
        )}
        <div className="rvHead">
          <strong>交付进度</strong>
          <div className="segments">
            <button
              className={!weight ? "on" : ""}
              aria-pressed={!weight}
              onClick={() => byDays(false)}
            >
              按项数
            </button>
            <button
              className={weight ? "on" : ""}
              aria-pressed={weight}
              onClick={() => byDays(true)}
            >
              按计划人日
            </button>
          </div>
        </div>
        {(
          [
            ["开发准出", r.release],
            ["完整交付", r.delivered],
          ] as const
        ).map(([label, stat]) => {
          const total = weight ? stat.days : stat.count;
          const done = weight ? stat.doneDays : stat.done;
          if (!stat.count) return null;
          return (
            <div className="rvProgress" key={label}>
              <span>{label}</span>
              <progress max={total || 1} value={done} />
              <b>
                {done} / {total} {weight ? "人日" : "项"}
              </b>
            </div>
          );
        })}
        <small>
          {dual ? "准出只统计双阶段执行项的开发部分。" : ""}
          完整交付按所有执行项统计，公共投入单列。项目交付日期独立确认。
        </small>
      </section>
      <section className="panel rvPanel">
        <div className="rvHead">
          <h2>投入构成</h2>
          <small>1 人月 = 21.75 人日</small>
        </div>
        <div className="rvCosts">
          <span>研发阶段</span>
          <span>基线</span>
          <span>当前计划</span>
          <span>已登记</span>
        </div>
        {r.stages.map((stage) => (
          <div key={stage.key} className="rvCosts">
            <b>{stage.label}</b>
            <span>{amount(stage.base)}</span>
            <span>{amount(stage.planned)}</span>
            <span>{visible ? amount(stage.actual) : "—"}</span>
          </div>
        ))}
        <small>
          单阶段工作计入开发，测试等待不计研发人力。
          {visible
            ? "「已登记」为当前台账合计，未登记显示为「—」。请核对投入记录是否完整。"
            : "当前权限仅展示计划。"}
        </small>
      </section>
      <Trend report={r} visible={visible} />
      <Breakdown r={r} visible={visible} />
    </div>
  );
}
