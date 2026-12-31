import type { Graph, Source, Node } from "../domain/relations";
import { usePlan } from "./common";
import { FeatureLink } from "./FeaturePeek";
import { ArrowUpRight } from "lucide-react";

type Deadline = ReturnType<Graph["deadlines"]>[number];
type Distinguish = (node: Source) => string | undefined;

export function DeadlineLink({
  deadline,
  distinguish,
  inspect,
}: {
  deadline: Deadline;
  distinguish?: Distinguish;
  inspect?: Inspect;
}) {
  return (
    <RelationLink
      inspect={inspect}
      distinguish={distinguish}
      node={deadline.target}
      predecessor={null}
      name={"阶段截止 · " + (distinguish?.(deadline.source) ?? deadline.path)}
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
  distinguish,
  node,
  predecessor,
  name,
  text,
  when,
  inspect,
}: {
  feature?: Source;
  distinguish?: Distinguish;
  node: Node;
  predecessor: string | null;
  name: string;
  text: string;
  when?: string;
  inspect?: Inspect;
}) {
  const { s } = usePlan();
  const editable = s.me.manager || s.me.projects.includes(node.project.id);
  const target = distinguish?.(node) ?? node.name;
  const action = "在「" + target + "」" + (editable ? "修改" : "查看");
  const info = (
    <>
      {feature ? (
        <FeatureLink node={feature} path={distinguish?.(feature)}>
          {name}
        </FeatureLink>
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
        <small>设置于「{target}」</small>
      )}
    </div>
  );
}
