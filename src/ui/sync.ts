// A notification carries no plan data. Every refresh goes through the versioned,
// authenticated read path, including the first read after a reconnect.
export function subscribePlan(
  group: string,
  refresh: () => void,
  setLive: (live: boolean) => void,
  doc: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">,
  win: Pick<Window, "addEventListener" | "removeEventListener">,
  connect?: (url: string) => EventSource,
) {
  let stream: EventSource | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  function schedule(live: boolean) {
    clearInterval(timer);
    setLive(live);
    // A periodic check also catches admin session expiration without a write.
    timer = setInterval(refresh, live ? 15000 : 2500);
  }
  function disconnect() {
    clearInterval(timer);
    stream?.close();
    stream = undefined;
  }
  function start() {
    if (doc.hidden) return;
    schedule(false);
    if (!connect) return;
    const source = connect("/api/events?group=" + encodeURIComponent(group));
    stream = source;
    source.onopen = () => {
      if (source !== stream) return;
      schedule(true);
      refresh();
    };
    source.onmessage = () => {
      if (source === stream) refresh();
    };
    source.onerror = () => {
      if (source === stream) schedule(false);
    };
  }
  function focus() {
    if (!doc.hidden) refresh();
  }
  function visibility() {
    disconnect();
    if (!doc.hidden) {
      focus();
      start();
    }
  }
  start();
  win.addEventListener("focus", focus);
  doc.addEventListener("visibilitychange", visibility);
  return () => {
    disconnect();
    win.removeEventListener("focus", focus);
    doc.removeEventListener("visibilitychange", visibility);
  };
}
