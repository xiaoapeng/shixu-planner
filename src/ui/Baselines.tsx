import { useMemo, useState } from "react";
import { GitCompareArrows } from "lucide-react";
import { indexTree } from "../domain/tree";
import { reviewProject } from "../domain/retrospective";
import { Dialog, usePlan } from "./common";
import {
  CommitmentDates,
  HistoryPicker,
  relationLabels,
  useSnapshot,
} from "./ProjectReview";

export function Baselines() {
  const { s, p } = usePlan();
  return <ProjectBaselines key={JSON.stringify([s.id, p.id, s.me.id])} />;
}

function ProjectBaselines() {
  const { s, p, edit, open } = usePlan();
  const [choose, showPicker] = useState(false);
  const [original, compare] = useState(false);
  const [query, search] = useState("");
  const [limit, more] = useState(40);
  const first = p.review?.original,
    last = p.review?.baseline ?? first;
  const canChange = edit && s.dualDelivery && s.mobile !== "read";
  const originalPlan = useSnapshot(s.id, p.id, first);
  const revisedPlan = useSnapshot(
    s.id,
    p.id,
    last !== first ? last : undefined,
  );
  const approved = last === first ? originalPlan : revisedPlan;
  const selected = original && first ? originalPlan : approved;
  const report = useMemo(
    () => reviewProject(s.data, p.id, [], selected?.data),
    [p.id, s.data, selected?.data],
  );
  const historic = useMemo(
    () =>
      indexTree(p).rows.flatMap((node) => {
        const date = node.task?.baseline || node.feature?.baseline;
        const gate = node.task?.delivery?.releaseBaseline;
        return date || gate
          ? [{ id: node.id, name: node.name, date, gate }]
          : [];
      }),
    [p],
  );
  if (choose && canChange)
    return <HistoryPicker close={() => showPicker(false)} />;
  const approvedDate = approved?.data?.projects.find((q) => q.id === p.id)?.to;
  const originalDate = originalPlan?.data?.projects.find(
    (q) => q.id === p.id,
  )?.to;
  const rows = report.rows.filter((row) => !(row.item ?? row.old)?.overhead);
  const shown = rows.filter((row) =>
    row.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Dialog title="项目基线管理" close={() => open()} wide>
      <div className="reviewForm blManager">
        <div className="rvHead">
          <strong>{p.name}</strong>
          {canChange ? (
            <button className="primary" onClick={() => showPicker(true)}>
              <GitCompareArrows />
              {last ? "更新基线" : "选择立项基线"}
            </button>
          ) : (
            <small>只读 · 由项目编辑者管理</small>
          )}
        </div>
        {!last ? (
          <div className="rvNote">
            <b>还没有项目基线</b>
            <span>
              选择一份立项时的计划快照，自动取得开发准出和完整交付日期。未设置前不计算延期。
            </span>
          </div>
        ) : null}
        <div className="blMilestones">
          <div>
            <small>立项{first && " V" + first}</small>
            <b>
              {first
                ? (originalDate ?? (originalPlan?.error ? "不可用" : "读取中"))
                : "未设置"}
            </b>
          </div>
          <div>
            <small>批准{last && last !== first && " V" + last}</small>
            <b>
              {last
                ? last === first
                  ? "沿用立项"
                  : (approvedDate ?? (approved?.error ? "不可用" : "读取中"))
                : "未设置"}
            </b>
          </div>
          <div>
            <small>当前计划结束</small>
            <b>{p.to}</b>
          </div>
          <div>
            <small>实际交付</small>
            <b>{p.review?.actual ?? "待确认"}</b>
          </div>
        </div>
        {last && (
          <>
            <div className="rvHead">
              <strong>交期对比</strong>
              {first && first !== last && (
                <div className="segments">
                  <button
                    className={original ? "on" : ""}
                    aria-pressed={original}
                    onClick={() => compare(true)}
                  >
                    立项 V{first}
                  </button>
                  <button
                    className={!original ? "on" : ""}
                    aria-pressed={!original}
                    onClick={() => compare(false)}
                  >
                    批准 V{last}
                  </button>
                </div>
              )}
            </div>
            {!selected?.data ? (
              <p role="status">{selected?.error ?? "正在读取基线…"}</p>
            ) : (
              <>
                <small>
                  按 V{selected.revision}{" "}
                  的工作日历对比，已完成的节点优先看实际日期。切换对比只影响本窗口。
                </small>
                <div className="rvHead">
                  <span>
                    延期承诺 {report.late} 项 · 新增{" "}
                    {rows.filter((r) => r.relation === "added").length} 项 ·
                    移出 {rows.filter((r) => !r.item).length} 项
                  </span>
                  <input
                    type="search"
                    value={query}
                    aria-label="查找特性"
                    placeholder="查找特性"
                    onChange={(e) => search(e.target.value)}
                  />
                </div>
                <div className="blDetails">
                  {shown.slice(0, limit).map((row) => (
                    <div className="blRecord" key={row.id}>
                      <div>
                        <b>{row.name}</b>{" "}
                        {row.relation && row.relation !== "same" && (
                          <small>{relationLabels[row.relation]}</small>
                        )}
                      </div>
                      {row.item ? (
                        <CommitmentDates row={row} />
                      ) : (
                        <small>
                          已移出 · 原计划交付 {row.old?.end || "未排期"}
                        </small>
                      )}
                    </div>
                  ))}
                  {!shown.length && <small>没有符合条件的特性</small>}
                  {shown.length > limit && (
                    <button
                      className="plain blue"
                      onClick={() => more(limit + 40)}
                    >
                      查看更多特性
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
        {!!historic.length && (
          <details className="blArchive">
            <summary>旧版手填承诺 · {historic.length} 项</summary>
            <small>只读留档。时间轴、试排和复盘以项目快照为准。</small>
            {historic.map((h) => (
              <div key={h.id}>
                <b>{h.name}</b>
                <span>
                  {h.gate && "开发准出 " + h.gate + "　"}
                  {h.date && "完整交付 " + h.date}
                </span>
              </div>
            ))}
          </details>
        )}
      </div>
    </Dialog>
  );
}
