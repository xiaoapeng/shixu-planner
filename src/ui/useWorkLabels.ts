import { useMemo } from "react";
import { workLabels } from "../domain/workLabels";
import { usePlan } from "./common";

export function useWorkLabels() {
  const { s } = usePlan();
  return useMemo(() => workLabels(s.data), [s.data]);
}
