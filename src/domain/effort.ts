import { developmentCents } from "./delivery.ts";
import { duration, trimProfile, type Task } from "./plan.ts";

/** Trim a detached draft's development curve at release, before testing and repair. */
export function trimDevelopmentProfile(task: Task) {
  const development = task.delivery
    ? { ...task, delivery: undefined, days: developmentCents(task) / 100 }
    : task;
  const profile =
    task.profile && trimProfile(task.profile.slice(0, duration(development)));
  if (profile) task.profile = profile;
  else delete task.profile;
}
