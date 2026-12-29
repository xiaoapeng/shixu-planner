import { analyze } from "../domain/plan";
import { compareRecommendations } from "../domain/scenarios";
import type { Request } from "./recommendAsync";

self.onmessage = ({ data: [plan, ...args] }: MessageEvent<Request>) => {
  try {
    self.postMessage({
      options: compareRecommendations(plan, analyze(plan), ...args),
    });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : "试排失败",
    });
  }
};
