export type RegistrationRequest = {
  id: string;
  name: string;
  reference: string;
  note: string;
  at: number;
  expiry: number;
};

async function request(fields: Record<string, string>) {
  const response = await fetch("/registrations", {
    method: "POST",
    body: new URLSearchParams(fields),
  });
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw Error("注册审核暂不可用，请刷新或确认服务已升级");
  const value = (await response.json()) as {
    error?: string;
    requests?: RegistrationRequest[];
    ok?: boolean;
  };
  if (!response.ok)
    throw Object.assign(Error(value.error || "请刷新后重试"), {
      status: response.status,
    });
  return value;
}
export async function registrationRequests(): Promise<RegistrationRequest[]> {
  const { requests } = await request({ mode: "registrationRequests" });
  if (!Array.isArray(requests))
    throw Error("无法读取申请列表，请确认服务已升级");
  return requests;
}
export async function reviewRegistration(
  id: string,
  group?: { id: string; revision: number },
): Promise<void> {
  const result = await request(
    group
      ? {
          mode: "approveRegistration",
          id,
          group: group.id,
          revision: String(group.revision),
        }
      : { mode: "rejectRegistration", id },
  );
  if (!result.ok) throw Error("请刷新并核对审核结果");
}
