import { useState, type MouseEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { labelSearchKey } from "../domain/names";
import { Select } from "./common";
import "./WorkListPage.css";

export const PAGE_SIZE = 40;

export function WorkListPage({
  subject,
  query,
  setQuery,
  count,
  overlap,
  children,
}: {
  subject: "依赖" | "风险原因" | "上级前置" | `${string}的投入`;
  query: string;
  setQuery: (query: string) => void;
  count: number;
  overlap?: boolean;
  children: (offset: number) => ReactNode;
}) {
  const [requestedPage, setPage] = useState(1);
  const text = labelSearchKey(query);
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(requestedPage, pages);
  const offset = (page - 1) * PAGE_SIZE;
  // Text-only rows have no action button to bring them into keyboard reach.
  const focusList = subject !== "依赖" && count > 0;
  function search(value: string) {
    setQuery(value);
    setPage(1);
  }
  function turnPage(e: MouseEvent<HTMLButtonElement>, next: number) {
    // The button at the end of the list is about to become disabled.
    if (next === 1 || next === pages)
      e.currentTarget.parentElement?.querySelector("select")?.focus();
    setPage(next);
  }
  return (
    <div
      className="studioRelationBrowser"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing || !query) return;
        e.preventDefault();
        search("");
        e.currentTarget.querySelector("input")?.focus();
      }}
    >
      <div className="studioRelationTools">
        <div className="search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label={"搜索" + subject}
            placeholder={
              subject === "风险原因"
                ? "搜索原因或日期"
                : subject === "上级前置"
                  ? "搜索前置或上级名称"
                  : "搜索任务、路径或编号"
            }
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <div className="studioRelationPager">
          <small role="status">
            {text ? "匹配" : overlap ? "重叠" : "共"} {count} 条
          </small>
          <button
            type="button"
            className="btn"
            aria-label={"上一页" + subject}
            disabled={page === 1}
            onClick={(e) => turnPage(e, page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <Select
            aria-label={subject + "页码"}
            data-initial-focus={
              (subject === "依赖" &&
                window.matchMedia("(pointer:coarse)").matches) ||
              undefined
            }
            value={page}
            onChange={(e) => setPage(Number(e.target.value))}
          >
            {Array.from({ length: pages }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1} / {pages}
              </option>
            ))}
          </Select>
          <button
            type="button"
            className="btn"
            aria-label={"下一页" + subject}
            disabled={page === pages}
            onClick={(e) => turnPage(e, page + 1)}
          >
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        className="studioRelationRows"
        role={focusList ? "region" : undefined}
        aria-label={focusList ? subject + "列表" : undefined}
        tabIndex={focusList ? 0 : undefined}
        key={JSON.stringify([page, text])}
      >
        {!count && (
          <p>
            {subject === "依赖"
              ? "没有匹配的依赖，请更换任务名称或编号。"
              : "没有匹配的" + subject + "，请更换关键词。"}
          </p>
        )}
        {children(offset)}
      </div>
    </div>
  );
}
