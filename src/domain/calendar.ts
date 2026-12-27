export type Calendar = Record<string, boolean>;
export const dayNumber = (d: string) => Date.parse(d + "T00:00:00Z") / 86400000;
export const add = (d: string, n: number) =>
  new Date((dayNumber(d) + n) * 86400000).toISOString().slice(0, 10);
export const diff = (a: string, b: string) =>
  Math.round(dayNumber(a) - dayNumber(b));
export const week = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();
export const today = () =>
  new Date(Date.now() + 28800000).toISOString().slice(0, 10);
export const md = (d: string) =>
  d ? Number(d.slice(5, 7)) + "/" + Number(d.slice(8)) : "—";
export const range = (n: number) =>
  Array.from({ length: Math.max(0, n) }, (_, i) => i);
export const validDate = (d: string) =>
  /^20\d\d-\d\d-\d\d$/.test(d) &&
  Number.isFinite(dayNumber(d)) &&
  add(d, 0) === d;
export const natural = (d: string) => week(d) !== 0 && week(d) !== 6;
export const work = (d: string, c: Calendar) => c[d] ?? natural(d);
