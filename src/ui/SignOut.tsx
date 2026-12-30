import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";

const notice = "sx-signed-out";
let leaving = false;

export function leave(changed = false) {
  if (leaving) return;
  leaving = true;
  // The session is already invalid. A second beforeunload prompt would
  // leave the previous user's data visible after a successful sign-out.
  document
    .querySelectorAll("[data-draft]")
    .forEach((el) => el.removeAttribute("data-draft"));
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith("sx-studio-")) sessionStorage.removeItem(key);
  } catch {
    // A blocked storage API must not interrupt sign-out.
  }
  document.documentElement.style.visibility = "hidden";
  location.replace(changed ? "/login?changed=1" : "/login");
}

export function useSessionNavigation() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_PORTABLE !== "true") return;
    const storage = (event: StorageEvent) => {
      if (event.key === notice && event.newValue) leave();
    };
    const hide = (event: PageTransitionEvent) => {
      if (event.persisted) document.documentElement.style.visibility = "hidden";
    };
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    window.addEventListener("storage", storage);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, []);
}

export function SignOut() {
  const [busy, wait] = useState(false);
  const [error, setError] = useState("");
  async function logout() {
    if (busy) return;
    const dirty = !!document.querySelector("[data-draft]");
    if (
      !window.confirm(
        (dirty ? "当前页面有未保存的修改。\n" : "") +
          "确认退出登录并返回登录页吗？当前浏览器中的所有时序标签页都将退出登录，未保存的修改将丢失。",
      )
    )
      return;
    wait(true);
    setError("");
    try {
      const response = await fetch("/member", {
        method: "POST",
        body: new URLSearchParams({ mode: "logout" }),
        headers: { "x-shixu-session": "end" },
      });
      if (
        response.status !== 204 ||
        response.headers.get("x-shixu-session") !== "ended"
      )
        throw Error();
    } catch {
      setError("未能确认退出，请检查连接并重试。");
      wait(false);
      return;
    }
    endBrowserSession();
  }
  return (
    <>
      <button
        type="button"
        className="btn red"
        disabled={busy}
        onClick={logout}
      >
        <LogOut />
        {busy ? "正在退出…" : "退出登录"}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}

export function endBrowserSession(changed = false) {
  try {
    localStorage.setItem(notice, String(Date.now()));
  } catch {
    /* Other tabs also recheck their sessions on refresh. */
  }
  leave(changed);
}

type ResetSummary = { groups: number; accounts: number; version: string };
export function FactoryReset() {
  const [dirty, edit] = useState(false);
  const [preview, show] = useState<ResetSummary>();
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  async function submit(form?: HTMLFormElement) {
    if (busy) return;
    wait(true);
    report("");
    const params = new URLSearchParams({ mode: form ? "reset" : "inspect" });
    if (form && preview) {
      const data = new FormData(form);
      params.set("password", String(data.get("password")));
      params.set("confirm", String(data.get("confirm")));
      params.set("version", preview.version);
    }
    try {
      const r = await fetch("/member", { method: "POST", body: params });
      const value = await r.json();
      if (!value || typeof value !== "object") throw Error();
      if (!r.ok) {
        if (r.status === 409) show(undefined);
        report(
          "error" in value && typeof value.error === "string"
            ? value.error
            : "请重新登录",
        );
        return;
      }
      if (form) {
        if (
          !("file" in value) ||
          typeof value.file !== "string" ||
          !value.file.endsWith(".sqlite")
        )
          throw Error();
        endBrowserSession();
      } else {
        if (!("groups" in value && "accounts" in value && "version" in value))
          throw Error();
        const { groups, accounts, version } = value;
        if (
          typeof groups !== "number" ||
          !Number.isSafeInteger(groups) ||
          groups < 0 ||
          typeof accounts !== "number" ||
          !Number.isSafeInteger(accounts) ||
          accounts < 0 ||
          typeof version !== "string" ||
          !/^[a-f0-9]{64}$/.test(version)
        )
          throw Error();
        edit(false);
        show({ groups, accounts, version });
      }
    } catch {
      report("未能确认结果，请重新打开页面核对站点状态。");
    } finally {
      wait(false);
    }
  }
  return (
    <section style={{ borderTop: "1px solid var(--line)", paddingTop: 16 }}>
      {!preview ? (
        <button
          type="button"
          disabled={busy}
          className="plain red"
          onClick={() => void submit()}
        >
          恢复出厂设置
        </button>
      ) : (
        <form
          style={{ display: "grid", gap: 12 }}
          data-draft={dirty || undefined}
          onInput={(e) =>
            edit(
              Array.from(e.currentTarget.querySelectorAll("input")).some(
                (i) => !!i.value,
              ),
            )
          }
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          <strong className="red">
            此操作将清空整个站点，无法在页面中撤销
          </strong>
          <p>
            将删除全部 {preview.groups}{" "}
            个工作组的项目、人力、日历、历史和反馈，以及 {preview.accounts}{" "}
            个成员账号、admin 密码、权限、邀请码、会话和 Token。
          </p>
          <p>
            服务器将先备份完整数据库。备份位于数据库所在目录下的 factory-backups
            文件夹，校验失败时停止清除。备份含敏感数据，请限制访问。
          </p>
          <p className="red">
            所有设备都会退出。下一位成功提交密码的人将成为
            admin，包括能访问此站点的局域网用户。请先确保网络可信，并在重置后立即设置密码。
          </p>
          <label>
            当前 admin 密码
            <input
              required
              type="password"
              name="password"
              autoComplete="current-password"
              minLength={9}
              maxLength={128}
            />
          </label>
          <label>
            输入「恢复出厂设置」确认
            <input
              required
              name="confirm"
              autoComplete="off"
              pattern="恢复出厂设置"
            />
          </label>
          <button
            className="btn"
            disabled={busy}
            type="button"
            onClick={() => {
              show(undefined);
              report("");
            }}
          >
            取消重置
          </button>
          <button disabled={busy} className="primary danger">
            {busy ? "正在备份并重置…" : "备份并清空整个站点"}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
