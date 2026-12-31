import type { WorkAction, WorkEvent } from "../domain/execution";
import type { Data, Member, State } from "../domain/plan";

type Group = { group: string };
type Version = Group & { revision: number };
type Invite = { inviteVersion: string; expiry: number };
type TokenList = {
  tokens: { id: string; name: string; scope: string; expiry: number }[];
};
export type Revision = {
  revision: number;
  by: string;
  at: number;
  reason: string;
};
export type VersionData = {
  data: Data;
  projectOwners?: { id: string; name: string }[];
};
export type AdminDirectoryData = {
  accounts: { id: string; name: string; pending: boolean }[];
  groups: {
    id: string;
    name: string;
    revision: number;
    projects: { id: string; name: string }[];
    members: Member[];
  }[];
};
type Responses = {
  adminDirectory: AdminDirectoryData;
  addMember: Pick<State, "id" | "revision">;
  renameGroup: Pick<State, "id" | "revision">;
  workHistory: { events: WorkEvent[] };
  bind: State;
  progress: State;
  accept: State;
  verifyEffort: State;
  logEffort: State;
  transition: State;
  versions: {
    versions: Revision[];
    firstBaselines: Record<string, string>;
    hasMore?: boolean;
  };
  version: VersionData;
  publish: State;
  snapshot: State;
  list: {
    user: { id: string };
    groups: { id: string; name: string; joined: boolean }[];
    mobile?: State["mobile"];
    localAccounts?: boolean;
  };
  read: State;
  join: State;
  save: State;
  poll: State | { same: true };
  create: { id: string };
  inviteStatus: Invite;
  invite: Invite & { code: string };
  cancelInvite: { ok: true };
  grant: State;
  tokens: TokenList;
  revoke: TokenList;
  mint: { key: string; expiry: number };
  unlock: { ok: true };
  logout: object;
};
type WorkRequest<K extends WorkAction["op"]> = Group & {
  viewer: string;
} & Omit<Extract<WorkAction, { op: K }>, "op">;
type PlanWrite = Version & { viewer: string; writeId: string };
type Requests = {
  adminDirectory: undefined;
  addMember: Version &
    Pick<Member, "id" | "manager" | "projects"> & { receipt?: true };
  renameGroup: Version & { name: string; receipt?: true };
  workHistory: Version & {
    viewer: string;
    project: string;
    task: string;
    offset: number;
  };
  bind: WorkRequest<"bind">;
  progress: WorkRequest<"progress">;
  accept: WorkRequest<"accept">;
  verifyEffort: WorkRequest<"verifyEffort">;
  logEffort: WorkRequest<"logEffort">;
  transition: WorkRequest<"transition">;
  versions: Group & { limit?: number; beforeRevision?: number };
  version: Version & { project?: string };
  snapshot: PlanWrite & { reason: string };
  publish: PlanWrite & { reason: string; data: Data };
  list: undefined;
  read: Group;
  join: Group;
  save: PlanWrite & {
    studioDay?: string;
    action: string;
    data: Data;
    restoreDeleted?: true;
    restorePlan?: boolean;
  };
  poll: Version & Pick<State, "admin" | "setup"> & { viewer: string };
  create: { name: string };
  inviteStatus: Group;
  invite: Version & { inviteVersion?: string };
  cancelInvite: Version & { inviteVersion?: string };
  grant: Version & { id: string } & (
      | { remove: true }
      | { manager: boolean; projects: string[] }
    );
  tokens: { viewer: string };
  revoke: { viewer: string; id: string };
  mint: { viewer: string; name: string; scope: string; days: number };
  unlock: { password: string };
  logout: undefined;
};

type ResponseWatch = { signal: AbortSignal; progress: () => void };
// Both save paths retain the user's input if the response is inconclusive.
// The request is never replayed by the transport.
const watchedWrites: Record<
  WorkAction["op"] | "save" | "publish" | "snapshot",
  true
> = {
  save: true,
  publish: true,
  snapshot: true,
  bind: true,
  progress: true,
  logEffort: true,
  transition: true,
  accept: true,
  verifyEffort: true,
};

// Large groups can take much longer than 15s on mobile. Limit inactivity,
// including a stalled body after the headers, not total transfer time.
async function watchResponse<T>(
  controller: AbortController,
  read: (watch: ResponseWatch) => Promise<T>,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function progress() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 15000);
  }
  progress();
  try {
    return await read({ signal: controller.signal, progress });
  } finally {
    clearTimeout(timer);
  }
}

export function pollPlan(body: Requests["poll"], controller: AbortController) {
  return watchResponse(controller, (watch) => api("poll", body, watch));
}

export function readPlanForSave(group: string) {
  return watchResponse(new AbortController(), (watch) =>
    api("read", { group }, watch),
  );
}

async function readStream(
  stream: ReadableStream<Uint8Array>,
  watch: ResponseWatch,
) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value.byteLength) continue;
      watch.progress();
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

export async function api<K extends keyof Requests>(
  op: K,
  ...args: [K] extends ["poll"]
    ? [Requests[K], watch: ResponseWatch]
    : [K] extends ["read"]
      ? [Requests[K], watch?: ResponseWatch]
      : Requests[K] extends undefined
        ? []
        : [Requests[K]]
): Promise<Responses[K]> {
  const body = JSON.stringify({
    op,
    ...args[0],
    ...([
      "save",
      "publish",
      "logEffort",
      "verifyEffort",
      "transition",
      "progress",
      "accept",
    ].includes(op)
      ? { dualDelivery: true }
      : {}),
    workSummary: true,
    ...(["read", "poll", "join", "save", "publish"].includes(op)
      ? { phaseDependencies: true, phaseDeadlines: true }
      : {}),
    dependencyTree: true,
    resources: true,
    ...(op === "save" || op === "publish"
      ? { featureTree: true, planning: true, studio: true }
      : {}),
  });
  if (Object.hasOwn(watchedWrites, op)) {
    return watchResponse(new AbortController(), (watch) =>
      request(op, body, watch),
    );
  }
  return request(op, body, args[1]);
}

const planHeaders = { "content-type": "application/json", "x-shixu": "1" };

// Even a small plan can take longer than the idle timeout to upload.
// Fetch only exposes progress for the response.
function uploadPlan(body: string, watch: ResponseWatch): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/plan");
    xhr.responseType = "arraybuffer";
    for (const [name, value] of Object.entries(planHeaders))
      xhr.setRequestHeader(name, value);
    function track() {
      let received = 0;
      return ({ loaded }: ProgressEvent) => {
        if (loaded <= received) return;
        received = loaded;
        watch.progress();
      };
    }
    xhr.upload.onprogress = track();
    xhr.onprogress = track();
    let status = 0;
    xhr.onreadystatechange = () => {
      if (xhr.readyState !== XMLHttpRequest.HEADERS_RECEIVED) return;
      status = xhr.status;
      watch.progress();
    };
    const abort = () => xhr.abort();
    watch.signal.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => watch.signal.removeEventListener("abort", abort);
    xhr.onabort = xhr.onerror = () => {
      if (status >= 400 && status < 500)
        reject(
          Object.assign(Error("请求被拒绝，请核对最新计划和权限。"), {
            status,
          }),
        );
      else reject(watch.signal.reason ?? new TypeError("网络连接已中断"));
    };
    xhr.onload = () => {
      const headers = new Headers();
      for (const key of ["x-shixu-clock", "x-shixu-session"]) {
        const value = xhr.getResponseHeader(key);
        if (value) headers.set(key, value);
      }
      if (xhr.status < 200) return reject(new Error("未收到有效响应"));
      resolve(
        new Response(xhr.response?.byteLength ? xhr.response : null, {
          status: xhr.status,
          headers,
        }),
      );
    };
    xhr.send(body);
  });
}

async function request<K extends keyof Requests>(
  op: K,
  body: string,
  watch?: ResponseWatch,
): Promise<Responses[K]> {
  const response =
    watch &&
    (op === "save" || op === "publish") &&
    typeof XMLHttpRequest !== "undefined"
      ? await uploadPlan(body, watch)
      : await fetch("/api/plan", {
          method: "POST",
          signal: watch?.signal,
          headers: planHeaders,
          body,
        });
  watch?.signal.throwIfAborted();
  watch?.progress();
  if (
    process.env.NEXT_PUBLIC_PORTABLE === "true" &&
    typeof window !== "undefined"
  ) {
    const clock = response.headers.get("x-shixu-clock");
    if (clock)
      window.dispatchEvent(
        new CustomEvent("sx-clock", { detail: JSON.parse(clock) }),
      );
    if (
      response.status === 401 &&
      response.headers.get("x-shixu-session") === "expired"
    )
      window.dispatchEvent(new Event("sx-expired"));
  }
  let value: unknown;
  try {
    value =
      watch && response.body
        ? await readStream(response.body, watch)
        : await response.json();
  } catch (error) {
    // A truncated rejection is still a rejection, even without its text.
    if (response.status < 400 || response.status >= 500) throw error;
  }
  if (!response.ok) {
    const message =
      value &&
      typeof value === "object" &&
      "error" in value &&
      typeof value.error === "string"
        ? value.error
        : "请求失败";
    throw Object.assign(Error(message), { status: response.status });
  }
  return value as Responses[K];
}
