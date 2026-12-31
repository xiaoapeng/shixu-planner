import { issueMarkdown, type IssueDraft } from "../integrations/issues";
import { useLayoutEffect, useRef, useState } from "react";
import { Copy, Maximize2, Minimize2 } from "lucide-react";
import { DESCRIPTION_LIMIT } from "../domain/plan";
import { renderDescription } from "./markdown";
import "./Description.css";

type Change = (s?: string) => void;

function DocumentInput({
  value,
  change,
  onFailure,
}: {
  value: string;
  change: Change;
  onFailure: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef({ change, onFailure });
  const echo = useRef(value);
  const [seed, reset] = useState({ value });
  const [loading, load] = useState(true);
  useLayoutEffect(() => {
    latest.current = { change, onFailure };
    // Local typing keeps its selection and undo history. A replacement from
    // another user or conflict resolution starts a fresh editor history.
    if (value !== echo.current) {
      echo.current = value;
      reset({ value });
    }
  }, [value, change, onFailure]);
  useLayoutEffect(() => {
    const root = document.createElement("div");
    host.current!.appendChild(root);
    let current = true;
    const mounted = import("./MarkdownInput").then(({ mountDocument }) => {
      if (!current) return;
      return mountDocument(root, seed.value, (text) => {
        // A cleared rich-text paragraph can serialize as a lone newline.
        if (text === "\n" && !seed.value) text = "";
        if (!current || text === echo.current) return;
        echo.current = text;
        latest.current.change(text || undefined);
      });
    });
    mounted.then(
      () => {
        if (current) load(false);
      },
      () => {
        if (current) latest.current.onFailure();
      },
    );
    return () => {
      current = false;
      root.remove();
      void mounted.then(
        (destroy) => destroy?.(),
        () => {},
      );
    };
  }, [seed]);
  return (
    <div className="mdWriting" ref={host} aria-busy={loading}>
      {loading && <p className="hint">正在加载文档编辑器…</p>}
    </div>
  );
}

export function Description({
  draft,
  can,
  change,
  expanded,
  expand,
}: {
  draft: IssueDraft;
  can: boolean;
  change: Change;
  expanded: boolean;
  expand: (button: HTMLButtonElement | null) => void;
}) {
  const value = draft.markdown;
  const [copied, feedback] = useState("");
  const [mode, select] = useState<"文档" | "源码" | "预览">("文档");
  const [failed, fail] = useState(false);
  const preview = !can || mode === "预览";
  const over = value.length - DESCRIPTION_LIMIT;
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const dialog = panel.current?.closest("dialog");
    if (!dialog || !expanded) return;
    dialog.setAttribute("data-writing", "");
    dialog.scrollTop = 0;
    const viewport = window.visualViewport;
    function fit() {
      if (!viewport || viewport.scale !== 1) return;
      dialog?.style.setProperty("--writing-height", viewport.height + "px");
    }
    fit();
    viewport?.addEventListener("resize", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      dialog.removeAttribute("data-writing");
      dialog.style.removeProperty("--writing-height");
    };
  }, [expanded]);
  return (
    <section
      ref={panel}
      className={"mdEditor" + (expanded ? " mdExpanded" : "")}
      aria-label="特性描述编辑器"
    >
      <div className="mdModes">
        {can ? (
          <div className="segments">
            {(["文档", "源码", "预览"] as const).map((v) => (
              <button
                type="button"
                key={v}
                aria-pressed={mode === v}
                className={mode === v ? "on" : ""}
                onClick={() => {
                  fail(false);
                  select(v);
                }}
              >
                {v}
              </button>
            ))}
          </div>
        ) : (
          <strong>特性描述 · 只读</strong>
        )}
        {expanded && (
          <strong className="ell">{draft.summary || "特性描述"}</strong>
        )}
        <button
          type="button"
          className="icon push"
          aria-label={expanded ? "收起编辑器" : "展开编辑器"}
          title={expanded ? "收起，返回表单保存" : "展开编辑器"}
          onClick={(event) => expand(expanded ? null : event.currentTarget)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div className="mdCanvas">
        {preview ? (
          value ? (
            <article
              className="mdPreview"
              dangerouslySetInnerHTML={{ __html: renderDescription(value) }}
            />
          ) : (
            <p className="hint">暂无描述</p>
          )
        ) : mode === "源码" ? (
          <textarea
            aria-label="Markdown 源码"
            className="mdSource"
            value={value}
            onChange={(e) => change(e.currentTarget.value || undefined)}
            spellCheck={false}
            placeholder={"## 目标\n说明要解决的问题…\n\n## 验收标准\n- "}
          />
        ) : (
          <DocumentInput
            value={value}
            change={change}
            onFailure={() => {
              fail(true);
              select("源码");
            }}
          />
        )}
      </div>
      <div className="mdActions">
        <button
          className="plain blue"
          type="button"
          disabled={!draft.summary}
          title="复制名称和 Markdown 原文"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(issueMarkdown(draft));
              feedback("已复制标题和描述");
            } catch {
              feedback("复制失败，请手动选中并复制所需内容");
            }
          }}
        >
          <Copy />
          复制工单草稿
        </button>
        {can && (
          <small className={over > 0 ? "red" : ""}>
            {value.length} / {DESCRIPTION_LIMIT}
          </small>
        )}
        {expanded && (
          <button type="button" className="btn" onClick={() => expand(null)}>
            返回表单
          </button>
        )}
      </div>
      {over > 0 && (
        <span role="alert" className="error">
          已超出 {over} 个字符，请精简后保存。
        </span>
      )}
      {failed && (
        <span role="status">
          文档编辑器加载失败，已保留原文，可继续编辑源码。
        </span>
      )}
      {copied && <small role="status">{copied}</small>}
    </section>
  );
}
