import { validatePlan } from "../../src/server/validate.ts";
import assert from "node:assert/strict";
// Compare backward constraints with every forward placement in the date range.
import { groupRisks } from "../../src/domain/dependencies.ts";
import {
  schedule,
  add,
  work,
  shiftWorkingDays,
} from "../../src/domain/plan.ts";
const from = "2027-01-04",
  base = { owner: "", start: from, rate: 1, days: 1 };
let n = 0,
  bad = 0;
const classes = new Map();
for (const calendar of [{}, { "2027-01-16": true, "2027-01-18": false }])
  for (const mode of [
    "",
    "event",
    "wait",
    "workwait",
    "after",
    "custom",
    "parallel",
  ])
    for (const testDays of [1, 2, 4, 7])
      for (const unit of ["work", "calendar"])
        for (const repair of [0, 1, 2])
          for (const pause of [0, 2]) {
            const a = { ...base, id: "a", name: "a" },
              b = {
                ...base,
                id: "b",
                name: "b",
                start: add(from, 2),
                days: 2,
                profile: pause ? [0, 0] : undefined,
              };
            if (["after", "custom", "parallel"].includes(mode)) {
              b.days += repair;
              b.delivery = {
                strategy: mode,
                testDays,
                unit,
                repair,
                ...(mode === "custom"
                  ? { profile: [0, 0, ...Array(repair).fill(1)] }
                  : {}),
              };
            } else {
              if (repair || unit == "work") continue;
              if (mode) {
                if (pause) continue;
                delete b.profile;
                b.days = 0;
                b.mode = mode === "event" ? mode : "wait";
                if (b.mode === "wait") {
                  b.waitUnit = mode === "wait" ? "calendar" : "work";
                  b.waitDays = testDays;
                }
              }
            }
            const plans = [];
            for (let j = 0; j < 35; j++) {
              const start = add(from, j),
                p = schedule({ ...b, start }, calendar);
              plans.push({ first: p.slots[0]?.day || p.start, end: p.end });
            }
            for (const type of ["FS", "SS", "SF", "FF"])
              for (const lag of [0, 1])
                for (const len of [18, 19, 20, 21, 22, 23, 24, 25, 26]) {
                  const to = add(from, len);
                  b.predecessors = [{ id: "a", type, lag }];
                  const project = {
                    id: "p",
                    name: "P",
                    from,
                    to,
                    rootTasks: [a, b],
                    phases: [],
                    features: [],
                    marks: [],
                  };
                  const data = { projects: [project], calendar, people: [] };
                  validatePlan(data);
                  const risk = groupRisks(data).get("a");
                  let want = "";
                  const allowed = plans.filter((p) => p.end <= to).at(-1);
                  if (!allowed) continue;
                  const bound = type[1] === "S" ? allowed.first : allowed.end;
                  for (let d = to; d >= from; d = add(d, -1)) {
                    if (
                      work(d, calendar) &&
                      shiftWorkingDays(
                        d,
                        lag + Number(type === "FS"),
                        calendar,
                      ) <= bound
                    ) {
                      want = d;
                      break;
                    }
                  }
                  if (!want) continue;
                  n++;
                  if (want !== risk.latest) {
                    bad++;
                    const key = [
                      mode,
                      unit,
                      type,
                      Math.sign(repair),
                      want < risk.latest,
                    ].join("/");
                    if (!classes.has(key))
                      classes.set(key, {
                        to,
                        lag,
                        pause,
                        testDays,
                        repair,
                        want,
                        shown: risk.latest,
                        bound,
                      });
                  }
                }
          }
console.log(n, bad, classes.size);
for (const [key, row] of classes) console.log(key, JSON.stringify(row));
assert.equal(bad, 0);
