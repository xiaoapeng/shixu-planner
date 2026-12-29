import { useLayoutEffect, useRef, useState } from "react";
import { Building2, Search, UserPlus } from "lucide-react";
import { api, ErrorLine, Select, usePlan } from "./common";
import { confirmDiscard } from "./discard";
import type { AdminDirectoryData } from "./api";
import "./AdminDirectory.css";

type Group = AdminDirectoryData["groups"][number];
type Account = AdminDirectoryData["accounts"][number];
type Props = {
  view: "accounts" | "groups";
  directory: AdminDirectoryData;
  reload: () => Promise<void>;
  enter: (group: string) => Promise<void>;
  initialAdd?: boolean;
};
type Action =
  | { kind: "rename"; group: Group }
  | { kind: "toGroup"; group: Group }
  | { kind: "forAccount"; account: Account };

function member(group: Group, account: Account) {
  return group.members.find((m) => m.id === account.id);
}

function projectLabel(group: Group, project: Group["projects"][number]) {
  return group.projects.some(
    (p) => p.id !== project.id && p.name.trim() === project.name.trim(),
  )
    ? project.name + "（" + project.id + "）"
    : project.name;
}

function permissions(group: Group, user: Group["members"][number]) {
  if (user.manager) return "组管理者";
  if (!user.projects.length) return "只读";
  return (
    "可编辑 " +
    group.projects
      .filter((p) => user.projects.includes(p.id))
      .map((p) => projectLabel(group, p))
      .join("、")
  );
}

export default function AdminDirectory({
  view,
  directory,
  enter,
  reload,
  initialAdd,
}: Props) {
  const { s } = usePlan();
  const { groups, accounts } = directory;
  const users = view === "accounts";
  const [action, setAction] = useState<Action | null>(() => {
    const group = groups.find((g) => g.id === s.id);
    return initialAdd && group ? { kind: "toGroup", group } : null;
  });
  const [query, search] = useState("");
  const [unassigned, filter] = useState(false);
  const [status, announce] = useState("");
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  const source = useRef<HTMLButtonElement | null>(null);
  const result = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const keyword = query.trim().toLowerCase();
  const matches = (item: { name: string; id: string }) =>
    (item.name + " " + item.id).toLowerCase().includes(keyword);
  const find = users ? "搜索用户" : "搜索工作组";
  function open(next: Action, button: HTMLButtonElement) {
    source.current = button;
    announce("");
    report("");
    setAction(next);
  }
  function close(message = "") {
    announce(message);
    setAction(null);
    const button = source.current;
    requestAnimationFrame(() => {
      if (message) result.current?.focus();
      else if (button?.isConnected && !button.disabled) button.focus();
      else searchBox.current?.focus();
    });
  }
  async function manage(group: Group) {
    wait(true);
    report("");
    try {
      await enter(group.id);
    } catch (e) {
      report(e instanceof Error ? e.message : "未能打开工作组");
    } finally {
      wait(false);
    }
  }
  const memberships = new Map<string, { group: Group; access: string }[]>();
  if (users)
    for (const group of groups)
      for (const m of group.members) {
        const list = memberships.get(m.id) ?? [];
        list.push({ group, access: permissions(group, m) });
        memberships.set(m.id, list);
      }
  const filtered = accounts.filter(
    (a) => matches(a) && (!unassigned || !memberships.has(a.id)),
  );
  const shown = groups.filter(matches);
  return (
    <section className="adminDirectory">
      {action && (
        <DirectoryForm
          action={action}
          directory={directory}
          reload={reload}
          close={close}
        />
      )}
      <div hidden={!!action}>
        <div className="directorySearch">
          <label>
            <Search size={17} aria-hidden="true" />
            <input
              ref={searchBox}
              type="search"
              aria-label={find}
              placeholder={users ? "搜索账号或编号" : "搜索组名或编号"}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {users && (
            <label className="check">
              <input
                type="checkbox"
                checked={unassigned}
                onChange={(e) => filter(e.target.checked)}
              />
              仅看未入组
            </label>
          )}
        </div>
        <div
          ref={result}
          tabIndex={-1}
          role="status"
          className="directoryResult"
        >
          {status}
        </div>
        <ErrorLine text={error} />
        <div aria-busy={busy || undefined}>
          {users
            ? filtered.map((account) => {
                const joined = memberships.get(account.id) ?? [];
                return (
                  <div key={account.id} className="directoryRow">
                    <div className="directoryInfo">
                      <div className="directoryName">
                        <strong>{account.name}</strong>
                        <small>· {account.id.slice(-8)}</small>
                        {account.pending && (
                          <span className="directoryPending">待修改密码</span>
                        )}
                      </div>
                      {joined.length === 0 ? (
                        <small>尚未加入工作组</small>
                      ) : (
                        joined.map(({ group, access }) => (
                          <small key={group.id}>
                            {group.name} · {access}
                          </small>
                        ))
                      )}
                    </div>
                    {joined.length === groups.length ? (
                      <small>已加入全部工作组</small>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        onClick={(e) =>
                          open({ kind: "forAccount", account }, e.currentTarget)
                        }
                      >
                        <Building2 size={16} />
                        加入工作组
                      </button>
                    )}
                  </div>
                );
              })
            : shown.map((group) => (
                <div key={group.id} className="directoryRow">
                  <div className="directoryInfo">
                    <div className="directoryName">
                      <strong>{group.name}</strong>
                      {group.id === s.id && <span>当前组</span>}
                    </div>
                    <small>
                      {group.members.length} 名成员 · {group.projects.length}{" "}
                      个项目
                    </small>
                  </div>
                  <div className="directoryActions">
                    <button
                      className="btn"
                      type="button"
                      disabled={busy}
                      onClick={(e) =>
                        open({ kind: "toGroup", group }, e.currentTarget)
                      }
                    >
                      <UserPlus size={16} />
                      添加成员
                    </button>
                    <button
                      className="plain blue"
                      type="button"
                      disabled={busy}
                      onClick={() => void manage(group)}
                    >
                      管理权限
                    </button>
                    <button
                      className="plain"
                      type="button"
                      disabled={busy}
                      onClick={(e) =>
                        open({ kind: "rename", group }, e.currentTarget)
                      }
                    >
                      重命名
                    </button>
                  </div>
                </div>
              ))}
          {!(users ? filtered : shown).length && (
            <p className="hint directoryEmpty">
              {users && !accounts.length
                ? "暂无注册账号。新用户可提交注册申请或凭邀请码注册。"
                : query.trim()
                  ? "没有匹配结果，请尝试其他关键词。"
                  : users
                    ? "所有账号均已加入工作组。"
                    : "暂无工作组。"}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

const roles = {
  read: "只读成员",
  edit: "项目编辑",
  manage: "组管理者",
} as const;

function DirectoryForm({
  action,
  directory,
  reload,
  close,
}: Pick<Props, "directory" | "reload"> & {
  action: Action;
  close: (message?: string) => void;
}) {
  const { s } = usePlan();
  const { groups, accounts } = directory;
  const rename = action.kind === "rename";
  const [group, setGroup] = useState<Group | undefined>(
    "group" in action ? action.group : undefined,
  );
  const [account, setAccount] = useState<Account | undefined>(
    "account" in action ? action.account : undefined,
  );
  const [name, setName] = useState(group?.name ?? "");
  const [role, setRole] = useState<keyof typeof roles>("read");
  const [projects, setProjects] = useState<string[]>([]);
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  const [conflict, block] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    form.current
      ?.querySelector<HTMLElement>(
        "select,input:not([disabled]),button:not([disabled])",
      )
      ?.focus({ preventScroll: true });
    form.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const available =
    action.kind === "toGroup"
      ? accounts.filter((a) => !member(action.group, a))
      : [];
  const choices =
    action.kind === "forAccount"
      ? groups.filter((g) => !member(g, action.account))
      : [];
  const current = groups.find((g) => g.id === group?.id);
  const stale =
    conflict ||
    (!!group &&
      (current?.revision !== group.revision ||
        (s.id === group.id && s.revision > group.revision)));
  const none =
    (action.kind === "toGroup" && !available.length) ||
    (action.kind === "forAccount" && !choices.length);
  const dirty = rename
    ? name !== group?.name
    : !!(group && account) || role !== "read" || !!projects.length;
  const selected = group?.projects.filter((p) => projects.includes(p.id)) ?? [];
  const valid =
    group &&
    (rename
      ? name.trim() && name.trim() !== group.name
      : account && (role !== "edit" || selected.length));
  function resetRole() {
    setRole("read");
    setProjects([]);
    report("");
  }
  async function refresh(message: string) {
    try {
      await reload();
      close(message);
    } catch {
      close(message + " 目录刷新失败，请重新打开管理员系统。");
    }
  }
  async function save() {
    if (!group || !valid || stale || busy) return;
    wait(true);
    report("");
    try {
      if (rename) {
        await api("renameGroup", {
          receipt:true,
          group: group.id,
          revision: group.revision,
          name: name.trim(),
        });
        await refresh(
          "已将「" + group.name + "」更名为「" + name.trim() + "」。",
        );
      } else if (account) {
        await api("addMember", {
          receipt:true,
          group: group.id,
          revision: group.revision,
          id: account.id,
          manager: role === "manage",
          projects: role === "edit" ? projects : [],
        });
        await refresh(
          "已将「" +
            account.name +
            "」加入「" +
            group.name +
            "」，权限为" +
            roles[role] +
            "。",
        );
      }
    } catch (e) {
      if (e instanceof Error && "status" in e && e.status === 409) block(true);
      else report(e instanceof Error ? e.message : "保存失败，请重试");
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="directoryForm"
      ref={form}
      data-draft={dirty || undefined}
      aria-busy={busy || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <strong>
        {rename
          ? "重命名工作组"
          : action.kind === "toGroup"
            ? "添加成员到「" + action.group.name + "」"
            : "为「" + action.account.name + "」选择工作组"}
      </strong>
      <fieldset disabled={busy || stale}>
        {rename ? (
          <label>
            工作组名称
            <input
              required
              maxLength={40}
              aria-label="工作组名称"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                report("");
              }}
            />
            <small>保留原有成员、权限和项目收藏链接。</small>
          </label>
        ) : none ? (
          <p className="hint">
            {!accounts.length
              ? "暂无可添加的账号，请先审批注册申请或邀请新用户注册。"
              : action.kind === "forAccount"
                ? "此账号已加入全部工作组。"
                : "所有注册账号都已加入本组。"}
          </p>
        ) : (
          <>
            {action.kind === "toGroup" ? (
              <label>
                选择账号
                <Select
                  required
                  value={account?.id ?? ""}
                  onChange={(e) => {
                    setAccount(available.find((a) => a.id === e.target.value));
                    resetRole();
                  }}
                >
                  <option value="">请选择已注册账号</option>
                  {available.map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name} · {a.id.slice(-8)}
                      {a.pending ? " · 待修改密码" : ""}
                    </option>
                  ))}
                </Select>
              </label>
            ) : (
              <label>
                选择工作组
                <Select
                  required
                  value={group?.id ?? ""}
                  onChange={(e) => {
                    setGroup(choices.find((g) => g.id === e.target.value));
                    resetRole();
                  }}
                >
                  <option value="">请选择尚未加入的工作组</option>
                  {choices.map((g) => (
                    <option value={g.id} key={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {group && account && (
              <>
                <fieldset className="directoryRoles">
                  <legend>成员权限</legend>
                  {(Object.keys(roles) as (keyof typeof roles)[]).map((key) => (
                    <label key={key} className="check">
                      <input
                        type="radio"
                        name="role"
                        value={key}
                        checked={role === key}
                        onChange={() => setRole(key)}
                        disabled={key === "edit" && !group.projects.length}
                      />
                      {roles[key]}
                    </label>
                  ))}
                </fieldset>
                {!group.projects.length && (
                  <small>本组暂无项目，创建项目后可单独授权。</small>
                )}
                {role === "edit" && (
                  <fieldset className="directoryProjects">
                    <legend>允许编辑的项目（至少选一项）</legend>
                    {group.projects.map((p) => (
                      <label key={p.id} className="check">
                        <input
                          type="checkbox"
                          checked={projects.includes(p.id)}
                          onChange={(e) =>
                            setProjects(
                              e.target.checked
                                ? [...projects, p.id]
                                : projects.filter((id) => id !== p.id),
                            )
                          }
                        />
                        {projectLabel(group, p)}
                      </label>
                    ))}
                  </fieldset>
                )}
                <div className="directoryNotice" aria-live="polite">
                  <strong>
                    {account.name} → {group.name}
                  </strong>
                  <p>
                    加入后可查看和导出组内全部项目。
                    {role === "manage"
                      ? "可编辑全部项目、管理人力池和工作日历，不获得站点管理权限。"
                      : role === "edit"
                        ? selected.length
                          ? "仅可编辑 " +
                            selected
                              .map((p) => projectLabel(group, p))
                              .join("、") +
                            "。"
                          : "请先选择可编辑的项目。"
                        : "不能修改项目计划。"}
                  </p>
                  {account.pending && <p>该账号须先修改密码才能访问工作组。</p>}
                </div>
              </>
            )}
          </>
        )}
      </fieldset>
      <ErrorLine
        text={
          stale
            ? "工作组已更新，无法提交原有选择。请刷新目录并重新核对。"
            : error
        }
      />
      <div className="directoryActions">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={async () => {
            if (!dirty || (await confirmDiscard())) close();
          }}
        >
          取消
        </button>
        {stale ? (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => {
              wait(true);
              void refresh("已清除原有选择，请重新核对。");
            }}
          >
            放弃并刷新目录
          </button>
        ) : (
          !none && (
            <button className="primary" disabled={busy || !valid}>
              {busy ? "保存中…" : rename ? "保存名称" : "确认添加"}
            </button>
          )
        )}
      </div>
    </form>
  );
}
