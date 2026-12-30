import { DecimalInput } from "./DecimalInput";
import { taskMeasure, taskOwner } from "./taskLabels";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  GripVertical,
  ArrowUp,
  ArrowDown,
  CornerLeftUp,
  Plus,
} from "lucide-react";
import {
  indexTree,
  canMoveTo,
  fits,
  moveNode,
  splitNode,
  shiftSubtree,
  type TreeNode,
} from "../domain/tree";
import {
  destination,
  makeLeaf,
  pathOf,
  splitEffort,
  type Placement,
  type TreeIndex,
} from "../domain/treeActions";
import {
  analyze,
  fmt,
  projectEffort,
  type Data,
  type Project,
} from "../domain/plan";
import { uid } from "../runtime";
import { Dialog, Select, usePlan } from "./common";
import { suppressClick } from "./drag";

type Drop = {
  target: string;
  placement: Placement;
  label: string;
  valid: boolean;
};
const message = (err: unknown) =>
  err instanceof Error ? err.message : "请重新选择位置";

const gripIcon = <GripVertical size={16} />;
export function useHierarchy(tree: TreeIndex, expand: (id: string) => void) {
  const { s, p, change, open, edit, notify } = usePlan();
  const [drag, setDrag] = useState<(Drop & { source: string }) | null>(null);
  const cancel = useRef<() => void>(() => {});
  useEffect(() => () => cancel.current(), [p.id, s.revision]);
  function begin(e: React.PointerEvent<HTMLButtonElement>, node: TreeNode) {
    if (e.button !== 0 || !e.isPrimary || !edit || !s.featureTree) return;
    e.stopPropagation();
    const handle: HTMLButtonElement = e.currentTarget;
    const panel = handle.closest<HTMLElement>(".tree")!;
    const id = e.pointerId,
      fromX = e.clientX,
      fromY = e.clientY;
    cancel.current();
    const ctl = new AbortController(),
      opts: AddEventListenerOptions = { signal: ctl.signal };
    let drop: Drop | undefined,
      active = false,
      frame = 0,
      x = fromX,
      y = fromY;
    function hit() {
      const row = document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>("[data-tree-id]");
      if (!row || !panel.contains(row)) return;
      const target = row.dataset.treeId!;
      const rect = row.getBoundingClientRect(),
        fraction = (y - rect.top) / rect.height;
      const placement: Placement = !target
        ? "inside"
        : fraction < 0.25
          ? "before"
          : fraction > 0.75
            ? "after"
            : "inside";
      const point = tree.byId.get(target);
      const name = point?.name ?? "项目根";
      try {
        if (placement === "inside" && point?.task) {
          if (!canNest(tree, node, point)) throw Error("不能移到此处");
          return {
            target,
            placement,
            label: "将「" + name + "」转为汇总并移入，松开后确认",
            valid: true,
          };
        }
        destination(tree, node.id, target, placement);
        return {
          target,
          placement,
          label:
            placement === "inside"
              ? "移到「" + name + "」下"
              : "放在「" +
                name +
                "」" +
                (placement === "before" ? "之前" : "之后"),
          valid: true,
        };
      } catch (err) {
        return { target, placement, label: message(err), valid: false };
      }
    }
    function update() {
      if (!handle.isConnected) return finish();
      const rect = panel.getBoundingClientRect();
      if (y < rect.top + 26) panel.scrollTop -= 9;
      if (y > rect.bottom - 32) panel.scrollTop += 9;
      const next = hit();
      if (
        next?.target !== drop?.target ||
        next?.placement !== drop?.placement ||
        !drop
      ) {
        drop = next;
        setDrag({
          source: node.id,
          ...(drop ?? {
            target: "",
            placement: "inside",
            label: "移至列表内选择位置，在列表外松开可取消",
            valid: false,
          }),
        });
      }
      frame = requestAnimationFrame(update);
    }
    function finish() {
      if (ctl.signal.aborted) return;
      ctl.abort();
      cancelAnimationFrame(frame);
      if (active) suppressClick(handle);
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      setDrag(null);
    }
    cancel.current = finish;
    handle.setPointerCapture(id);
    handle.addEventListener(
      "pointermove",
      (ev) => {
        if (ev.pointerId !== id) return;
        x = ev.clientX;
        y = ev.clientY;
        if (!active && Math.hypot(x - fromX, y - fromY) > 6) {
          active = true;
          update();
        }
      },
      opts,
    );
    handle.addEventListener(
      "pointerup",
      (ev) => {
        if (ev.pointerId !== id) return;
        x = ev.clientX;
        y = ev.clientY;
        const result = active ? hit() : undefined;
        finish();
        if (!result?.valid) return;
        const { target, placement } = result;
        if (placement === "inside" && tree.byId.get(target)?.task) {
          open("hierarchy", node.id, target);
          return;
        }
        const { parentId, beforeId } = destination(
          tree,
          node.id,
          target,
          placement,
        );
        if (samePosition(tree, node, parentId, beforeId)) return;
        void change("移动特性 · " + node.name, (d) =>
          moveNode(
            d.projects.find((q) => q.id === p.id)!,
            node.id,
            parentId,
            beforeId,
          ),
        ).then((ok) => {
          if (ok) expand(parentId);
        });
      },
      opts,
    );
    handle.addEventListener("lostpointercapture", finish, opts);
    handle.addEventListener("pointercancel", finish, opts);
    window.addEventListener("blur", finish, opts);
    window.addEventListener(
      "pointerdown",
      (ev) => {
        if (ev.pointerId !== id) finish();
      },
      opts,
    );
    window.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key === "Escape") {
          finish();
          notify("已取消移动");
        }
      },
      opts,
    );
  }
  function props(id: string) {
    return {
      "data-tree-id": id,
      "data-drop":
        drag?.valid && drag.target === id ? drag.placement : undefined,
      "data-drag": drag?.source === id || undefined,
    };
  }
  function handle(node: TreeNode) {
    if (!edit || !s.featureTree) return null;
    return (
      <button
        type="button"
        className="treeGrip"
        title="拖动调整层级，点击管理节点"
        aria-label={"管理层级 · " + node.name}
        onPointerDown={(e) => begin(e, node)}
        onContextMenu={(e) => e.preventDefault()}
        onClick={() => open("hierarchy", node.id)}
      >
        {gripIcon}
      </button>
    );
  }
  const hint = drag && (
    <div
      role="status"
      className={"treeDropHint" + (drag.valid ? "" : " invalid")}
    >
      {drag.label}
    </div>
  );
  return { props, handle, hint };
}

function samePosition(
  tree: TreeIndex,
  n: TreeNode,
  parentId: string,
  beforeId?: string,
) {
  const siblings = tree.byId.get(parentId)?.children ?? tree.roots;
  return (
    n.parentId === parentId &&
    siblings[siblings.indexOf(n) + 1]?.id === beforeId
  );
}

function canNest(tree: TreeIndex, node: TreeNode, target: TreeNode) {
  if (
    !target.task ||
    target.task.actual ||
    target.id === node.id ||
    !fits(node, target.depth + 1)
  )
    return false;
  let parent = tree.byId.get(target.parentId);
  while (parent) {
    if (parent === node) return false;
    parent = tree.byId.get(parent.parentId);
  }
  return true;
}

type Mode = "move" | "split" | "leaf" | "shift" | "nest";
// The shared save handler owns the outcome. Only dismiss this dialog on
// delayed confirmation if no further input has been made since submission.
function useHierarchySave() {
  const { change } = usePlan();
  const generation = useRef(0);
  const [confirmed, setConfirmed] = useState(false);
  return {
    confirmed,
    edited() {
      generation.current++;
    },
    submit(label: string, mutate: (data: Data) => void) {
      const sent = generation.current;
      return change(label, mutate, false, undefined, {
        reconcile: (matched) => {
          if (generation.current === sent) return true;
          setConfirmed(matched);
          return false;
        },
      });
    },
  };
}

export function HierarchyDialog() {
  const { s, p, edit, modal, open, clearSaveError, m } = usePlan();
  const { submit, edited, confirmed } = useHierarchySave();
  const tree = useMemo(() => indexTree(p), [p]);
  const [revision] = useState(s.revision);
  const scope = JSON.stringify([s.id, s.me.id, p.id, modal.id]);
  const [originalScope] = useState(scope);
  const [quantityText, setQuantityText] = useState<string>();
  const node = tree.byId.get(modal.id!);
  const [parent, setParent] = useState(node?.parentId ?? "");
  const [before, setBefore] = useState(() => {
    if (!node) return "";
    const peers = tree.byId.get(node.parentId)?.children ?? tree.roots;
    return peers[peers.indexOf(node) + 1]?.id ?? "";
  });
  const [mode, setMode] = useState<Mode>(modal.sub ? "nest" : "move");
  const [days, setDays] = useState(
    node?.task ? Math.floor(node.task.days * 50) / 100 : 1,
  );
  const minimum = s.resources ? 0.01 : 0.5;
  const [pair, setPair] = useState(
    !node?.task?.delivery && (node?.task?.days ?? 0) >= minimum * 2,
  );
  const [delta, setDelta] = useState(1);
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (!busy) open();
  };
  if (
    !node ||
    !edit ||
    !s.featureTree ||
    scope !== originalScope ||
    revision !== s.revision
  ) {
    const canCopy =
      edit &&
      s.featureTree &&
      scope === originalScope &&
      quantityText !== undefined &&
      (mode === "leaf" || (mode === "split" && pair));
    return (
      <Dialog title="计划已更新" close={close}>
        <div className="body" data-draft={canCopy ? "" : undefined}>
          {confirmed &&
            (mode === "split" ? "上次拆分已保存。" : "上次修改已保存。")}
          {canCopy && (
            <>
              <p>以下输入保留在本页，可复制后再关闭。</p>
              <label>
                {mode === "split" ? "第一项工作量（人日）" : "工作量（人日）"}
                <input readOnly value={quantityText} />
              </label>
            </>
          )}
          请关闭后重新选择要调整的节点。
        </div>
      </Dialog>
    );
  }
  const { id, task, children, leaves } = node;
  const siblings = tree.byId.get(node.parentId)?.children ?? tree.roots;
  const i = siblings.indexOf(node);
  const options = (tree.byId.get(parent)?.children ?? tree.roots).filter(
    (v) => v !== node,
  );
  const target = tree.byId.get(modal.sub ?? "");
  const effort = projectEffort(leaves.map((t) => m.items.get(t.id)!));
  const canConvert =
    !task && (!children.length || (children.length === 1 && children[0].task));
  const choices: [Mode, string][] = [["move", "移动"]];
  if (task && !task.actual && fits(node, node.depth + 1))
    choices.push(["split", "拆分"]);
  if (!task && leaves.length) choices.push(["shift", "批量改期"]);
  if (canConvert)
    choices.push(["leaf", children.length ? "合并" : "转为执行项"]);
  async function save(
    label: string,
    mutate: (project: Project, data: Data) => void,
  ) {
    if (busy) return;
    setBusy(true);
    const ok = await submit(label + " · " + node!.name, (d) => {
      mutate(d.projects.find((v) => v.id === p.id)!, d);
    });
    if (!ok) setBusy(false);
  }
  const move = (pid: string, ref?: string) =>
    save("移动特性", (q) => moveNode(q, id, pid, ref));
  const shift = mode === "shift" ? shiftPreview(p, id, delta, s.data) : null;
  const two = pair && task && !task.delivery;
  const remaining = fmt((task?.days ?? 0) - days);
  const invalidDays =
    !Number.isFinite(days) ||
    days < minimum ||
    days > 3000 ||
    Math.abs(days * 100 - Math.round(days * 100)) > 1e-6;
  return (
    <Dialog title="管理层级" close={close} pending={busy}>
      <div className="body hierarchyBody" onChangeCapture={edited}>
        <div>
          <small>
            {node.kind} · {pathOf(tree, id)}
          </small>
          <h2>{node.name}</h2>
          <small>
            {leaves.length} 个执行项 · {effort.total.days} 人日
          </small>
        </div>
        {mode !== "nest" && (
          <div className="segments">
            {choices.map(([key, label]) => (
              <button
                key={key}
                className={mode === key ? "on" : ""}
                onClick={() => {
                  edited();
                  clearSaveError();
                  setMode(key);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {mode === "move" && (
          <>
            <div className="flex wrap">
              <button
                className="btn"
                disabled={busy || i === 0}
                onClick={() => move(node.parentId, siblings[i - 1].id)}
              >
                <ArrowUp />
                上移
              </button>
              <button
                className="btn"
                disabled={busy || i === siblings.length - 1}
                onClick={() => move(node.parentId, siblings[i + 2]?.id)}
              >
                <ArrowDown />
                下移
              </button>
              <button
                className="btn"
                disabled={busy || !node.parentId}
                onClick={() => {
                  const group = tree.byId.get(node.parentId)!;
                  const dest = destination(tree, id, group.id, "after");
                  void move(dest.parentId, dest.beforeId);
                }}
              >
                <CornerLeftUp />
                提升一级
              </button>
            </div>
            <label>
              移动到
              <Select
                value={parent}
                onChange={(e) => {
                  setParent(e.target.value);
                  setBefore("");
                }}
              >
                <option value="">项目根</option>
                {tree.rows
                  .filter((n) => n.feature && canMoveTo(tree, id, n.id))
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {pathOf(tree, n.id)}
                    </option>
                  ))}
              </Select>
            </label>
            <label>
              同级位置
              <Select
                value={before}
                onChange={(e) => setBefore(e.target.value)}
              >
                <option value="">放在最后</option>
                {options.map((n) => (
                  <option key={n.id} value={n.id}>
                    放在「{n.name}」之前
                  </option>
                ))}
              </Select>
            </label>
            <p className="hint">
              拖动六点手柄至目标行中部可设为其子项，拖至行的上、下边缘可调整顺序，拖至表头可移至项目根。移动后保留下级结构、类型、排期和工作量。
            </p>
            <button
              className="primary"
              disabled={
                busy || samePosition(tree, node, parent, before || undefined)
              }
              onClick={() => move(parent, before || undefined)}
            >
              确认移动
            </button>
            {!task && (
              <button className="btn" onClick={() => open("task", "", id)}>
                <Plus />
                添加子项
              </button>
            )}
          </>
        )}
        {mode === "nest" && target && (
          <>
            <p>
              「{target.name}」当前为 {target.task && taskMeasure(target.task)}
              。移入后，目标节点将转为汇总节点。新建的子任务将继承原工作量、负责人和排期。
            </p>
            <p className="hint">
              「{node.name}」作为另一子项移入，不增加项目总人力。
            </p>
            <button
              className="primary"
              disabled={busy || !canNest(tree, node, target)}
              onClick={() =>
                save("转为汇总并移入", (q) => {
                  splitNode(q, target.id, uid());
                  moveNode(q, id, target.id);
                })
              }
            >
              转为汇总并移入
            </button>
          </>
        )}
        {mode === "split" && task && (
          <>
            <p>
              当前节点将转为汇总节点。子项保留原负责人，拆分前的基线预算只计一次。
            </p>
            <label className="check">
              <input
                type="checkbox"
                checked={pair}
                disabled={!!task.delivery || task.days < minimum * 2}
                onChange={(e) => setPair(e.target.checked)}
              />
              分为两个执行项（每项至少 {minimum} 人日）
            </label>
            {task.delivery && (
              <small>双阶段交付的开发准出和完整交付须保留在同一子项中。</small>
            )}
            {two ? (
              <>
                <label>
                  第一项工作量（人日）
                  <DecimalInput
                    min={minimum}
                    max={fmt(task.days - minimum)}
                    onDraft={setQuantityText}
                    value={days || ""}
                    onValue={(v) => setDays(+v)}
                  />
                </label>
                <strong>
                  第二项 {remaining} 人日 · 合计 {task.days} 人日
                </strong>
              </>
            ) : (
              <p>创建一个承接全部工作量的子任务，保留原排期。</p>
            )}
            <button
              className="primary"
              disabled={busy || (!!two && (invalidDays || remaining < minimum))}
              onClick={() =>
                save("拆分特性", (q) => {
                  if (two)
                    splitEffort(q, id, [uid(), uid()], days, s.data.calendar);
                  else splitNode(q, id, uid());
                })
              }
            >
              确认拆分
            </button>
          </>
        )}
        {mode === "leaf" && canConvert && (
          <>
            {children.length ? (
              <p>
                合并唯一的子任务「{children[0].name}
                」。保留父项编号和名称，继承子任务的负责人、工作量、排期和完成记录。合并两项描述并移除子任务编号。交期仍按项目快照中的承诺对比。
              </p>
            ) : (
              <label>
                工作量（人日）
                <DecimalInput
                  min={minimum}
                  max={3000}
                  onDraft={setQuantityText}
                  value={days || ""}
                  onValue={(v) => setDays(+v)}
                />
              </label>
            )}
            <button
              className="primary"
              disabled={busy || (!children.length && invalidDays)}
              onClick={() =>
                save("转为执行项", (q, d) =>
                  makeLeaf(q, id, days, d.projects, uid()),
                )
              }
            >
              确认转为执行项
            </button>
          </>
        )}
        {mode === "shift" && shift && (
          <>
            <label>
              移动工作日数（负数提前，正数推迟）
              <input
                type="number"
                step="1"
                value={delta || ""}
                onChange={(e) => setDelta(+e.target.value)}
              />
            </label>
            <p className="hint">
              仅调整已排期的执行项，跳过固定投入、已锁定、已完成和已开发准出的项。逐日投入和基线保持不变。
            </p>
            {shift.error ? (
              <p className="error">{shift.error}</p>
            ) : (
              <>
                <strong>
                  调整 {shift.rows.length} 项开工日
                  {leaves.length > shift.rows.length &&
                    ` · 跳过 ${leaves.length - shift.rows.length} 项`}
                  {" · 全组超载 "}
                  {m.conflicts.length} → {shift.conflicts} 人次
                </strong>
                {shift.rows.map((r) => (
                  <div key={r.id} className="shiftPreview">
                    <span>{r.name}</span>
                    <small>
                      {r.from} → {r.to}
                    </small>
                  </div>
                ))}
              </>
            )}
            <button
              className="primary"
              disabled={busy || !!shift.error}
              onClick={() =>
                save("批量调整执行项", (q) =>
                  shiftSubtree(q, id, delta, s.data.calendar),
                )
              }
            >
              确认调整
            </button>
          </>
        )}
      </div>
    </Dialog>
  );
}
function shiftPreview(
  p: Project,
  id: string,
  days: number,
  data: Parameters<typeof analyze>[0],
) {
  try {
    if (!Number.isInteger(days) || !days || Math.abs(days) > 3653)
      throw Error("请输入非零整数，提前或推迟的天数不得超过 3653 个工作日");
    const q = structuredClone(p);
    if (!shiftSubtree(q, id, days, data.calendar))
      throw Error("暂无可调整的已排期执行项");
    const before = indexTree(p);
    const rows = indexTree(q)
      .byId.get(id)!
      .leaves.flatMap((t) => {
        const from = before.byId.get(t.id)!.task!.start;
        return t.start === from
          ? []
          : [{ id: t.id, name: t.name, from, to: t.start }];
      });
    const conflicts = analyze({
      ...data,
      projects: data.projects.map((v) => (v.id === p.id ? q : v)),
    }).conflicts.length;
    return { rows, conflicts, error: "" };
  } catch (err) {
    return { error: message(err), rows: [], conflicts: 0 };
  }
}

export function AddChild({ id }: { id: string }) {
  const { s, p, m, open, edit, clearSaveError } = usePlan();
  const { submit, edited, confirmed } = useHierarchySave();
  const [revision, reviewed] = useState(s.revision);
  const [origin] = useState({
    group: s.id,
    account: s.me.id,
    project: p.id,
    id,
  });
  const stale = s.revision !== revision;
  const [name, setName] = useState("");
  const [busy, wait] = useState(false);
  const item = m.items.get(id),
    node = indexTree(p).byId.get(id);
  const close = () => {
    if (!busy) open();
  };
  if (
    !edit ||
    origin.group !== s.id ||
    origin.account !== s.me.id ||
    origin.project !== p.id ||
    origin.id !== id
  )
    return (
      <Dialog title="计划已更新" close={close}>
        <div className="body">当前执行项或权限已变化，请关闭后重新核对。</div>
      </Dialog>
    );
  if (!item || !node?.task)
    return (
      <Dialog title="计划已更新" close={close}>
        <div className="body" data-draft={name.trim() || undefined}>
          {confirmed
            ? "上次添加的子项已保存，之后修改的名称尚未提交。"
            : "原执行项已移除或转为汇总，无法继续添加。"}
          可复制子项名称后关闭。
          <label>
            子项名称
            <input readOnly value={name} />
          </label>
        </div>
      </Dialog>
    );
  const t = item.task;
  const reason = t.locked
    ? "请先在「依赖」中单独解除排期锁定。"
    : (t.mode && item.start && item.start <= (p.freezeUntil ?? "")) ||
        item.slots.some((x) => x.day <= (p.freezeUntil ?? ""))
      ? "原任务处于冻结期内，需先单独调整冻结期。"
      : !fits(node, node.depth + 1)
        ? "已达到 32 层上限。"
        : "";
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || reason || busy || stale) return;
    wait(true);
    await submit("新增子项 · " + name.trim(), (d) => {
      const q = d.projects.find((x) => x.id === p.id)!;
      const branch = splitNode(q, id, uid());
      delete branch.owner;
      branch.tasks[0].name = name.trim();
    });
    wait(false);
  }
  return (
    <Dialog title={stale ? "计划已更新" : "添加子项"} close={close}>
      <form
        onSubmit={save}
        onChangeCapture={edited}
        data-draft={name.trim() || undefined}
        inert={busy}
      >
        <div className="body">
          <div className="inheritPlan">
            <strong>{t.name}</strong>
            <small>将转为汇总节点</small>
            <div>
              <span>执行负责人</span>
              <b>{taskOwner(t, m.memberNames.get(t.owner))}</b>
              <span>原工作量</span>
              <b>{taskMeasure(t)}</b>
              <span>排期</span>
              <b>{item.end ? item.start + " 至 " + item.end : "未排期"}</b>
              {t.actual && (
                <>
                  <span>实际完成</span>
                  <b>{t.actual}</b>
                </>
              )}
            </div>
          </div>
          {stale && !reason && (
            <div role="alert">
              请核对上方最新的负责人、工作量和排期，再确认继承。
              <button
                type="button"
                className="plain blue"
                onClick={() => {
                  reviewed(s.revision);
                  clearSaveError();
                }}
              >
                已核对，保留输入
              </button>
            </div>
          )}
          {reason ? (
            <p className="red" role="alert">
              {reason}
              {name && (
                <label>
                  子项名称
                  <input readOnly value={name} />
                </label>
              )}
            </p>
          ) : (
            <>
              <label>
                子项名称
                <input
                  required
                  autoFocus
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="输入承接原工作的子项名称"
                />
              </label>
              <p>
                新子项直接继承原负责人、工作量和投入曲线，合计人日不变。此后仅可在叶子节点调整负责人和排期。
              </p>
              <small>
                汇总节点保留原编号和依赖关系。点击该节点的「＋」可继续添加子项。
              </small>
            </>
          )}
        </div>
        <footer>
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          {!reason && (
            <button
              className="primary push"
              disabled={!name.trim() || busy || stale}
            >
              确认添加
            </button>
          )}
        </footer>
      </form>
    </Dialog>
  );
}
