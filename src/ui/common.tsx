import { handleUndo } from "./shortcuts";
import React, { createContext, useContext, useEffect, useRef } from "react";
import { ChevronDown, Upload, X } from "lucide-react";
import {
  fmt,
  type State,
  type Project,
  type Data,
  type Model,
  type Person,
} from "../domain/plan";
export type ConflictOrigin = {
  owner: string;
  task: string;
  day: string;
  daily: boolean;
  scroll: number;
};
export type Popup = {
  kind: string;
  id?: string;
  sub?: string;
  at?: string;
  origin?: ConflictOrigin;
};
export type View =
  | "我的任务"
  | "时间轴"
  | "特性树"
  | "项目人力"
  | "项目复盘"
  | "人力管理"
  | "工作日历";
import type { Filter } from "../domain/scheduleFilters";
import type { StudioSubmission } from "./studio/storage";
export type { Filter };
export type Scale = "日" | "月" | "全局";
// Bind automatic adjustments to the day used to calculate the preview.
// The same dialog can also submit unrelated manual edits.
export type PlanChange = string | { action: string; previewDay: string };
export type DraftRecovery = {
  studio?: StudioSubmission & { key: string };
  hasPendingWrite?: boolean;
  pending?: (writeId: string, cascade?: [string, string][]) => void;
  retry?: () => void;
  reconcile: (confirmed: boolean) => boolean;
};
export type Ctx = {
  day: string;
  saving: boolean;
  saveError?: string;
  clearSaveError: () => void;
  s: State;
  p: Project;
  m: Model;
  edit: boolean;
  manager: boolean;
  view: View;
  months: boolean;
  modal: Popup;
  open: (kind?: string, id?: string, sub?: string, at?: string) => void;
  change: (
    request: PlanChange,
    mutate: (d: Data) => void,
    keep?: boolean,
    operation?: "publish" | "snapshot" | "restore",
    recovery?: DraftRecovery,
  ) => Promise<boolean>;
  parkStudio: () => void;
  verifyStudioVersion: () => Promise<"same" | "updated" | "unavailable">;
  resumeStudio: (
    key: string,
    confirmed: (submission: StudioSubmission) => void,
  ) => ReadonlySet<string>;
  workAction: (
    input: import("../domain/execution").WorkAction,
  ) => Promise<boolean>;
  notify: (text: string) => void;
  jump: (id: string, date?: string, origin?: ConflictOrigin) => void;
  conflictDay?: string;
  setView: (v: View) => void;
  project: (id: string) => void;
  selectGroup: (id: string, join?: boolean) => Promise<boolean>;
  refresh: () => Promise<void>;
  units: () => void;
  unit: string;
  amount: (n: number) => string;
  filter: Filter;
  setFilter: (v: Filter) => void;
  query: string;
  setQuery: (v: string) => void;
  anchor: string;
  spanDays: number;
  showRest: boolean;
  setShowRest: (v: boolean) => void;
  setAnchor: (d: string, count?: number) => void;
  scale: Scale;
  setScale: (v: Scale) => void;
  focus: string;
  clearFocus: () => void;
  locateTask: (id: string) => void;
  full: boolean;
  toggleFull: () => void;
  undo: () => void;
  redo?: () => void;
  undoable: boolean;
};
export const Context = createContext<Ctx>(null!);
export const usePlan = () => useContext(Context);
export { api } from "./api";
export function Avatar({ p, size = 26 }: { p?: Person; size?: number }) {
  const plan = usePlan();
  return (
    <span
      title={p ? (plan?.m.memberNames.get(p.id) ?? p.name) : "未指派"}
      className={"avatar c" + (p?.color ?? 7)}
      style={{ width: size, height: size, fontSize: Math.max(12, size * 0.46) }}
    >
      {(p && Array.from(p.name)[0]) || "?"}
    </span>
  );
}
// Dismiss the popover before a surrounding full-screen view handles Escape.
export function usePopupEscape(active: boolean, dismiss: () => void) {
  const trigger = useRef<HTMLButtonElement>(null);
  const close = React.useEffectEvent(dismiss);
  useEffect(() => {
    if (!active) return;
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.isComposing ||
        event.defaultPrevented ||
        document.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      close();
      trigger.current?.focus({ preventScroll: true });
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [active]);
  return trigger;
}

export function Dialog({
  title,
  children,
  close,
  pending,
  wide = false,
  planner = false,
  tabs,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
  pending?: boolean;
  wide?: boolean;
  planner?: boolean;
  tabs?: React.ReactNode;
}) {
  const saveError = usePlan()?.saveError;
  const ref = useRef<HTMLDialogElement>(null);
  const backdropPointer = useRef<number | null>(null);
  // Close before unmount so the browser can restore the invoking control.
  React.useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const heading = (
    <header>
      <div>
        <h2>{title}</h2>
        {saveError && (
          <small className="saveFailure" role="alert">
            {saveError}
          </small>
        )}
      </div>
      <button
        type="button"
        className="icon"
        disabled={pending}
        onClick={close}
        aria-label="关闭"
      >
        <X />
      </button>
    </header>
  );
  return (
    <dialog
      className={planner ? "planner" : wide ? "wide" : ""}
      ref={ref}
      aria-label={title}
      aria-busy={pending || undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) close();
      }}
      onPointerDownCapture={(e) => {
        backdropPointer.current =
          e.isPrimary && e.button === 0 && e.target === e.currentTarget
            ? e.pointerId
            : null;
      }}
      onPointerUpCapture={(e) => {
        if (
          e.pointerId !== backdropPointer.current ||
          e.target !== e.currentTarget
        )
          backdropPointer.current = null;
      }}
      onPointerCancelCapture={() => {
        backdropPointer.current = null;
      }}
      onClick={(e) => {
        const outside =
          backdropPointer.current !== null && e.target === e.currentTarget;
        backdropPointer.current = null;
        if (outside && !pending) close();
      }}
    >
      <div>
        {tabs ? (
          <div className="plannerHead">
            {heading}
            {tabs}
          </div>
        ) : (
          heading
        )}
        {pending === undefined ? (
          children
        ) : (
          <fieldset className="dialogControls" disabled={pending}>
            {children}
          </fieldset>
        )}
      </div>
    </dialog>
  );
}
export function Select({
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="select">
      <select {...props}>{children}</select>
      <ChevronDown size={15} />
    </span>
  );
}
export function FileButton({
  label,
  accept,
  className,
  disabled,
  onFile,
}: {
  label: string;
  accept: string;
  className: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <Upload />
        {label}
      </button>
      <input
        ref={input}
        hidden
        type="file"
        accept={accept}
        aria-label={label}
        disabled={disabled}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}
export function download(filename: string, body: string) {
  const url = URL.createObjectURL(
    new Blob([body], { type: "application/octet-stream" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Preserve the numeric contract of fmt() for calculations and API payloads.
export function monthValue(days: number) {
  const months = days / 21.75;
  if (months > 0 && months < 0.001) return "<0.001";
  if (months < 0 && months > -0.001) return ">−0.001";
  return String(fmt(days, true));
}
export const amount = (n: number, months: boolean) =>
  months ? monthValue(n) + " 人月" : fmt(n) + " 人日";
export function Unit() {
  const { unit, units } = usePlan();
  return (
    <button
      className="plain"
      onClick={units}
      title="切换人日与人月（1 人月 = 21.75 人日）"
    >
      {unit}
      <ChevronDown size={14} />
    </button>
  );
}
export function ErrorLine({ text }: { text: string }) {
  return text ? (
    <p className="error" role="alert">
      {text}
    </p>
  ) : null;
}
export function Colors({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="colors">
      {Array.from({ length: 8 }, (_, i) => (
        <button
          type="button"
          key={i}
          aria-label={
            ["蓝色", "紫色", "青色", "橙色", "粉色", "靛色", "绿色", "灰色"][i]
          }
          className={"c" + i + (i === value ? " selected" : "")}
          onClick={() => onChange(i)}
        />
      ))}
    </div>
  );
}

export function useUndo(
  undo?: () => void,
  redo?: () => void,
  root?: React.RefObject<HTMLElement | null>,
) {
  // Install the matching shortcut in the same commit as the visible button.
  React.useLayoutEffect(() => {
    if (!undo && !redo) return;
    const onKey = (e: KeyboardEvent) =>
      handleUndo(e, undo, redo, root?.current);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, root]);
}
