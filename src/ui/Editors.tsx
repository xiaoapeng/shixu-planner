import React, { useState } from "react";
import { Plus, Trash2, X, AlertTriangle } from "lucide-react";
import { usePlan, Colors, Dialog, Select, ErrorLine } from "./common";
import {
  add,
  nextAvailable,
  uid,
  today,
  schedule,
  capacity,
  key,
  fmt,
  type Project,
  type Feature,
  type Task,
  type Person,
  type Mark,
} from "../domain/plan";
function DateField({
  value,
  onChange,
  required = false,
}: {
  value: string;
  onChange: (d: string) => void;
  required?: boolean;
}) {
  return (
    <input
      type="date"
      min="2000-01-01"
      max="2099-12-31"
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
export function Editor() {
  const {
    s,
    p,
    modal: { kind, id, sub, at },
    open,
    edit,
    manager,
    m,
    change,
    project,
  } = usePlan();
  const [rev] = useState(s.revision);
  const [err, error] = useState(""),
    [deleting, remove] = useState(false),
    [busy, wait] = useState(false);
  const close = () => open();
  const can =
    kind === "person" ? manager : kind === "project" && !id ? manager : edit;
  const [type, setType] = useState(kind),
    [parent, setParent] = useState(sub || p.features[0]?.id);
  const options = type === "phase" ? p.phases : p.marks;
  const [task, T] = useState<Task>(() => ({
    ...(m.items.get(id || "")?.task || {
      id: uid(),
      name: "",
      owner: "",
      days: 3,
      rate: 1,
      start: "",
    }),
    ...(at ? { start: at } : {}),
  }));
  const [l2, L] = useState<Feature>(
    () =>
      p.features.find((f) => f.id === id) || {
        id: uid(),
        name: "",
        color: p.features.length % 7,
        tasks: [],
      },
  );
  const [person, P] = useState<Person>(
    () =>
      m.people.get(id || "") || {
        id: uid(),
        name: "",
        role: "",
        color: s.data.people.length % 7,
        rate: 1,
        windows: [],
      },
  );
  const [mark, M] = useState<Mark>(
    () =>
      options.find((v) => v.id === id) || {
        id: uid(),
        name: "",
        date: at || p.from,
        color: options.length % 7,
      },
  );
  const [proj, Q] = useState<Project>(() =>
    id
      ? p
      : {
          id: uid(),
          name: "",
          from: today(),
          to: add(today(), 60),
          features: [],
          phases: [],
          marks: [],
        },
  );
  const [preset, setPreset] = useState(true);
  const title = (
    {
      task: "L3 特性",
      feature: "L2 特性",
      phase: "项目阶段",
      mark: "里程碑",
      person: "成员",
      project: "项目",
    } as Record<string, string>
  )[type];
  const obj =
    type === "task"
      ? task
      : type === "feature"
        ? l2
        : type === "person"
          ? person
          : type === "project"
            ? proj
            : mark;
  const scheduleInfo = schedule(task, s.data.calendar);
  const who = m.people.get(task.owner);
  const overload = who
    ? scheduleInfo.slots.filter(
        ({ day, load }) =>
          fmt(
            load +
              (m.cells
                .get(key(who.id, day))
                ?.items.filter((a) => a.item.task.id !== id)
                .reduce((n, a) => n + a.load, 0) || 0),
          ) > capacity(who, day),
      ).length
    : 0;
  const suggested =
    overload && can ? nextAvailable(task, m, s.data.calendar) : "";
  const label = !can ? "查看" : id ? "编辑" : "新建";
  function nameChange(v: string) {
    if (type === "task") T({ ...task, name: v });
    else if (type === "feature") L({ ...l2, name: v });
    else if (type === "person") P({ ...person, name: v });
    else if (type === "project") Q({ ...proj, name: v });
    else M({ ...mark, name: v });
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!can) return;
    if (rev !== s.revision)
      return error("计划已有更新，请关闭并重新打开后修改");
    if (
      type === "project" &&
      !deleting &&
      proj.phases.some((v) => v.date < proj.from || v.date > proj.to)
    )
      return error("已有阶段超出新周期，请先调整阶段起点");
    if (type === "project" && proj.to < proj.from)
      return error("结束时间不能早于开始时间");
    if (
      type === "person" &&
      deleting &&
      [...m.items.values()].some((i) => i.task.owner === id)
    )
      return error("该成员仍有负责的特性，请先重新指派");
    if (
      type === "person" &&
      person.windows.some(
        (w, i) =>
          w.from > w.to ||
          person.windows.some(
            (a, j) => i !== j && a.to >= w.from && a.from <= w.to,
          ),
      )
    )
      return error("时段有重叠或起止日期有误");
    if (
      type === "phase" &&
      !deleting &&
      (p.phases.some((v) => v.date === mark.date && v.id !== id) ||
        mark.date < p.from ||
        mark.date > p.to)
    )
      return error("阶段起点应在项目时间内，且不能与其他阶段相同");
    if (type === "task" && task.start && !task.owner && !deleting)
      return error("请先指定负责人，或清空日期存为待排期");
    wait(true);
    const ok = await change(
      (deleting ? "删除" : label) + title + " · " + obj.name,
      (d) => {
        const q = d.projects.find((v) => v.id === p.id)!;
        function put<V extends { id: string }>(a: V[], v: V) {
          const i = a.findIndex((t) => t.id === v.id);
          if (deleting) {
            if (i !== -1) a.splice(i, 1);
          } else if (i === -1) a.push(v);
          else a[i] = v;
        }
        if (type === "project") {
          if (!id && preset)
            proj.phases = [
              { id: uid(), date: proj.from, name: "项目执行", color: 0 },
            ];
          put(d.projects, proj);
        } else if (type === "person") put(d.people, person);
        else if (type === "feature") put(q.features, l2);
        else if (type === "task") {
          if (id && parent !== sub)
            q.features.forEach(
              (f) => (f.tasks = f.tasks.filter((t) => t.id !== id)),
            );
          put(q.features.find((f) => f.id === parent)!.tasks, {
            ...task,
            start: scheduleInfo.start,
          });
        } else put(type === "phase" ? q.phases : q.marks, mark);
      },
    );
    wait(false);
    if (ok && type === "project") project(deleting ? "" : proj.id);
    if (!ok)
      error("保存失败，请核对日期、工作量、权限与关联数据，或关闭后重试");
  }
  return (
    <Dialog title={label + title} close={close}>
      <form onSubmit={submit}>
        <div className="body">
          {!id && kind === "task" && (
            <div className="segments">
              <button
                type="button"
                className={type === "task" ? "on" : ""}
                onClick={() => setType("task")}
              >
                L3 特性
              </button>
              <button
                type="button"
                className={type === "feature" ? "on" : ""}
                onClick={() => setType("feature")}
              >
                L2 特性
              </button>
            </div>
          )}
          <fieldset disabled={!can || deleting}>
            <label>
              {type === "person" ? "姓名" : title + "名称"}
              <input
                required
                autoFocus
                maxLength={80}
                placeholder={"输入" + title + "名称"}
                value={obj.name}
                onChange={(e) => nameChange(e.target.value)}
              />
            </label>
            {type === "task" && (
              <>
                <label>
                  所属 L2
                  <Select
                    value={parent}
                    onChange={(e) => setParent(e.target.value)}
                  >
                    {p.features.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <div className="two">
                  <label>
                    负责人
                    <Select
                      value={task.owner}
                      onChange={(e) =>
                        T({
                          ...task,
                          owner: e.target.value,
                          ...(!e.target.value ? { start: "" } : {}),
                        })
                      }
                    >
                      <option value="">未指派</option>
                      {s.data.people.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} · {a.rate}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label>
                    开始日期（选填）
                    <DateField
                      value={task.start}
                      onChange={(start) => T({ ...task, start })}
                    />
                  </label>
                </div>
                <div className="two">
                  <label>
                    工作量（人天）
                    <input
                      required
                      type="number"
                      min=".5"
                      max="3000"
                      step=".01"
                      value={task.days || ""}
                      onChange={(e) => T({ ...task, days: +e.target.value })}
                    />
                  </label>
                  <label>
                    每日投入（0.01–1）
                    <input
                      required
                      type="number"
                      min=".01"
                      max="1"
                      step=".01"
                      value={task.rate || ""}
                      onChange={(e) => T({ ...task, rate: +e.target.value })}
                    />
                  </label>
                </div>
                <div className="note">
                  {task.days && task.rate
                    ? "预计 " +
                      Math.ceil(
                        Math.round(task.days * 100) /
                          Math.round(task.rate * 100),
                      ) +
                      " 个工作日"
                    : "请补全工作量"}
                  {scheduleInfo.start
                    ? " · " + scheduleInfo.start + " 至 " + scheduleInfo.end
                    : " · 未排期"}
                  {task.start && task.start !== scheduleInfo.start && (
                    <p>起始日为休息日，已顺延</p>
                  )}
                  {!!overload && (
                    <p className="red">{overload} 个工作日超载，仍可保存</p>
                  )}
                  {scheduleInfo.end > p.to && (
                    <p className="red">预计完成日超出项目周期</p>
                  )}
                </div>
                {suggested && (
                  <button
                    type="button"
                    className="plain blue"
                    onClick={() => T({ ...task, start: suggested })}
                  >
                    移至最近无冲突日期 · {suggested}
                  </button>
                )}
                {task.start && (
                  <button
                    type="button"
                    className="plain blue"
                    onClick={() => T({ ...task, start: "" })}
                  >
                    移回待排期
                  </button>
                )}
                {manager && !s.data.people.length && (
                  <button
                    type="button"
                    className="plain blue"
                    onClick={() => open("person")}
                  >
                    先添加人力池成员
                  </button>
                )}
              </>
            )}
            {type === "feature" && (
              <label>
                时间轴颜色
                <Colors
                  value={l2.color}
                  onChange={(color) => L({ ...l2, color })}
                />
              </label>
            )}
            {type === "project" && (
              <>
                <div className="two">
                  <label>
                    项目开始
                    <DateField
                      required
                      value={proj.from}
                      onChange={(from) => Q({ ...proj, from })}
                    />
                  </label>
                  <label>
                    项目结束
                    <DateField
                      required
                      value={proj.to}
                      onChange={(to) => Q({ ...proj, to })}
                    />
                  </label>
                </div>
                {!id && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={preset}
                      onChange={(e) => setPreset(e.target.checked)}
                    />
                    添加默认执行阶段
                  </label>
                )}
              </>
            )}
            {(type === "phase" || type === "mark") && (
              <>
                <label>
                  {type === "phase" ? "阶段开始日期" : "里程碑日期"}
                  <DateField
                    required
                    value={mark.date}
                    onChange={(date) => M({ ...mark, date })}
                  />
                </label>
                {type === "phase" && (
                  <>
                    <Colors
                      value={mark.color}
                      onChange={(color) => M({ ...mark, color })}
                    />
                    <small>自动延续至下一阶段开始前一天或项目结束日。</small>
                  </>
                )}
              </>
            )}
            {type === "person" && (
              <>
                <div className="two">
                  <label>
                    岗位
                    <input
                      value={person.role}
                      maxLength={60}
                      onChange={(e) => P({ ...person, role: e.target.value })}
                    />
                  </label>
                  <label>
                    默认可用人力
                    <input
                      required
                      type="number"
                      min="0"
                      max="1"
                      step=".01"
                      value={person.rate}
                      onChange={(e) => P({ ...person, rate: +e.target.value })}
                    />
                  </label>
                </div>
                <Colors
                  value={person.color}
                  onChange={(color) => P({ ...person, color })}
                />
                <strong>分时段可用人力</strong>
                <small>
                  时段覆盖默认值。仅在指定期间投入时，把默认值设为
                  0。请假时段可设为 0。
                </small>
                {person.windows.map((w, i) => {
                  const editW = (value: Partial<typeof w>) =>
                    P({
                      ...person,
                      windows: person.windows.map((v, j) =>
                        j === i ? { ...v, ...value } : v,
                      ),
                    });
                  return (
                    <div className="window" key={i}>
                      <DateField
                        required
                        value={w.from}
                        onChange={(from) => editW({ from })}
                      />
                      <DateField
                        required
                        value={w.to}
                        onChange={(to) => editW({ to })}
                      />
                      <input
                        type="number"
                        required
                        min="0"
                        max="1"
                        step=".01"
                        value={w.rate}
                        onChange={(e) => editW({ rate: +e.target.value })}
                      />
                      <button
                        type="button"
                        className="icon"
                        onClick={() =>
                          P({
                            ...person,
                            windows: person.windows.filter((_, j) => i !== j),
                          })
                        }
                      >
                        <X />
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="plain blue"
                  onClick={() =>
                    P({
                      ...person,
                      windows: [
                        ...person.windows,
                        { from: today(), to: today(), rate: 0.5 },
                      ],
                    })
                  }
                >
                  <Plus />
                  添加时段
                </button>
              </>
            )}
          </fieldset>
          {type === "project" && id && (
            <>
              {(["phase", "mark"] as const).map((k) => (
                <div key={k}>
                  <div className="flex">
                    <strong>{k === "phase" ? "阶段" : "里程碑"}</strong>
                    {can && (
                      <button
                        type="button"
                        className="icon tiny"
                        onClick={() => open(k)}
                      >
                        <Plus />
                      </button>
                    )}
                  </div>
                  {[...(k === "phase" ? p.phases : p.marks)]
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map((v) => (
                      <button
                        type="button"
                        key={v.id}
                        className="listRow"
                        onClick={() => open(k, v.id)}
                      >
                        {v.name}
                        <small className="push">{v.date}</small>
                      </button>
                    ))}
                </div>
              ))}
            </>
          )}
          {type === "task" && id && m.errors.has(id) && (
            <button
              type="button"
              className="plain red"
              onClick={() => open("conflicts", id)}
            >
              <AlertTriangle />
              查看当前冲突
            </button>
          )}
          {deleting && (
            <p className="error">确认删除「{obj.name}」及其下所有关联内容？</p>
          )}
          <ErrorLine text={err} />
        </div>
        <footer>
          {id && can && (type !== "project" || manager) && (
            <button
              className="plain red"
              type="button"
              onClick={() => remove(!deleting)}
            >
              <Trash2 />
              {deleting ? "取消删除" : "删除"}
            </button>
          )}
          <div className="push" />
          <button className="btn" type="button" onClick={close}>
            {can ? "取消" : "关闭"}
          </button>
          {can && (
            <button
              className={"primary" + (deleting ? " danger" : "")}
              disabled={busy}
            >
              {deleting ? "确认删除" : "保存"}
            </button>
          )}
        </footer>
      </form>
    </Dialog>
  );
}
