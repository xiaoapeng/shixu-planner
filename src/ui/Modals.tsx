import React, { useState, useEffect } from "react";
import {
  ChevronRight,
  Plus,
  KeyRound,
  ShieldCheck,
  Download,
  Upload,
  Check,
  Copy,
  Building2,
  LogOut,
  TriangleAlert,
  Trash2,
  BookOpen,
  Users,
} from "lucide-react";
import {
  usePlan,
  Dialog,
  api,
  Select,
  ErrorLine,
  Avatar,
  download,
} from "./common";
import { Editor } from "./Editors";
import { key, type Member, type Cell } from "../domain/plan";
export function Groups({
  select,
  close,
  active,
  admin,
}: {
  select: (id: string, join: boolean) => Promise<void>;
  close?: () => void;
  active?: string;
  admin?: () => void;
}) {
  const [groups, G] = useState<any[]>([]),
    [err, E] = useState("");
  useEffect(() => {
    api("list")
      .then((v) => G(v.groups))
      .catch((e) => E(e.message));
  }, []);
  const content = (
    <div className="body">
      <p className="hint">
        工作组共享项目与人力池。首次加入默认只读，由管理员分配编辑权限。
      </p>
      {groups.map((g) => (
        <button
          className="listRow"
          key={g.id}
          onClick={() => select(g.id, !g.joined).catch((e) => E(e.message))}
        >
          <Building2 />
          {g.name}
          <small className="push">
            {g.id === active ? "当前组" : g.joined ? "进入" : "加入"}
          </small>
          <ChevronRight />
        </button>
      ))}
      {admin && (
        <button className="plain blue" onClick={admin}>
          <Plus />
          创建工作组
        </button>
      )}
      <ErrorLine text={err} />
    </div>
  );
  return close ? (
    <Dialog title="选择工作组" close={close}>
      {content}
    </Dialog>
  ) : (
    <div className="boot">
      <img width="44" src="/favicon.svg" alt="" />
      <h1>加入工作组</h1>
      <section className="panel">{content}</section>
    </div>
  );
}
function Grant({ user }: { user: Member }) {
  const { s, refresh } = usePlan();
  const [manager, M] = useState(user.manager),
    [projects, P] = useState(user.projects),
    [msg, S] = useState("");
  return (
    <div className="grant">
      <strong>{user.name}</strong>
      <small> · {user.id.slice(-8)}</small>
      <label className="check">
        <input
          type="checkbox"
          checked={manager}
          onChange={(e) => M(e.target.checked)}
        />
        组管理者（全部项目、人力池和日历）
      </label>
      {!manager && (
        <div className="chips">
          {s.data.projects.map((p) => (
            <label className="check" key={p.id}>
              <input
                type="checkbox"
                checked={projects.includes(p.id)}
                onChange={(e) =>
                  P(
                    e.target.checked
                      ? [...projects, p.id]
                      : projects.filter((id) => id !== p.id),
                  )
                }
              />
              {p.name}
            </label>
          ))}
        </div>
      )}
      <div className="flex">
        <button
          className="btn"
          onClick={async () => {
            try {
              await api("grant", {
                group: s.id,
                id: user.id,
                revision: s.revision,
                projects,
                manager,
              });
              await refresh();
              S("已保存");
            } catch (e: any) {
              S(e.message);
            }
          }}
        >
          应用权限
        </button>
        <small>{msg}</small>
      </div>
    </div>
  );
}
function Tokens() {
  const { s } = usePlan();
  const [items, I] = useState<any[]>([]),
    [name, N] = useState(""),
    [scope, S] = useState("read"),
    [days, D] = useState(30),
    [secret, K] = useState(""),
    [err, E] = useState(""),
    [copied, C] = useState(false);
  const list = () =>
    api("tokens")
      .then((x) => I(x.tokens))
      .catch((e) => E(e.message));
  useEffect(() => {
    list();
  }, []);
  return (
    <div className="body">
      <p className="hint">
        供 AI Skill 调用项目接口。读写权限跟随你的组内授权，管理员 Token
        还可管理组与授权。托管私有站点另需平台访问凭据。
      </p>
      {secret ? (
        <div className="note">
          <strong>请立即保存，只显示一次</strong>
          <textarea
            readOnly
            value={secret}
            onFocus={(e) => e.target.select()}
          />
          <div className="flex">
            <button
              className="btn"
              onClick={() =>
                navigator.clipboard
                  .writeText(secret)
                  .then(() => C(true))
                  .catch(() => E("请手动复制"))
              }
            >
              <Copy />
              {copied ? "已复制" : "复制 Token"}
            </button>
            <button className="plain" onClick={() => K("")}>
              我已保存
            </button>
          </div>
        </div>
      ) : (
        <form
          className="fields"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const x = await api("mint", { name, scope, days });
              K(x.key);
              C(false);
              N("");
              E("");
              list();
            } catch (e: any) {
              E(e.message);
            }
          }}
        >
          <label>
            用途
            <input
              value={name}
              required
              maxLength={60}
              placeholder="如：研发排期助手"
              onChange={(e) => N(e.target.value)}
            />
          </label>
          <div className="two">
            <label>
              权限
              <Select value={scope} onChange={(e) => S(e.target.value)}>
                <option value="read">只读</option>
                <option value="write">组内读写</option>
                {s.admin && <option value="admin">管理员</option>}
              </Select>
            </label>
            <label>
              有效期
              <Select value={days} onChange={(e) => D(+e.target.value)}>
                {[1, 7, 30, 90].map((n) => (
                  <option value={n} key={n}>
                    {n} 天
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <button className="primary">
            <KeyRound />
            创建 Token
          </button>
        </form>
      )}
      <ErrorLine text={err} />
      {items.map((x) => (
        <div className="listRow" key={x.id}>
          <div>
            {x.name}
            <br />
            <small>
              {x.scope} · {new Date(x.expiry).toLocaleString("zh-CN")} 到期
            </small>
          </div>
          <button
            className="plain red push"
            onClick={async () => {
              if (confirm("确认撤销 " + x.name + "？"))
                try {
                  I((await api("revoke", { id: x.id })).tokens);
                } catch (e: any) {
                  E(e.message);
                }
            }}
          >
            撤销
          </button>
        </div>
      ))}
      <a href="/api-guide.md" download className="plain blue">
        <Download />
        下载 AI 接口说明
      </a>
      <small>接口地址　{location.origin}/api/plan</small>
    </div>
  );
}
export function Modals() {
  const {
    s,
    p,
    m,
    modal: { kind, id, at },
    open,
    jump,
    selectGroup,
    manager,
    change,
    refresh,
    notify,
  } = usePlan();
  const [err, E] = useState(""),
    [name, N] = useState(""),
    [pending, setPending] = useState<any>(null);
  const close = () => open();
  if (["task", "feature", "project", "person", "phase", "mark"].includes(kind))
    return <Editor />;
  if (kind === "groups")
    return (
      <Groups
        select={selectGroup}
        active={s.id}
        close={close}
        admin={() => open(s.admin ? "admin" : "unlock")}
      />
    );
  if (["conflicts", "allConflicts", "cell"].includes(kind)) {
    const cells =
      kind === "cell"
        ? [m.cells.get(key(id!, at!))!].filter(Boolean)
        : kind === "allConflicts"
          ? m.conflicts
          : id
            ? m.errors.get(id) || []
            : m.conflicts.filter((c) =>
                c.items.some((x) => x.item.project.id === p.id),
              );
    return (
      <Dialog
        title={
          kind === "cell"
            ? "当日投入明细"
            : "人力冲突 · " + cells.length + " 人次"
        }
        close={close}
        wide
      >
        <div className="body">
          {!cells.length && <p>没有超载记录。</p>}
          {cells.map((c) => (
            <section className="conflict" key={c.person.id + c.day}>
              <div className="flex">
                <Avatar p={c.person} />
                <strong>{c.person.name}</strong>
                {c.day}
                <strong className={"push " + (c.used > c.limit ? "red" : "")}>
                  {c.used} / {c.limit} 人天
                </strong>
              </div>
              {c.items.map(({ item, load }) => (
                <button
                  className="listRow"
                  key={item.task.id}
                  onClick={() => jump(item.task.id, c.day)}
                >
                  <span className={"chip c" + item.feature.color}>
                    {item.project.name}
                  </span>
                  {item.task.name}
                  <small className="push">{load} 人天</small>
                  <ChevronRight />
                </button>
              ))}
            </section>
          ))}
        </div>
      </Dialog>
    );
  }
  if (kind === "tokens")
    return (
      <Dialog title="AI 接入 · 个人 Token" close={close}>
        <Tokens />
      </Dialog>
    );
  if (kind === "unlock" || (kind === "admin" && !s.admin))
    return (
      <Dialog title={s.setup ? "设置管理员密码" : "管理员验证"} close={close}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            if (s.setup && d.get("password") !== d.get("repeat"))
              return E("两次输入不一致");
            try {
              await api("unlock", { password: d.get("password") });
              await refresh();
              open("admin");
            } catch (e: any) {
              E(e.message);
            }
          }}
        >
          <div className="body">
            <p className="hint">
              {s.setup
                ? "首次启用，请设置站点级管理员密码并妥善保存。"
                : "验证后可管理组与项目授权，会话有效期为 30 分钟。"}
            </p>
            <input
              required
              minLength={10}
              maxLength={128}
              type="password"
              name="password"
              placeholder="管理员密码，至少 10 位"
              autoComplete={s.setup ? "new-password" : "current-password"}
            />
            {s.setup && (
              <input
                required
                type="password"
                name="repeat"
                placeholder="再次输入"
                autoComplete="new-password"
              />
            )}
            <ErrorLine text={err} />
            <button className="primary">
              <ShieldCheck />
              进入管理员系统
            </button>
          </div>
        </form>
      </Dialog>
    );
  if (kind === "admin")
    return (
      <Dialog title="管理员系统" close={close} wide>
        <div className="body">
          <div className="flex">
            <strong>{s.name}</strong>
            <button className="plain blue" onClick={() => open("groups")}>
              切换组
            </button>
            <button
              className="plain push"
              onClick={async () => {
                await api("logout");
                await refresh();
                close();
              }}
            >
              <LogOut />
              退出管理
            </button>
          </div>
          <form
            className="flex"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const v = await api("create", { name });
                await selectGroup(v.id);
                open("admin");
              } catch (e: any) {
                E(e.message);
              }
            }}
          >
            <input
              required
              value={name}
              onChange={(e) => N(e.target.value)}
              placeholder="新组名称"
            />
            <button className="btn">
              <Plus />
              创建组
            </button>
          </form>
          <ErrorLine text={err} />
          <strong>用户编辑权限</strong>
          <small>未勾选的项目仅允许查看，成员需先加入本组。</small>
          {s.members.map((x) => (
            <Grant key={x.id} user={x} />
          ))}
          <button className="plain blue" onClick={() => open("tokens")}>
            <KeyRound />
            管理 AI Token
          </button>
          {process.env.NEXT_PUBLIC_PORTABLE !== "true" && (
            <a className="plain blue" href="/api/source" download>
              <Download />
              下载移植源码与文档
            </a>
          )}
        </div>
      </Dialog>
    );
  if (kind === "history")
    return (
      <Dialog title="变更记录" close={close}>
        <div className="body">
          {!s.history.length && <p>尚无变更</p>}
          {s.history.map((x, i) => (
            <div key={i} className="event">
              <strong>{x.action}</strong>
              <small>
                {x.by} ·{" "}
                {new Date(x.at).toLocaleString("zh-CN", {
                  timeZone: "Asia/Shanghai",
                })}
              </small>
            </div>
          ))}
        </div>
      </Dialog>
    );
  if (kind === "account")
    return (
      <Dialog title="账号与数据" close={close}>
        <div className="body">
          <h2>{s.me.name}</h2>
          <small>
            {s.name} ·{" "}
            {manager
              ? "组管理者"
              : s.me.projects.length
                ? "项目编辑者"
                : "只读成员"}{" "}
            · 版本 {s.revision}
          </small>
          <button className="listRow" onClick={() => open("tokens")}>
            <KeyRound />
            AI 接入与个人 Token
            <ChevronRight className="push" />
          </button>
          <button
            className="listRow"
            onClick={() => open(s.admin ? "admin" : "unlock")}
          >
            <ShieldCheck />
            管理员系统
            <ChevronRight className="push" />
          </button>
          <button
            className="listRow"
            onClick={() =>
              download(
                "shixu-" + s.id + "-" + s.revision + ".json",
                JSON.stringify({ version: 1, data: s.data }, null, 2),
              )
            }
          >
            <Download />
            导出组数据（JSON）
          </button>
          {manager && (
            <label className="listRow">
              <Upload />从 JSON 恢复组数据
              <input
                type="file"
                hidden
                accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file)
                    try {
                      const v = JSON.parse(await file.text());
                      if (
                        v.version !== 1 ||
                        !v.data?.projects ||
                        !v.data.people ||
                        !v.data.calendar
                      )
                        throw Error();
                      setPending({ ...v.data, sourceRevision: s.revision });
                      E("");
                    } catch {
                      E("无效的时序数据文件");
                    }
                }}
              />
            </label>
          )}
          {pending && (
            <div className="note">
              <p>
                将用 {pending.projects.length} 个项目、{pending.people.length}{" "}
                名成员及日历替换当前组业务数据。请先导出备份。
              </p>
              <button
                className="primary danger"
                onClick={async () => {
                  if (s.revision !== pending.sourceRevision)
                    return E("工作组已变化，请重新选择文件并核对");
                  if (
                    !(await change("恢复组数据", (d) =>
                      Object.assign(d, pending),
                    ))
                  )
                    E("恢复失败，请核对文件");
                }}
              >
                确认覆盖
              </button>
            </div>
          )}
          <ErrorLine text={err} />
        </div>
      </Dialog>
    );
  return (
    <Dialog title="时序使用指南" close={close}>
      <div className="body help">
        <strong>从工作组开始</strong>
        <p>
          示例组包含三个虚构项目。点顶部盾牌设置管理员密码，创建正式组，再到人力管理添加成员。点击项目名可新建和切换项目。
        </p>
        <strong>拖动与排期</strong>
        <p>
          拖动色条改期，也可从左侧拖特性名至日期。点击色条编辑，方向键逐工作日移动。双击空白行按日期新建。工具栏的行排列按钮可合并不重叠的任务。
        </p>
        <strong>工作量与冲突</strong>
        <p>
          3 人天 ÷ 0.5 每日投入 = 6
          个工作日。超载不阻止保存，点击冲突查看具体日期和项目。点底部人天切换人月，1
          人月折合 21.75 人天。
        </p>
        <strong>协作与 AI</strong>
        <p>
          成员加入组后默认只读。每 2.5
          秒检查一次版本。点击头像可备份、导入或创建个人 Token。
        </p>
        <button className="plain blue" onClick={() => open("tokens")}>
          <KeyRound />
          AI 接入与 Token
        </button>
      </div>
    </Dialog>
  );
}
