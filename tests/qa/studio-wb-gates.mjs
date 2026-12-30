import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    const [a, b, c] = p.rootTasks;
    a.start = "2027-01-04";
    b.start = "2027-01-11";
    c.start = "2027-01-04";
    c.predecessors = [
      { id: "a", lag: 0 },
      { id: "b", lag: 0 },
    ];
  },
  async ({ btn, dialog }) => {
    await btn("1 项需核对").click();
    const reasons = await dialog.locator(".studioPanelBody").innerText();
    console.log(reasons);
    assert.doesNotMatch(reasons, /前置「任务a」，最早开工 2027-01-12/);
  },
);
