import type { Item } from "./plan.ts";

// Work on the visible calendar before compression. Keep the entire bar,
// including zero-load days, waits and testing, not just the booked slots.
export function scheduleGaps(
  dates: readonly string[],
  items: readonly Item[],
  phases: readonly { date: string }[],
  marks: readonly { date: string }[],
  pins: readonly string[],
): { first: string; last: string }[] {
  const count = dates.length;
  if (count < 4) return [];

  // A difference array avoids walking every day of every overlapping bar.
  const changes = new Int32Array(count + 1);
  function column(day: string) {
    let lo = 0,
      hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (dates[mid] < day) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function protect(first?: string, last?: string) {
    if (!first) return;
    const end = last || first;
    if (end < dates[0] || first > dates[count - 1]) return;
    const start = column(first);
    const limit = end === first ? start : column(end);
    // An event entirely on hidden rest days is drawn at the left edge
    // of the following visible day. Keep that boundary out of the gap.
    const stop = Math.max(start + 1, limit + Number(dates[limit] === end));
    changes[start]++;
    changes[stop]--;
  }
  for (const { start, end, release, task } of items) {
    protect(start, end);
    protect(release);
    protect(task.actual);
    protect(task.baseline);
    protect(task.delivery?.actual);
    protect(task.delivery?.releaseBaseline);
  }
  for (const phase of phases) protect(phase.date);
  for (const mark of marks) protect(mark.date);
  for (const day of pins) protect(day);

  // Use the uncompressed calendar, independent of pixels, filters and which
  // gaps have already been opened. A placeholder itself costs one column.
  const threshold = Math.max(3, Math.min(10, Math.round(count / 20)));
  const saved = new Int32Array(threshold + 1);
  const runs = [];
  let active = 0,
    first = 0;
  for (let index = 0; index <= count; index++) {
    active += changes[index];
    if (!active && index < count) continue;
    // An empty viewport still needs a scale for placing the first task.
    const length = index - first;
    if (length >= 3 && length < count) {
      runs.push({ first, length });
      saved[Math.min(length, threshold)] += length - 1;
    }
    first = index + 1;
  }
  // If repeated medium breaks can free a fifth of the viewport, take the
  // least aggressive cut that achieves it. Otherwise keep the base threshold.
  let minimum = threshold;
  let benefit = 0;
  for (let n = threshold; n >= Math.max(4, threshold / 2); n--) {
    benefit += saved[n];
    if (benefit * 5 >= count) {
      minimum = n;
      break;
    }
  }
  return runs
    .filter((run) => run.length >= minimum)
    .map(({ first, length }) => ({
      first: dates[first],
      last: dates[first + length - 1],
    }));
}
