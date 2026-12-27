import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { endpoint } from "../../../src/server/service";
import { d1Store } from "../../../src/server/d1";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const user = await getChatGPTUser();
  const identity = user
    ? { id: user.userId, name: user.displayName }
    : process.env.NODE_ENV === "development"
      ? { id: "local", name: "体验用户" }
      : null;
  return endpoint(request, d1Store(env.DB!), identity);
}
