import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Download,
  KeyRound,
  LogOut,
  Plus,
  UserPlus,
  RefreshCw,
} from "lucide-react";
import { usePlan, Dialog, Select, api, ErrorLine } from "./common";
import type { Member, Data } from "../domain/plan";
import type { AdminDirectoryData } from "./api";
import { FactoryReset, SignOut } from "./SignOut";
import { AdminRecovery, Passwords } from "./Passwords";
import { confirmDiscard } from "./discard";
import AdminDirectory from "./AdminDirectory";
import RegistrationReview from "./RegistrationReview";
import { registrationRequests } from "./registrations";
import "./AdminConsole.css";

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
    <section className="grant adminInvite" aria-busy={busy}>
      <strong>邀请新用户注册</strong>
      <small>
        已有账号可直接添加至工作组。每个工作组仅保留一个待使用的邀请码，24
        小时内有效。重新生成后，原邀请码立即失效。注册后可查看本组全部项目，编辑权限需单独授予。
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
                  show("已复制，请通过安全渠道发送给受邀人");
                } catch {
                  show("请选中邀请码手动复制");
                }
              }}
            >
              复制
            </button>
          </div>
          <small>
            新用户可在登录页选择「凭邀请注册」。已有账号可在登录时填写邀请码。关闭窗口后无法再次查看此邀请码。
          </small>
        </>
      )}
      {note && <small role="status">{note}</small>}
    </section>
  );
}
function Grant({ user, visible }: { user: Member; visible: boolean }) {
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
  const projectName = (p: Data["projects"][number]) =>
    options.some((q) => q.id !== p.id && q.name === p.name)
      ? p.name + " · " + p.id
      : p.name;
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
    <details
      className="grant adminGrant"
      hidden={!visible && !draft && !remove}
      data-draft={draft ? "" : undefined}
      aria-busy={busy}
    >
      <summary>
        <span>
          <strong>{user.name}</strong>
          {user.id === s.me.id && "（我）"}
          <small> · {user.id.slice(-8)}</small>
        </span>
        <span className="accessBadge">
          {draft ? "待保存 · " : ""}
          {manager
            ? "组管理者"
            : projects.length
              ? "可编辑 " + projects.length + " 个项目"
              : "只读成员"}
        </span>
        <ChevronDown size={16} />
      </summary>
      <div className="grantEditor">
        {remove ? (
          <p role="alert" className="error">
            确认将「{user.name}」移出「{s.name}
            」？该账号将失去本组访问权，组内人员关联及当前执行反馈将清除。其他组、任务与历史投入保留。
          </p>
        ) : null}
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
                {projectName(p)}
              </label>
            ))}
          </div>
        )}
        {conflict && (
          <small role="alert">
            工作组已更新，当前显示旧权限。请核对最新权限后再操作。
          </small>
        )}
        {draft && !conflict && (
          <small>
            保存后，{user.name}
            {manager
              ? "可管理本组全部项目、人力和日历。"
              : projects.length
                ? "可编辑 " +
                  options
                    .filter((p) => projects.includes(p.id))
                    .map(projectName)
                    .join("、") +
                  "，其余项目只读。"
                : "仅可查看和导出本组项目。"}
            {manager && "不会获得站点管理权限。"}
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
          <small role="status">{msg}</small>
        </div>
      </div>
    </details>
  );
}

const tabs = {
  members: "本组成员",
  accounts: "用户管理",
  registrations: "注册申请",
  groups: "工作组管理",
  security: "安全设置",
};
type Page = keyof typeof tabs;
function MemberList({ add }: { add: () => void }) {
  const { s, open } = usePlan();
  const [query, search] = useState(""),
    [role, setRole] = useState("");
  const filtered = new Set(
    s.members.filter(
      (m) =>
        (m.name + " " + m.id)
          .toLowerCase()
          .includes(query.trim().toLowerCase()) &&
        (!role ||
          role ===
            (m.manager ? "manage" : m.projects.length ? "edit" : "read")),
    ),
  );
  return (
    <>
      <div className="adminTitle">
        <div>
          <h3>{s.name}</h3>
          <small>
            {s.members.length} 名成员 · {s.data.projects.length} 个项目
          </small>
        </div>
        {s.localAccounts ? (
          <button className="primary" onClick={add}>
            <UserPlus size={16} />
            添加成员
          </button>
        ) : (
          <button className="btn" onClick={() => open("groups")}>
            切换工作组
          </button>
        )}
      </div>
      <div className="memberFilter">
        <input
          type="search"
          aria-label="搜索本组成员"
          placeholder="搜索账号或编号"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <Select
          aria-label="按权限筛选"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          <option value="">全部权限</option>
          <option value="read">只读成员</option>
          <option value="edit">项目编辑</option>
          <option value="manage">组管理者</option>
        </Select>
      </div>
      <section aria-label="用户编辑权限">
        <small>
          点击成员可查看或调整权限。组内成员可查看和导出全组项目，编辑范围按授权确定。
        </small>
        {s.members.map((user) => (
          <Grant user={user} key={user.id} visible={filtered.has(user)} />
        ))}
        {!filtered.size && <p className="hint">没有匹配的本组成员。</p>}
      </section>
      {s.localAccounts && <Invite />}
    </>
  );
}

export function AdminConsole({ startGroups }: { startGroups: boolean }) {
  const { s, open, refresh, selectGroup } = usePlan();
  const [page, setPage] = useState<Page>(startGroups ? "groups" : "members");
  const [add, initial] = useState(false);
  const [directory, update] = useState<AdminDirectoryData>();
  const [error, fail] = useState("");
  const [name, rename] = useState("");
  const [creating, wait] = useState(false);
  const [loading, pending] = useState(startGroups && !!s.localAccounts);
  const [requestCount, setRequestCount] = useState<number>();
  const serial = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const listing = s.localAccounts && (page === "accounts" || page === "groups");
  const reviewing = page === "registrations";
  useEffect(() => {
    // Keep the existing admin tools usable even on servers without registration requests.
    if (!s.localAccounts || reviewing || requestCount !== undefined) return;
    let active = true;
    registrationRequests()
      .then((requests) => {
        if (active) setRequestCount(requests.length);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [s.localAccounts, reviewing, requestCount]);
  const fetchDirectory = React.useCallback(() => {
    const request = ++serial.current;
    return api("adminDirectory")
      .then((data) => {
        if (request === serial.current) update(data);
      })
      .catch((e: unknown) => {
        if (request === serial.current)
          fail(e instanceof Error ? e.message : "无法获取管理目录");
        throw e;
      })
      .finally(() => {
        if (request === serial.current) pending(false);
      });
  }, []);
  function load() {
    pending(true);
    fail("");
    return fetchDirectory();
  }
  useEffect(() => {
    if (listing) void fetchDirectory().catch(() => {});
  }, [listing, page, fetchDirectory]);
  const blocked = () => !!body.current?.querySelector('[aria-busy="true"]');
  async function go(next: Page, adding = false) {
    if (blocked() || creating || next === page) return;
    if (
      body.current?.querySelector("[data-draft]") &&
      !(await confirmDiscard("切换管理页面会放弃当前未保存的修改。"))
    )
      return;
    serial.current++;
    pending(!!s.localAccounts && (next === "accounts" || next === "groups"));
    initial(adding);
    update(undefined);
    fail("");
    rename("");
    setPage(next);
    body.current?.closest("dialog")?.scrollTo({ top: 0 });
  }
  async function enter(id: string, justCreated = false) {
    if (creating && !justCreated) return;
    if (id === s.id) {
      await go("members");
      return;
    }
    if (!justCreated && name.trim()) {
      if (!(await confirmDiscard("切换工作组会放弃尚未保存的工作组名称。")))
        return;
      rename("");
    }
    if (await selectGroup(id)) open("admin");
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (
      !name.trim() ||
      creating ||
      blocked() ||
      body.current?.querySelector(".directoryForm")
    )
      return;
    wait(true);
    fail("");
    try {
      const result = await api("create", { name: name.trim() });
      rename("");
      await enter(result.id, true);
      if (s.localAccounts && body.current?.isConnected)
        void load().catch(() => {});
    } catch (e) {
      fail(e instanceof Error ? e.message : "无法创建工作组");
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog
      title="管理员系统"
      wide
      close={() => {
        if (!blocked() && !creating) open();
      }}
      tabs={
        <nav className="adminNav" aria-label="管理功能">
          {(Object.keys(tabs) as Page[]).map((k) =>
            (k === "accounts" || k === "registrations") &&
            !s.localAccounts ? null : (
              <button
                key={k}
                aria-pressed={page === k}
                aria-description={
                  k === "registrations" && requestCount
                    ? requestCount + " 条申请待审批"
                    : undefined
                }
                onClick={() => void go(k)}
              >
                {tabs[k]}
                {k === "registrations" && !!requestCount && (
                  <span className="registrationCount" aria-hidden="true">
                    {requestCount > 99 ? "99+" : requestCount}
                  </span>
                )}
              </button>
            ),
          )}
        </nav>
      }
    >
      <div className="body adminPanel" ref={body}>
        <ErrorLine text={error} />
        {page === "members" && (
          <MemberList add={() => void go("accounts", true)} />
        )}
        {s.localAccounts && reviewing && (
          <RegistrationReview onCount={setRequestCount} />
        )}
        {listing && (
          <>
            <div className="adminTitle directoryTitle">
              <h3>
                {page === "accounts" ? "注册账号" : "工作组"}
                {directory &&
                  " · " +
                    (page === "accounts"
                      ? directory.accounts.length
                      : directory.groups.length)}
              </h3>
              <button
                className="plain blue"
                disabled={loading}
                onClick={() => void load().catch(() => {})}
              >
                <RefreshCw size={15} />
                {loading ? "刷新中" : "刷新目录"}
              </button>
            </div>
            {directory && (
              <AdminDirectory
                key={page}
                directory={directory}
                view={page}
                enter={enter}
                initialAdd={add}
                reload={async () => {
                  await Promise.all([load(), refresh()]);
                }}
              />
            )}
          </>
        )}
        {page === "groups" && (
          <>
            {!s.localAccounts && (
              <button className="listRow" onClick={() => open("groups")}>
                切换工作组 · {s.name}
              </button>
            )}
            <form
              onSubmit={create}
              className="createTeam"
              data-draft={name.trim() && !creating ? "" : undefined}
            >
              <input
                aria-label="新工作组名称"
                placeholder="新工作组名称"
                maxLength={40}
                required
                disabled={creating}
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
              <button className="btn" disabled={creating || !name.trim()}>
                <Plus size={16} />
                创建工作组
              </button>
            </form>
          </>
        )}
        {page === "security" && (
          <>
            {s.localAccounts && (
              <>
                <Passwords reset />
                <AdminRecovery />
              </>
            )}
            <button className="listRow" onClick={() => open("tokens")}>
              <KeyRound />
              管理 AI Token
            </button>
            {process.env.NEXT_PUBLIC_PORTABLE !== "true" && (
              <a className="listRow" href="/api/source" download>
                <Download />
                下载移植源码与文档
              </a>
            )}
            {s.localAccounts ? (
              <>
                <SignOut />
                <div className="adminDanger">
                  <small>以下操作会影响本站所有工作组和账号。</small>
                  <FactoryReset />
                </div>
              </>
            ) : (
              <button
                className="btn"
                onClick={async () => {
                  try {
                    await api("logout");
                    await refresh();
                    open();
                  } catch (e) {
                    fail(e instanceof Error ? e.message : "退出失败");
                  }
                }}
              >
                <LogOut />
                退出管理
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
