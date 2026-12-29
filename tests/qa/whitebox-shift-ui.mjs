import { withGroup } from "./whitebox-group.mjs";
for (const holiday of [false, true])
  await withGroup(async ({ seed, page, url, group }) => {
    const from = "2027-01-04",
      to = "2028-01-31";
    const task = {
      id: "a",
      name: "联调",
      owner: "x",
      start: from,
      days: 2,
      rate: 1,
    };
    const project = {
      id: "p",
      name: "项目",
      from,
      to,
      features: [],
      phases: [],
      marks: [],
      rootTasks: [task],
    };
    const person = {
      id: "x",
      name: "工程师",
      rate: 1,
      color: 1,
      role: "研发",
      windows: [{ from, to: "2027-12-31", rate: 0 }],
    };
    const calendar = holiday
      ? Object.fromEntries(
          ["04", "05", "06", "07"].map((d) => ["2028-01-" + d, false]),
        )
      : {};
    await seed({ calendar, projects: [project], people: [person] });
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: "p", view: "tree" }),
    );
    await page.locator('[data-tree-id="a"] .childName').click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("开始日期").waitFor();
    if (!(await dlg.getByRole("button", { name: /均匀顺延/ }).count()))
      process.exitCode = 1;
    console.log(
      holiday,
      (await dlg.innerText())
        .split("\n")
        .filter((s) => /顺延|冲突|避让|2028/.test(s)),
    );
  });
