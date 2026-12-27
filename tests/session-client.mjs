import assert from "node:assert/strict";
const secret = crypto.randomUUID();
const sessions = new WeakMap();
// Each suite starts with an isolated empty database. Go through the same
// first-login form as the browser and share its cookie with test clients.
export async function adminCookie(server) {
  if (!sessions.has(server))
    sessions.set(
      server,
      (async () => {
        const origin = "http://127.0.0.1:" + server.address().port;
        const r = await fetch(origin + "/member", {
          method: "POST",
          headers: { origin },
          redirect: "manual",
          body: new URLSearchParams({
            mode: "setup",
            name: "admin",
            password: secret,
            repeat: secret,
          }),
        });
        assert.equal(r.status, 303);
        return r.headers.getSetCookie()[0].split(";")[0];
      })(),
    );
  return sessions.get(server);
}
export async function signIn(page, server) {
  const [name, value] = (await adminCookie(server)).split("=");
  await page
    .context()
    .addCookies([
      {
        name,
        value,
        url: "http://127.0.0.1:" + server.address().port + "/",
        httpOnly: true,
      },
    ]);
}
