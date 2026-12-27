import { AdminRecovery, Passwords } from "./Passwords";
import { Binding } from "./Binding";
import { FactoryReset, SignOut } from "./SignOut";
import { ReviewDialog } from "./ProjectReview";
import { Execution } from "./Execution";
import { OverheadEditor } from "./OverheadEditor";
import React, { useState, useEffect } from "react";
import {
  ChevronRight,
  Plus,
  KeyRound,
  ShieldCheck,
  Download,
  Upload,
  Copy,
  Building2,
  BookOpen,
  HelpCircle,
  LogOut,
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
import { Coordination } from "./Coordination";
import { AddChild, HierarchyDialog } from "./Hierarchy";
import { Decisions, Versions } from "./Decisions";
import { RiskDialog } from "./Dependencies";
import { Baselines } from "./Baselines";
import { FeaturePeekProvider } from "./FeaturePeek";
import { Editor } from "./Editors";
import { projectConflicts, key, type Member, type Data } from "../domain/plan";
function ReadmeLink() {
  if (process.env.NEXT_PUBLIC_PORTABLE !== "true") return null;
  return (
    <a className="listRow" href="/?docs=readme" target="_blank" rel="noopener">
      <BookOpen />
      项目说明（README）
      <ChevronRight className="push" />
    </a>
  );
}
export function Groups({
  select,
  close,
  active,
  admin,
}: {
  select: (id: string, join: boolean) => Promise<boolean>;
  close?: () => void;
  active?: string;
  admin?: () => void;
}) {
  const [local, setLocal] = useState(false);
  const [mobile, setMobile] =
    useState<import("../domain/plan").State["mobile"]>();
  const [groups, G] = useState<{ id: string; name: string; joined: boolean }[]>(
      [],
    ),
    [err, E] = useState("");
  useEffect(() => {
    api("list")
      .then((v) => {
        G(v.groups);
        setMobile(v.mobile);
        setLocal(!!v.localAccounts);
      })
      .catch((e) => E(e.message));
  }, []);
  const content = (
    <div className="body">
      <p className="hint">
        工作组共享项目与人力池。首次加入默认只读，由管理员分配编辑权限。
      </p>
      {mobile === "member" && (
        <a href="/login">使用邀请码加入其他组或切换账号</a>
      )}
      {(mobile || local) && (
        <>
          <Passwords admin={local} />
          <SignOut />
        </>
      )}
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
      <span
        aria-hidden="true"
        style={{
          display: "inline-block",
          width: 44,
          height: 44,
          background: "url(/favicon.svg) center / contain no-repeat",
        }}
      />
      <h1>加入工作组</h1>
      <section className="panel">{content}</section>
    </div>
  );
}
function Invite() {
  const { s } = usePlan();
  type Ticket = { inviteVersion: string; expiry: number; code?: string };
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [note, show] = useState("");
  const [busy, setBusy] = useState(false);
  const group = s.id;
  const code = ticket?.code;
  useEffect(() => {
    let active = true;
    api("inviteStatus", { group })
      .then((status) => {
        if (active) setTicket(status);
      })
      .catch((e) => {
        if (active) show(e.message);
      });
    return () => {
      active = false;
    };
  }, [group]);
  async function issue(op: "invite" | "cancelInvite" | "inviteStatus") {
    setBusy(true);
    show("");
    try {
      const args = {
        group,
        revision: s.revision,
        inviteVersion: ticket?.inviteVersion,
      };
      if (op === "cancelInvite") {
        await api("cancelInvite", args);
        setTicket({ inviteVersion: "", expiry: 0 });
        show("本组待使用的邀请码已撤销");
      } else if (op === "inviteStatus") {
        setTicket(await api("inviteStatus", { group }));
      } else {
        setTicket(await api("invite", args));
      }
    } catch (e) {
      if (e instanceof Error && "status" in e && e.status === 409)
        setTicket(null);
      show(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grant">
      <strong>邀请成员加入「{s.name}」</strong>
      <small>
        每组保留一个待使用的邀请码，24
        小时内有效。生成新码会替换旧码。注册后可查看本组全部项目，编辑权限需单独授予。
      </small>
      <div className="flex wrap">
        <button
          className="btn"
          disabled={busy || !ticket}
          onClick={() => issue("invite")}
        >
          {ticket?.inviteVersion ? "重新生成" : "生成邀请码"}
        </button>
        <button
          className="plain"
          disabled={busy || !ticket?.inviteVersion}
          onClick={() => issue("cancelInvite")}
        >
          撤销邀请码
        </button>
        {!ticket && note && (
          <button
            className="plain"
            disabled={busy}
            onClick={() => issue("inviteStatus")}
          >
            刷新邀请状态
          </button>
        )}
      </div>
      {ticket?.inviteVersion && (
        <small>
          待使用 · {new Date(ticket.expiry).toLocaleString("zh-CN")}{" "}
          到期（本地时间）
        </small>
      )}
      {code && (
        <>
          <div className="flex">
            <input
              aria-label="本组邀请码"
              readOnly
              value={code}
              onFocus={(e) => e.target.select()}
            />
            <button
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(code);
                  show("已复制，请私下交给受邀人");
                } catch {
                  show("请选中邀请码手动复制");
                }
              }}
            >
              复制
            </button>
          </div>
          <small>
            请受邀人在局域网登录页点「凭邀请注册」，已有账号可在登录时填写邀请码。关闭窗口后不再显示此码。
          </small>
        </>
      )}
      {note && <small role="status">{note}</small>}
    </div>
  );
}
function Grant({ user }: { user: Member }) {
  const { s, refresh } = usePlan();
  type Draft = {
    revision: number;
    manager: boolean;
    projects: string[];
    options: Data["projects"];
  };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [remove, confirm] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, S] = useState("");
  const current = remove ??
    draft ?? {
      revision: s.revision,
      manager: user.manager,
      projects: user.projects,
      options: s.data.projects,
    };
  const { manager, projects, options } = current;
  const conflict = current.revision !== s.revision;
  function edit(next: Pick<Member, "manager" | "projects">) {
    S("");
    setDraft(
      next.manager === user.manager &&
        next.projects.length === user.projects.length &&
        next.projects.every((id) => user.projects.includes(id))
        ? null
        : { ...current, ...next },
    );
  }
  async function submit() {
    if (busy || conflict) return;
    setBusy(true);
    S("");
    try {
      await api("grant", {
        group: s.id,
        id: user.id,
        revision: current.revision,
        ...(remove !== null ? { remove: true } : { manager, projects }),
      });
      setDraft(null);
      confirm(null);
      await refresh();
      S("已保存");
    } catch (e) {
      S(e instanceof Error ? e.message : "操作失败");
      if (e instanceof Error && "status" in e && e.status === 409)
        await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grant">
      <strong>{user.name}</strong>
      <small> · {user.id.slice(-8)}</small>
      <label className="check">
        <input
          type="checkbox"
          checked={manager}
          disabled={busy || conflict || remove !== null}
          onChange={(e) => edit({ manager: e.target.checked, projects })}
        />
        组管理者（全部项目、人力池和日历）
      </label>
      {!manager && (
        <div className="chips">
          {options.map((p) => (
            <label className="check" key={p.id}>
              <input
                type="checkbox"
                checked={projects.includes(p.id)}
                disabled={busy || conflict || remove !== null}
                onChange={(e) =>
                  edit({
                    manager,
                    projects: e.target.checked
                      ? [...projects, p.id]
                      : projects.filter((id) => id !== p.id),
                  })
                }
              />
              {p.name}
            </label>
          ))}
        </div>
      )}
      {conflict && (
        <small role="alert">
          工作组已更新，当前显示旧权限。请核对最新权限后再操作。
        </small>
      )}
      <div className="flex wrap">
        <button
          className="btn"
          disabled={!draft || busy || conflict || remove !== null}
          onClick={submit}
        >
          应用权限
        </button>
        {s.localAccounts && user.id.startsWith("member-") && (
          <button
            className="plain red"
            disabled={busy || conflict || !!draft}
            onClick={() => {
              if (remove === null) {
                S("");
                confirm(current);
              } else void submit();
            }}
          >
            {remove !== null ? "确认移出本组" : "移除成员"}
          </button>
        )}
        {(remove !== null || draft) && (
          <button
            className="plain"
            disabled={busy}
            onClick={() => {
              setDraft(null);
              confirm(null);
              S("");
            }}
          >
            {conflict ? "放弃并查看最新权限" : "取消"}
          </button>
        )}
        <small>{msg}</small>
      </div>
    </div>
  );
}
function Tokens() {
  const { s } = usePlan();
  const [items, I] = useState<
      { id: string; name: string; scope: string; expiry: number }[]
    >([]),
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
            } catch (e) {
              E(e instanceof Error ? e.message : "操作失败");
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
                } catch (e) {
                  E(e instanceof Error ? e.message : "操作失败");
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
  const fileRead = React.useRef(0);
  const {
    s,
    p,
    m,
    modal: { kind, id, at, sub },
    amount,
    open,
    jump,
    selectGroup,
    manager,
    change,
    refresh,
  } = usePlan();
  const [err, E] = useState(""),
    [name, N] = useState(""),
    [pending, setPending] = useState<{
      data: Data;
      sourceRevision: number;
    } | null>(null);
  const close = () => open();
  if (["task", "feature", "project", "person", "phase", "mark"].includes(kind))
    return (
      <FeaturePeekProvider>
        <Editor />
      </FeaturePeekProvider>
    );
  if (kind === "addChild" && id) return <AddChild id={id} />;
  if (kind === "binding" && id) return <Binding />;
  if (kind === "projectReview" || kind === "costEntry") return <ReviewDialog />;
  if (kind === "execution" && id)
    return (
      <FeaturePeekProvider>
        <Execution />
      </FeaturePeekProvider>
    );
  if (kind === "overhead") return <OverheadEditor />;
  if (kind === "hierarchy") return <HierarchyDialog />;
  if (kind === "baselines") return <Baselines />;
  if (kind === "versions") return <Versions />;
  if (kind === "decisions") return <Decisions />;
  if (kind === "risk")
    return (
      <FeaturePeekProvider>
        <RiskDialog />
      </FeaturePeekProvider>
    );
  if (kind === "coordinate" && id) return <Coordination owner={id} />;
  if (kind === "groups")
    return (
      <Groups
        select={selectGroup}
        active={s.id}
        close={close}
        admin={s.mobile ? undefined : () => open(s.admin ? "admin" : "unlock")}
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
            : projectConflicts(m, p.id, sub === "features");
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
              <div className="flex wrap">
                <Avatar p={c.person} />
                <strong>{c.person.name}</strong>
                {c.day}
                {c.used > c.limit &&
                  c.items.some(
                    (x) => !x.item.overhead && !x.item.task.actual,
                  ) && (
                    <button
                      type="button"
                      className="plain blue"
                      onClick={() => open("coordinate", c.person.id)}
                    >
                      协调排期
                    </button>
                  )}
                <strong className={"push " + (c.used > c.limit ? "red" : "")}>
                  {c.used} / {c.limit} 人天
                </strong>
              </div>
              {c.used > c.limit && c.items.every((x) => x.item.overhead) && (
                <p>
                  公共投入已超过可用量。点选下方明细调整范围、负责人或投入。
                </p>
              )}
              {kind === "conflicts" &&
                c.items.some((x) => x.item.task.actual) && (
                  <p className="hint">
                    含已完成项的原计划投入{" "}
                    {amount(
                      c.items.reduce(
                        (sum, x) => sum + (x.item.task.actual ? x.load : 0),
                        0,
                      ),
                    )}
                    ，仅计入占用。
                  </p>
                )}
              {c.items
                .filter(({ item }) => kind !== "conflicts" || !item.task.actual)
                .map(({ item, load }) => (
                  <button
                    className="listRow"
                    key={item.task.id}
                    onClick={() =>
                      item.overhead
                        ? open("overhead", item.task.id, item.project.id)
                        : jump(item.task.id, c.day)
                    }
                  >
                    <span className={"chip c" + item.feature.color}>
                      {item.project.name}
                    </span>
                    {item.overhead && "公共投入 · "}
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
              await api("unlock", {
                password: String(d.get("password") ?? ""),
              });
              await refresh();
              open("admin");
            } catch (e) {
              E(e instanceof Error ? e.message : "操作失败");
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
              minLength={9}
              maxLength={128}
              type="password"
              name="password"
              placeholder="管理员密码，至少 9 位"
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
          <div
            className="flex"
            style={{ flexWrap: "wrap", overflowWrap: "anywhere" }}
          >
            <strong>{s.name}</strong>
            <button className="plain blue" onClick={() => open("groups")}>
              切换组
            </button>
            {s.localAccounts ? (
              <SignOut />
            ) : (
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
            )}
          </div>
          <form
            className="flex"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const v = await api("create", { name });
                N("");
                if (await selectGroup(v.id)) open("admin");
                else E("新组已创建，尚未切换。可在工作组列表中进入。");
              } catch (e) {
                E(e instanceof Error ? e.message : "操作失败");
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
          {s.localAccounts && (
            <>
              <AdminRecovery />
              <Passwords reset />
              <Invite key={s.id} />
            </>
          )}
          <strong>用户编辑权限</strong>
          <small>
            未勾选的项目仅允许查看。组管理者可以调整本组全部项目、人力池及日历。站点管理权限需另行授权。
          </small>
          {s.members.map((x) => (
            <Grant key={JSON.stringify([s.id, x.id])} user={x} />
          ))}
          <button className="plain blue" onClick={() => open("tokens")}>
            <KeyRound />
            管理 AI Token
          </button>
          {s.localAccounts && <FactoryReset />}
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
          {s.planning && (
            <button className="btn" onClick={() => open("versions")}>
              版本对比与快照
            </button>
          )}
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
          {(s.mobile || s.localAccounts) && (
            <>
              <Passwords admin={!!s.localAccounts && s.admin} />
              <SignOut />
            </>
          )}
          <ReadmeLink />
          <button className="listRow mobileOnly" onClick={() => open("help")}>
            <HelpCircle />
            使用帮助
            <ChevronRight className="push" />
          </button>
          {s.mobile === "member" ? (
            <>
              <p className="hint">
                独立账号 · 只能查看受邀组，授权由站点管理员分配。
              </p>
            </>
          ) : s.mobile ? (
            <p className="hint">
              已与电脑配对 · 管理员和令牌功能仅在电脑端开放。
            </p>
          ) : (
            <>
              {" "}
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
            </>
          )}{" "}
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
          {manager && s.mobile !== "edit" && (
            <label className="listRow">
              <Upload />从 JSON 恢复组数据
              <input
                type="file"
                hidden
                accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  const request = ++fileRead.current;
                  e.target.value = "";
                  setPending(null);
                  E("");
                  if (file)
                    try {
                      const v = JSON.parse(await file.text());
                      if (request !== fileRead.current) return;
                      if (
                        v.version !== 1 ||
                        !Array.isArray(v.data?.projects) ||
                        !Array.isArray(v.data.people) ||
                        !v.data.calendar ||
                        typeof v.data.calendar !== "object" ||
                        Array.isArray(v.data.calendar) ||
                        Object.keys(v.data).some(
                          (k) =>
                            !["calendar", "projects", "people"].includes(k),
                        )
                      )
                        throw Error();
                      setPending({ data: v.data, sourceRevision: s.revision });
                    } catch {
                      if (request === fileRead.current) E("无效的时序数据文件");
                    }
                }}
              />
            </label>
          )}
          {pending && (
            <div className="note">
              <p>
                将用 {pending.data.projects.length} 个项目、
                {pending.data.people.length}{" "}
                名成员及日历替换当前组业务数据。移除项目会清理相应编辑授权。
                {s.projectUndo
                  ? "若排期保护允许撤销，立即撤销可一并恢复授权。"
                  : "当前服务版本无法撤销授权清理。"}
                请先备份数据库。组 JSON
                不含账号关联、执行反馈、流转历史及实际投入。覆盖后请重新选择本组项目基线。
              </p>
              {s.work?.accounts?.some((a) => a.person) && (
                <p className="red">
                  覆盖会清除本组{" "}
                  {s.work.accounts.filter((a) => a.person).length} 个账号关联和{" "}
                  {s.work.progress.length}{" "}
                  条执行反馈。即使编号相同也需要重新关联，撤销计划无法恢复这些记录。
                </p>
              )}
              <button
                className="primary danger"
                onClick={async () => {
                  if (s.revision !== pending.sourceRevision)
                    return E("工作组已变化，请重新选择文件并核对");
                  if (
                    !(await change(
                      "恢复组数据",
                      (d) => Object.assign(d, pending.data),
                      false,
                      "restore",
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
        <ReadmeLink />
        <p className="mobileOnly">
          从底部切换项目、人力、日历和我的任务。单指横滑平移，双指缩放，轻点特性查看。长按约半秒，看到「已选中」再拖动改期，松手保存。想取消时加第二根手指。点「视图」可回到今天、显示休息日或限制项目周期。
        </p>
        <strong>从工作组开始</strong>
        <p>
          示例组包含三个虚构项目。点顶部盾牌设置管理员密码，创建正式组，再到人力管理添加成员。点击项目名可新建和切换项目。
        </p>
        <strong>整理特性树</strong>
        <p>
          类型和层级可以分别设置。拖动特性树左侧手柄，放在行中间成为子项，放在上下边缘调整顺序，放在表头移到项目根。点手柄也可选上级、拆分任务或批量改期。只有执行项参与排期，汇总节点按全部下级合计。
        </p>
        <strong>特性描述与交付</strong>
        <p>
          汇总节点和执行项都支持 Markdown
          描述。点时间轴「基线」选择立项快照，获批变更后再更新批准版本。方框表示基线，圆点为当前预计，勾号为实际完成。交期偏差按所选快照的日历计算。登记完成后保留计划人力，清除完成日期后可重新拖动。
        </p>
        <strong>收藏项目</strong>
        <p>
          打开项目或项目人力后按 ⌘D / Ctrl+D
          收藏，或点击项目名旁的链接图标复制地址。书签保留工作组、项目和页签。打开链接需要工作组访问权限。
        </p>
        <strong>时间轴与交期</strong>
        <p>
          缩小到全局后自动停止。勾选「仅项目周期」可将视图限制在项目起止日内，取消后可查看周期外的排期。时间轴太密时，点合并项放大，再拖动改期。
        </p>
        <p>
          拖动日期平移，表头直接滚轮缩放，图中按 Ctrl 或 ⌘
          加滚轮缩放。也可聚焦表头使用方向键和加减键。双击表头回到项目全局或人力整月。
        </p>
        <p>
          默认仅显示工作日。勾选「显示休息日」可把里程碑和阶段拖到休息日。标题下是预计交期，汇总节点须等所有下级执行项排齐。过期后仍需确认实际交付。
        </p>
        <p>
          ⌘Z 或 Ctrl+Z
          可撤销当前版本最近一次保存。编辑投入或日历时可撤回一步草稿调整。输入框保留文字撤销。
        </p>
        <p>
          人力管理可切换双周、月度、波形和热力图。蓝线为全组已安排投入，绿虚线为可用量，红色为超载，点击日期可查看项目明细。
        </p>
        <strong>特性树与排期</strong>
        <p>
          只有叶子执行项能排期。汇总节点按下级执行项合计人力和交期。拖动六点手柄到行中间成为下级，到上下边缘调整顺序，到表头移回项目根。点手柄可移动、拆分或批量改期。
        </p>
        <p>
          拖动色条改期，也可从左侧拖特性名至日期。点击色条编辑，方向键逐工作日移动。双击空白行按日期新建。工具栏的行排列按钮可合并不重叠的任务。
        </p>
        <p>
          拖动里程碑或阶段分界线可按自然日调整日期。也可选中里程碑或阶段，用左右方向键调整，点击打开编辑器。
        </p>
        {s.work && (
          <>
            <strong>我的任务与执行反馈</strong>
            <p>
              组管理者在「人力管理 →
              人力池」关联本组账号。已有任务和后续指派会自动出现。本人可确认开工、报告阻塞、更新剩余工作量和申请完成。项目编辑者在验收后登记实际完成。绑定不会扩大计划编辑权限。
            </p>
          </>
        )}
        <strong>先排期，再分配</strong>
        <p>
          可以先填日期和需求角色。未指派的工作会计入项目需求，指定成员后才占用个人时间。零投入可选「事件」或「等待」，暂时不清楚工作量请选「待估算」。
        </p>
        <p>
          在「项目人力 →
          公共投入」登记看护、评审等工作。按比例随周期增减，固定人日随工作日重新分摊。试排会保留已分配的公共投入。
        </p>
        <strong>逐日投入与自动避让</strong>
        <p>
          点击执行项，在方波图上上下拖动或按上下键调整，点击日期可精确输入。蓝线表示本项投入，绿虚线是剩余可用量，红色斜纹是超出部分。0
          表示暂停。拖动排期后仍按工作日顺序保留投入。
        </p>
        <p>
          自动避让只调整本项。若其他特性已超载，从人力冲突打开协调排期，勾选可以调整的特性并排列优先级，核对交期后保存。
        </p>
        <strong>排期决策</strong>
        <p>
          点项目设置旁的排期决策图标。复制方案可比较改期代价，填写原因后再发布。项目设置可冻结近期投入。在执行项的「依赖」里关联前置、里程碑或锁定排期，点「交付风险」预览连锁影响。「人选与倒排」可按技能与可用量比较最晚开工日。
        </p>
        <strong>工作量与冲突</strong>
        <p>
          3 人天 ÷ 0.5 每日投入 = 6
          个工作日。超载不阻止保存，点击冲突查看具体日期和项目。点底部人天切换人月，1
          人月折合 21.75 人天。
        </p>
        <strong>协作与 AI</strong>
        <p>
          成员加入组后默认只读。独立版保存后实时通知同组在线页面，托管版或推送断开时每
          2.5
          秒检查一次。未保存的描述仅自己可见。多人修改同一项时，先核对差异再保存。
        </p>
        {!s.mobile && (
          <button className="plain blue" onClick={() => open("tokens")}>
            <KeyRound />
            AI 接入与 Token
          </button>
        )}
      </div>
    </Dialog>
  );
}
