import { useMemo, useState } from "react";
import { labelSearchKey } from "../../domain/names";
import { relationLabels } from "../../domain/relations";
import { WorkListPage, PAGE_SIZE } from "../WorkListPage";
import { dependencyTaskLabel } from "../taskLabels";
import type { Command, Studio } from "./draft";
import { wireKey } from "./studioWires";

export function Relations({
  ctx,
  pairs,
  fromTask,
  enabled,
  apply,
}: {
  ctx: Studio;
  pairs?: ReadonlySet<string>;
  fromTask?: boolean;
  enabled: boolean;
  apply: (c: Command) => void;
}) {
  const [query, setQuery] = useState("");
  const rows = useMemo(
    () => (pairs ? ctx.edges.filter((e) => pairs.has(wireKey(e))) : ctx.edges),
    [ctx.edges, pairs],
  );
  const paged = rows.length > PAGE_SIZE;
  const overlap = pairs && !fromTask && rows.length > 1;
  const text = paged ? labelSearchKey(query) : "";
  const searching = !!text;
  const { dependencyPath } = ctx;
  // Folded groups can connect the same few tasks thousands of times.
  // Build the index on the first keystroke, then reuse it while typing.
  const keys = useMemo(() => {
    const index = new Map<string, string>();
    if (!searching) return index;
    function add(id: string) {
      if (index.has(id)) return;
      const path = dependencyPath(id);
      const display = dependencyTaskLabel(path);
      const names = display === path ? path : path + " " + display;
      index.set(id, labelSearchKey(names + " " + id));
    }
    for (const edge of rows) {
      add(edge.id);
      add(edge.target);
    }
    return index;
  }, [dependencyPath, rows, searching]);
  const matches = useMemo(() => {
    if (!text) return rows;
    // A pasted row includes the arrow between its two task paths.
    const terms = text.split(" ").filter((term) => term !== "→");
    return rows.filter((e) => {
      const from = keys.get(e.id)!;
      const to = keys.get(e.target)!;
      return terms.every((term) => from.includes(term) || to.includes(term));
    });
  }, [rows, keys, text]);
  const list = (offset: number) => (
    <>
      {matches.slice(offset, offset + PAGE_SIZE).map((e, index) => {
        const from = dependencyTaskLabel(dependencyPath(e.id));
        const to = dependencyTaskLabel(dependencyPath(e.target));
        const rule =
          relationLabels[e.type as keyof typeof relationLabels] +
          (e.release ? " · 开发准出" : "") +
          (e.lag ? " · 间隔 " + e.lag + " 个工作日" : "") +
          (e.bad ? " · 需核对日期" : "");
        return (
          <div className="studioPair" key={wireKey(e)}>
            <div>
              <b>
                {from} → {to}
              </b>
              <small>{rule}</small>
            </div>
            {ctx.ranks.has(e.id) && (
              <button
                className="btn red"
                disabled={!enabled}
                aria-description={`第 ${offset + index + 1} 条依赖，前置任务 ${from}，后续任务 ${to}，${rule}`}
                onClick={() =>
                  apply({ kind: "unlink", id: e.id, target: e.target })
                }
              >
                解除依赖
              </button>
            )}
          </div>
        );
      })}
    </>
  );

  if (!paged)
    return (
      <>
        {overlap ? (
          <p>此处有 {rows.length} 条依赖线重叠。请核对前置和后续任务。</p>
        ) : (
          <p>
            箭头指向后续任务。新增依赖默认要求前置完成后的下一个工作日才能开工。跨项目和上级约束在原任务的依赖面板维护。
          </p>
        )}
        {!rows.length && (
          <p>暂时没有直接依赖。可在时间轴上拖动任务条末端圆点建立连接。</p>
        )}
        {list(0)}
      </>
    );

  return (
    <WorkListPage
      subject="依赖"
      query={query}
      setQuery={setQuery}
      count={matches.length}
      overlap={overlap}
    >
      {list}
    </WorkListPage>
  );
}
