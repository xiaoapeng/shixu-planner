import type { WorkEvent } from "../domain/execution";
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
  addMember: State;
  renameGroup: State;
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
  version: { data: Data };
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
type WorkRequest<K extends import("../domain/execution").WorkAction["op"]> =
  Group & { viewer: string } & Omit<
      Extract<import("../domain/execution").WorkAction, { op: K }>,
      "op"
    >;
type Requests = {
  adminDirectory: undefined;
  addMember: Version & Pick<Member, "id" | "manager" | "projects">;
  renameGroup: Version & { name: string };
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
  snapshot: Version & { reason: string };
  publish: Version & { reason: string; data: Data };
  list: undefined;
  read: Group;
  join: Group;
  save: Version & {
    action: string;
    data: Data;
    restoreDeleted?: true;
    restorePlan?: boolean;
    viewer?: string;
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

export async function api<K extends keyof Requests>(
  op: K,
  ...args: Requests[K] extends undefined ? [] : [Requests[K]]
): Promise<Responses[K]> {
  const response = await fetch("/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json", "x-shixu": "1" },
    body: JSON.stringify({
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
        ? { featureTree: true, planning: true }
        : {}),
    }),
  });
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
  const value: unknown = await response.json();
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
