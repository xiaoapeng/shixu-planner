/// <reference types="vite/client" />
import RecommendationWorker from "./recommend.worker.ts?worker";
import { compareRecommendations } from "../domain/scenarios";
import type { Model } from "../domain/plan";

type Args = Parameters<typeof compareRecommendations>;
export type Request = [Args[0], ...OmitModel<Args>];
type OmitModel<T> = T extends [unknown, Model, ...infer Tail] ? Tail : never;
export type Options = ReturnType<typeof compareRecommendations>;

export async function compareAsync(
  data: Args[0],
  model: Model,
  owner: string,
  ids: string[],
  today: string,
  linked: Args[5],
  target: string,
  date: string,
  baselines?: Args[8],
  signal?: AbortSignal,
): Promise<Options> {
  const rest: OmitModel<Args> = [
    owner,
    ids,
    today,
    linked,
    target,
    date,
    baselines,
  ];
  signal?.throwIfAborted();
  const fallback = () => compareRecommendations(data, model, ...rest);
  if (typeof Worker === "undefined") return fallback();
  let worker: Worker;
  try {
    worker = new RecommendationWorker();
  } catch {
    return fallback();
  }
  let abort: () => void;
  try {
    return await new Promise<Options>((resolve, reject) => {
      abort = () => reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      worker.onmessage = ({
        data,
      }: MessageEvent<{ options: Options } | { error: string }>) =>
        "error" in data ? reject(Error(data.error)) : resolve(data.options);
      worker.onerror = (event) => {
        event.preventDefault();
        try {
          resolve(fallback());
        } catch (error) {
          reject(error);
        }
      };
      worker.postMessage([data, ...rest] satisfies Request);
    });
  } finally {
    signal?.removeEventListener("abort", abort!);
    worker.terminate();
  }
}
