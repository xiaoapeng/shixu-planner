import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";

// Keep the actual JSON, headers and UTF-8 bytes. Vary only delivery of the
// first changed poll response. All subsequent requests pass through normally.
for (const stall of [true, false])
  await withGroup(async ({ seed, page, group, url }) => {
    const data = sample();
    await seed(data);
    await page.addInitScript((stall) => {
      const real = window.fetch.bind(window);
      window.slowPoll = { aborted: false, started: false, chunks: 0 };
      window.fetch = async (input, init) => {
        const response = await real(input, init);
        if (
          !init?.body ||
          typeof init.body !== "string" ||
          !init.body.includes('"op":"poll"') ||
          !response.ok ||
          window.slowPoll.started
        )
          return response;
        const bytes = new Uint8Array(await response.clone().arrayBuffer());
        if (bytes.length < 500) return response;
        const obs = window.slowPoll;
        obs.started = true;
        const body = new ReadableStream({
          start(controller) {
            const signal = init.signal;
            const stop = () => {
              obs.aborted = true;
              try {
                controller.error(new DOMException("Aborted", "AbortError"));
              } catch {}
            };
            signal?.addEventListener("abort", stop, { once: true });
            const push = (part) => {
              if (obs.aborted) return;
              controller.enqueue(part);
              obs.chunks++;
            };
            const limit = bytes.findIndex((x) => x >= 224) + 1;
            push(bytes.slice(0, limit));
            if (stall) return;
            setTimeout(() => push(bytes.slice(limit, limit + 4)), 8000);
            setTimeout(() => {
              if (obs.aborted) return;
              push(bytes.slice(limit + 4));
              controller.close();
              signal?.removeEventListener("abort", stop);
            }, 16000);
          },
        });
        return new Response(body, {
          status: response.status,
          headers: response.headers,
        });
      };
    }, stall);
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "tree" }),
    );
    const row = page.locator('[data-tree-id="at0"] .childName');
    await row.waitFor();
    data.projects[0].features[0].tasks[0].name = "流式复核 👋";
    await seed(data);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(() => window.slowPoll.started);
    await row.filter({ hasText: "流式复核 👋" }).waitFor({ timeout: 33000 });
    const result = await page.evaluate(() => window.slowPoll);
    console.log({ stall, ...result });
    assert.equal(result.aborted, stall);
    assert.equal(result.chunks, stall ? 1 : 3);
  });
