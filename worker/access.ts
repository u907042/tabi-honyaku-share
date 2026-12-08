/**
 * 身分關卡：Cloudflare Access（Google 登入）。
 * ACCESS_TEAM_DOMAIN（例如 https://<team>.cloudflareaccess.com）或 ACCESS_AUD 沒設時一律拒絕，Worker 不會變成公開的 API 代理。
 * 只有本機 `wrangler dev` 讀 .dev.vars 的 DEV_BYPASS_ACCESS=1 可略過（wrangler.jsonc 不得設定，有測試把關）。
 */
import { createRemoteJWKSet, jwtVerify } from "jose";

export type AccessEnv = { ACCESS_AUD?: string; ACCESS_TEAM_DOMAIN?: string; DEV_BYPASS_ACCESS?: string };
export type VerifyAccess = (token: string, audience: string[], teamDomain: string) => Promise<{ payload: { email?: unknown } }>;

/** 只接受 https://<team>.cloudflareaccess.com 這種網址，去掉結尾斜線。 */
export function teamDomain(value: string | undefined): string | null {
  const v = (value ?? "").trim().replace(/\/+$/, "");
  return /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/i.test(v) ? v : null;
}

const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const verifyWithTeamKeys: VerifyAccess = (token, audience, team) => {
  let keys = keySets.get(team);
  if (!keys) keySets.set(team, (keys = createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`))));
  return jwtVerify(token, keys, { issuer: team, audience });
};

/** 通過回登入的 email，否則回 null。 */
export async function accessEmail(request: Request, env: AccessEnv, verify: VerifyAccess = verifyWithTeamKeys): Promise<string | null> {
  if (env.DEV_BYPASS_ACCESS === "1" && isLocal(request)) return "dev@localhost";
  const audience = (env.ACCESS_AUD ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const team = teamDomain(env.ACCESS_TEAM_DOMAIN);
  if (!audience.length || !team) return null;
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return null;
  try {
    const { payload } = await verify(token, audience, team);
    return typeof payload.email === "string" && payload.email ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

function isLocal(request: Request) {
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}
