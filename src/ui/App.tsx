"use client";
import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  ChevronDown,
  Users,
  CalendarDays,
  ChartGantt,
  CloudCheck,
  CloudOff,
  ShieldCheck,
  Plus,
  History,
  SlidersHorizontal,
  Network,
  Box,
  Check,
  Layers3,
  HelpCircle,
  Building2,
  FolderPlus,
  RefreshCw,
} from "lucide-react";
import {
  analyze,
  add,
  today,
  type State,
  type Data,
  type Project,
  week,
} from "../domain/plan";
import {
  Context,
  api,
  Avatar,
  amount,
  usePlan,
  type Popup,
  type View,
  type Ctx,
  type Filter,
  type Scale,
} from "./common";
import { Schedule } from "./Schedule";
import { People, Calendar, ProjectPeople } from "./Reports";
import { Modals, Groups } from "./Modals";
const blank: Project = {
  id: "",
  name: "暂无项目",
  features: [],
  phases: [],
  marks: [],
  from: "",
  to: "",
};
const tabs = ["时间轴", "特性树", "项目人力"] as const;
function Top({ offline, saving }: { offline: boolean; saving: boolean }) {
  const { s, open, view, setView } = usePlan();
  return (
    <header className="top">
      <div className="brand">
        <img src="/favicon.svg" alt="" width="36" />
        时序
      </div>
      <span className="divider" />
      <button
        className="plain team"
        onClick={() => open("groups")}
        title="选择工作组"
      >
        <Building2 />
        {s.name}
        <ChevronDown size={15} />
      </button>
      <nav>
        {(["项目排期", "人力管理", "工作日历"] as const).map((v, i) => {
          const I = [ChartGantt, Users, CalendarDays][i];
          return (
            <button
              key={v}
              onClick={() => setView(i === 0 ? "时间轴" : (v as View))}
              className={
                (
                  i === 0
                    ? !["人力管理", "工作日历"].includes(view)
                    : view === v
                )
                  ? "active"
                  : ""
              }
            >
              <I />
              {v}
            </button>
          );
        })}
      </nav>
      <div className="right">
        <span className={"synced" + (offline ? " error" : "")}>
          {offline ? <CloudOff /> : <CloudCheck />}
          {offline ? "重连中" : saving ? "保存中" : "已同步"}
        </span>
        <span className="divider" />
        <button
          className="icon"
          title="变更记录"
          aria-label="变更记录"
          onClick={() => open("history")}
        >
          <History />
        </button>
        <button
          className="icon"
          title="使用帮助"
          aria-label="使用帮助"
          onClick={() => open("help")}
        >
          <HelpCircle />
        </button>
        <button
          className={"icon " + (s.admin ? "blue" : "")}
          title="管理员系统"
          aria-label="管理员系统"
          onClick={() => open(s.admin ? "admin" : "unlock")}
        >
          <ShieldCheck />
        </button>
        <button
          className="user"
          onClick={() => open("account")}
          title={s.me.name}
        >
          {s.me.name[0].toUpperCase()}
        </button>
      </div>
    </header>
  );
}
function ProjectHead() {
  const { s, p, edit, manager, view, open, project, setView, m } = usePlan();
  const [menu, set] = useState(false);
  const people = s.data.people.filter((x) =>
    p.features.some((f) => f.tasks.some((t) => t.owner === x.id)),
  );
  return (
    <>
      <div className="heading">
        <div className="popupbase">
          <button className="projectName" onClick={() => set(!menu)}>
            <span className="projectIcon">
              <Box size={23} />
            </span>
            <h1>{p.name}</h1>
            <ChevronDown />
          </button>
          {menu && (
            <>
              <div className="dismiss" onClick={() => set(false)} />
              <div className="menu projects">
                <small>组内项目</small>
                {s.data.projects.map((q) => (
                  <button
                    key={q.id}
                    onClick={() => {
                      project(q.id);
                      set(false);
                    }}
                  >
                    <Box />
                    {q.name}
                    {q.id === p.id && <Check className="blue push" />}
                  </button>
                ))}
                {manager && (
                  <button
                    className="blue line"
                    onClick={() => {
                      open("project");
                      set(false);
                    }}
                  >
                    <Plus />
                    新建项目
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        {p.id && (
          <span className="status">
            {today() < p.from ? "未开始" : today() > p.to ? "已到期" : "进行中"}
          </span>
        )}
        {!edit && <small>只读</small>}
        <div className="right">
          {people.length > 0 && (
            <button
              className="avatars"
              onClick={() => setView("项目人力")}
              title="查看项目人力"
            >
              {people.slice(0, 4).map((x) => (
                <Avatar key={x.id} p={m.people.get(x.id)} size={32} />
              ))}
              {people.length > 4 && <span>+{people.length - 4}</span>}
            </button>
          )}
          {p.id && (
            <button className="btn" onClick={() => open("project", p.id)}>
              <SlidersHorizontal />
              项目设置
            </button>
          )}
          {edit && p.id && (
            <button
              className="primary"
              onClick={() => open(p.features.length ? "task" : "feature")}
            >
              <Plus />
              新建特性
            </button>
          )}
          {!p.id && manager && (
            <button className="primary" onClick={() => open("project")}>
              <FolderPlus />
              新建项目
            </button>
          )}
        </div>
      </div>
      {p.id && (
        <div className="subnav">
          {tabs.map((v, i) => {
            const Icon = [ChartGantt, Network, Users][i];
            return (
              <button
                key={v}
                onClick={() => setView(v)}
                className={view === v ? "active" : ""}
              >
                <Icon />
                {v}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
export default function App() {
  const [s, setS] = useState<State | null>(null),
    [pid, setPid] = useState(""),
    [view, setScreen] = useState<View>("时间轴"),
    [modal, setModal] = useState<Popup>({ kind: "" }),
    [msg, tell] = useState(""),
    [fail, setFail] = useState(""),
    [choose, setChoose] = useState(false);
  const [months, swap] = useState(false),
    [saving, saveFlag] = useState(false),
    [offline, off] = useState(false),
    [previous, prev] = useState<{ rev: number; data: Data } | null>(null);
  const [filter, setFilter] = useState<Filter>("全部特性"),
    [query, setQuery] = useState(""),
    [anchor, setAnchor] = useState(""),
    [scale, setScale] = useState<Scale>("日"),
    [focus, highlight] = useState(""),
    [full, fuller] = useState(false);
  const busy = useRef(false),
    epoch = useRef(0),
    timer = useRef<any>(null);
  const now = useRef<State | null>(null);
  const m = useMemo(
    () => analyze(s?.data || { projects: [], people: [], calendar: {} }),
    [s],
  );
  const p =
    s?.data.projects.find((x) => x.id === pid) || s?.data.projects[0] || blank;
  function notify(t: string) {
    clearTimeout(timer.current);
    tell(t);
    timer.current = setTimeout(() => tell(""), 4800);
  }
  function open(kind = "", id?: string, sub?: string, at?: string) {
    setModal({ kind, id, sub, at });
  }
  function receive(x: State) {
    now.current = x;
    setS(x);
    off(false);
  }
  function reset() {
    setQuery("");
    setFilter("全部特性");
    highlight("");
    setAnchor("");
    setScale("日");
  }
  function project(id: string) {
    setPid(id);
    reset();
    open();
  }
  function setView(v: View) {
    setScreen(v);
    fuller(false);
    open();
  }
  async function selectGroup(id: string, join = false) {
    const ticket = ++epoch.current;
    const x = await api(join ? "join" : "read", { group: id });
    if (ticket !== epoch.current) return;
    receive(x);
    prev(null);
    setChoose(false);
    project(x.data.projects[0]?.id || "");
    setView("时间轴");
    localStorage.setItem("sx-group", id);
  }
  async function init() {
    setFail("");
    try {
      const { groups } = await api("list");
      const g =
        groups.find(
          (x: any) => x.joined && x.id === localStorage.getItem("sx-group"),
        ) || groups.find((x: any) => x.joined);
      if (g) await selectGroup(g.id);
      else setChoose(true);
    } catch (e: any) {
      setFail(e.message);
    }
  }
  useEffect(() => {
    swap(localStorage.getItem("sx-unit") === "months");
    init();
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") fuller(false);
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, []);
  async function refresh() {
    const x = now.current;
    if (!x || busy.current) return;
    const ticket = epoch.current;
    try {
      const newer = await api("poll", {
        group: x.id,
        revision: x.revision,
        admin: x.admin,
        setup: x.setup,
      });
      if (ticket !== epoch.current || busy.current || x !== now.current) return;
      off(false);
      if (!newer.same) {
        receive(newer);
        if (newer.revision !== x.revision)
          notify("已同步 · " + (newer.history[0]?.action || "最新修改"));
      }
    } catch {
      off(true);
    }
  }
  useEffect(() => {
    const fn = () => {
      if (!document.hidden) refresh();
    };
    const id = setInterval(fn, 2500);
    window.addEventListener("focus", fn);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", fn);
    };
  }, []);
  if (!s) {
    if (choose) return <Groups select={selectGroup} />;
    return (
      <div className="boot">
        <img width="52" alt="" src="/favicon.svg" />
        <h1>时序</h1>
        {fail ? (
          <>
            <p>{fail}</p>
            <button className="btn" onClick={init}>
              <RefreshCw />
              重新连接
            </button>
            {fail === "请先登录" && (
              <a href="/signin-with-chatgpt?return_to=/" target="_top">
                登录
              </a>
            )}
          </>
        ) : (
          <small>正在加载工作组…</small>
        )}
      </div>
    );
  }
  const { manager } = s.me,
    edit = manager || s.me.projects.includes(p.id);
  const change: Ctx["change"] = async (action, mutate, keep = false) => {
    if (busy.current) return false;
    if (now.current !== s) {
      notify("排期已更新，请重新操作");
      return false;
    }
    busy.current = true;
    saveFlag(true);
    epoch.current++;
    try {
      const data = structuredClone(s.data);
      mutate(data);
      const x = await api("save", {
        group: s.id,
        data,
        revision: s.revision,
        action,
      });
      prev(
        action === "撤销上次修改" ? null : { data: s.data, rev: x.revision },
      );
      receive(x);
      if (!keep) open();
      notify(action + " · 已保存");
      return true;
    } catch (e: any) {
      notify(e.message);
      if (e.status === 409) {
        open();
        receive(await api("read", { group: s.id }));
      }
      return false;
    } finally {
      busy.current = false;
      saveFlag(false);
    }
  };
  function jump(id: string, date?: string) {
    const i = m.items.get(id);
    if (!i) return;
    project(i.project.id);
    setView("时间轴");
    highlight(id);
    const d = date || i.start || i.project.from;
    setAnchor(add(d, -((week(d) + 6) % 7)));
  }
  const undoable = previous?.rev === s.revision;
  function undo() {
    if (undoable)
      change("撤销上次修改", (d) => Object.assign(d, previous!.data));
  }
  const ctx: Ctx = {
    s,
    p,
    m,
    edit,
    manager,
    view,
    months,
    modal,
    open,
    change,
    notify,
    jump,
    setView,
    project,
    selectGroup,
    refresh,
    units: () => {
      localStorage.setItem("sx-unit", months ? "days" : "months");
      swap(!months);
    },
    unit: months ? "人月" : "人天",
    amount: (n) => amount(n, months),
    filter,
    setFilter,
    query,
    setQuery,
    anchor,
    setAnchor,
    scale,
    setScale,
    focus,
    clearFocus: () => highlight(""),
    full,
    toggleFull: () => fuller(!full),
    undo,
    undoable,
  };
  return (
    <Context.Provider value={ctx}>
      <div className={"app" + (full ? " full" : "")}>
        <Top offline={offline} saving={saving} />
        <main>
          {view === "人力管理" ? (
            <People />
          ) : view === "工作日历" ? (
            <Calendar />
          ) : (
            <>
              <ProjectHead />
              {!p.id ? (
                <div className="empty panel">
                  <Layers3 size={36} />
                  <h2>这个组还没有项目</h2>
                  <p>
                    {manager
                      ? "先创建项目，再添加 L2 和 L3 特性。"
                      : "请联系组管理者创建项目。"}
                  </p>
                </div>
              ) : view === "项目人力" ? (
                <ProjectPeople />
              ) : (
                <Schedule key={p.id} />
              )}
            </>
          )}
        </main>
      </div>
      {modal.kind && <Modals key={[modal.kind, modal.id, modal.sub].join()} />}
      {msg && (
        <div className="toast" role="status" onClick={() => tell("")}>
          {msg}
          {undoable && !modal.kind && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                undo();
              }}
            >
              撤销
            </button>
          )}
        </div>
      )}
    </Context.Provider>
  );
}
