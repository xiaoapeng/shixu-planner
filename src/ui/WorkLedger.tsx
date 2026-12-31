import { DecimalInput, validDecimal } from "./DecimalInput";
import { composing } from "./shortcuts";
import { useId, useState } from "react";
import { usePlan, Select } from "./common";
import { fmt, validDate, type Item } from "../domain/plan";
import {
  effortStages,
  workHistoryPageSize,
  type EffortStage,
  type LedgerEntry,
} from "../domain/execution";
import "./WorkLedger.css";

type Props = {
  item: Item;
  disabled?: boolean;
  onDirty?: (dirty: boolean) => void;
  onSaved?: (revision: number) => void;
};

export function WorkLedger(props: Props) {
  const {
    item: { project, task },
  } = props;
  const { s } = usePlan();
  // Never carry a draft across people, tasks, projects or signed-in users.
  return (
    <LedgerBody
      {...props}
      key={JSON.stringify([
        s.id,
        s.me.id,
        s.work?.person,
        project.id,
        task.id,
        task.owner,
        !!task.delivery,
      ])}
    />
  );
}

function LedgerBody({ item, disabled, onDirty, onSaved }: Props) {
  const {
    s,
    m,
    workAction,
    saveError,
    clearSaveError,
    modal,
    day: currentDay,
  } = usePlan();
  const { task, project, overhead } = item;
  const [selectedStage, select] = useState<EffortStage>();
  const [selectedDay, setDay] = useState<string>();
  const [receipt, setReceipt] = useState<string>();
  const detailId = useId();
  const [entry, edit] = useState<{
    value: string;
    revision: number;
    day: string;
    stage: EffortStage;
  }>();
  // Defaults follow Beijing midnight and remote release changes. A draft
  // belongs to the date and stage shown when its first change was entered.
  const stage =
    entry?.stage ??
    selectedStage ??
    (overhead ? "overhead" : task.delivery?.actual ? "repair" : "development");
  const fromDay = modal.at && validDate(modal.at) ? modal.at : undefined;
  // A future selection must never silently become an entry for today.
  const day =
    entry?.day ??
    selectedDay ??
    (fromDay && fromDay > currentDay
      ? ""
      : (fromDay ?? task.actual ?? currentDay));
  const [saving, wait] = useState(false);
  const [failed, fail] = useState(false);
  const own = !!task.owner && task.owner === s.work?.person;
  const manager = s.me.manager || s.me.projects.includes(project.id);
  if (!s.work || !s.dualDelivery || task.mode || (!manager && !own))
    return null;
  const rows =
    s.work.ledger?.filter(
      (r) => r.project === project.id && r.task === task.id,
    ) ?? [];
  const total = fmt(rows.reduce((sum, r) => sum + r.days, 0));
  const previous = rows.find(
    (r) => r.stage === stage && r.day === day && r.person === task.owner,
  );
  const other = rows
    .filter(
      (r) => r.person === task.owner && r.day === day && r.stage !== stage,
    )
    .reduce((sum, r) => sum + r.days, 0);
  const value = entry?.value ?? previous?.days.toString() ?? "";
  const quantity = Number(value);
  const validDay = validDate(day) && day <= currentDay;
  const valid = validDay && validDecimal(value, 0, 3000);
  const action = previous ? "更新实际投入" : "确认实际投入";
  const detail = valid ? day + " · " + quantity + " 人日" : undefined;
  const stale = !!entry && entry.revision !== s.revision;
  const planned = (stage === "repair" ? item.repairSlots : item.slots).find(
    (r) =>
      r.day === day &&
      (stage !== "development" ||
        !item.repairSlots.some((slot) => slot.day === day)),
  )?.load;
  const name = m.memberNames.get(task.owner) ?? "未分配";
  function update(text: string, revision = entry?.revision ?? s.revision) {
    setReceipt(undefined);
    const changed = text !== (previous?.days.toString() ?? "");
    edit(changed ? { value: text, revision, day, stage } : undefined);
    onDirty?.(changed);
    fail(false);
  }
  function clear() {
    if (failed) clearSaveError();
    edit(undefined);
    onDirty?.(false);
    fail(false);
  }
  async function save() {
    if (!entry || !valid || saving || disabled || stale) return;
    wait(true);
    try {
      if (
        await workAction({
          op: "logEffort",
          task: task.id,
          stage,
          day,
          days: quantity,
          revision: entry.revision,
        })
      ) {
        // Midnight can change the default while an entry is being edited.
        // Keep the confirmed record and its receipt together.
        setDay(entry.day);
        select(entry.stage);
        clear();
        setReceipt(detail);
        onSaved?.(entry.revision + 1);
      } else fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <details
      className="workLedger"
      open={modal.kind === "costEntry" ? true : undefined}
      data-draft={entry ? "" : undefined}
    >
      <summary>
        实际投入 <span>{rows.length ? total + " 人日" : "未登记"}</span>
      </summary>
      <div className="wlInner">
        {task.delivery && (
          <div className="wlAmounts">
            {(["development", "repair"] as const).map((st) => {
              const part = rows.filter((r) => r.stage === st);
              const budget =
                st === "repair"
                  ? task.delivery!.repair
                  : fmt(task.days - task.delivery!.repair);
              return (
                <div key={st}>
                  <small>
                    {effortStages[st]} · 计划 {budget} 人日
                  </small>
                  <strong>
                    {part.length
                      ? fmt(part.reduce((n, r) => n + r.days, 0)) + " 人日"
                      : "未登记"}
                  </strong>
                </div>
              );
            })}
          </div>
        )}
        <small>
          按人员、日期和阶段登记当日总投入。输入 0
          表示确认当日无投入。系统保留修改记录，不调整排期。
        </small>
        {s.mobile !== "read" && (
          <fieldset
            disabled={saving || disabled}
            onKeyDown={(e) => {
              if (e.defaultPrevented || composing(e.nativeEvent)) return;
              if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
                e.preventDefault();
                if (!e.repeat && e.target.reportValidity()) void save();
              }
            }}
          >
            <strong>
              {name} · {task.name}
            </strong>
            <div className="wlFields">
              <label>
                投入日期
                <input
                  type="date"
                  value={day}
                  min="2000-01-01"
                  max={currentDay}
                  disabled={!!entry}
                  onChange={(e) => {
                    setReceipt(undefined);
                    setDay(e.target.value);
                  }}
                />
              </label>
              {task.delivery && (
                <label>
                  投入阶段
                  <Select
                    value={stage}
                    disabled={!!entry}
                    onChange={(e) => {
                      setReceipt(undefined);
                      select(e.target.value as EffortStage);
                    }}
                  >
                    <option value="development">开发与联调</option>
                    <option value="repair">修复与回归</option>
                  </Select>
                </label>
              )}
              <label>
                实际人日
                <DecimalInput
                  optional
                  keepInvalid
                  readOnly={!validDay}
                  value={value}
                  min={0}
                  max={3000}
                  placeholder="未登记"
                  onValue={(v) => update(v)}
                />
              </label>
            </div>
            {validDay && planned !== undefined && (
              <button
                type="button"
                className="plain blue"
                disabled={stale}
                onClick={() => update(String(planned))}
              >
                填入当日计划 {planned} 人日
              </button>
            )}
            {!validDay && (
              <small role="alert">
                {selectedDay === undefined && fromDay && fromDay > currentDay
                  ? fromDay + " 晚于今天，暂不能登记。"
                  : ""}
                请选择今天或更早的投入日期。
              </small>
            )}
            {stale ? (
              <small role="alert">
                投入记录已更新，当前为{" "}
                {previous ? previous.days + " 人日" : "未登记"}
                。请核对后再更新。
              </small>
            ) : entry && !valid ? (
              <small role="alert">
                请核对日期与实际人日（0–3000，最多两位小数）。
              </small>
            ) : (
              entry && (
                <small>
                  {previous
                    ? "原记录将从 " +
                      previous.days +
                      " 人日更新为 " +
                      quantity +
                      " 人日。"
                    : "本次登记 " + quantity + " 人日。"}
                  {quantity + other > 1
                    ? "本项当日投入超过 1 人日，请核对。"
                    : ""}
                  {task.actual && day > task.actual
                    ? "日期晚于交付日，请核对。"
                    : ""}
                </small>
              )
            )}
            <div className="wlButtons">
              {entry && (
                <button type="button" className="btn" onClick={clear}>
                  取消输入
                </button>
              )}
              {stale ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (failed) clearSaveError();
                    update(entry!.value, s.revision);
                  }}
                >
                  已核对，保留输入
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  aria-label={action}
                  aria-describedby={entry && detail ? detailId : undefined}
                  disabled={!entry || !valid}
                  onClick={() => void save()}
                >
                  {action}
                  {entry && detail && <span id={detailId}>{detail}</span>}
                </button>
              )}
            </div>
            {receipt && receipt === detail && (
              <small role="status">已确认 {receipt}</small>
            )}
            {failed && (
              <small role="alert">
                {saveError || "未能保存，请核对最新数据。"}
              </small>
            )}
          </fieldset>
        )}
        {rows.length > 0 && (
          <details>
            <summary>已确认明细 · {rows.length} 条</summary>
            <ConfirmedRows key={s.revision} rows={rows} />
          </details>
        )}
      </div>
    </details>
  );
}

function ConfirmedRows({ rows }: { rows: LedgerEntry[] }) {
  const { m } = usePlan();
  const [limit, setLimit] = useState(workHistoryPageSize);
  return (
    <div className="wlHistory">
      {[...rows]
        .sort((a, b) => b.day.localeCompare(a.day))
        .slice(0, limit)
        .map((r, i) => (
          <div key={i}>
            <span>
              {r.day} · {effortStages[r.stage]} ·{" "}
              {m.memberNames.get(r.person) ?? (r.person ? "原成员" : "未分配")}
            </span>
            <strong>{r.days} 人日</strong>
          </div>
        ))}
      {rows.length > limit && (
        <button
          type="button"
          className="btn"
          onClick={() => setLimit(limit + workHistoryPageSize)}
        >
          查看更多明细
        </button>
      )}
    </div>
  );
}
