import { withGroup } from "./whitebox-group.mjs";
import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
for (const paste of [false, true])
  await withGroup(async ({ page, url, group, seed, read }) => {
    await seed(sample());
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "effort" }),
    );
    await btn("公共投入").click();
    await btn("添加公共投入").click();
    const form = page.getByRole("dialog"),
      mode = form.getByLabel("投入方式"),
      input = form.getByLabel("总工作量（人日）");
    await form.getByLabel("事项名称").fill("周会");
    await mode.selectOption("fixed");
    if (paste) await input.fill("0.123");
    else {
      await input.selectText();
      await input.pressSequentially("0.123");
    }
    assert.equal(await input.evaluate((e) => e.checkValidity()), false);
    await mode.selectOption("rate");
    if ((await mode.inputValue()) === "rate") await mode.selectOption("fixed");
    console.log(paste, await input.inputValue());
    if (
      !(await input.evaluate((e) => e.checkValidity())) ||
      (await form.getByRole("button", { name: "保存" }).isDisabled())
    )
      return;
    await form.getByRole("button", { name: "保存" }).click();
    await form.waitFor({ state: "hidden" });
    const saved = (await read()).data.projects[0].overheads.find(
      (o) => o.name === "周会",
    );
    console.log(saved);
    if (saved) process.exitCode = 1;
  });
