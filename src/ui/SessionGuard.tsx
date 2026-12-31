import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { State } from "../domain/plan";
import { api } from "./api";
import { leave } from "./SignOut";
import "./SessionGuard.css";

type Clock = {
  expiry: number;
  limit: number;
  idle: number;
  now: number;
  viewer: string;
  generation: string;
};
const warning = 5 * 60000;

function retainsAccess(before: State, latest: State) {
  return (
    before.id === latest.id &&
    before.me.id === latest.me.id &&
    (!before.admin || latest.admin) &&
    before.work?.person === latest.work?.person &&
    (latest.me.manager ||
      (!before.me.manager &&
        before.me.projects.every((id) => latest.me.projects.includes(id))))
  );
}

// A native modal keeps focus and shortcuts away from the still-mounted editor.
// No draft or password is copied to persistent browser storage.
function Lock({
  resume,
}: {
  resume: (form: HTMLFormElement) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [waiting, setWaiting] = useState(false),
    [error, report] = useState("");
  useLayoutEffect(() => {
    const el = ref.current!;
    const body = el.ownerDocument.body;
    el.showModal();
    // Keep portals and the editor hidden for the lifetime of this modal.
    // Restore visibility before close() returns focus to the previous dialog.
    body.setAttribute("data-session-locked", "");
    return () => {
      body.removeAttribute("data-session-locked");
      el.close();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="sessionLock"
      aria-label="登录已过期"
      onCancel={(e) => e.preventDefault()}
    >
      <form
        method="post"
        action="/member"
        onSubmit={async (e) => {
          e.preventDefault();
          if (waiting) return;
          const form = e.currentTarget;
          setWaiting(true);
          report("");
          try {
            await resume(form);
          } catch (err) {
            report(err instanceof Error ? err.message : "连接失败，请重试");
          } finally {
            setWaiting(false);
          }
        }}
      >
        <h2>登录已过期</h2>
        <p>
          用原账号重新登录，核对权限后继续编辑。草稿仅保留在此页面，请勿刷新或关闭。
        </p>
        <label>
          账号
          <input
            name="name"
            autoComplete="username"
            autoCapitalize="none"
            required
            maxLength={48}
          />
        </label>
        <label>
          密码
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
          />
        </label>
        {error && (
          <p className="red" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={waiting}>
          {waiting ? "正在验证…" : "重新登录"}
        </button>
        <button
          type="button"
          className="plain"
          disabled={waiting}
          onClick={() => {
            if (window.confirm("离开后未保存的草稿将丢失，确认返回登录页吗？"))
              leave();
          }}
        >
          放弃草稿，返回登录页
        </button>
      </form>
    </dialog>,
    document.body,
  );
}

// A non-modal reminder must also be reachable inside the active editor.
function Reminder({
  remaining,
  canExtend,
  extend,
}: {
  remaining: number;
  canExtend: boolean;
  extend: () => void;
}) {
  const [parent, setParent] = useState<Element>(document.body);
  const [dismissed, dismiss] = useState(false);
  useLayoutEffect(() => {
    const update = () =>
      setParent(
        Array.from(document.querySelectorAll("dialog[open]")).at(-1) ??
          document.body,
      );
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    return () => observer.disconnect();
  }, []);
  if (dismissed && !canExtend) return null;
  return createPortal(
    <div
      className="sessionReminder"
      role="status"
      popover="manual"
      ref={(el) => {
        el?.showPopover?.();
      }}
    >
      <span>
        登录将在 {Math.max(1, Math.ceil(remaining / 60000))} 分钟内到期
        {!canExtend && "，请及时保存"}
      </span>
      <button
        type="button"
        className="plain"
        onClick={canExtend ? extend : () => dismiss(true)}
      >
        {canExtend ? "继续使用" : "知道了"}
      </button>
    </div>,
    parent,
  );
}

export function useSessionGuard(
  current: React.RefObject<State | null>,
  restore: (s: State) => void,
) {
  const locked = useRef(false),
    clock = useRef<Clock | null>(null);
  const [blocked, block] = useState(false);
  const [minutes, setMinutes] = useState(0),
    [canExtend, allowExtend] = useState(false);
  const renew = useRef<() => void>(() => {});
  const restart = useRef<() => void>(() => {});
  const expire = useCallback(() => {
    locked.current = true;
    block(true);
    setMinutes(0);
  }, []);
  // A sleeping tab may have missed an extension from another tab. Cover the
  // editor first and only reopen if that same session is still valid.
  const recheckDeadline = useEffectEvent(async (expected: Clock) => {
    const before = current.current;
    if (!before) return;
    expire();
    try {
      const latest = await api("read", { group: before.id });
      const next = clock.current;
      if (
        !locked.current ||
        current.current !== before ||
        !next ||
        next.generation !== expected.generation ||
        next.limit !== expected.limit ||
        next.expiry <= expected.expiry ||
        !retainsAccess(before, latest)
      )
        return;
      restore(latest);
      locked.current = false;
      block(false);
      restart.current();
    } catch {
      // No successful authenticated read. Stay locked until reauthentication.
    }
  });
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_PORTABLE !== "true") return;
    let disposed = false,
      renewing = false,
      last = 0,
      lastAction = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let trailing: ReturnType<typeof setTimeout> | undefined;
    function rejected() {
      // Revoked credentials should return to login immediately when no editor
      // has an unsaved draft. A dirty editor stays masked for verification.
      if (!locked.current && !document.querySelector("[data-draft]")) {
        leave();
        return;
      }
      expire();
    }
    function schedule() {
      clearTimeout(timeout);
      const c = clock.current;
      if (!c || locked.current) return;
      allowExtend(c.expiry < c.limit);
      const remaining = c.expiry - c.now;
      const deadline = Date.now() + remaining;
      function tick() {
        if (locked.current || disposed) return;
        const left = deadline - Date.now();
        if (left <= 0) {
          void recheckDeadline(c!);
          return;
        }
        setMinutes(left <= warning ? Math.ceil(left / 60000) : 0);
        timeout = setTimeout(
          tick,
          left > warning ? left - warning : Math.min(left, 60000),
        );
      }
      tick();
    }
    function accept(e: Event) {
      const c = (e as CustomEvent<Clock>).detail;
      if (
        clock.current &&
        (clock.current.viewer !== c.viewer ||
          clock.current.generation !== c.generation)
      ) {
        leave();
        return;
      }
      if (clock.current && c.now < clock.current.now) return;
      clock.current = c;
      schedule();
    }
    async function extend() {
      clearTimeout(trailing);
      trailing = undefined;
      const c = clock.current;
      if (
        !c ||
        locked.current ||
        renewing ||
        disposed ||
        c.expiry >= c.limit ||
        c.viewer !== current.current?.me.id
      )
        return;
      renewing = true;
      last = Date.now();
      try {
        const response = await fetch("/member", {
          method: "POST",
          headers: { "x-shixu-session": "renew" },
          body: new URLSearchParams({
            mode: "renew",
            viewer: c.viewer,
            expiry: String(c.expiry),
          }),
        });
        if (disposed || locked.current) return;
        if (response.status === 401) {
          rejected();
          return;
        }
        if (response.status === 403) {
          leave();
          return;
        }
        if (!response.ok && response.status !== 409) return;
        const next = (await response.json()) as Pick<
          Clock,
          "now" | "expiry" | "limit" | "idle"
        >;
        if (
          disposed ||
          locked.current ||
          !clock.current ||
          next.now < clock.current.now
        )
          return;
        clock.current = { ...c, ...next };
        schedule();
      } catch {
        // A network error cannot extend the server deadline.
        last = 0;
      } finally {
        renewing = false;
      }
    }
    function activity(e: Event) {
      if (
        !e.isTrusted ||
        document.hidden ||
        locked.current ||
        !clock.current ||
        !current.current
      )
        return;
      lastAction = Date.now();
      const delay = last + 60000 - lastAction;
      if (delay <= 0) void extend();
      else if (!trailing)
        trailing = setTimeout(() => {
          trailing = undefined;
          if (Date.now() - lastAction < 61000) void extend();
        }, delay);
    }
    restart.current = () => {
      clearTimeout(trailing);
      trailing = undefined;
      last = 0;
      schedule();
    };
    renew.current = extend;
    const events = ["pointerdown", "keydown", "input", "wheel", "touchstart"];
    for (const name of events)
      window.addEventListener(name, activity, { capture: true, passive: true });
    window.addEventListener("sx-clock", accept);
    window.addEventListener("sx-expired", rejected);
    return () => {
      disposed = true;
      clearTimeout(timeout);
      clearTimeout(trailing);
      for (const name of events)
        window.removeEventListener(name, activity, true);
      window.removeEventListener("sx-clock", accept);
      window.removeEventListener("sx-expired", rejected);
    };
  }, [current, expire]);
  async function resume(form: HTMLFormElement) {
    const before = current.current!;
    const generation = clock.current?.generation;
    const fields = new FormData(form);
    const body = new URLSearchParams({
      mode: "login",
      viewer: before.me.id,
      name: String(fields.get("name")),
      password: String(fields.get("password")),
    });
    form.querySelector<HTMLInputElement>("input[type=password]")!.value = "";
    const res = await fetch("/member", {
      method: "POST",
      headers: { "x-shixu-session": "resume" },
      body,
    });
    const result = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !result.ok) throw Error(result.error || "登录失败，请重试");
    let latest;
    try {
      latest = await api("read", { group: before.id });
    } catch (e) {
      if (e instanceof Error && "status" in e && e.status === 403) {
        leave();
        return;
      }
      throw e;
    }
    if (
      !retainsAccess(before, latest) ||
      clock.current?.generation !== generation ||
      current.current !== before
    ) {
      leave();
      return;
    }
    restore(latest);
    locked.current = false;
    block(false);
    restart.current();
  }
  return {
    locked,
    expire,
    ui: blocked ? (
      <Lock resume={resume} />
    ) : minutes ? (
      <Reminder
        remaining={minutes * 60000}
        canExtend={canExtend}
        extend={() => renew.current()}
      />
    ) : null,
  };
}
