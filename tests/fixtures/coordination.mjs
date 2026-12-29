const day = (n) => "2027-01-" + String(n).padStart(2, "0");

function project(id, name, rootTasks) {
  return {
    id,
    name,
    from: day(4),
    to: day(29),
    features: [],
    marks: [],
    phases: [],
    rootTasks,
  };
}

function task(id, name, start, days, extra = {}) {
  return { id, name, owner: "lin", start: day(start), days, rate: 1, ...extra };
}

// 5 日固件与驱动冲突，7 日固件与标定、调试冲突。
// 固件移到 4、5 日，驱动移到 8、11 日，两条半天投入的曲线均可保留。
export function firmwarePlan({ background = 0 } = {}) {
  const data = {
    calendar: {},
    people: [
      {
        id: "lin",
        name: "林岚",
        role: "嵌入式工程师",
        color: 2,
        rate: 1,
        windows: [],
      },
      {
        id: "xu",
        name: "许舟",
        role: "测试工程师",
        color: 3,
        rate: 1,
        windows: [],
      },
    ],
    projects: [
      project("board", "控制板", [
        task("sensor", "传感器标定", 6, 1, { profile: [0.5] }),
        task("driver", "串口驱动", 4, 2, { profile: [0, 1, 0, 0, 0] }),
      ]),
      project("device", "边缘终端", [
        task("power", "电源调试", 4, 1, { profile: [0, 0, 0.5] }),
        task("firmware", "硬件固件", 4, 2, { profile: [0, 1, 0] }),
      ]),
    ],
  };
  if (background) {
    const tasks = Array.from({ length: background }, (_, i) =>
      task("case" + i, "测试用例 " + (i + 1), 4 + Math.floor(i / 100), 0.01, {
        owner: "xu",
        rate: 0.01,
      }),
    );
    data.projects.push(project("qa", "兼容性测试", tasks));
  }
  return {
    data,
    owner: "lin",
    today: day(4),
    ids: ["sensor", "driver", "power", "firmware"],
    target: "firmware",
    date: day(5),
  };
}

export function integrationPlan({ blocked = false } = {}) {
  const plan = firmwarePlan();
  const [board, device] = plan.data.projects;
  // 项目内有 20 个工作日，固定看护每天占 0.2 人日。
  board.overheads = [
    {
      id: "duty",
      owner: plan.owner,
      name: "样机看护",
      mode: "fixed",
      scope: "project",
      days: 4,
    },
  ];
  for (const project of plan.data.projects) {
    for (const t of project.rootTasks) {
      t.days *= 0.8;
      t.rate = 0.8;
      t.profile = t.profile.map((n) => n * 0.8);
    }
  }
  // 协议联调等待固件和驱动，移至 12、14 日可让出 13、15 日。
  const after = (...ids) => ids.map((id) => ({ id, lag: 0 }));
  board.rootTasks.push(
    task("radio", "射频测试", 12, 0.8, {
      profile: [0],
      predecessors: after("sensor"),
    }),
    task("protocol", "通信协议联调", 12, 1.6, {
      profile: [0, 0.8, 0],
      predecessors: after("firmware", "driver"),
    }),
    task("support", "现场值守", 18, blocked ? 1 : 0.8, { locked: true }),
  );
  device.rootTasks.push(
    task("flash", "存储测试", 13, 0.8, {
      profile: [0, 0],
      predecessors: after("power"),
    }),
    task("system", "整机验收", 19, 0.8, {
      predecessors: after("radio", "protocol", "flash"),
    }),
  );
  plan.ids.push("system", "radio", "flash", "protocol");
  if (blocked) plan.date = day(4);
  return plan;
}
