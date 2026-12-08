/**
 * Cloudflare Worker 入口。靜態資源（public/）由 Static Assets 提供；`/api/*` 才進到這裡。
 * 所有 /api/* 先過 Cloudflare Access 關卡。
 */
import { accessEmail, type AccessEnv } from "./access.ts";
import { createRealtimeSecret, type RealtimeEnv } from "./realtime.ts";
import { buildPhoto, buildRefine, buildText, defaultStreamer, errorLabel, readPhoto, textStream, type ClaudeEnv, type ClaudeRequest, type StreamEvents } from "./claude.ts";

export interface Env extends AccessEnv, RealtimeEnv, ClaudeEnv {
  ASSETS: Fetcher;
}

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

async function readJson(request: Request): Promise<unknown> {
  try { return await request.json(); } catch { return null; }
}

async function streamClaude(params: ClaudeRequest | string, env: Env, streamer?: StreamEvents): Promise<Response> {
  if (typeof params === "string") return json({ error: params }, 400);
  if (!env.ANTHROPIC_API_KEY) return json({ error: "missing_anthropic_key" }, 503);
  try {
    const events = await (streamer ?? defaultStreamer(env.ANTHROPIC_API_KEY))(params);
    return new Response(textStream(events), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (err) {
    return json({ error: "anthropic_error", message: errorLabel(err) }, 502);
  }
}

export async function handleApi(request: Request, env: Env, deps: { streamer?: StreamEvents; fetch?: typeof fetch } = {}): Promise<Response> {
  const url = new URL(request.url);
  if (!(await accessEmail(request, env))) return json({ error: "unauthorized" }, 401);

  if (url.pathname === "/api/session") return json({ status: "ok" });
  if (request.method !== "POST") return json({ error: "not_found" }, 404);

  switch (url.pathname) {
    case "/api/rt-session": {
      const r = await createRealtimeSecret(env, deps.fetch);
      return json(r.body, r.status);
    }
    case "/api/refine":
      return streamClaude(buildRefine(await readJson(request)), env, deps.streamer);
    case "/api/text":
      return streamClaude(buildText(await readJson(request)), env, deps.streamer);
    case "/api/photo": {
      const photo = await readPhoto(request);
      if (typeof photo === "string") return json({ error: photo }, 400);
      return streamClaude(buildPhoto(photo.mediaType, photo.base64, photo.note), env, deps.streamer);
    }
  }
  return json({ error: "not_found" }, 404);
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

export default worker;
