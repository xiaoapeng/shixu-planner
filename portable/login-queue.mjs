// Bound password work across listeners. Reserve one of three concurrent jobs
// for management operations authenticated by the server.
function slots(capacity, maxWaiting) {
  const waiting = new Set();
  let active = 0;
  let busy = 0;

  function grant() {
    active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active--;
      const next = waiting.values().next().value;
      next?.();
    };
  }

  function acquire(res) {
    if (res.destroyed) return null;
    if (active < capacity) return grant();
    if (waiting.size >= maxWaiting) {
      busy++;
      return null;
    }
    return new Promise((resolve) => {
      function finish(accepted) {
        if (!waiting.delete(start)) return;
        clearTimeout(timeout);
        res.off("close", cancel);
        resolve(accepted ? grant() : null);
      }
      const start = () => finish(true);
      const cancel = () => finish(false);
      const timeout = setTimeout(() => {
        busy++;
        cancel();
      }, 2000);
      waiting.add(start);
      res.once("close", cancel);
    });
  }

  return {
    acquire,
    get active() {
      return active;
    },
    get queued() {
      return waiting.size;
    },
    get busy() {
      return busy;
    },
  };
}

export function loginLimits() {
  const regular = slots(2, 12);
  const management = slots(1, 4);
  return {
    attempts: new Map(),
    rateLimited: 0,
    acquire: (verifiedManagement, res) =>
      (verifiedManagement ? management : regular).acquire(res),
    get active() {
      return regular.active + management.active;
    },
    get queued() {
      return regular.queued + management.queued;
    },
    get busy() {
      return regular.busy + management.busy;
    },
  };
}
