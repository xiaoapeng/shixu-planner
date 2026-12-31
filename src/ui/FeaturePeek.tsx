import { projectBaseline, baselineNode } from "../domain/baselines";
import { pathLabeler } from "../domain/names";
import {
  dependencyLabels,
  quoteLabel,
  taskMeasure,
  taskOwner,
} from "./taskLabels";
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ChevronRight,
  FolderOpen,
  CornerUpLeft,
  Clock3,
  GitBranch,
  LockKeyhole,
} from "lucide-react";
import { groupSchedule } from "../domain/dependencies";
import {
  relationLabels,
  type Node,
  type Rule,
  type Source,
} from "../domain/relations";
import { fmt, diff, releaseDates, type Item } from "../domain/plan";
import { today } from "../runtime";
import { delivery, varianceLabel, dateWindow } from "../domain/timeline";
import { Dialog, usePlan, Avatar, Context } from "./common";
import "./FeaturePeek.css";

// Keep the parent mounted so form fields, drafts and local tab state survive.
// Restore relative position even if an incoming revision reflows the form.
export function useDialogDestination<T>() {
  const [destination, set] = useState<T>();
  const anchor = useRef<{
    button: HTMLButtonElement;
    offset: number;
    parent: HTMLDialogElement;
    scroll: number;
  } | null>(null);
  function show(value: T, button: HTMLButtonElement) {
    const parent = button.closest("dialog")!;
    anchor.current = {
      button,
      offset:
        button.getBoundingClientRect().top - parent.getBoundingClientRect().top,
      parent,
      scroll: parent.scrollTop,
    };
    set(value);
  }
  useEffect(() => {
    if (destination !== undefined || !anchor.current) return;
    const { button, offset, parent, scroll } = anchor.current;
    anchor.current = null;
    if (!parent.open) return;
    if (button.isConnected) {
      button.focus({ preventScroll: true });
      parent.scrollTop +=
        button.getBoundingClientRect().top -
        parent.getBoundingClientRect().top -
        offset;
    } else {
      parent.scrollTop = scroll;
      (
        parent.querySelector<HTMLElement>(".dependencyFields select") ??
        parent.querySelector<HTMLElement>("header button")
      )?.focus({ preventScroll: true });
    }
  }, [destination]);
  return { destination, show, back: () => set(undefined) };
}

type Target = { id: string; project: string };
const target = (n: Node): Target => ({ id: n.id, project: n.project.id });
type Follow = (node: Node, button: HTMLButtonElement) => void;
const Navigation = createContext<Follow | null>(null);
export function FeatureLink({
  node,
  path = node.path,
  children,
  describedBy,
}: {
  node: Source;
  path?: string;
  children?: ReactNode;
  describedBy?: string;
}) {
  const follow = useContext(Navigation);
  const text = children ?? node.name;
  if (node.phase) return <b>{children ?? "项目阶段 · " + node.name}</b>;
  if (!follow) return <b>{text}</b>;
  return (
    <button
      type="button"
      className="peekLink"
      data-peek={node.id}
      onClick={(e) => follow(node, e.currentTarget)}
      aria-label={"查看特性 · " + path}
      aria-describedby={describedBy}
      title={"查看 " + path}
      aria-haspopup="dialog"
    >
      <span>{text}</span>
      <ChevronRight size={15} />
    </button>
  );
}
export function FeaturePeekProvider({ children }: { children: ReactNode }) {
  const ctx = usePlan();
  const { destination, show, back } = useDialogDestination<
    Target & { group: string; viewer: string }
  >();
  return (
    <Navigation.Provider
      value={(node, button) =>
        show({ ...target(node), group: ctx.s.id, viewer: ctx.s.me.id }, button)
      }
    >
      {children}
      {destination &&
        ctx.s.id === destination.group &&
        ctx.s.me.id === destination.viewer && (
          <Context.Provider value={{ ...ctx, saveError: undefined }}>
            <FeaturePeek origin={destination} close={back} />
          </Context.Provider>
        )}
    </Navigation.Provider>
  );
}

// A feature can occur both directly and through several ancestors. The
// endpoints survive renames and insertions, unlike the row's position.
function linkOrigin(button: HTMLButtonElement) {
  return button.closest<HTMLElement>("[data-peek-edge]")?.dataset.peekEdge;
}

function FeaturePeek({ origin, close }: { origin: Target; close: () => void }) {
  const { s } = usePlan();
  type Entry = Target & {
    anchor?: { id: string; edge?: string; offset: number; scroll: number };
  };
  const [trail, navigate] = useState<Entry[]>([origin]);
  const body = useRef<HTMLDivElement>(null);
  const current = trail[trail.length - 1];
  const plan = useMemo(() => groupSchedule(s.data), [s.data]);
  const node = plan.graph.nodes.get(current.id);
  const labels = useMemo(
    () => dependencyLabels(plan.graph.sources, node?.project.marks ?? []),
    [plan, node?.project.marks],
  );
  const previous =
    trail.length > 1
      ? plan.graph.nodes.get(trail[trail.length - 2].id)
      : undefined;
  const previousName = previous ? labels.path(previous.id, true) : "已移除";
  // The dialog stays mounted across hops. Restore the exact trigger even if
  // a colleague's update has changed the height of the rows above it.
  useLayoutEffect(() => {
    const dialog = body.current?.closest("dialog");
    if (!dialog?.open) return;
    const a = current.anchor;
    const top = dialog.getBoundingClientRect().top;
    const link =
      a &&
      Array.from(
        dialog.querySelectorAll<HTMLButtonElement>("[data-peek]"),
      ).find((b) => b.dataset.peek === a.id && linkOrigin(b) === a.edge);
    dialog.scrollTop = a?.scroll ?? 0;
    if (link && a)
      dialog.scrollTop += link.getBoundingClientRect().top - top - a.offset;
    (link ?? body.current)?.focus({ preventScroll: true });
  }, [current]);
  function follow(next: Node, button: HTMLButtonElement) {
    const seen = trail.findIndex(
      (v) => v.id === next.id && v.project === next.project.id,
    );
    if (seen >= 0) return navigate(trail.slice(0, seen + 1));
    const dialog = button.closest("dialog")!;
    const anchor = {
      id: next.id,
      edge: linkOrigin(button),
      offset:
        button.getBoundingClientRect().top - dialog.getBoundingClientRect().top,
      scroll: dialog.scrollTop,
    };
    navigate([...trail.slice(0, -1), { ...current, anchor }, target(next)]);
  }
  return (
    <Navigation.Provider value={follow}>
      <Dialog
        title={trail.length > 1 ? "特性详情 · 只读" : "特性详情"}
        close={close}
        wide
      >
        <div
          className="body featurePeek"
          ref={body}
          tabIndex={-1}
          aria-label={node ? labels.path(node.id) : "特性不可用"}
        >
          {node && node.project.id === current.project ? (
            <SavedFeature node={node} plan={plan} labels={labels} />
          ) : (
            <p className="hint" role="alert">
              该特性已删除或已移出原项目，无法查看详情。请返回原位置继续编辑。
            </p>
          )}
        </div>
        <footer className="peekFooter">
          {trail.length > 1 ? (
            <button
              type="button"
              className="peekPrev"
              title={"上一个 · " + previousName}
              onClick={() => navigate(trail.slice(0, -1))}
            >
              <ArrowLeft size={16} />
              <span className="ell">上一个 · {previousName}</span>
            </button>
          ) : (
            <span>只读 · 已保存的计划</span>
          )}
          <button type="button" className="primary push" onClick={close}>
            <CornerUpLeft size={16} />
            返回原位置
          </button>
        </footer>
      </Dialog>
    </Navigation.Provider>
  );
}
function SavedFeature({
  node,
  plan,
  labels,
}: {
  node: Node;
  plan: ReturnType<typeof groupSchedule>;
  labels: ReturnType<typeof dependencyLabels>;
}) {
  const { m, s, showRest } = usePlan();
  const { graph, dates } = plan;
  const items = node.leaves.map((t) => m.items.get(t.id)!);
  const range = dates.get(node.id)!;
  const owners = [...new Set(items.map((i) => i.task.owner))];
  const total = fmt(items.reduce((sum, i) => sum + i.task.days, 0));
  const conflicts = items.filter((i) => m.errors.has(i.task.id)).length;
  const source = projectBaseline(s, node.project);
  const entry = baselineNode(source, node.id);
  const sourceLabel =
    source &&
    (source.revision === node.project.review?.original ? "立项" : "批准") +
      "基线 V" +
      source.revision;
  const release = releaseDates(
    items,
    source?.calendar ?? s.data.calendar,
    entry?.release ?? "",
  );
  const info = delivery(
    items,
    !!conflicts,
    today(),
    source?.calendar ?? s.data.calendar,
    entry?.due ?? "",
  );
  const partial = !!node.feature && !!items.length && !range.due;
  const incoming = graph.rules(node.id);
  const rules = incoming.filter((r) => !r.source.phase);
  const phaseRules = incoming.filter((r) => r.source.phase);
  const lineage = graph.lineage(node.id);
  const downstream = lineage.flatMap((n) => graph.outgoing.get(n.id) ?? []);
  const originLabel = pathLabeler(lineage);
  function via(origin: Source, downstream = false) {
    if (origin.id === node.id) return "";
    const name = labels.path(origin.id, !originLabel(origin).repeated);
    return (downstream ? " · 通过" : " · 继承自") + quoteLabel(name);
  }
  const marks = lineage.flatMap((origin) => {
    const { milestoneId } = origin.value;
    if (!milestoneId) return [];
    return [{ id: origin.id, text: labels.mark(milestoneId) + via(origin) }];
  });
  const deadlines = graph.deadlines(node.id, s.data.calendar);
  const path = lineage
    .slice(1)
    .reverse()
    .map((n) => n.name);
  const bounds = items.flatMap((i) => (i.end ? [i.start, i.end] : [])).sort();
  const from = bounds[0],
    to = bounds.at(-1);
  const axis =
    from && to
      ? dateWindow(
          { first: from, count: diff(to, from) + 1 },
          showRest ? null : s.data.calendar,
        )
      : null;
  const delta = range.due ? varianceLabel(info) : "";
  return (
    <>
      <section className="peekHero">
        <div className="peekPath">
          <FolderOpen size={16} />
          <span>{[node.project.name, ...path].join(" / ")}</span>
        </div>
        <div className="peekHeading">
          <h3>{labels.path(node.id, true)}</h3>
          <span>
            {node.kind} · {node.feature ? "汇总" : "执行项"}
          </span>
        </div>
        <div className="peekStats">
          <div>
            <span>
              {items.some((i) => i.task.mode) ? "最早开始" : "首次投入"}
            </span>
            <b>{range.first || "待确定"}</b>
          </div>
          <div>
            <span>{info.actual ? "实际完成" : "预计交期"}</span>
            <b>{range.due || "待确定"}</b>
          </div>
          <div>
            <span>总工作量</span>
            <b>{node.task ? taskMeasure(node.task) : total + " 人日"}</b>
          </div>
        </div>
        <div className="peekSigns">
          {(partial || !conflicts || info.actual) && (
            <b>{partial ? "排期不完整" : info.label}</b>
          )}
          {node.task?.locked && (
            <span>
              <LockKeyhole size={13} />
              排期锁定
            </span>
          )}
          {items.some((i) => i.task.delivery) && (
            <span>
              开发准出 {range.release || "待确定"}
              {release.baseline &&
                " · 基线 " + release.baseline + " " + varianceLabel(release)}
            </span>
          )}
          {entry && !info.baseline && (
            <span>
              {entry.relation === "added" ? "基线后新增" : "基线未排期"}
            </span>
          )}
          {info.baseline && (
            <span>
              {sourceLabel} · {info.baseline} {delta}
            </span>
          )}
          {!!conflicts && <span className="red">{conflicts} 项人力冲突</span>}
        </div>
      </section>
      <section>
        <h4>执行负责人</h4>
        <div className="peekOwners">
          {owners.map((id) => {
            const person = m.people.get(id);
            return (
              <span key={id}>
                <Avatar p={person} size={23} />
                {m.memberNames.get(id) || "未指派"}
              </span>
            );
          })}
          {!owners.length && "暂无执行项"}
        </div>
      </section>
      <section>
        <h4>
          <Clock3 size={16} />
          {node.feature ? "下级排期 · " + items.length + " 项" : "投入排期"}
        </h4>
        {items.map((i) => (
          <Booking
            key={i.task.id}
            item={i}
            node={graph.nodes.get(i.task.id)!}
            labels={labels}
            child={!!node.feature}
            axis={axis}
          />
        ))}
        {!items.length && <p>暂无可排期的执行项</p>}
      </section>
      {(!!deadlines.length || !!phaseRules.length) && (
        <section>
          <h4>项目阶段</h4>
          {phaseRules.map((r) => (
            <Edge
              key={JSON.stringify([r.target.id, r.id])}
              rule={r}
              path={labels.path(r.source.id)}
              via={via(r.target)}
            />
          ))}
          {deadlines.map((d) => (
            <p key={d.target.id}>
              阶段截止 · {d.source.project.name} /{" "}
              {labels.path(d.source.id, true)} · {d.date}
              {d.advance > 0 && " · 提前 " + d.advance + " 工作日"}
              {via(d.target)}
            </p>
          ))}
        </section>
      )}
      <section>
        <h4>
          <GitBranch size={16} />
          依赖关系
        </h4>
        {marks.map((mark) => (
          <p key={mark.id}>里程碑 · {mark.text}</p>
        ))}
        {!rules.length && !downstream.length && !marks.length && (
          <p>暂无前置或后续依赖</p>
        )}
        {rules.map((r) => (
          <Edge
            key={JSON.stringify(["in", r.target.id, r.id])}
            rule={r}
            path={labels.path(r.source.id)}
            via={via(r.target)}
          />
        ))}
        {downstream.map((r) => (
          <Edge
            key={JSON.stringify(["out", r.target.id, r.id])}
            rule={r}
            path={labels.path(r.target.id)}
            via={via(r.source, true)}
            downstream
          />
        ))}
      </section>
    </>
  );
}

function Booking({
  item,
  node,
  labels,
  child,
  axis,
}: {
  item: Item;
  node: Node;
  labels: ReturnType<typeof dependencyLabels>;
  child: boolean;
  axis: ReturnType<typeof dateWindow> | null;
}) {
  const { m } = usePlan();
  const { task, slots } = item;
  const errors = m.errors.get(task.id);
  const start = item.start;
  return (
    <div className="peekBooking">
      {child && (
        <div className="peekBookingHead">
          <FeatureLink node={node} path={labels.path(node.id)}>
            {labels.path(node.id, true)}
          </FeatureLink>
          <span>
            {taskOwner(task, m.memberNames.get(task.owner))} ·{" "}
            {taskMeasure(task)}
          </span>
        </div>
      )}
      <div className="peekBookingHead">
        <span>{item.end ? start + " 至 " + item.end : "未排期"}</span>
        <span>
          {task.mode
            ? task.mode === "unknown"
              ? "暂无估算"
              : "不占人力"
            : item.variable
              ? "逐日投入"
              : task.rate + " 人日 / 工作日"}
        </span>
      </div>
      {!task.mode && !!item.end && axis && !!axis.dates.length && (
        <svg
          viewBox={"0 0 " + axis.dates.length + " 1"}
          className="peekLoad"
          aria-hidden="true"
          preserveAspectRatio="none"
        >
          <path
            d={slots
              .map(
                (x) => "M" + axis.position(x.day) + " 1v-" + x.load + "h1V1Z",
              )
              .join("")}
          />
        </svg>
      )}
      {start && slots[0] && start !== slots[0].day && (
        <p>
          首次投入 {slots[0].day} · 前 {item.timeline.indexOf(slots[0])}{" "}
          个工作日暂停
        </p>
      )}
      {task.delivery && (
        <p>
          开发 {fmt(task.days - task.delivery.repair)} 人日 · 修复预留{" "}
          {task.delivery.repair} 人日
          <br />
          预计准出 {item.release || "待排期"}{" "}
          {task.delivery.actual && " · 实际准出 " + task.delivery.actual}
        </p>
      )}
      {task.actual && <p>实际完成 {task.actual}</p>}
      {errors?.length && (
        <p className="red">
          人力冲突 {errors.length} 天 · 首日 {errors[0].day}
        </p>
      )}
    </div>
  );
}
function Edge({
  rule,
  path,
  via,
  downstream = false,
}: {
  rule: Rule;
  path: string;
  via: string;
  downstream?: boolean;
}) {
  const related = downstream ? rule.target : rule.source;
  const details = useId();
  return (
    <div
      className="peekRule"
      data-peek-edge={JSON.stringify([rule.source.id, rule.target.id])}
    >
      <span>{related.phase ? "阶段" : downstream ? "后续" : "前置"}</span>
      <div>
        <FeatureLink node={related} path={path} describedBy={details}>
          {path}
        </FeatureLink>
        <p id={details}>
          {related.phase &&
            related.phase.from + " 至 " + related.phase.to + " · "}
          {rule.gate && "开发准出 · "}
          {relationLabels[rule.type]}（{rule.type}） ·{" "}
          {rule.lag ? "间隔 " + rule.lag + " 工作日" : "无额外间隔"}
          {via}
        </p>
      </div>
    </div>
  );
}
