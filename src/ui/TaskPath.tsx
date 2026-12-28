import { useState } from "react";
import { createPortal } from "react-dom";
import { GitBranch } from "lucide-react";
import { forecastDue, type Item } from "../domain/plan";
import { pathOf, type TreeIndex } from "../domain/treeActions";
import { Dialog } from "./common";
import "./TaskPath.css";

// A compact lane contains siblings only. Read names from the current tree
// so that a rename or move cannot leave a stale path in the dialog.
export function TaskPath({
  tree,
  lane,
  narrow,
}: {
  tree: TreeIndex;
  lane: Item[];
  narrow: boolean;
}) {
  const [open, show] = useState(false);
  const parent = tree.byId.get(lane[0].task.id)!.parentId;
  const name = tree.byId.get(parent)?.name ?? "项目根";
  const path = pathOf(tree, parent) || "项目根";
  const names = lane.map((i) => i.task.name).join("、");
  const ancestors = [];
  if (open) {
    for (
      let node = tree.byId.get(parent);
      node;
      node = tree.byId.get(node.parentId)
    )
      ancestors.unshift(node);
  }
  return (
    <>
      <button
        type="button"
        className="taskPath"
        aria-label={"查看执行项路径 · " + names}
        aria-haspopup="dialog"
        title={path + " / " + names}
        onClick={() => show(true)}
      >
        <GitBranch aria-hidden="true" />
        {!narrow && <span className="ell">{name}</span>}
      </button>
      {open &&
        createPortal(
          <Dialog title="执行项路径" close={() => show(false)}>
            <div className="body taskPathBody">
              <ol>
                {!ancestors.length && <li>项目根</li>}
                {ancestors.map((n) => (
                  <li key={n.id}>
                    <small>{n.kind}</small>
                    {n.name}
                  </li>
                ))}
              </ol>
              <div>
                {lane.map(({ task, release, end }) => (
                  <div key={task.id}>
                    <strong>{task.name}</strong>
                    {task.delivery && (
                      <div className="pathDates">
                        <span>
                          {task.delivery.actual ? "实际准出" : "预计准出"}{" "}
                          {task.delivery.actual || release || "待定"}
                        </span>
                        <span>
                          {task.actual ? "实际交付" : "预计交付"}{" "}
                          {forecastDue(task, end) || "待定"}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </Dialog>,
          document.body,
        )}
    </>
  );
}
