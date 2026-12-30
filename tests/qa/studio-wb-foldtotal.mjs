import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    const [a, b] = p.rootTasks;
    a.owner = b.owner = "p2";
    b.days = 3;
    a.start = "2027-01-04";
    b.start = "2027-01-05";
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a", "b"]],
      fixed: [],
    };
  },
  async ({ row, btn }) => {
    await btn("折叠A批").click();
    const name = row("a").locator(".studioName");
    const details = await name.innerText();
    console.log(
      details,
      await name.getAttribute("title"),
      await row("a").locator(".studioBar").getAttribute("aria-label"),
    );
    assert.match(details, /4 人日/, "折叠批次应显示整批工作量");
  },
);
