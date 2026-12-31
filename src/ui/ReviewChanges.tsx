import { useMemo, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import {
  byMember,
  planPeriods,
  type PlanChanges,
  type ReviewChange,
  type ReviewUnit,
} from "../domain/reviewChanges";
import { monthValue } from "./common";
import { fmt } from "../domain/plan";
import { labelSearchKey } from "../domain/names";
import { PAGE_SIZE, WorkListPage } from "./WorkListPage";
import "./ReviewChanges.css";

type Amounts = Pick<ReviewChange, "base" | "current" | "delta">;
const signed = (n: number) => (n > 0 ? "+" + n : String(n));
function months(days: number, precise = false) {
  return (
    (precise || (days && Math.abs(days) < 0.02175)
      ? Number((days / 21.75).toFixed(4))
      : monthValue(days)) + " 人月"
  );
}
function deltaText(days: number) {
  return days ? (days > 0 ? "+" : "−") + months(Math.abs(days)) : "持平";
}
function amounts(row: Amounts) {
  const precise =
    !!row.delta && monthValue(row.base) === monthValue(row.current);
  return [months(row.base, precise), months(row.current, precise)];
}
function Diff({ days }: { days: number }) {
  return (
    <b className="rvDiff" data-sign={Math.sign(days)}>
      {deltaText(days)}
    </b>
  );
}
function SearchBox({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (q: string) => void;
}) {
  return (
    <label className="rvSearch">
      <Search aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}

type Member = ReturnType<typeof byMember>[number];
type MemberWork = Member["works"][number];
function MemberPaths({ before, after }: MemberWork) {
  if (!after.length) return <span>{before?.path}</span>;
  if (after.length === 1 && (!before || before.path === after[0].path))
    return <span>{after[0].path}</span>;
  return (
    <div className="rvMemberPaths">
      {before && (
        <span>
          <small>基线</small> {before.path}
        </span>
      )}
      {after.map((item) => (
        <span key={item.id}>
          <small>当前</small> {item.path}
          {after.length > 1 && <strong> {item.days} 人日</strong>}
        </span>
      ))}
    </div>
  );
}

function MemberWorks({ person }: { person: Member }) {
  const [query, setQuery] = useState("");
  const { works } = person;
  const text = labelSearchKey(query);
  const searchable = !!text;
  // Search only the paths that contributed to this member and period.
  const keys = useMemo(
    () =>
      searchable
        ? works.map(({ before, after }) =>
            [before, ...after].map((part) =>
              part ? labelSearchKey(part.path + " " + part.id) : "",
            ),
          )
        : undefined,
    [works, searchable],
  );
  const matches = keys
    ? works.filter((_, i) => keys[i].some((key) => key.includes(text)))
    : works;
  const list = (offset: number) => (
    <div className="rvWorkList">
      {matches.slice(offset, offset + PAGE_SIZE).map((work) => (
        <div key={groupKey(work.group)}>
          <MemberPaths {...work} />
          <span>
            {work.base} → {work.current} 人日
          </span>
          <Diff days={work.delta} />
        </div>
      ))}
    </div>
  );
  if (works.length <= PAGE_SIZE) return list(0);
  return (
    <WorkListPage
      subject={`${person.name}的投入`}
      query={query}
      setQuery={setQuery}
      count={matches.length}
    >
      {list}
    </WorkListPage>
  );
}

function MemberRow({ person }: { person: Member }) {
  const [open, setOpen] = useState(false);
  const [base, current] = amounts(person);
  return (
    <details
      className="rvPerson"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      {/* Mount the first page on activation so the native disclosure opens
          with its contents ready. The toggle event also covers closing. */}
      <summary className="rvPersonGrid" onClick={() => setOpen(true)}>
        <span className="rvExpand">
          <ChevronRight />
          <b>{person.name}</b>
          {person.prior && person.prior !== person.name && (
            <small>原名 {person.prior}</small>
          )}
        </span>
        <span>
          <em>基线 </em>
          {base}
        </span>
        <span>
          <em>当前 </em>
          {current}
        </span>
        <Diff days={person.delta} />
      </summary>
      {open && <MemberWorks person={person} />}
    </details>
  );
}

function PeopleDetail({ changes }: { changes: PlanChanges }) {
  const [unit, setUnit] = useState<ReviewUnit>("month");
  const [key, choose] = useState("");
  const [query, search] = useState("");
  const [only, toggle] = useState(true);
  const [limit, more] = useState(10);
  const periods = useMemo(() => planPeriods(changes, unit), [changes, unit]);
  const max = periods.reduce((n, p) => Math.max(n, p.base, p.current), 0) || 1;
  const undated = changes.undated;
  const hasUndated = !!(undated.base || undated.current);
  const active = periods.find((p) => p.key === key);
  const unplanned = hasUndated && key === "undated";
  const selected = active ?? (unplanned ? undated : changes.total);
  const scope = active?.key ?? (unplanned ? "未排期" : "");
  const people = useMemo(
    () => byMember(changes, active?.key ?? (unplanned ? "undated" : "")),
    [changes, active, unplanned],
  );
  const text = labelSearchKey(query);
  const shown = people.filter(
    (person) =>
      (!only || person.changed) &&
      (!text ||
        [person.name, person.prior, person.id].some((x) =>
          labelSearchKey(x).includes(text),
        )),
  );
  const [base, current] = amounts(selected);
  return (
    <div className="rvPeopleBody">
      <div className="rvHead">
        <div className="rvTools">
          <div className="segments">
            {(["month", "quarter"] as const).map((u) => (
              <button
                key={u}
                className={unit === u ? "on" : ""}
                aria-pressed={unit === u}
                onClick={() => {
                  if (unit !== u) {
                    setUnit(u);
                    choose("");
                  }
                }}
              >
                {u === "month" ? "月度" : "季度"}
              </button>
            ))}
          </div>
          <small>
            点选时段查看人力增减
            {periods.length > 2 && (
              <span className="rvPanHelp">，左右滑动查看更多</span>
            )}
          </small>
        </div>
        <div className="rvLegend">
          <span>基线</span>
          <span>当前计划</span>
        </div>
      </div>
      <div
        className="rvCapacityPlot"
        role="group"
        aria-label="各期计划人月对比"
      >
        {periods.map((p, i) => {
          const [before, now] = amounts(p);
          return (
            <button
              key={p.key}
              className="rvPeriod"
              aria-pressed={active === p}
              onClick={() => choose(p.key)}
              aria-label={
                p.key +
                " 基线 " +
                before +
                "，当前计划 " +
                now +
                "，较基线" +
                deltaText(p.delta)
              }
              onKeyDown={(e) => {
                const to =
                  e.key === "ArrowLeft"
                    ? i - 1
                    : e.key === "ArrowRight"
                      ? i + 1
                      : e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? periods.length - 1
                          : null;
                if (to === null) return;
                e.preventDefault();
                if (!periods[to]) return;
                choose(periods[to].key);
                e.currentTarget
                  .parentElement!.querySelectorAll("button")
                  [to]?.focus();
              }}
            >
              <Diff days={p.delta} />
              <span className="rvPairBars" aria-hidden="true">
                <i style={{ height: (p.base * 100) / max + "%" }} />
                <i style={{ height: (p.current * 100) / max + "%" }} />
              </span>
              <span>{p.key}</span>
            </button>
          );
        })}
      </div>
      <div className="rvHead">
        <div className="rvTools">
          <button
            className="btn"
            aria-pressed={!scope}
            onClick={() => choose("")}
          >
            全周期
          </button>
          {hasUndated && (
            <button
              className="btn"
              aria-pressed={unplanned}
              onClick={() => choose("undated")}
            >
              未排期
            </button>
          )}
        </div>
        <small>
          仅已排期人力计入图中。
          {hasUndated && (
            <>
              未排期工作量　基线 {undated.base} 人日 → 当前 {undated.current}{" "}
              人日
            </>
          )}
        </small>
      </div>
      <div className="rvHead">
        <div className="rvPeopleScope" aria-live="polite">
          <strong>{scope || "全周期"} · 成员投入</strong>
          <span>
            {base} → {current}
          </span>
          <Diff days={selected.delta} />
        </div>
        <div className="rvTools">
          <label className="check">
            <input
              type="checkbox"
              checked={only}
              onChange={(e) => toggle(e.target.checked)}
            />
            仅看变化
          </label>
          <SearchBox label="搜索成员或编号" value={query} change={search} />
        </div>
      </div>
      <div key={scope}>
        {shown.length > 0 && (
          <div className="rvPersonGrid rvCompareHead" aria-hidden="true">
            <span>成员</span>
            <span>基线</span>
            <span>当前计划</span>
            <span>变化</span>
          </div>
        )}
        {shown.slice(0, limit).map((person) => (
          <MemberRow key={person.id} person={person} />
        ))}
        {!shown.length && (
          <p className="rvNoResults">
            {text
              ? "没有匹配的成员"
              : people.length
                ? "该范围内的成员投入没有变化"
                : "该范围内暂无计划投入"}
          </p>
        )}
        {shown.length > limit && (
          <button className="plain blue" onClick={() => more(limit + 20)}>
            查看更多成员
          </button>
        )}
      </div>
    </div>
  );
}
const driverLabels = {
  added: "新增特性",
  removed: "移出特性",
  revised: "原有特性调整",
  overhead: "公共投入",
};
export function ManpowerComparison({
  changes,
  version,
  unknown,
}: {
  changes: PlanChanges;
  version: string;
  unknown: [number, number];
}) {
  const [open, setOpen] = useState(false);
  const { total, drivers } = changes;
  const [base, current] = amounts(total);
  const max = Math.max(total.base, total.current) || 1;
  const reasons = (
    Object.keys(driverLabels) as (keyof typeof driverLabels)[]
  ).filter((key) => drivers[key]);
  return (
    <section className="rvPeople" aria-label="计划人力对比">
      <div className="rvHead">
        <h2>人力变化</h2>
        <small>全周期 · 含未排期工作量和公共投入 · 1 人月 = 21.75 人日</small>
      </div>
      <div className="rvManpowerSum">
        <div>
          <span>{version}</span>
          <strong>{base}</strong>
          <small>{total.base} 人日</small>
          <small className="rvComponents">
            特性 {fmt(total.base - changes.publicDays.base)} ＋ 公共投入{" "}
            {changes.publicDays.base} 人日
          </small>
          <i aria-hidden="true">
            <i style={{ width: (100 * total.base) / max + "%" }} />
          </i>
        </div>
        <div>
          <span>当前计划</span>
          <strong>{current}</strong>
          <small>{total.current} 人日</small>
          <small className="rvComponents">
            特性 {fmt(total.current - changes.publicDays.current)} ＋ 公共投入{" "}
            {changes.publicDays.current} 人日
          </small>
          <i aria-hidden="true">
            <i style={{ width: (100 * total.current) / max + "%" }} />
          </i>
        </div>
        <div>
          <span>
            较基线{total.delta > 0 ? "增加" : total.delta < 0 ? "减少" : ""}
          </span>
          <Diff days={total.delta} />
          <small>
            {signed(total.delta)} 人日
            {total.percent !== null &&
              !!total.percent &&
              " · " + signed(total.percent) + "%"}
          </small>
          {!!total.delta && (
            <small className="rvComponents">差额按人日增减折算</small>
          )}
        </div>
      </div>
      {!!(unknown[0] || unknown[1]) && (
        <small>
          仅对比已估算工作量。基线另有 {unknown[0]} 项、当前另有 {unknown[1]}{" "}
          项待估算。
        </small>
      )}
      {!!reasons.length && (
        <div className="rvDrivers">
          {reasons.map((k) => (
            <span key={k}>
              {driverLabels[k]} <Diff days={drivers[k]} />
            </span>
          ))}
        </div>
      )}
      <details
        className="rvPeopleDetail"
        onToggle={(e) => setOpen(e.currentTarget.open)}
      >
        <summary className="rvExpand">
          <ChevronRight />
          查看月度、季度和成员明细
        </summary>
        {open && <PeopleDetail changes={changes} />}
      </details>
    </section>
  );
}

const groupKey = (g: ReviewChange) =>
  g.before ? "before:" + g.before.id : "after:" + g.after[0].id;
type Work = ReviewChange["after"][number];
function WorkPlan({ work, side }: { work: Work; side: string }) {
  return (
    <div>
      <small>{side}</small>
      <b>{work.path}</b>
      <span>{work.who}</span>
      <span className="rvWorkAmount">
        {work.unknown ? (
          "待估算"
        ) : (
          <>
            <span>{months(work.days)}</span> <span>{work.days} 人日</span>
          </>
        )}
      </span>
      <span>
        {work.end
          ? work.start + (work.start !== work.end ? " 至 " + work.end : "")
          : "未排期"}
      </span>
    </div>
  );
}
const kinds = {
  added: "新增",
  removed: "移出",
  split: "拆分",
  inherited: "继承原项",
  merged: "合并",
  same: "",
};
function FeatureLine({ row }: { row: ReviewChange }) {
  const { before, after } = row;
  const [base, now] = amounts(row);
  const work = after.length === 1 ? after[0] : before!;
  const labels = [
    kinds[row.kind],
    row.renamed && "改名",
    row.moved && "所属特性变化",
    row.ownerChanged &&
      (after.length === 1 ? before!.who + " → " + after[0].who : "负责人变化"),
    row.rescheduled && "改期",
    row.firstLoadChange && "逐日投入变化",
    row.estimateChanged && "估算状态变化",
  ].filter(Boolean);
  return (
    <details className="rvFeatureChange">
      <summary className="rvFeatureGrid">
        <span className="rvExpand">
          <ChevronRight />
          <b>{work.name}</b>
          {row.moved && before ? (
            <small>
              {before.parent || "项目根"} → {work.parent || "项目根"}
            </small>
          ) : (
            work.parent && <small>{work.parent}</small>
          )}
          {labels.length > 0 && (
            <small className="rvReasons">{labels.join(" · ")}</small>
          )}
        </span>
        <span>
          <em>基线 </em>
          {!before ? (
            "—"
          ) : before.unknown ? (
            "待估算"
          ) : (
            <>
              {base}
              <small>{row.base} 人日</small>
            </>
          )}
        </span>
        <span>
          <em>当前 </em>
          {!after.length ? (
            "—"
          ) : after.every((a) => a.unknown) ? (
            "待估算"
          ) : (
            <>
              {now}
              <small>{row.current} 人日</small>
            </>
          )}
        </span>
        <span>
          {!row.delta && (before?.unknown || after.some((a) => a.unknown)) ? (
            "—"
          ) : (
            <Diff days={row.delta} />
          )}
          {!!row.delta && <small>{signed(row.delta)} 人日</small>}
        </span>
      </summary>
      <div className="rvWorkList">
        {before && <WorkPlan work={before} side="基线" />}
        {after.map((x) => (
          <WorkPlan key={x.id} work={x} side="当前计划" />
        ))}
        {row.firstLoadChange && (
          <p>
            首次投入差异　{row.firstLoadChange.day}　{row.firstLoadChange.base}{" "}
            → {row.firstLoadChange.current} 人日
          </p>
        )}
      </div>
    </details>
  );
}
const filters = {
  有变化: (r: ReviewChange) => r.changed,
  新增: (r: ReviewChange) => r.kind === "added",
  移出: (r: ReviewChange) => r.kind === "removed",
  原项人力增加: (r: ReviewChange) => r.kind !== "added" && r.delta > 0,
  原项人力减少: (r: ReviewChange) => r.kind !== "removed" && r.delta < 0,
  负责人变化: (r: ReviewChange) => r.ownerChanged,
  改期: (r: ReviewChange) => r.rescheduled,
  全部: () => true,
};
type Filter = keyof typeof filters;
function FeatureHead() {
  return (
    <div className="rvFeatureGrid rvCompareHead" aria-hidden="true">
      <span>特性</span>
      <span>基线人力</span>
      <span>当前计划</span>
      <span>人力变化</span>
    </div>
  );
}
export function FeatureComparison({ changes }: { changes: PlanChanges }) {
  const [query, search] = useState("");
  const [tab, select] = useState<Filter>("有变化");
  const [limit, more] = useState(6);
  const [expanded, showRoots] = useState(false);
  const [rootLimit, setRootLimit] = useState(20);
  const text = labelSearchKey(query);
  const { features, overheads } = changes;
  const candidates = useMemo(
    () =>
      text
        ? features.filter((row) =>
            [row.before, ...row.after].some(
              (w) => w && labelSearchKey(w.path + " " + w.who).includes(text),
            ),
          )
        : features,
    [features, text],
  );
  const rows = candidates.filter(filters[tab]);
  const count = features.reduce((n, g) => n + g.after.length, 0);
  const before = features.filter((r) => r.before).length;
  return (
    <section className="rvFeatureChanges" aria-label="特性计划对比">
      <div className="rvHead">
        <div className="rvTools">
          <h2>特性变化</h2>
          <small>
            基线 {before} 项 → 当前 {count} 项
          </small>
        </div>
        <SearchBox
          label="搜索特性或负责人"
          value={query}
          change={(value) => {
            search(value);
            more(6);
          }}
        />
      </div>
      {!!changes.roots.length && (
        <details
          className="rvOverhead"
          onToggle={(e) => showRoots(e.currentTarget.open)}
        >
          <summary className="rvExpand">
            <ChevronRight />
            按顶层特性汇总人力
          </summary>
          <small>各版分别汇总下属执行项，含未排期，公共投入另计。</small>
          {expanded && <FeatureHead />}
          {expanded &&
            changes.roots.slice(0, rootLimit).map((row) => {
              const [old, now] = amounts(row);
              return (
                <div className="rvFeatureGrid" key={row.id}>
                  <span className="rvExpand">
                    <b>
                      {row.old && row.now && row.old !== row.now
                        ? row.old + " → " + row.now
                        : (row.now ?? row.old)}
                    </b>
                    <small>
                      {[
                        !row.old ? "新增" : !row.now ? "移出" : "",
                        row.unknown && "含待估算",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  <span>
                    <em>基线 </em>
                    {row.old ? old : "—"}
                    {row.old && <small>{row.base} 人日</small>}
                  </span>
                  <span>
                    <em>当前 </em>
                    {row.now ? now : "—"}
                    {row.now && <small>{row.current} 人日</small>}
                  </span>
                  <Diff days={row.delta} />
                </div>
              );
            })}
          {expanded && rootLimit < changes.roots.length && (
            <button
              className="plain blue rvMore"
              onClick={() => setRootLimit(rootLimit + 30)}
            >
              查看更多顶层特性（还有 {changes.roots.length - rootLimit} 项）
            </button>
          )}
        </details>
      )}
      <div className="rvCompareFilters">
        {(Object.keys(filters) as Filter[]).map((k) => (
          <button
            key={k}
            aria-pressed={tab === k}
            onClick={() => {
              select(k);
              more(6);
            }}
          >
            {k} {k !== "全部" && candidates.filter(filters[k]).length}
          </button>
        ))}
      </div>
      <div>
        {rows.length > 0 && <FeatureHead />}
        {rows.slice(0, limit).map((row) => (
          <FeatureLine key={groupKey(row)} row={row} />
        ))}
        {!rows.length && (
          <p className="rvNoResults">
            {!text && tab === "有变化"
              ? "相对基线，特性计划没有变化。"
              : "没有符合条件的特性"}
          </p>
        )}
        {rows.length > limit && (
          <button
            className="plain blue rvMore"
            onClick={() => more(limit + 30)}
          >
            查看更多特性（还有 {rows.length - limit} 项）
          </button>
        )}
      </div>
      {features.some((f) => f.kind === "split") && (
        <small>拆分后的子项合并到原特性对比，展开可逐项核对。</small>
      )}
      {overheads.some((g) => g.changed) && (
        <details className="rvOverhead">
          <summary className="rvExpand">
            <ChevronRight />
            公共投入变化 · {overheads.filter((g) => g.changed).length} 项
          </summary>
          {overheads
            .filter((g) => g.changed)
            .map((g) => (
              <FeatureLine key={groupKey(g)} row={g} />
            ))}
        </details>
      )}
    </section>
  );
}
