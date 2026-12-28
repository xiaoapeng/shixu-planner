import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, ErrorLine, Select, usePlan } from "./common";
import type { AdminDirectoryData } from "./api";
import {
  registrationRequests,
  reviewRegistration,
  type RegistrationRequest,
} from "./registrations";

type Group = AdminDirectoryData["groups"][number];
type Queue = { requests: RegistrationRequest[]; groups: Group[] };

function RequestInfo({ request }: { request: RegistrationRequest }) {
  return (
    <div className="directoryInfo">
      <strong>
        <bdi>{request.name}</bdi>
      </strong>
      <small>
        申请编号 {request.reference} · 申请于{" "}
        {new Date(request.at).toLocaleString("zh-CN")} · 到期于{" "}
        {new Date(request.expiry).toLocaleString("zh-CN")}（本地时间）
      </small>
      <p className="registrationNote">
        申请说明（未经核实）<bdi>{request.note || "未填写"}</bdi>
      </p>
    </div>
  );
}

export default function RegistrationReview({
  onCount,
}: {
  onCount: (count?: number) => void;
}) {
  const [queue, setQueue] = useState<Queue>();
  const [error, report] = useState("");
  const [status, announce] = useState("");
  const [generation, reload] = useState(0);
  const [selected, select] = useState<RegistrationRequest>();
  const source = useRef<HTMLButtonElement | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let active = true;
    Promise.all([registrationRequests(), api("adminDirectory")])
      .then(([requests, { groups }]) => {
        if (!active) return;
        setQueue({ requests, groups });
        onCount(requests.length);
      })
      .catch((e) => {
        if (!active) return;
        onCount();
        report(e instanceof Error ? e.message : "无法获取注册申请，请重试。");
      });
    return () => {
      active = false;
    };
  }, [generation, onCount]);
  function refresh(message = "") {
    onCount();
    select(undefined);
    setQueue(undefined);
    report("");
    announce(message);
    reload((n) => n + 1);
    requestAnimationFrame(() => title.current?.focus());
  }
  const loading = !queue && !error;
  return (
    <section className="adminDirectory" aria-label="注册申请">
      {selected && queue && (
        <ReviewForm
          request={selected}
          groups={queue.groups}
          cancel={() => {
            select(undefined);
            requestAnimationFrame(() => source.current?.focus());
          }}
          refresh={refresh}
        />
      )}
      <div hidden={!!selected}>
        <div className="adminTitle">
          <h3 ref={title} tabIndex={-1}>
            待审批{queue && " · " + queue.requests.length}
          </h3>
          <button
            className="plain blue"
            disabled={loading}
            onClick={() => refresh()}
          >
            <RefreshCw size={15} />
            {loading ? "刷新中" : "刷新申请"}
          </button>
        </div>
        <div role="status" className="directoryResult">
          {status}
        </div>
        <ErrorLine text={error} />
        {queue &&
          (queue.requests.length ? (
            <>
              <small>请通过其他渠道核实申请人身份和所属工作组。</small>
              {queue.requests.map((request) => (
                <article
                  key={request.id}
                  aria-label={request.name}
                  className="directoryRow registrationRow"
                >
                  <RequestInfo request={request} />
                  <button
                    className="btn"
                    onClick={(e) => {
                      source.current = e.currentTarget;
                      select(request);
                    }}
                  >
                    审批
                  </button>
                </article>
              ))}
            </>
          ) : (
            <p className="hint directoryEmpty">暂无待审批的注册申请。</p>
          ))}
      </div>
    </section>
  );
}

function ReviewForm({
  request,
  groups,
  cancel,
  refresh,
}: {
  request: RegistrationRequest;
  groups: Group[];
  cancel: () => void;
  refresh: (message?: string) => void;
}) {
  const { s, refresh: sync } = usePlan();
  const [group, choose] = useState<Group>();
  const [rejecting, reject] = useState(false);
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const stale =
    !busy && !rejecting && group?.id === s.id && group.revision < s.revision;
  const blocked = !!error || stale;
  useLayoutEffect(() => {
    form.current
      ?.querySelector<HTMLElement>(
        "select:not(:disabled),button:not(:disabled)",
      )
      ?.focus({ preventScroll: true });
    form.current?.scrollIntoView({ block: "nearest" });
  }, [rejecting, blocked]);

  async function submit() {
    if (busy || blocked || (!rejecting && !group)) return;
    wait(true);
    try {
      if (rejecting) {
        await reviewRegistration(request.id);
        refresh("已拒绝「" + request.name + "」的注册申请。");
      } else if (group) {
        await reviewRegistration(request.id, {
          id: group.id,
          revision: group.revision,
        });
        if (group.id === s.id) void sync();
        refresh(
          "已同意「" +
            request.name +
            "」注册并以只读权限加入「" +
            group.name +
            "」。",
        );
      }
    } catch (e) {
      wait(false);
      report(
        e instanceof Error && "status" in e && e.status === 409
          ? "申请或工作组已更新，请刷新申请并重新核对。"
          : (e instanceof Error ? e.message : "无法确认审批结果。") +
              " 请刷新申请后核对。",
      );
    }
  }

  return (
    <form
      ref={form}
      className="directoryForm registrationForm"
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        if (!rejecting) void submit();
      }}
    >
      <RequestInfo request={request} />
      {rejecting ? (
        <p role="alert">
          确定拒绝「<bdi>{request.name}</bdi>」的注册申请？拒绝后不会创建账号。
        </p>
      ) : (
        <>
          <label>
            选择工作组
            <Select
              required
              value={group?.id ?? ""}
              disabled={busy || blocked || !groups.length}
              onChange={(e) =>
                choose(groups.find((g) => g.id === e.target.value))
              }
            >
              <option value="">请选择工作组</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} · {g.id}
                </option>
              ))}
            </Select>
          </label>
          {!groups.length && <small>请先在「工作组管理」中创建工作组。</small>}
          <div className="directoryNotice" aria-live="polite">
            {group && (
              <strong>
                <bdi>{request.name}</bdi> → <bdi>{group.name}</bdi>
              </strong>
            )}
            请先核实身份。同意后仅以只读权限加入所选工作组，可查看和导出组内全部项目。组管理和项目编辑权限可稍后单独授予。
          </div>
        </>
      )}
      <ErrorLine
        text={error || (stale ? "工作组已更新，请刷新申请并重新核对。" : "")}
      />
      <div className="directoryActions">
        {!blocked && !rejecting && (
          <button
            type="button"
            className="plain"
            disabled={busy}
            onClick={() => reject(true)}
          >
            拒绝申请
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            if (blocked) refresh();
            else if (rejecting) reject(false);
            else cancel();
          }}
        >
          取消
        </button>
        {blocked ? (
          <button type="button" className="primary" onClick={() => refresh()}>
            刷新申请
          </button>
        ) : rejecting ? (
          <button
            type="button"
            className="primary danger"
            disabled={busy}
            onClick={() => void submit()}
          >
            确认拒绝
          </button>
        ) : (
          <button type="submit" className="primary" disabled={busy || !group}>
            同意注册
          </button>
        )}
      </div>
    </form>
  );
}
