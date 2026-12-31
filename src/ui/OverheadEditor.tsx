import { checkDecimals, DecimalInput, validDecimal } from "./DecimalInput";
import { historyKeys } from "./shortcuts";
import { confirmDiscard } from "./discard";
import React, { useState, useRef } from "react";
import { useDraftUndo } from "./useDraftUndo";
import { useWorkLabels } from "./useWorkLabels";
import { Trash2, Undo2, Redo2 } from "lucide-react";
import { diff, fmt, overloads, validDate, type Project } from "../domain/plan";
import { uid } from "../runtime";
import {
  overheadItem,
  overheadRange,
  phaseRate,
  type Overhead,
} from "../domain/overhead";
import { Dialog, monthValue, usePlan } from "./common";
import { OverheadWave, type Selection } from "./OverheadWave";

function initialDraft(p: Project, item?: Overhead) {
  return {
    id: item?.id ?? uid(),
    name: item?.name ?? "",
    owner: item?.owner ?? "",
    role: item?.role ?? "",
    scope: item?.scope ?? "project",
    phaseId: item?.phaseId ?? p.phases[0]?.id ?? "",
    from: item?.from ?? p.from,
    to: item?.to ?? p.to,
    mode: item?.mode ?? "rate",
    days: String(item?.days ?? 1),
    rate: String(Math.round((item?.rate ?? 0.1) * 100)),
    remembered: {} as Record<string, string>,
    rates: Object.fromEntries(
      p.phases.map((ph) => [
        ph.id,
        String(
          Math.round(
            (item?.mode === "phases" ? phaseRate(item, ph.id) : 0.1) * 100,
          ),
        ),
      ]),
    ),
  };
}
type Draft = ReturnType<typeof initialDraft>;
function reservation(d: Draft): Overhead {
  // Phase rates cover the project, but switching back should restore the
  // selected range. Only normalize the preview and the persisted record.
  const scope = d.mode === "phases" ? "project" : d.scope;
  return {
    id: d.id,
    name: d.name.trim(),
    owner: d.owner,
    ...(d.role.trim() && { role: d.role.trim() }),
    scope,
    ...(scope === "custom"
      ? { from: d.from, to: d.to }
      : scope === "phase"
        ? { phaseId: d.phaseId }
        : {}),
    mode: d.mode,
    ...(d.mode === "fixed"
      ? { days: validDecimal(d.days, 0.01, 3000) ? Number(d.days) : 0 }
      : d.mode === "rate"
        ? { rate: Number(d.rate) / 100 }
        : {
            rates: Object.fromEntries(
              Object.entries(d.rates)
                .filter(([, value]) => Number(value) > 0)
                .map(([id, value]) => [id, Number(value) / 100]),
            ),
          }),
  };
}

function Percent({
  label,
  value,
  onChange,
  min = 0,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: number;
}) {
  return (
    <div className="percentControl">
      <input
        aria-label={label + "滑杆"}
        type="range"
        min={min}
        max={100}
        step={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <input
        aria-label={label + "（%）"}
        type="number"
        required
        min={min}
        max={100}
        step={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span>%</span>
    </div>
  );
}

export function OverheadEditor() {
  const { s, p, m, manager, open, modal, change } = usePlan();
  const [projectId] = useState(modal.sub || p.id);
  const current = s.data.projects.find((x) => x.id === projectId);
  const item = current?.overheads?.find((o) => o.id === modal.id);
  const label = useWorkLabels().get(modal.id ?? "");
  const [base, reset] = useState(() => ({
    revision: s.revision,
    project: current,
    initial: current && initialDraft(current, item),
  }));
  const [draft, update] = useState(base.initial);
  const [selection, select] = useState<Selection>();
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { project } = base;
  const root = useRef<HTMLFormElement>(null);
  const missing = !current || (!!modal.id && !item);
  const stale = s.revision !== base.revision;
  const editable =
    s.resources && (manager || s.me.projects.includes(projectId));
  const disabled = missing || stale || !editable || saving;
  const { record, undo, redo, clear, canUndo, canRedo } = useDraftUndo<
    Draft | undefined
  >(
    draft,
    (previous) => {
      select(undefined);
      update(previous);
    },
    {
      enabled: !!draft && !disabled && !deleting && !selection,
      scope: base.revision,
      root,
    },
  );
  const close = () => {
    if (!saving) open();
  };
  if (!project || !draft || !base.initial)
    return (
      <Dialog title="公共投入" close={close}>
        <div className="body">项目已移除</div>
      </Dialog>
    );
  const dirty =
    JSON.stringify(reservation(draft)) !==
    JSON.stringify(reservation(base.initial));
  const patch = (delta: Partial<Draft>, discrete = false) => {
    if (disabled || deleting) return;
    select(undefined);
    const next = { ...draft, ...delta };
    const snapshot = JSON.stringify(next);
    if (snapshot === JSON.stringify(draft)) return;
    record(discrete, (initial) => snapshot === JSON.stringify(initial));
    update(next);
  };
  // Restoring a previous draft also restores which rate the next toggle will use.
  const togglePhase = (id: string) => {
    const currentRate = Object.hasOwn(draft.rates, id) ? draft.rates[id] : "0";
    const enabled = Number(currentRate) > 0;
    const previous = Object.hasOwn(draft.remembered, id)
      ? draft.remembered[id]
      : "10";
    patch(
      {
        rates: { ...draft.rates, [id]: enabled ? "0" : previous },
        ...(enabled && {
          remembered: { ...draft.remembered, [id]: currentRate },
        }),
      },
      true,
    );
  };
  const d = reservation(draft);
  const span = overheadRange(d, project);
  const candidate: Overhead =
    selection?.range && !disabled
      ? { ...d, scope: "custom", ...selection.range }
      : d;
  const { from, to } = overheadRange(candidate, project);
  const preview = overheadItem(candidate, project, s.data.calendar);
  const count = preview.timeline.length;
  const days = preview.task.days;
  const conflicts = overloads(preview.task, m, preview.slots);
  const phases = [...project.phases].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const error =
    !validDate(from) || !validDate(to) || from > to || diff(to, from) > 3653
      ? "请核对起止日期，范围不超过 10 年。"
      : d.mode === "phases" && !Object.values(d.rates!).some((n) => n > 0)
        ? "请至少为一个阶段设置投入率。"
        : d.mode === "fixed" && !count
          ? "所选时段内没有工作日，无法分摊固定工作量。"
          : "";
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (disabled || (!deleting && (selection || error || !d.name))) return;
    setSaving(true);
    try {
      await change(
        (deleting ? "删除" : item ? "修改" : "添加") +
          "公共投入 · " +
          (deleting ? item!.name : d.name),
        (data) => {
          const target = data.projects.find((proj) => proj.id === projectId);
          if (!target) throw Error("项目已移除");
          const list = (target.overheads ??= []);
          if (!modal.id) list.push(d);
          else {
            const index = list.findIndex((entry) => entry.id === modal.id);
            if (index < 0) throw Error("公共投入已移除");
            if (deleting) list.splice(index, 1);
            else list[index] = d;
          }
          if (!list.length) delete target.overheads;
        },
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      title={
        !editable
          ? "公共投入 · 只读"
          : modal.id
            ? "编辑公共投入"
            : "添加公共投入"
      }
      close={close}
      wide
    >
      <form
        className="overheadEditor"
        ref={root}
        onSubmit={save}
        data-draft={dirty ? "true" : undefined}
      >
        <div className="body">
          <div className="overheadProject">
            {project.name} · {project.from} 至 {project.to}
            {label?.repeated && <small>{label.name}</small>}
            {editable && s.dualDelivery && s.work && item && (
              <button
                type="button"
                className="plain blue"
                disabled={dirty || disabled || deleting}
                onClick={() => open("costEntry", item.id, projectId, modal.at)}
              >
                登记实际投入
              </button>
            )}
          </div>
          {missing ? (
            <p className="error" role="alert">
              项目或公共投入已移除，无法保存。草稿仍保留在当前窗口。
            </p>
          ) : stale && current ? (
            <div role="alert" className="overheadNotice">
              工作组版本已更新，请核对最新计划。
              {dirty && "未保存的内容仍保留在此窗口。"}
              <button
                className="plain blue"
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (
                    dirty &&
                    !(await confirmDiscard(
                      "载入最新版本会覆盖当前公共投入草稿。",
                    ))
                  )
                    return;
                  const initial = initialDraft(current, item);
                  select(undefined);
                  clear();
                  reset({ revision: s.revision, project: current, initial });
                  update(initial);
                  setDeleting(false);
                }}
              >
                {dirty ? "放弃草稿并载入最新版" : "载入最新版"}
              </button>
            </div>
          ) : null}
          <fieldset disabled={disabled || deleting}>
            <label>
              事项名称
              <input
                required
                maxLength={80}
                value={draft.name}
                placeholder="如项目管理、联调支持、周会"
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <div className="overheadGrid">
              <label>
                负责人
                <select
                  value={draft.owner}
                  onChange={(e) => patch({ owner: e.target.value })}
                >
                  <option value="">待分配</option>
                  {s.data.people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {m.memberNames.get(person.id)} {person.role}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                需求角色
                <input
                  maxLength={30}
                  list="overheadRoles"
                  placeholder={
                    m.people.get(d.owner)?.role || "可选，按岗位匹配余量"
                  }
                  value={draft.role}
                  onChange={(e) => patch({ role: e.target.value })}
                />
              </label>
              <datalist id="overheadRoles">
                {Array.from(
                  new Set(
                    s.data.people.map((person) => person.role).filter(Boolean),
                  ),
                  (role) => (
                    <option key={role} value={role} />
                  ),
                )}
              </datalist>
            </div>
            <div className="overheadGrid">
              <label>
                投入方式
                <select
                  value={d.mode}
                  onChange={(e) => {
                    if (!checkDecimals(root.current)) return;
                    const mode = e.target.value as Overhead["mode"];
                    patch({ mode }, true);
                  }}
                >
                  <option value="rate">按投入率</option>
                  <option value="fixed">固定总人日</option>
                  <option value="phases" disabled={!phases.length}>
                    各阶段不同投入率
                  </option>
                </select>
              </label>
              <label>
                覆盖范围
                <select
                  disabled={d.mode === "phases"}
                  value={d.scope}
                  onChange={(e) => {
                    const scope = e.target.value as Overhead["scope"];
                    patch({
                      scope,
                      ...(scope === "custom" && d.scope === "phase"
                        ? span
                        : {}),
                    });
                  }}
                >
                  <option value="project">项目全周期</option>
                  <option value="phase" disabled={!phases.length}>
                    指定阶段
                  </option>
                  <option value="custom">自定义时间</option>
                </select>
              </label>
            </div>
            <OverheadWave
              key={base.revision}
              project={project}
              calendar={s.data.calendar}
              phases={phases}
              input={d}
              span={span}
              preview={preview}
              conflicts={conflicts}
              disabled={disabled || deleting}
              selection={disabled ? undefined : selection}
              select={select}
              onRange={(delta) => patch(delta, true)}
              onToggle={togglePhase}
            />
            {d.scope === "phase" && (
              <label>
                项目阶段
                <select
                  value={d.phaseId}
                  onChange={(e) => patch({ phaseId: e.target.value })}
                >
                  {phases.map((ph) => (
                    <option key={ph.id} value={ph.id}>
                      {ph.name} · {ph.date} 起
                    </option>
                  ))}
                </select>
              </label>
            )}
            {d.scope === "custom" && (
              <div className="overheadGrid">
                <label>
                  开始日期
                  <input
                    type="date"
                    required
                    min="2000-01-01"
                    max="2099-12-31"
                    value={draft.from}
                    onChange={(e) => patch({ from: e.target.value })}
                  />
                </label>
                <label>
                  结束日期
                  <input
                    type="date"
                    required
                    min={draft.from || "2000-01-01"}
                    max="2099-12-31"
                    value={draft.to}
                    onChange={(e) => patch({ to: e.target.value })}
                  />
                </label>
              </div>
            )}
            {d.mode === "fixed" ? (
              <label>
                总工作量（人日）
                <DecimalInput
                  keepInvalid
                  min={0.01}
                  max={3000}
                  value={draft.days}
                  onValue={(v) => patch({ days: v })}
                />
              </label>
            ) : d.mode === "rate" ? (
              <div>
                每日投入率
                <Percent
                  label="每日投入率"
                  min={1}
                  value={draft.rate}
                  onChange={(rate) => patch({ rate })}
                />
              </div>
            ) : (
              <div className="phaseRates">
                {phases.map((ph) => {
                  const span = overheadRange(
                    { ...d, scope: "phase", phaseId: ph.id },
                    project,
                  );
                  return (
                    <div key={ph.id}>
                      <span>
                        {ph.name}
                        <small>
                          {span.from} 至 {span.to}
                        </small>
                      </span>
                      <Percent
                        label={ph.name + "投入率"}
                        value={
                          Object.hasOwn(draft.rates, ph.id)
                            ? draft.rates[ph.id]
                            : "0"
                        }
                        onChange={(value) =>
                          patch({ rates: { ...draft.rates, [ph.id]: value } })
                        }
                      />
                    </div>
                  );
                })}
                {phases[0]?.date > project.from && (
                  <small>首个阶段开始前按 0% 计算。</small>
                )}
              </div>
            )}
          </fieldset>
          {error ? (
            <p className="error reservationError" role="alert">
              {error}
            </p>
          ) : (
            <div className="overheadPreview" aria-live="polite">
              <small>
                {from} 至 {to} · {count} 个工作日
              </small>
              <strong>
                {days} 人日 · {monthValue(days)} 人月
              </strong>
              {d.mode === "fixed" && count > 0 && (
                <span>均摊至工作日，日均 {fmt(days / count)} 人日</span>
              )}
              {d.mode === "fixed" && days > count && (
                <p className="red">
                  单人每日最多投入 1 人日，当前缺口至少为 {fmt(days - count)}{" "}
                  人日。可延长投入周期，或将部分工作分配给其他成员。
                </p>
              )}
              {conflicts.length > 0 && (
                <p className="red">
                  按工作组全部项目的投入计算，有 {conflicts.length}{" "}
                  个工作日超载，首次超载日期为 {conflicts[0].day}。
                </p>
              )}
              {!d.owner && <span>待分配，仅计入需求，暂不占用成员人力。</span>}
              {(from < project.from || to > project.to) && (
                <span>日期超出项目周期，仍计入需求。</span>
              )}
              {!count && <span>所选时段内无工作日。</span>}
              {count > 0 && d.mode === "phases" && !days && (
                <span>已设置投入的阶段内无工作日，当前需求为 0 人日。</span>
              )}
            </div>
          )}
          {deleting && (
            <p className="error" role="alert">
              确认删除「{item?.name}」并释放其占用的人力？
            </p>
          )}
        </div>
        <footer>
          {editable && item && (
            <button
              type="button"
              className="plain red"
              disabled={disabled}
              onClick={() => {
                select(undefined);
                setDeleting(!deleting);
              }}
            >
              <Trash2 />
              {deleting ? "取消删除" : "删除"}
            </button>
          )}
          {editable && !deleting && (
            <div
              className="overheadHistory"
              role="group"
              aria-label="公共投入草稿"
            >
              <button
                className="plain blue"
                type="button"
                disabled={!canUndo}
                aria-label="撤销公共投入调整"
                title={"撤销调整（" + historyKeys.undoLabel + "）"}
                aria-keyshortcuts={historyKeys.undo}
                onClick={undo}
              >
                <Undo2 />
                <span>撤销</span>
              </button>
              <button
                className="plain blue"
                type="button"
                disabled={!canRedo}
                aria-label="重做公共投入调整"
                title={"重做调整（" + historyKeys.redoLabel + "）"}
                aria-keyshortcuts={historyKeys.redo}
                onClick={redo}
              >
                <Redo2 />
                <span>重做</span>
              </button>
            </div>
          )}
          <div className="push" />
          <button
            className="btn"
            type="button"
            onClick={close}
            disabled={saving}
          >
            {editable ? "取消" : "关闭"}
          </button>
          {editable && (
            <button
              type="submit"
              className={deleting ? "primary danger" : "primary"}
              disabled={
                disabled || (!deleting && (!!selection || !!error || !d.name))
              }
            >
              {deleting ? "确认删除" : "保存"}
            </button>
          )}
        </footer>
      </form>
    </Dialog>
  );
}
