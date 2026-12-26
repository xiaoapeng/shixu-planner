import React, { createContext, useContext, useEffect, useRef } from "react";
import { ChevronDown, X } from "lucide-react";
import {
  fmt,
  type State,
  type Project,
  type Data,
  type Model,
  type Person,
} from "../domain/plan";
export type Popup = { kind: string; id?: string; sub?: string; at?: string };
export type View = "时间轴" | "特性树" | "项目人力" | "人力管理" | "工作日历";
export type Filter = "全部特性" | "未排期" | "未指派" | "人力冲突";
export type Scale = "日" | "月" | "全局";
export type Ctx = {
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
    action: string,
    mutate: (d: Data) => void,
    keep?: boolean,
  ) => Promise<boolean>;
  notify: (text: string) => void;
  jump: (id: string, date?: string) => void;
  setView: (v: View) => void;
  project: (id: string) => void;
  selectGroup: (id: string, join?: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  units: () => void;
  unit: string;
  amount: (n: number) => string;
  filter: Filter;
  setFilter: (v: Filter) => void;
  query: string;
  setQuery: (v: string) => void;
  anchor: string;
  setAnchor: (d: string) => void;
  scale: Scale;
  setScale: (v: Scale) => void;
  focus: string;
  clearFocus: () => void;
  full: boolean;
  toggleFull: () => void;
  undo: () => void;
  undoable: boolean;
};
export const Context = createContext<Ctx>(null!);
export const usePlan = () => useContext(Context);
export async function api(op: string, b: Record<string, unknown> = {}) {
  const response = await fetch("/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json", "x-shixu": "1" },
    body: JSON.stringify({ op, ...b }),
  });
  const value: any = await response.json();
  if (!response.ok)
    throw Object.assign(Error(value.error || "请求失败"), {
      status: response.status,
    });
  return value;
}
export function Avatar({ p, size = 26 }: { p?: Person; size?: number }) {
  return (
    <span
      title={p?.name || "未指派"}
      className={"avatar c" + (p?.color ?? 7)}
      style={{ width: size, height: size, fontSize: Math.max(12, size * 0.46) }}
    >
      {p?.name.slice(0, 1) || "?"}
    </span>
  );
}
export function Dialog({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={wide ? "wide" : ""}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button
            type="button"
            className="icon"
            onClick={close}
            aria-label="关闭"
          >
            <X />
          </button>
        </header>
        {children}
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
export const amount = (n: number, months: boolean) =>
  fmt(n, months) + (months ? " 人月" : " 人天");
export function Unit() {
  const { unit, units } = usePlan();
  return (
    <button
      className="plain"
      onClick={units}
      title="切换人天 / 人月（21.75 人天）"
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
