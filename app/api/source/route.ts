import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { source } from "./archive.generated";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const user = await getChatGPTUser();
  const session = req.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)sx=([a-f0-9-]+)/)?.[1];
  if (
    !session ||
    !user ||
    !(await env
      .DB!.prepare(
        "SELECT id FROM security WHERE id=? AND value=? AND expiry>?",
      )
      .bind("session-" + session, user.userId, Date.now())
      .first())
  )
    return new Response("请先验证管理员密码", { status: 403 });
  return new Response(
    Uint8Array.from(atob(source), (c) => c.charCodeAt(0)),
    {
      headers: {
        "content-disposition": 'attachment; filename="shixu-source.tar.gz"',
        "content-type": "application/gzip",
        "cache-control": "private, no-store",
      },
    },
  );
}
