import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const mode of ["unchanged", "missing", "older-main", "other-branch"]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
    },
    async ({
      page,
      row,
      dialog,
      openStudio,
      order,
      read,
      save,
      rebase,
    }) => {
      const field = dialog.getByLabel("批次起点");
      const snapshot = () =>
        page.evaluate(() => {
          const key = Object.keys(sessionStorage).find(
            (k) => k.startsWith("sx-studio-") && !k.endsWith(":hints"),
          );
          if (!key) throw Error("missing main");
          const raw = sessionStorage.getItem(key);
          const main = JSON.parse(raw);
          const hints = JSON.parse(sessionStorage.getItem(key + ":hints"));
          return {
            key,
            raw,
            revision: main.revision,
            match: !hints || main.hintToken === hints.token,
          };
        });
      await row("c").locator(".studioRank").press("ArrowDown");
      const initial = await snapshot();
      const change = (await read()).data;
      change.calendar["2027-01-30"] = true;
      await save(change);
      await rebase();
      const updated = await snapshot();
      assert.equal(initial.revision, 2);
      assert.equal(updated.revision, 3);
      await row("a").locator(".studioRank").press("ArrowDown");
      await row("b").locator(".studioName").click();
      assert.deepEqual(await order(), [..."badc"]);
      // Replace only the injected test project's main entry with a genuine previous snapshot.
      if (mode !== "unchanged")
        await page.evaluate(
          ({ mode, key, old, branch }) => {
            if (mode === "missing") sessionStorage.removeItem(key);
            else
              sessionStorage.setItem(key, mode === "older-main" ? old : branch);
          },
          { mode, key: initial.key, old: initial.raw, branch: updated.raw },
        );
      await field.fill("2027-02-16");
      const stored = await snapshot();
      const status = await dialog.locator(".studioTitle").innerText();
      await page.reload();
      await openStudio();
      await row("b").locator(".studioName").click();
      const after = await order(),
        start = await field.inputValue();
      const latest = await read();
      assert.equal(latest.revision, 3);
      const result = [stored.revision, stored.match, after.join(""), start];
      results.push(result);
      console.log(JSON.stringify({ mode, result, status }));
    },
  );
}
for (const result of results)
  assert.deepEqual(result, [3, true, "badc", "2027-02-16"]);
