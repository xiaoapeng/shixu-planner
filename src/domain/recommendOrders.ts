import type { Model } from "./plan.ts";
import type { DependencyRisk } from "./dependencies.ts";

// The search budget depends on selected work, never on unrelated projects.
// Start with complete schedules, then free smaller sets of bookings that
// cover the overloads. Short permutations can move only a few deliveries.
export function recommendationOrders(
  ids: string[],
  m: Model,
  risks: Map<string, DependencyRisk>,
  target: string,
  due: (id: string) => string,
) {
  const n = ids.length;
  const budget = n <= 10 ? 512 : n <= 20 ? 240 : n <= 50 ? 96 : 32;
  const orders = new Map<string, string[]>();
  function add(order: string[]) {
    if (order.length && orders.size < budget)
      orders.set(JSON.stringify(order), order);
  }
  add(ids);
  const earliest = [...ids].sort((a, b) => due(a).localeCompare(due(b)));
  const critical = [...earliest].sort(
    (a, b) =>
      (risks.get(a)?.slack ?? Infinity) - (risks.get(b)?.slack ?? Infinity),
  );
  add(earliest);
  add([...ids].reverse());
  add(critical);
  if (ids.includes(target)) {
    const others = ids.filter((id) => id !== target);
    add([target, ...others]);
    add(others);
  }
  if (n > 4) {
    // A fixed assignment may be part of several overloaded days. Greedily
    // release the work that covers the most outstanding person-days first.
    const need = new Map<string, number>();
    for (const id of ids)
      for (const c of m.errors.get(id) ?? [])
        need.set(c.day, Math.round((c.used - c.limit) * 100));
    const open = new Set(earliest),
      cover: string[] = [];
    const freed = (id: string, apply = false) => {
      let gain = 0;
      for (const s of m.items.get(id)!.slots) {
        const left = need.get(s.day) ?? 0;
        if (left <= 0) continue;
        const amount = Math.min(left, Math.round(s.load * 100));
        gain += amount;
        if (apply) need.set(s.day, left - amount);
      }
      return gain;
    };
    while (open.size && cover.length < budget) {
      let next = "",
        gain = 0;
      for (const id of open) {
        const value = freed(id);
        if (value > gain) {
          gain = value;
          next = id;
        }
      }
      if (!next) break;
      freed(next, true);
      open.delete(next);
      cover.push(next);
    }
    add(cover);
    add([...cover].reverse());
    const included = new Set(cover);
    add(critical.filter((id) => included.has(id)));
    for (const id of earliest) {
      if (included.has(id)) continue;
      add([...cover, id]);
      add([id, ...cover]);
      if (orders.size >= budget / 4) break;
    }
    for (const id of critical) {
      add([id]);
      add(critical.filter((x) => x !== id));
      add([id, ...critical.filter((x) => x !== id)]);
      if (orders.size >= budget / 2) break;
    }
  }
  // Breadth by subset size avoids spending the entire budget on the
  // permutations of the first few tasks.
  function visit(prefix: string[], size: number) {
    if (prefix.length === size) {
      add(prefix);
      return;
    }
    for (const id of ids) {
      if (orders.size >= budget) return;
      if (!prefix.includes(id)) visit([...prefix, id], size);
    }
  }
  for (let k = 1; k <= n && orders.size < budget; k++) visit([], k);
  return { orders: [...orders.values()], exhaustive: orders.size < budget };
}
