export const jan = "2027-01-",
  feb = "2027-02-",
  fri = jan + "29",
  sun = jan + "31",
  mon = feb + "01",
  tue = feb + "02",
  wed = feb + "03";
export const marks = [fri, sun, mon, tue, wed];
export const links = [
  ["a", "b", fri, tue],
  ["c", "a", jan + "27", jan + "28"],
  ["b", "d", tue, wed],
];
export function zoomProject(p, data) {
  p.to = feb + "28";
  p.phases = [p.from, mon, wed].map((date, i) => ({
    id: "s" + i,
    date,
    name: ["开发", "准入", "验收"][i],
    color: i,
  }));
  p.marks = marks.map((date, i) => ({
    id: "m" + i,
    name: "节点" + i,
    date,
    color: i % 3,
  }));
  data.calendar = { [mon]: false };
  const [a, b, c, d] = p.rootTasks;
  Object.assign(a, {
    owner: "p2",
    start: jan + "28",
    days: 1.46,
    profile: [0.41, 0.59],
    delivery: {
      unit: "work",
      testDays: 2,
      strategy: "custom",
      repair: 0.46,
      profile: [0.17, 0.29],
    },
    predecessors: [{ id: "c", lag: 0 }],
    phaseDeadline: { id: "s2", advance: 0 },
  });
  Object.assign(b, {
    start: tue,
    days: 0.33,
    owner: "p2",
    predecessors: [{ id: "a", lag: 0, gate: "release" }],
    phaseDeadline: { id: "s1", advance: 0 },
  });
  Object.assign(c, {
    start: jan + "27",
    owner: "p2",
    days: 0.65,
    phaseDeadline: { id: "s0", advance: 0 },
  });
  Object.assign(d, {
    start: wed,
    owner: "p2",
    days: 0.51,
    predecessors: [{ id: "b", lag: 0 }],
  });
  data.projects.push({
    ...p,
    id: "q",
    name: "外部",
    marks: [],
    phases: [],
    rootTasks: [
      {
        id: "ext",
        name: "值守",
        owner: "p2",
        start: fri,
        days: 1.09,
        rate: 1,
        profile: [0.4, 0.49, 0.2],
      },
    ],
  });
}
