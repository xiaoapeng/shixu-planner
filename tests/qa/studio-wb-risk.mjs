import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    const [a, b, c, d] = p.rootTasks;
    a.owner = "p2";
    b.start = "2027-01-05";
    b.predecessors = [{ id: "a", lag: 0 }];
    c.start = d.start = "2027-01-05";
    d.predecessors = [{ id: "c", lag: 0 }];
  },
  async ({ row, dialog }) => {
    await row("a").locator(".studioName").click();
    await dialog.getByLabel("批次起点").fill("2027-01-04");
    const risk = dialog.getByRole("button", { name: /^\d+ 项需核对$/ });
    const count = parseInt(await risk.innerText());
    console.log(
      count,
      await row("a").locator(".studioBar").getAttribute("title"),
    );
    await risk.click();
    const list = dialog.locator(".studioPanelBody .studioListBtn");
    console.log(await list.allInnerTexts());
    assert.equal(await list.count(), count);
  },
);
