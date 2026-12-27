import React, { useState } from "react";
import type { State, Task, User } from "../domain/plan";
import { Avatar, Dialog, ErrorLine, Select, usePlan } from "./common";
import "./Binding.css";

function groupAccounts(s: State) {
  if (s.me.manager && s.mobile !== "read" && s.mobile !== "edit")
    return s.work?.accounts;
}

export function canSeeExecution(s: State, task: Task, edit: boolean) {
  return !!s.work && (edit || (!!task.owner && task.owner === s.work.person));
}

export { duplicateNames } from "../domain/names";

const identity = (user: User) => user.name + " · " + user.id;

export function BindingAction({ person }: { person: string }) {
  const { s, open } = usePlan();
  const accounts = groupAccounts(s);
  const linked = accounts?.find((a) => a.person === person);
  const mine = s.work?.person === person;
  if (!accounts) return mine ? <small>我的账号</small> : null;
  return (
    <button
      type="button"
      className="plain blue bindingAction"
      title={linked && identity(linked)}
      onClick={() => open("binding", person)}
    >
      {linked ? (
        <>
          <span>已关联</span>
          <small className="ell">{mine ? "我的账号" : linked.name}</small>
        </>
      ) : (
        "关联账号"
      )}
    </button>
  );
}

export function Binding() {
  const { s, m, modal, open, workAction } = usePlan();
  const accounts = groupAccounts(s);
  const person = m.people.get(modal.id ?? "");
  const [origin] = useState(() => ({
    group: s.id,
    user: s.me.id,
    person: modal.id,
    revision: s.revision,
    linked: accounts?.find((a) => a.person === modal.id),
  }));
  const [choice, choose] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (!busy) open();
  };
  if (
    !accounts ||
    !person ||
    origin.group !== s.id ||
    origin.user !== s.me.id ||
    origin.person !== person.id
  )
    return (
      <Dialog title="关联账号" close={close}>
        <div className="body">
          <ErrorLine text="成员不存在、账号已切换或关联权限已撤回。请关闭后重新核对。" />
        </div>
      </Dialog>
    );
  const { linked, revision } = origin;
  const stale = revision !== s.revision;
  const selected = accounts.find((a) => a.id === choice);
  const disabled =
    busy || stale || (!linked && (!selected || !!selected.person));
  return (
    <Dialog title={linked ? "管理账号关联" : "关联账号"} close={close}>
      <form
        className="bindingForm"
        onSubmit={async (e) => {
          e.preventDefault();
          if (disabled) return;
          setBusy(true);
          if (
            !(await workAction({
              op: "bind",
              person: person.id,
              account: linked ? "" : choice,
              revision,
            }))
          )
            setBusy(false);
        }}
      >
        <div className="body">
          <div className="flex">
            <Avatar p={person} size={36} />
            <div>
              <strong>{person.name}</strong> · {person.role || "未设置岗位"}
              <p className="hint">成员编号 {person.id}</p>
            </div>
          </div>
          {stale && (
            <ErrorLine text="工作组版本已更新。请关闭后重新核对账号关联。" />
          )}
          {linked ? (
            <>
              <p>
                已关联账号 <strong>{identity(linked)}</strong>
              </p>
              <p className="modeWarning">
                解除关联后，该账号将无法为此成员反馈进度，已有执行反馈将失效。任务指派、排期和实际完成日期保持不变。
              </p>
              <small>如需更换账号，请先解除关联，再选择新账号。</small>
            </>
          ) : (
            <>
              <label>
                组内账号
                <Select
                  required
                  disabled={stale || busy}
                  value={choice}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">请选择已加入本组的账号</option>
                  {choice && !selected && (
                    <option value={choice} disabled>
                      原账号已移除
                    </option>
                  )}
                  {accounts.map((a) => {
                    const owner = a.person && m.people.get(a.person);
                    return (
                      <option key={a.id} value={a.id} disabled={!!a.person}>
                        {identity(a)}
                        {owner && "（已关联 " + identity(owner) + "）"}
                      </option>
                    );
                  })}
                </Select>
              </label>
              {selected && (
                <p>
                  所选账号 <strong>{identity(selected)}</strong>
                </p>
              )}
              <small>
                同一账号在每个工作组内只能关联一位成员。若已关联其他成员，请先解除原关联。
              </small>
              <p>
                关联后，该账号可在「我的任务」中查看此成员的任务并反馈进度。项目编辑权限和工作组管理权限保持不变。
              </p>
            </>
          )}
        </div>
        <footer>
          <button type="button" className="btn" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className={linked ? "btn red" : "primary"}
            disabled={disabled}
          >
            {linked ? "解除关联" : "确认关联"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
