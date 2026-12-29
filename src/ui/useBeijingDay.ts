import { useEffect, useState } from "react";
import { add } from "../domain/plan";
import { today } from "../runtime";

// One date for all open views. Sleeping tabs can miss the midnight timer.
export function useBeijingDay() {
  const [day, setDay] = useState(today);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timer);
      const current = today();
      setDay(current);
      const midnight = Date.parse(add(current, 1) + "T00:00:00+08:00");
      timer = setTimeout(refresh, Math.max(1, midnight - Date.now()));
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return day;
}
