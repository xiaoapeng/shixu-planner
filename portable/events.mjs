// Only invalidate the client's cache. The plan API rechecks access on refresh.
export function planEvents(db) {
  const clients = new Set();
  let timer, unsubscribe, version, heartbeat;
  let stopped = false;
  let checking = false;
  let pending = false;

  async function readTeam(group) {
    const team = await db.one(
      "SELECT revision,members FROM teams WHERE id=?",
      group,
    );
    if (!team) return null;
    return {
      revision: team.revision,
      members: new Set(JSON.parse(team.members).map((m) => m.id)),
    };
  }
  const allowed = (team, user) => team && user && team.members.has(user.id);

  function remove(client) {
    clients.delete(client);
    if (clients.size === 0) {
      clearInterval(timer);
      unsubscribe?.();
      timer = undefined;
    }
  }

  function close(client, refresh = false) {
    remove(client);
    if (refresh) client.res.write("data: changed\n\n");
    client.res.end();
  }

  async function check(keepAlive = false) {
    if (checking) {
      pending = true;
      return;
    }
    checking = true;
    try {
      // Share the group read across all browsers watching that group.
      const teams = new Map();
      for (const client of [...clients]) {
        const { group, identify, id, res } = client;
        const user = await identify();
        if (!teams.has(group)) teams.set(group, await readTeam(group));
        const team = teams.get(group);
        if (!clients.has(client)) continue;
        if (user?.id !== id || !allowed(team, user)) {
          close(client, true);
          continue;
        }
        if (team.revision !== client.revision) {
          client.revision = team.revision;
          if (!res.write("data: changed\n\n")) close(client);
        } else if (keepAlive && !res.write(": ping\n\n")) close(client);
      }
    } catch {
      stopClients();
    } finally {
      checking = false;
      if (pending) {
        pending = false;
        void check();
      }
    }
  }

  function start() {
    version = db.dataVersion();
    heartbeat = Date.now() + 15000;
    unsubscribe = db.onCommit(() => check());
    timer = setInterval(() => {
      try {
        // SQLite data_version advances on commits from other connections only.
        const current = db.dataVersion();
        const keepAlive = Date.now() >= heartbeat;
        if (current !== version || keepAlive) {
          version = current;
          if (keepAlive) heartbeat = Date.now() + 15000;
          void check(keepAlive);
        }
      } catch {
        stopClients();
      }
    }, 200);
    timer.unref();
  }

  function stopClients() {
    for (const client of clients) close(client);
  }

  async function open(res, group, identify, channel) {
    if (!group) return res.writeHead(400).end();
    const user = await identify();
    const team = user && (await readTeam(group));
    if (res.destroyed) return;
    if (stopped || channel?.stopped || !allowed(team, user))
      return res.writeHead(403).end();
    if (!timer) start();
    const client = {
      channel,
      group,
      identify,
      id: user.id,
      revision: team.revision,
      res,
    };
    clients.add(client);
    res.once("close", () => remove(client));
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
  }

  return {
    open,
    // One commit subscription, with independent shutdown for each listener.
    channel() {
      const channel = { stopped: false };
      return {
        open: (res, group, identify) => open(res, group, identify, channel),
        stop() {
          channel.stopped = true;
          for (const client of clients)
            if (client.channel === channel) close(client);
        },
      };
    },
    stop() {
      stopped = true;
      stopClients();
    },
  };
}
