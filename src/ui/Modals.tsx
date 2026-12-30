import { historyKeys } from "./shortcuts";
import { AdminConsole } from "./AdminConsole";
import { Passwords } from "./Passwords";
import { Binding } from "./Binding";
import { SignOut } from "./SignOut";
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
  Copy,
  Building2,
  BookOpen,
  HelpCircle,
} from "lucide-react";
import {
  usePlan,
  Dialog,
  api,
  Select,
  ErrorLine,
  download,
  FileButton,
} from "./common";
import { Coordination } from "./Coordination";
import { AddChild, HierarchyDialog } from "./Hierarchy";
import { Decisions, Versions } from "./Decisions";
import { PlanningStudio } from "./studio/PlanningStudio";
import { RiskDialog } from "./Dependencies";
import { Baselines } from "./Baselines";
import { FeaturePeekProvider } from "./FeaturePeek";
import { Editor } from "./Editors";
import type { Data } from "../domain/plan";
import { ConflictCards } from "./ConflictCards";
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
  const [reload, load] = useState(0);
  const [viewer, setViewer] = useState("");
  const [showTokens, setShowTokens] = useState(false);
  useEffect(() => {
    let active = true;
    api("list")
      .then((v) => {
        if (!active) return;
        E("");
        G(v.groups);
        setMobile(v.mobile);
        setViewer(v.user.id);
        setLocal(!!v.localAccounts);
      })
      .catch((e) => {
        if (active) E(e.message);
      });
    return () => {
      active = false;
    };
  }, [reload]);
  const content = (
    <div className="body">
      <p className="hint">
        {mobile === "member"
          ? "管理员可将当前账号添加至工作组。添加后请刷新列表。"
          : "工作组共享项目与人力池。首次加入默认只读，由管理员分配编辑权限。"}
      </p>
      {mobile === "member" && (
        <div className="flex wrap">
          <button className="btn" onClick={() => load((n) => n + 1)}>
            刷新工作组
          </button>
          <a href="/login">使用邀请码加入其他工作组或切换账号</a>
        </div>
      )}
      {!close && mobile === "member" && (
        <>
          <TokenButton open={() => setShowTokens(true)} />
          {showTokens && (
            <Tokens
              key={viewer}
              viewer={viewer}
              close={() => setShowTokens(false)}
            />
          )}
        </>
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
function TokenButton({ open }: { open: () => void }) {
  return (
    <button className="listRow" onClick={open}>
      <KeyRound />
      AI 接入与个人 Token
      <ChevronRight className="push" />
    </button>
  );
}
function Tokens({
  viewer,
  close,
  admin = false,
  localAdmin = false,
}: {
  close: () => void;
  admin?: boolean;
  viewer: string;
  localAdmin?: boolean;
}) {
  const [secret, setSecret] = useState("");
  return (
    <Dialog title="AI 接入 · 个人 Token" close={close}>
      <div className="body">
        <section className="aiDownloads" aria-label="AI 接入文件">
          <a href="/shixu-planner.zip" download className="plain blue">
            <Download />
            下载时序排期助手（Skill ZIP）
          </a>
          <small>
            包含助手指令、Python 客户端和接口说明。个人 Token 需单独配置。
          </small>
          <a href="/api-guide.md" download className="plain blue">
            <Download />
            下载 AI 接口说明（Markdown）
          </a>
        </section>
        {secret ? (
          <TokenSecret secret={secret} done={() => setSecret("")} />
        ) : (
          <TokenManager viewer={viewer} admin={admin} created={setSecret} />
        )}
        {localAdmin && location.protocol === "https:" ? (
          <small>
            此管理员账号签发的 Token 仅适用于电脑本机
            API。需要远程使用时，请登录普通成员账号创建个人 Token。
          </small>
        ) : (
          <small>接口地址　{location.origin}/api/plan</small>
        )}
      </div>
    </Dialog>
  );
}
function TokenSecret({ secret, done }: { secret: string; done: () => void }) {
  const field = React.useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setError("");
    } catch {
      setCopied(false);
      field.current?.select();
      setError("无法自动复制，请手动复制上方的 Token。");
    }
  }
  return (
    <div className="note fields">
      <strong role="status">仅显示一次，请立即保存，切勿分享给他人。</strong>
      <textarea
        ref={field}
        aria-label="新建的个人 Token"
        readOnly
        autoComplete="off"
        spellCheck={false}
        style={{ height: "7em", fontFamily: "monospace" }}
        value={secret}
        onFocus={(e) => e.target.select()}
      />
      <div className="flex wrap">
        <button className="btn" onClick={copy}>
          <Copy />
          {copied ? "已复制" : "复制 Token"}
        </button>
        <button className="plain" onClick={done}>
          我已保存
        </button>
      </div>
      <ErrorLine text={error} />
    </div>
  );
}
function TokenManager({
  viewer,
  admin,
  created,
}: {
  admin: boolean;
  created: (secret: string) => void;
  viewer: string;
}) {
  const [items, I] =
      useState<{ id: string; name: string; scope: string; expiry: number }[]>(),
    [name, N] = useState(""),
    [scope, S] = useState("read"),
    [days, D] = useState(30),
    [err, E] = useState(""),
    [busy, setBusy] = useState(false),
    [reload, load] = useState(0);
  const permission = !admin && scope === "admin" ? "read" : scope;
  useEffect(() => {
    let active = true;
    api("tokens", { viewer })
      .then((x) => {
        if (active) I(x.tokens);
      })
      .catch((e) => {
        if (active) E(e.message);
      });
    return () => {
      active = false;
    };
  }, [reload, viewer]);
  return (
    <>
      <p className="hint">
        AI
        可访问你已加入的工作组。读写范围随你的授权实时变化，选择「组内读写」也只能修改你有权编辑的内容。
        {admin && "管理员 Token 还可管理工作组与权限。"}
        {process.env.NEXT_PUBLIC_PORTABLE !== "true" &&
          "托管私有站点另需平台访问凭据。"}
      </p>
      <form
        className="fields"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!items || busy || !name.trim()) return;
          setBusy(true);
          E("");
          try {
            const x = await api("mint", {
              viewer,
              name: name.trim(),
              scope: permission,
              days,
            });
            created(x.key);
          } catch (e) {
            E(e instanceof Error ? e.message : "操作失败");
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={!items || busy}>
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
              权限上限
              <Select value={permission} onChange={(e) => S(e.target.value)}>
                <option value="read">只读</option>
                <option value="write">组内读写</option>
                {admin && <option value="admin">管理员</option>}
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
          <button className="primary" disabled={!name.trim()}>
            <KeyRound />
            创建 Token
          </button>
        </fieldset>
      </form>
      <ErrorLine text={err} />
      {!items &&
        (err ? (
          <button
            className="btn"
            onClick={() => {
              E("");
              load((n) => n + 1);
            }}
          >
            重新加载 Token
          </button>
        ) : (
          <small role="status">正在加载个人 Token…</small>
        ))}
      {items && <strong>我的 Token（{items.length}）</strong>}
      {items?.map((x) => (
        <div className="listRow" key={x.id}>
          <div>
            {x.name}
            <br />
            <small>
              {x.scope === "read"
                ? "只读"
                : x.scope === "write"
                  ? "组内读写"
                  : "管理员"}
              {" · "}
              {new Date(x.expiry).toLocaleString("zh-CN", {
                timeZone: "Asia/Shanghai",
              })}{" "}
              到期（北京时间）
            </small>
          </div>
          <button
            className="btn red push"
            disabled={busy}
            onClick={async () => {
              if (
                busy ||
                !confirm("确认撤销「" + x.name + "」？撤销后立即失效。")
              )
                return;
              setBusy(true);
              E("");
              try {
                I((await api("revoke", { id: x.id, viewer })).tokens);
              } catch (e) {
                E(e instanceof Error ? e.message : "操作失败");
              } finally {
                setBusy(false);
              }
            }}
          >
            撤销
          </button>
        </div>
      ))}
    </>
  );
}
export function Modals() {
  const fileRead = React.useRef(0);
  const {
    s,
    modal: { kind, id },
    open,
    selectGroup,
    manager,
    change,
    saving,
    clearSaveError,
    refresh,
  } = usePlan();
  const [err, E] = useState(""),
    [pending, setPending] = useState<{
      data: Data;
      sourceRevision: number;
    } | null>(null);
  const close = () => open();
  const canManageTokens = !s.mobile || s.mobile === "member";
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
  if (kind === "studio" && s.studio) return <PlanningStudio projectId={id!} />;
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
        admin={
          s.mobile
            ? undefined
            : () => open(s.admin ? "admin" : "unlock", "groups")
        }
      />
    );
  if (["conflicts", "allConflicts", "cell"].includes(kind))
    return <ConflictCards />;
  if (kind === "tokens" && canManageTokens)
    return (
      <Tokens
        key={s.me.id}
        viewer={s.me.id}
        close={close}
        admin={!s.mobile && s.admin}
        localAdmin={s.localAccounts && s.admin}
      />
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
              open("admin", id);
            } catch (e) {
              E(e instanceof Error ? e.message : "操作失败");
            }
          }}
        >
          <div className="body">
            <p className="hint">
              {s.setup
                ? "首次启用，请设置站点级管理员密码并妥善保存。"
                : "验证后可管理工作组与项目权限，会话有效期为 30 分钟。"}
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
    return <AdminConsole key={s.id} startGroups={id === "groups"} />;
  if (kind === "history")
    return (
      <Dialog title="变更记录" close={close}>
        <div className="body">
          {s.planning && (
            <button className="btn" onClick={() => open("versions")}>
              查看历史版本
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
      <Dialog title="账号与数据" close={close} pending={saving}>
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
          {canManageTokens && <TokenButton open={() => open("tokens")} />}
          {s.mobile === "member" ? (
            <p className="hint">
              独立账号 · 仅可访问已加入的工作组，权限由站点管理员分配。
            </p>
          ) : s.mobile ? (
            <p className="hint">
              已与电脑配对 · 管理员和令牌功能仅在电脑端开放。
            </p>
          ) : (
            <button
              className="listRow"
              onClick={() => open(s.admin ? "admin" : "unlock")}
            >
              <ShieldCheck />
              管理员系统
              <ChevronRight className="push" />
            </button>
          )}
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
            <FileButton
              className="listRow"
              label="从 JSON 恢复组数据"
              accept=".json"
              onFile={async (file) => {
                if (saving) return;
                const request = ++fileRead.current;
                setPending(null);
                clearSaveError();
                E("");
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
                      (k) => !["calendar", "projects", "people"].includes(k),
                    )
                  )
                    throw Error();
                  setPending({ data: v.data, sourceRevision: s.revision });
                } catch {
                  if (request === fileRead.current) E("无效的时序数据文件");
                }
              }}
            />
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
                请先备份数据库。工作组 JSON 文件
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
                onClick={() => {
                  if (saving) return;
                  if (s.revision !== pending.sourceRevision)
                    return E("工作组已变化，请重新选择文件并核对");
                  void change(
                    "恢复组数据",
                    (d) => Object.assign(d, pending.data),
                    false,
                    "restore",
                  );
                }}
              >
                确认覆盖
              </button>
              {saving && <p role="status">正在恢复组数据…</p>}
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
          通过底部导航切换页面。在时间轴上单指左右滑动可平移，双指捏合或展开可缩放。轻触特性查看详情。长按约半秒，待「已选中」提示出现后左右拖动，松手保存。拖动时用另一根手指轻触屏幕可取消改期。点击「视图」可回到今天、显示休息日或限定项目周期。
        </p>
        <strong>工作组与项目</strong>
        <p>
          示例工作组包含三个演示项目。管理员可在「管理员系统」中创建工作组，在「人力管理」中添加成员。点击项目名称可新建或切换项目。
        </p>
        <strong>特性树与层级</strong>
        <p>
          特性类型与层级可分别设置。将左侧手柄拖至目标行中部可设为子项，拖至行的上、下边缘可调整顺序，拖至表头可移至项目根层级。点击手柄也可选择上级、拆分任务或批量改期。仅叶子执行项参与排期，汇总节点根据下级执行项计算人力和交期。
        </p>
        <strong>特性描述与交付</strong>
        <p>
          汇总节点和执行项都支持 Markdown
          描述。点击时间轴上的「基线」选择立项快照。变更获批后，可更新批准版本。方框、圆点和勾号分别表示基线日期、预计日期和实际完成日期。交期偏差按所选快照的日历计算。登记完成后保留计划人力，清除完成日期后可重新拖动。
        </p>
        <strong>收藏项目</strong>
        <p>
          打开项目或项目人力后按 ⌘D / Ctrl+D
          收藏，或点击项目名旁的链接图标复制地址。书签保留工作组、项目和页签。打开链接需要工作组访问权限。
        </p>
        <strong>时间轴与交期</strong>
        <p>
          全局视图为最小缩放级别。勾选「仅项目周期」可将视图限制在项目起止日内，取消后可查看周期外的排期。任务合并显示时，点击合并项可放大视图，再拖动任务改期。
        </p>
        <p>
          点击日期添加阶段或里程碑。在名称栏按 Enter
          键可连续添加，也可粘贴多行名称。拖动日期可平移时间轴。在表头滚动滚轮可缩放，在图内缩放需同时按住
          Ctrl 或 ⌘
          键。表头获得焦点后，也可使用方向键平移、加减键缩放。双击表头可返回项目全局视图或人力月视图。
        </p>
        <p>
          默认仅显示工作日。勾选「显示休息日」可把里程碑和阶段拖到休息日。标题下方显示预计交期。所有下级执行项均已排期时，汇总节点才显示预计交期。到期后仍需确认实际交付。
        </p>
        <p>
          按 {historyKeys.undoLabel} 撤销，按 {historyKeys.redoLabel}{" "}
          重做。特性、公共投入、日历和试排草稿支持连续撤销。编辑文字时，快捷键仅作用于当前输入框。计划保存后仅可撤销最近一次修改。
        </p>
        <p>
          人力管理可切换双周、月度、波形和热力图。蓝线为全组已安排投入，绿虚线为可用量，红色为超载，点击日期可查看项目明细。
        </p>
        <strong>调整排期</strong>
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
        <strong>未指派任务与公共投入</strong>
        <p>
          未指定负责人时，可先填写日期和所需角色。未指派任务计入项目需求，指派后才占用成员人力。零投入任务可选「事件」或「等待」，工作量尚未确定时请选择「待估算」。
        </p>
        <p>
          在「项目人力 →
          公共投入」登记看护、评审等工作。按比例随周期增减，固定人日随工作日重新分摊。试排会保留已分配的公共投入。
        </p>
        <strong>逐日投入与自动避让</strong>
        <p>
          点击执行项，在波形图上纵向拖动或按上下方向键调整每日投入，点击日期可精确输入。蓝线表示本项投入，绿虚线是剩余可用量，红色斜纹是超出部分。0
          表示暂停。拖动排期后仍按工作日顺序保留投入。
        </p>
        <p>
          自动避让只调整本项。若其他特性已超载，从人力冲突打开协调排期，勾选可以调整的特性并排列优先级，核对交期后保存。
        </p>
        <strong>排期工具</strong>
        <p>
          在「排期工具」中点击「设置自动排期」，按优先顺序勾选执行项。未排期项可先安排日期，或选择候选成员同时指派负责人。「已排期未指派」需另外勾选，只匹配能按原排期投入的成员。点击「预览排期」核对依赖、交期和逐日投入，确认后整批保存。编辑单个执行项时，可在「依赖」中设置前置项，再到「自动排期」安排日期或匹配负责人。
        </p>
        <strong>工作量与冲突</strong>
        <p>
          例如，工作量为 3 人日，每个工作日投入 0.5 人日，预计需要 6
          个工作日。人力超载时仍可保存，点击冲突可查看具体日期和项目。点击底部的单位可切换人日与人月，1
          人月折合 21.75 人日。
        </p>
        <strong>协作与 AI</strong>
        <p>
          通过注册审核或邀请入组的成员默认只有读取权限。独立版保存后实时通知同组在线页面，托管版或推送断开时每
          2.5
          秒检查一次。未保存的描述仅自己可见。多人修改同一项时，先核对差异再保存。
        </p>
        {canManageTokens && (
          <button className="plain blue" onClick={() => open("tokens")}>
            <KeyRound />
            AI 接入与 Token
          </button>
        )}
      </div>
    </Dialog>
  );
}
