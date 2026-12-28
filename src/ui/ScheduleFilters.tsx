import { useState, useRef } from "react";
import { createPortal } from "react-dom";
import { Check, Search, SlidersHorizontal, X } from "lucide-react";
import {
  filterItems,
  toggleOption,
  type Filter,
  type ScheduleRow,
  type Dimension,
} from "../domain/scheduleFilters";
import { Dialog, usePlan } from "./common";
import { duplicateNames } from "./Binding";
import "./ScheduleFilters.css";

type Props = {
  tasksOnly: boolean;
  rows: ScheduleRow[];
  total: number;
  matched: number;
  change: (next: Filter, text: string) => void;
};
const labels: Record<Dimension, string> = {
  completion: "完成情况",
  schedule: "排期",
  owner: "负责人",
  flags: "风险与保护",
  type: "事项类型",
  progress: "执行反馈",
};
function useOptions(rows: ScheduleRow[], tasksOnly: boolean) {
  const { s, view, filter, edit } = usePlan();
  const duplicates = duplicateNames(s.data.people);
  const owners = new Set(rows.map((r) => r.owner));
  const options: Record<Dimension, string[]> = {
    completion: ["未完成", "已完成"],
    schedule: ["已排期", "未排期", ...(s.resources ? ["待估算"] : [])],
    owner: [
      "",
      ...s.data.people
        .filter((p) => owners.has(p.id) || filter.owner?.includes(p.id))
        .map((p) => p.id),
    ],
    flags: [
      "人力冲突",
      "已逾期",
      ...(s.planning ? ["前置冲突", "依赖待定", "锁定排期"] : []),
    ],
    type: s.resources
      ? [
          "工作",
          "事件",
          "等待",
          ...(view === "时间轴" && !tasksOnly ? ["公共投入"] : []),
        ]
      : [],
    progress:
      s.work && (edit || s.work.person)
        ? [
            "未开始",
            "进行中",
            "受阻",
            "待验收",
            ...new Set(
              rows
                .map((r) => r.progress)
                .filter(
                  (v): v is string =>
                    !!v && !["未开始", "进行中", "受阻", "待验收"].includes(v),
                ),
            ),
          ]
        : [],
  };
  const names = new Map(
    s.data.people.map((p) => [
      p.id,
      duplicates.has(p.name) ? p.name + " · " + p.id : p.name,
    ]),
  );
  function label(key: Dimension, v: string) {
    if (key !== "owner") return v;
    return v ? (names.get(v) ?? "已移除成员") : "未指派";
  }
  return { options, label };
}

export function ScheduleFilters({
  tasksOnly,
  rows,
  matched,
  total,
  change,
}: Props) {
  const { filter, query, view, s, edit } = usePlan();
  const [open, show] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { options, label } = useOptions(rows, tasksOnly);
  const fields = Object.keys(labels) as Dimension[];
  const count = Object.values(filter).flat().length + Number(!!query.trim());
  function close() {
    show(false);
    trigger.current?.focus({ preventScroll: true });
  }
  const toggle = (field: Dimension, value: string) =>
    change(toggleOption(filter, field, value), query);
  return (
    <>
      <div className="filterMenu">
        <button
          className={"plain" + (count ? " blue" : "")}
          ref={trigger}
          aria-haspopup="dialog"
          aria-label="筛选"
          aria-expanded={open}
          onClick={() => show(true)}
        >
          <SlidersHorizontal />
          筛选{!!count && <span className="filterCount">{count}</span>}
        </button>
      </div>
      {open &&
        createPortal(
          <Dialog title="筛选特性" close={close} wide>
            <div className="filterBody">
              <div className="search">
                <Search size={17} />
                <input
                  autoFocus={!window.matchMedia("(pointer: coarse)").matches}
                  aria-label="搜索特性"
                  placeholder="名称、描述或成员"
                  value={query}
                  onChange={(e) => change(filter, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing)
                      close();
                  }}
                />
                {query && (
                  <button
                    className="icon"
                    aria-label="清除搜索"
                    onClick={() => change(filter, "")}
                  >
                    <X />
                  </button>
                )}
              </div>
              <p className="hint">
                同一维度满足任一条件即可，不同维度须同时满足。各选项的数量已考虑其他维度的筛选条件。
              </p>
              {fields.map((field) => {
                const values = [
                  ...new Set([...options[field], ...(filter[field] ?? [])]),
                ];
                if (!values.length) return null;
                const counts = new Map<string, number>();
                for (const row of filterItems(rows, filter, field)) {
                  const value = row[field];
                  for (const v of Array.isArray(value) ? value : [value])
                    if (v !== undefined)
                      counts.set(v, (counts.get(v) ?? 0) + 1);
                }
                return (
                  <section
                    className="facet"
                    data-dimension={field}
                    key={field}
                    aria-label={labels[field]}
                  >
                    <div className="facetTitle">
                      <strong>{labels[field]}</strong>
                      {field === "progress" && !edit && s.work?.person && (
                        <small>仅本人</small>
                      )}
                      {filter[field]?.length && (
                        <button
                          className="plain blue"
                          onClick={() => {
                            const next = { ...filter };
                            delete next[field];
                            change(next, query);
                          }}
                        >
                          清除{labels[field]}
                        </button>
                      )}
                    </div>
                    <div className="facetOptions">
                      {values.map((value) => {
                        const selected = !!filter[field]?.includes(value);
                        const title = label(field, value);
                        return (
                          <button
                            key={value}
                            aria-label={title}
                            aria-pressed={selected}
                            onClick={() => toggle(field, value)}
                          >
                            {selected && <Check size={14} />}
                            <span>{title}</span>
                            <small>{counts.get(value) ?? 0}</small>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
              {(view === "特性树" || tasksOnly) &&
                filter.type?.includes("公共投入") && (
                  <p className="hint">
                    {tasksOnly
                      ? "关闭「仅执行项」即可查看公共投入。"
                      : "公共投入仅在时间轴中展示。"}
                  </p>
                )}
            </div>
            <footer className="filterFooter">
              <button
                className="plain"
                disabled={!count}
                onClick={() => change({}, "")}
              >
                全部清除
              </button>
              <strong role="status">
                {matched} / {total} 项
              </strong>
              <button className="primary" onClick={close}>
                完成筛选
              </button>
            </footer>
          </Dialog>,
          document.body,
        )}
    </>
  );
}

export function SelectedFilters({
  tasksOnly,
  rows,
  matched,
  total,
  change,
}: Props) {
  const { filter, query } = usePlan();
  const { label } = useOptions(rows, tasksOnly);
  if (!query.trim() && !Object.keys(filter).length) return null;
  return (
    <div className="filterSummary">
      <strong>
        {matched} / {total} 项
      </strong>
      <div>
        {query.trim() && (
          <button onClick={() => change(filter, "")} aria-label="移除关键词">
            <span>搜索「{query.trim()}」</span>
            <X />
          </button>
        )}
        {(Object.keys(filter) as Dimension[]).flatMap((field) =>
          filter[field]?.map((value) => {
            const text = label(field, value);
            return (
              <button
                key={field + ":" + value}
                onClick={() =>
                  change(toggleOption(filter, field, value), query)
                }
                aria-label={"移除" + labels[field] + " · " + text}
              >
                <span>{text}</span>
                <X />
              </button>
            );
          }),
        )}
      </div>
      <button className="plain blue" onClick={() => change({}, "")}>
        清空
      </button>
    </div>
  );
}
