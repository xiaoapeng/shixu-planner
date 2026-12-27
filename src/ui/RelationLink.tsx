import type { Graph, Source, Node } from "../domain/relations";
import { usePlan } from "./common";
import { FeatureLink } from "./FeaturePeek";
import { ArrowUpRight } from "lucide-react";

type Deadline = ReturnType<Graph["deadlines"]>[number];

export function DeadlineLink({
  deadline,
  inspect,
}: {
  deadline: Deadline;
  inspect?: Inspect;
}) {
  return (
    <RelationLink
      inspect={inspect}
      node={deadline.target}
      predecessor={null}
      name={
        "阶段截止 · " + deadline.source.project.name + " / " + deadline.name
      }
      text={
        deadline.advance
          ? "提前 " + deadline.advance + " 工作日"
          : "阶段结束当日"
      }
      when={"最晚交付 " + deadline.date}
    />
  );
}
// An empty string focuses the milestone, null the separate phase deadline.
// The same phase id may also occur in a predecessor rule.
export type Inspect = (
  node: Node,
  predecessor: string | null,
  button: HTMLButtonElement,
) => void;
export function RelationLink({
  feature,
  node,
  predecessor,
  name,
  text,
  when,
  inspect,
}: {
  feature?: Source;
  node: Node;
  predecessor: string | null;
  name: string;
  text: string;
  when?: string;
  inspect?: Inspect;
}) {
  const { s } = usePlan();
  const editable = s.me.manager || s.me.projects.includes(node.project.id);
  const action = "在「" + node.name + "」" + (editable ? "修改" : "查看");
  const info = (
    <>
      {feature ? (
        <FeatureLink node={feature}>{name}</FeatureLink>
      ) : (
        <b>{name}</b>
      )}
      <small>
        {text}
        {when && <span className="relWhen">{when}</span>}
      </small>
    </>
  );
  return (
    <div className="relLink">
      {info}
      {inspect ? (
        <button
          type="button"
          className="editRule"
          onClick={(e) => inspect(node, predecessor, e.currentTarget)}
          aria-label={
            action + " · " + name + " · " + text + (when ? " · " + when : "")
          }
          aria-haspopup="dialog"
        >
          {action}
          <ArrowUpRight size={15} />
          {!editable && "只读"}
        </button>
      ) : (
        <small>设置于「{node.name}」</small>
      )}
    </div>
  );
}
