import React, { useState, useEffect } from "react";
import { KeyRound, Copy, Check } from "lucide-react";
import { Dialog, Select } from "./common";
import { confirmDiscard } from "./discard";
import { endBrowserSession } from "./SignOut";

type Account = { id: string; name: string; version: string };
type Ticket = { temporary: string; temporaryUntil: number };
async function request<T>(mode: string, fields: Record<string, string> = {}) {
  const r = await fetch("/member", {
    method: "POST",
    body: new URLSearchParams({ mode, ...fields }),
  });
  const v = (await r.json()) as T & { error?: string };
  if (!r.ok) throw Error(v.error || "操作失败，请重新登录后再试");
  return v;
}
export function Passwords({
  reset = false,
  admin = false,
}: {
  reset?: boolean;
  admin?: boolean;
}) {
  const [open, show] = useState(false);
  const title = reset ? "重置成员密码" : "修改密码";
  return (
    <>
      <button type="button" className="listRow" onClick={() => show(true)}>
        <KeyRound />
        {title}
      </button>
      {open && (
        <PasswordForm
          admin={admin}
          reset={reset}
          title={title}
          close={() => show(false)}
        />
      )}
    </>
  );
}
function PasswordForm({
  admin,
  reset,
  title,
  close,
}: {
  admin: boolean;
  reset: boolean;
  title: string;
  close: () => void;
}) {
  const [accounts, list] = useState<Account[]>();
  const [id, select] = useState("");
  const [ticket, issue] = useState<Ticket>();
  const [copied, mark] = useState(false);
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  const [dirty, edit] = useState(false);
  const target = accounts?.find((a) => a.id === id);
  useEffect(() => {
    if (!reset) return;
    let active = true;
    request<{ accounts: Account[] }>("passwordList")
      .then((v) => {
        if (active) list(v.accounts);
      })
      .catch((e) => {
        if (active) report(e.message);
      });
    return () => {
      active = false;
    };
  }, [reset]);
  async function cancel() {
    if (!busy && (!dirty || (await confirmDiscard("已填写的密码不会保存。"))))
      close();
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const fields = new FormData(form);
    const password = String(fields.get("password"));
    const next = String(fields.get("next"));
    const repeat = String(fields.get("repeat"));
    if (!reset && next !== repeat) return report("两次输入的新密码不一致");
    if (!reset && password === next) return report("新密码不能与当前密码相同");
    wait(true);
    report("");
    try {
      if (reset && target) {
        const v = await request<Ticket>("resetPassword", {
          password,
          id: target.id,
          version: target.version,
        });
        if (!v.temporary) throw Error("请检查重置结果");
        form.reset();
        edit(false);
        issue(v);
      } else if (!reset) {
        const v = await request<{ changed: boolean }>("changePassword", {
          password,
          next,
          repeat,
        });
        if (v.changed) endBrowserSession(true);
      }
    } catch (e) {
      report(e instanceof Error ? e.message : "操作失败，请检查连接");
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog title={title} close={cancel}>
      {ticket ? (
        <div className="body passwordBody">
          <strong>已重置「{target?.name}」的密码</strong>
          <p className="hint">
            请通过安全渠道交给账号本人。临时密码仅显示一次，
            {new Date(ticket.temporaryUntil).toLocaleTimeString("zh-CN", {
              hour12: false,
            })}{" "}
            前可登录一次。关闭窗口后如未保存，需重新生成。
          </p>
          <label>
            临时密码
            <input
              readOnly
              autoComplete="off"
              value={ticket.temporary}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          <button
            className="primary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(ticket.temporary);
                mark(true);
                report("");
              } catch {
                report("请长按或选中临时密码手动复制");
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? "已复制" : "复制临时密码"}
          </button>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="btn" onClick={close}>
            完成
          </button>
        </div>
      ) : (
        <form
          onSubmit={submit}
          data-draft={dirty || undefined}
          onInput={(e) =>
            edit(
              Array.from(
                e.currentTarget.querySelectorAll<HTMLInputElement>(
                  "input[type=password]",
                ),
              ).some((i) => !!i.value),
            )
          }
        >
          <div className="body passwordBody">
            {reset ? (
              <>
                <label>
                  成员账号
                  <Select
                    required
                    value={id}
                    disabled={busy}
                    onChange={(e) => select(e.target.value)}
                  >
                    <option value="">
                      {accounts
                        ? accounts.length
                          ? "请选择成员"
                          : "暂无成员账号"
                        : "正在读取成员…"}
                    </option>
                    {accounts?.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name.toLowerCase() === "admin"
                          ? "member:admin"
                          : a.name}{" "}
                        · {a.id.slice(-6)}
                      </option>
                    ))}
                  </Select>
                </label>
                <p className="hint">
                  请先核实成员身份。生成后，
                  {target ? "「" + target.name + "」" : "该成员"}
                  的旧密码和个人 Token 立即失效，所有设备退出。成员需在 15
                  分钟内登录并设置新密码，工作组和权限保留。
                </p>
              </>
            ) : (
              <p className="hint">
                使用 9–128
                位新密码。保存后，此账号将在所有设备退出，请用新密码重新登录。
                {admin
                  ? "原管理员恢复码将失效，请重新生成。"
                  : "原个人 Token 将失效，使用 AI 时需重新创建。"}
              </p>
            )}
            <label>
              {reset ? "当前 admin 密码" : "当前密码"}
              <input
                type="password"
                name="password"
                required
                minLength={9}
                maxLength={128}
                autoComplete="current-password"
                disabled={busy}
              />
            </label>
            {!reset && (
              <>
                <label>
                  新密码
                  <input
                    type="password"
                    name="next"
                    autoComplete="new-password"
                    required
                    minLength={9}
                    maxLength={128}
                    disabled={busy}
                  />
                </label>
                <label>
                  确认新密码
                  <input
                    type="password"
                    name="repeat"
                    autoComplete="new-password"
                    required
                    minLength={9}
                    maxLength={128}
                    disabled={busy}
                  />
                </label>
              </>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
          </div>
          <footer>
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={cancel}
            >
              取消
            </button>
            <button className="primary" disabled={busy || (reset && !target)}>
              {busy ? "正在提交…" : reset ? "生成临时密码" : "保存并重新登录"}
            </button>
          </footer>
        </form>
      )}
    </Dialog>
  );
}

export function AdminRecovery() {
  const [open, show] = useState(false);
  return (
    <>
      <button type="button" className="listRow" onClick={() => show(true)}>
        <KeyRound />
        管理员恢复码
      </button>
      {open && <RecoveryDialog close={() => show(false)} />}
    </>
  );
}
type RecoveryState = { version: string; enabled: boolean };
function RecoveryDialog({ close }: { close: () => void }) {
  const [status, set] = useState<RecoveryState>();
  const [code, reveal] = useState("");
  const [busy, wait] = useState(false);
  const [dirty, edit] = useState(false);
  const [message, report] = useState("");
  const [copied, mark] = useState(false);
  const [warn, confirm] = useState(false);
  const [revoked, revoke] = useState(false);
  useEffect(() => {
    let active = true;
    request<RecoveryState>("recoveryStatus")
      .then((v) => {
        if (active) set(v);
      })
      .catch((e) => {
        if (active) report(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  async function cancel() {
    if (busy) return;
    if (code) return confirm(true);
    if (!dirty || (await confirmDiscard("已填写的密码不会保存。"))) close();
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !status) return;
    const form = e.currentTarget;
    const password = String(new FormData(form).get("password"));
    const stop =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "revoke";
    wait(true);
    report("");
    try {
      const result = await request<{ code?: string; revoked?: boolean }>(
        stop ? "revokeRecovery" : "issueRecovery",
        { password, version: status.version },
      );
      edit(false);
      form.reset();
      if (result.code) reveal(result.code);
      else if (result.revoked) revoke(true);
      else report("请重新打开核对恢复码状态");
    } catch (e) {
      report(e instanceof Error ? e.message : "操作失败，请重新打开核对");
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog title="管理员恢复码" close={cancel}>
      {code ? (
        <div className="body passwordBody">
          <strong>恢复码仅显示一次，请立即离线保存</strong>
          <p className="hint">
            持有恢复码即可重设 admin
            密码。请使用可信的密码管理器或离线妥善保管，切勿在聊天或项目中分享。
          </p>
          <label>
            一次性恢复码
            <textarea
              readOnly
              rows={3}
              autoComplete="off"
              value={code}
              onFocus={(e) => e.currentTarget.select()}
              style={{ fontFamily: "monospace", fontSize: 16, resize: "none" }}
            />
          </label>
          <button
            className="btn"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code);
                mark(true);
                report("");
              } catch {
                report("请选中恢复码手动复制");
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? "已复制" : "复制恢复码"}
          </button>
          {message && <p role="alert">{message}</p>}
          {warn && (
            <p role="alert" className="red">
              关闭后无法再查看。若未保存，请先复制或抄写。
            </p>
          )}
          <button className="primary" onClick={close}>
            我已保存，关闭
          </button>
        </div>
      ) : revoked ? (
        <div className="body">
          <p>已撤销恢复码。当前密码仍可登录。</p>
          <button className="btn" onClick={close}>
            完成
          </button>
        </div>
      ) : (
        <form onSubmit={submit} data-draft={dirty || undefined}>
          <div className="body passwordBody">
            {status && (
              <>
                <strong>
                  {status.enabled
                    ? "已启用 · 已有恢复码无法再次查看"
                    : "未启用 · 建议提前准备"}
                </strong>
                <p className="hint">
                  忘记 admin
                  密码时，在登录页点击「忘记密码？」使用恢复码。找回后 admin
                  的所有会话和 API 令牌失效，成员账号及项目保留。
                </p>
                <p>
                  生成后只显示一次。
                  {status.enabled ? "重新生成或撤销会立即作废旧码。" : ""}
                  主动修改 admin 密码后也需重新生成恢复码。
                </p>
                <label>
                  当前 admin 密码
                  <input
                    name="password"
                    type="password"
                    minLength={9}
                    maxLength={128}
                    autoComplete="current-password"
                    required
                    disabled={busy}
                    onInput={(e) => edit(!!e.currentTarget.value)}
                  />
                </label>
              </>
            )}
            {message && (
              <p className="error" role="alert">
                {message}
              </p>
            )}
          </div>
          <footer>
            <button className="primary" disabled={busy || !status}>
              {status?.enabled ? "重新生成恢复码" : "生成恢复码"}
            </button>
            {status?.enabled && (
              <button value="revoke" className="plain red" disabled={busy}>
                撤销恢复码
              </button>
            )}
          </footer>
        </form>
      )}
    </Dialog>
  );
}
