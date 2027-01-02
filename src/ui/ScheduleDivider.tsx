import React, { useState } from "react";
import { GripVertical } from "lucide-react";
import { trackDrag } from "./drag";

// Keep separate preferences so rotating a phone or shrinking a window never
// overwrites the desktop layout. Clamp for the current panel, not the screen.
export function useScheduleDivider(
  scroll: React.RefObject<HTMLDivElement | null>,
) {
  const [{ panel, viewport }, measure] = useState({ panel: 0, viewport: 0 });
  React.useLayoutEffect(() => {
    const el = scroll.current!;
    // The first ResizeObserver notification can arrive after the first paint.
    // Commit the actual breakpoint and column widths before restoring a row.
    const sync = () => {
      const panel = el.clientWidth,
        viewport = window.innerWidth;
      measure((old) =>
        old.panel === panel && old.viewport === viewport
          ? old
          : { panel, viewport },
      );
    };
    sync();
    const resize = new ResizeObserver(sync);
    resize.observe(el);
    return () => resize.disconnect();
  }, [scroll]);
  const narrow = panel < 700;
  const key = narrow ? "sx-side-narrow" : "sx-side";
  const min = narrow ? (viewport <= 680 ? 134 : 240) : 288;
  const max = Math.max(min, Math.min(narrow ? panel - 144 : panel - 350, 680));
  const fallback = narrow
    ? Math.min(184, Math.round(viewport * 0.4))
    : Math.min(366, Math.max(304, Math.round(panel * 0.235)));
  const limit = (value: number) =>
    Math.max(min, Math.min(Math.round(value), max));
  const [saved, setSaved] = useState(() => ({
    "sx-side": Number(localStorage.getItem("sx-side")),
    "sx-side-narrow": Number(localStorage.getItem("sx-side-narrow")),
  }));
  const [draft, setDraft] = useState<number>();
  const value = limit(draft ?? (saved[key] || fallback));
  function commit(next?: number) {
    const width = next === undefined ? 0 : limit(next);
    setSaved((previous) => ({ ...previous, [key]: width }));
    if (width) localStorage.setItem(key, String(width));
    else localStorage.removeItem(key);
  }
  const divider = (
    <div
      role="separator"
      aria-label="特性名称栏宽度"
      aria-orientation="vertical"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={value + " 像素"}
      title="拖动或按左右键调整名称栏宽度，双击或按回车恢复默认"
      tabIndex={0}
      className={"scheduleDivider" + (draft === undefined ? "" : " resizing")}
      onDoubleClick={() => commit()}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        switch (e.key) {
          case "ArrowLeft":
            commit(value - step);
            break;
          case "ArrowRight":
            commit(value + step);
            break;
          case "Home":
            commit(min);
            break;
          case "End":
            commit(max);
            break;
          case "Enter":
            commit();
            break;
          default:
            return;
        }
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        const start = e.clientX;
        const at = (x: number) => value + x - start;
        trackDrag(
          e,
          (x) => setDraft(at(x)),
          (x) => commit(at(x)),
          () => setDraft(undefined),
        );
      }}
    >
      <GripVertical size={16} />
    </div>
  );
  return {
    measured: panel > 0,
    split: !narrow,
    side: value,
    timeline: panel ? Math.max(1, panel - value) : 1100,
    divider,
  };
}
