import { useMemo, useState } from "react";
import { containers, forecastDue, type Item } from "../domain/plan";
import { today } from "../runtime";
import { dependencyWarnings } from "../domain/dependencies";
import {
  previousStepDay,
  releasable,
  transitions,
  transitionTask,
  type Transition,
} from "../domain/execution";
import { usePlan } from "./common";
import "./WorkLedger.css";

type Props = {
  item: Item;
  disabled: boolean;
  onDirty: (value: boolean) => void;
};

export function DeliveryProgress({ item, disabled, onDirty }: Props) {
  const { s, workAction, clearSaveError } = usePlan();
  const { task, project } = item;
  const d = task.delivery!;
  const editor = s.me.manager || s.me.projects.includes(project.id);
  const [step, choose] = useState<Transition>();
  const [day, setDay] = useState(today);
  const [releasePreviewDay, release] = useState<string>();
  const [saving, wait] = useState(false);
  const now = today();
  const expired = !!releasePreviewDay && releasePreviewDay !== now;
  const options: Transition[] = task.actual
    ? editor
      ? ["reopen"]
      : []
    : !d.actual
      ? ["release"]
      : d.repairing
        ? ["regress"]
        : editor
          ? ["deliver", "repair", "withdraw"]
          : ["repair"];
  const previous = previousStepDay(s.work?.events, project.id, task.id);
  const changes = useMemo(() => {
    if (!step) return;
    const next = structuredClone(s.data);
    const p = next.projects.find((p) => p.id === project.id)!;
    const target = containers(p)
      .flatMap((f) => f.tasks)
      .find((t) => t.id === task.id)!;
    const error = transitionTask(target, step, day, now, previous);
    if (error) return { error, warnings: [] };
    return { warnings: dependencyWarnings(s.data, next) };
  }, [s.data, project.id, task.id, step, day, now, previous]);
  const available = step
    ? releasable(task, project, s.data.calendar, step, now)
    : undefined;
  const canRelease = !!(
    editor &&
    (step === "release" || step === "deliver") &&
    available?.days &&
    !available.error
  );
  function confirmRelease(value?: string) {
    release(value);
    clearSaveError();
  }
  function select(value?: Transition) {
    choose(value);
    setDay(today());
    confirmRelease();
    onDirty(!!value);
  }
  async function save() {
    if (!step || disabled || saving || expired || changes?.error) return;
    wait(true);
    try {
      const action = {
        op: "transition" as const,
        task: task.id,
        day,
        step,
        revision: s.revision,
      };
      await workAction(
        canRelease && releasePreviewDay
          ? { ...action, releaseUnused: true, releasePreviewDay }
          : action,
      );
    } finally {
      wait(false);
    }
  }
  return (
    <section className="deliveryProgress" data-draft={step ? "" : undefined}>
      <div className="wlAmounts">
        <div>
          <small>开发准出 · {d.actual ? "实际" : "预计"}</small>
          <strong>{d.actual || item.release || "未排期"}</strong>
        </div>
        <div>
          <small>完整交付 · {task.actual ? "实际" : "预计"}</small>
          <strong>{forecastDue(task, item.end) || "未排期"}</strong>
        </div>
      </div>
      {!item.end ? (
        <small>请先排期，再确认准出。</small>
      ) : !step ? (
        <div className="wlButtons">
          {options.map((value, i) => (
            <button
              key={value}
              type="button"
              className={i === 0 && value !== "reopen" ? "primary" : "btn"}
              disabled={disabled}
              onClick={() => select(value)}
            >
              {transitions[value]}
            </button>
          ))}
        </div>
      ) : (
        <>
          <label>
            {transitions[step]}日期
            <input
              type="date"
              value={day}
              min={step === "reopen" ? task.actual : (d.actual ?? "2000-01-01")}
              max={now}
              onChange={(e) => setDay(e.target.value)}
              disabled={disabled || saving}
            />
          </label>
          <small>
            {
              {
                release:
                  "状态将转为「验收中」。系统将按实际准出日期核对相关依赖。",
                repair: "状态将转为「修复中」。修复完成后请提交回归。",
                regress: "状态将恢复为「验收中」。回归未通过时可再次修复。",
                withdraw:
                  "任务将返回开发阶段并清除当前准出日期，保留历史记录。",
                deliver:
                  "确认验收通过，登记完整交付日期。后续如有问题，可重新打开。",
                reopen:
                  "将清除当前交付日期，状态恢复为「修复中」。已确认的投入和交付历史将保留。",
              }[step]
            }{" "}
            当前反馈将清除，其他任务不会自动改期。
          </small>
          {((step === "withdraw" && d.freeDevelopment) ||
            (step === "reopen" && d.freeRepair)) && (
            <small className="executionNotice">
              此操作将恢复原预留，请核对人力冲突。
            </small>
          )}
          {expired && !saving && (
            <div className="executionNotice" role="alert">
              北京时间已跨日，原释放选择已失效。
              {canRelease
                ? "请重新勾选释放人力，或选择保留。"
                : "已无可释放的未来预留，请确认保留计划人力。"}
              <button
                className="plain blue"
                type="button"
                disabled={disabled}
                onClick={() => confirmRelease()}
              >
                保留计划人力
              </button>
            </div>
          )}
          {editor &&
          available?.days &&
          (step === "release" || step === "deliver") ? (
            canRelease ? (
              <label className="wlRelease">
                <input
                  type="checkbox"
                  checked={releasePreviewDay === now}
                  disabled={disabled || saving}
                  onChange={(e) =>
                    confirmRelease(e.target.checked ? now : undefined)
                  }
                />
                从明日起释放{step === "release" ? "开发" : "修复"}预留{" "}
                {available.days} 人日
              </label>
            ) : (
              <small>{available.error}，保留计划人力。</small>
            )
          ) : null}
          <small>
            {expired
              ? ""
              : releasePreviewDay && canRelease
                ? "保留计划总量，仅释放所选预留。"
                : "保留计划人力。"}
            实际投入按台账统计，请单独确认。
          </small>
          {day && day < item.start && (
            <small className="executionNotice">
              日期早于计划开始日，请核对。
            </small>
          )}
          {changes?.error && <small role="alert">{changes.error}</small>}
          {!!changes?.warnings.length && (
            <div className="executionNotice" role="alert">
              将影响 {changes.warnings.length} 项依赖
              <ul>
                {changes.warnings.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="wlButtons">
            <button
              className="btn"
              type="button"
              disabled={saving}
              onClick={() => select()}
            >
              返回
            </button>
            <button
              className="primary"
              type="button"
              disabled={saving || disabled || expired || !!changes?.error}
              onClick={() => void save()}
            >
              {changes?.warnings.length ? "保留风险并" : "确认"}
              {transitions[step]}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
