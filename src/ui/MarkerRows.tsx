import { useLayoutEffect, useRef, useState } from "react";
import { Flag, Layers3, Plus, X } from "lucide-react";
import { add, validDate, work, type Mark, type Project } from "../domain/plan";
import { uid } from "../runtime";
import { Colors, usePlan } from "./common";
import {
  suggestDate,
  parseMarkers,
  markerError,
  type MarkerKind,
} from "./markerDraft";
import "./MarkerRows.css";

export function MarkerRows({
  kind,
  project,
  rows,
  change,
  can,
  standalone = false,
  disabled = false,
}: {
  kind: MarkerKind;
  project: Project;
  rows: Mark[];
  change: (rows: Mark[], discrete?: boolean) => void;
  can: boolean;
  standalone?: boolean;
  disabled?: boolean;
}) {
  const { s, open } = usePlan();
  const phase = kind === "phase";
  const title = phase ? "阶段" : "里程碑";
  const saved = phase ? project.phases : project.marks;
  const calendar = s.data.calendar;
  const host = useRef<HTMLElement>(null);
  const nextFocus = useRef("");
  const [palette, show] = useState("");
  const [pasteError, report] = useState("");
  function paste(e: React.ClipboardEvent<HTMLInputElement>, index: number) {
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\n\r]/.test(text)) return;
    e.preventDefault();
    if (disabled || !can) return;
    const parsed = parseMarkers(text);
    if (typeof parsed === "string") {
      report(parsed);
      return;
    }
    if (!parsed.length) return;
    const start = rows[index];
    if (
      start.name.trim() &&
      (e.currentTarget.selectionStart !== 0 ||
        e.currentTarget.selectionEnd !== start.name.length)
    ) {
      report("请在空白名称栏粘贴，或先选中待替换的完整名称");
      return;
    }
    const inserted: Mark[] = [];
    for (const entry of parsed) {
      const current = inserted.length
        ? {
            id: uid(),
            color: (saved.length + rows.length + inserted.length - 1) % 8,
            date:
              entry.date ??
              suggestDate(
                kind,
                project,
                [...rows.filter((v) => v.id !== start.id), ...inserted],
                calendar,
              ),
          }
        : start;
      inserted.push({ ...current, ...entry });
    }
    report("");
    nextFocus.current = inserted.at(-1)!.id;
    change(
      [...rows.slice(0, index), ...inserted, ...rows.slice(index + 1)],
      true,
    );
  }
  useLayoutEffect(() => {
    if (!nextFocus.current) return;
    const target = host.current?.querySelector<HTMLInputElement>(
      '[data-new-marker="' + nextFocus.current + '"] input',
    );
    nextFocus.current = "";
    target?.focus({ preventScroll: true });
    target?.closest(".newMarker")?.scrollIntoView({ block: "nearest" });
  }, [rows]);
  function append() {
    const blank = rows.find((v) => !v.name.trim());
    if (blank) {
      host.current
        ?.querySelector<HTMLInputElement>(
          '[data-new-marker="' + blank.id + '"] input',
        )
        ?.focus();
      return;
    }
    const id = uid();
    nextFocus.current = id;
    show("");
    change(
      [
        ...rows,
        {
          id,
          name: "",
          date: suggestDate(kind, project, rows, calendar),
          color: (saved.length + rows.length) % 8,
        },
      ],
      true,
    );
  }
  const count = rows.filter((v) => v.name.trim()).length;
  const starts = phase
    ? [...saved, ...rows.filter((v) => v.name.trim())]
        .map((v) => v.date)
        .filter(validDate)
        .sort()
    : [];
  return (
    <section className="markerSection" ref={host} aria-label={title + "列表"}>
      {!standalone && (
        <div className="markerHeading">
          {phase ? <Layers3 /> : <Flag />}
          <strong>{phase ? "项目阶段" : title}</strong>
          {!!count && <span>待添加 {count}</span>}
          {can && (
            <button
              type="button"
              disabled={disabled}
              className="plain blue push"
              aria-label={"添加" + title}
              onClick={append}
            >
              <Plus />
              添加{title}
            </button>
          )}
        </div>
      )}
      {!!rows.length && (
        <fieldset className="newMarkers" disabled={!can || disabled}>
          <small>
            {phase ? "日期为阶段开始日。" : ""}
            按回车键新增一行，也可粘贴多行名称或「名称」「日期」两列数据。名称为空的行不会保存。
          </small>
          {pasteError && (
            <small role="alert" className="markerError">
              {pasteError}
            </small>
          )}
          {rows.map((row, i) => {
            const patch = (value: Partial<Mark>) => {
              report("");
              change(
                rows.map((v) => (v.id === row.id ? { ...row, ...value } : v)),
              );
            };
            const issue = markerError(kind, project, rows, row);
            const next = starts.find((d) => d > row.date);
            const end = next ? add(next, -1) : project.to;
            const valid = validDate(row.date);
            const previous =
              phase && row.name.trim()
                ? saved.find(
                    (v) => v.date === starts[starts.indexOf(row.date) - 1],
                  )
                : undefined;
            return (
              <div key={row.id} className="newMarker" data-new-marker={row.id}>
                <div className="markerFields">
                  {phase ? (
                    <button
                      type="button"
                      aria-label={"第" + (i + 1) + "个阶段颜色"}
                      aria-expanded={palette === row.id}
                      className={"markerColor c" + row.color}
                      title="选择阶段颜色"
                      onClick={() => show(palette === row.id ? "" : row.id)}
                    >
                      <i />
                    </button>
                  ) : (
                    <i className="markerGem" />
                  )}
                  <input
                    aria-label={title + "名称"}
                    placeholder={title + "名称"}
                    maxLength={80}
                    value={row.name}
                    enterKeyHint="next"
                    autoFocus={standalone && i === 0}
                    onChange={(e) => patch({ name: e.target.value })}
                    onPaste={(e) => paste(e, i)}
                    onKeyDown={(e) => {
                      if (
                        e.key !== "Enter" ||
                        e.nativeEvent.isComposing ||
                        e.keyCode === 229
                      )
                        return;
                      e.preventDefault();
                      if (!row.name.trim() || e.repeat) return;
                      if (issue) {
                        e.currentTarget.parentElement
                          ?.querySelector<HTMLInputElement>("input[type=date]")
                          ?.focus();
                        return;
                      }
                      const following = e.currentTarget
                        .closest(".newMarker")
                        ?.nextElementSibling?.querySelector("input");
                      if (following) following.focus();
                      else append();
                    }}
                  />
                  <input
                    type="date"
                    aria-label={phase ? "阶段开始日期" : "里程碑日期"}
                    aria-invalid={!!issue}
                    value={row.date}
                    onChange={(e) => patch({ date: e.target.value })}
                    min={phase && row.name.trim() ? project.from : "2000-01-01"}
                    max={phase && row.name.trim() ? project.to : "2099-12-31"}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label={"移除第" + (i + 1) + "个" + title + "草稿"}
                    disabled={standalone && rows.length === 1}
                    onClick={() =>
                      change(
                        rows.filter((v) => v.id !== row.id),
                        true,
                      )
                    }
                  >
                    <X />
                  </button>
                </div>
                {phase && palette === row.id && (
                  <Colors
                    value={row.color}
                    onChange={(color) => {
                      patch({ color });
                      show("");
                    }}
                  />
                )}
                {issue ? (
                  <small role="alert" className="markerError">
                    {issue}
                  </small>
                ) : (
                  valid && (
                    <small>
                      {!work(row.date, calendar) && "休息日 · "}
                      {phase
                        ? "至 " +
                          end +
                          (next ? "（下一阶段前一天）" : "（项目结束）")
                        : row.date < project.from || row.date > project.to
                          ? "在项目周期外"
                          : ""}
                      {previous &&
                        " · 「" +
                          previous.name +
                          "」将于 " +
                          add(row.date, -1) +
                          " 结束"}
                    </small>
                  )
                )}
              </div>
            );
          })}
          <button
            className="plain blue moreMarkers"
            type="button"
            onClick={append}
          >
            <Plus />
            继续添加{title}
          </button>
        </fieldset>
      )}
      {!standalone &&
        [...saved]
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((v) => (
            <button
              className="listRow"
              type="button"
              key={v.id}
              onClick={() => open(kind, v.id)}
            >
              {phase ? (
                <i className={"markerDot c" + v.color} />
              ) : (
                <i className="markerGem" />
              )}
              {v.name}
              <small className="push">{v.date}</small>
            </button>
          ))}
    </section>
  );
}
