import type { View } from "./common";

const views: Record<View, string> = {
  时间轴: "",
  我的任务: "mine",
  特性树: "tree",
  项目人力: "effort",
  项目复盘: "review",
  人力管理: "workload",
  工作日历: "calendar",
};
export type Route = { group: string; project: string; view: View };

export function readRoute(search: string): Route {
  const query = new URLSearchParams(search);
  function id(key: string) {
    const values = query.getAll(key);
    if (!values.length) return "";
    if (values.length !== 1 || !/^[a-zA-Z0-9_-]{1,80}$/.test(values[0]))
      throw new Error("链接中的工作组或项目编号无效");
    return values[0];
  }
  return {
    group: id("group"),
    project: id("project"),
    view:
      (Object.keys(views) as View[]).find(
        (v) => views[v] === query.get("view"),
      ) ?? "时间轴",
  };
}
export function routePath({ group, project, view }: Route) {
  const query = new URLSearchParams();
  if (group) query.set("group", group);
  if (project) query.set("project", project);
  if (views[view]) query.set("view", views[view]);
  return query.size ? "/?" + query.toString() : "/";
}
export function resolveProject(projects: { id: string }[], requested: string) {
  if (!requested) return projects[0]?.id ?? "";
  if (!projects.some((p) => p.id === requested))
    throw new Error("找不到链接中的项目，可能已删除或不属于此工作组");
  return requested;
}
