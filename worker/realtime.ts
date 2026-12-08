/**
 * 即時轉寫：向 OpenAI 要短效 client secret，手機再用它以 WebRTC 直連 https://api.openai.com/v1/realtime/calls。
 * 正式金鑰不離開 Worker。
 *
 * 2026-12-07 從 gpt-realtime-translate 改成只轉寫（使用者要「只要文字、不出聲、整段翻譯」）：
 * - gpt-realtime-translate 按音訊分鐘計費（US$0.034/分），沒有只回文字的選項，關掉譯音也不省錢，而且是邊聽邊逐句翻。
 * - gpt-live-transcribe 只轉寫、不產生聲音，US$0.017/分；不用自動斷句（turn_detection: null），
 *   由手機在按「結束」時 commit，整段原文交給 Claude（/api/refine）一次翻好。
 * - 實測（scripts/transcribe-spike.mjs）：日文辨識正確，commit 後約 0.6–0.7 秒拿到完整原文；中文輸出為簡體，偶有同音誤字。
 * 每次開始說話時，手機以 session.update 指定該段的語言（ja 或 zh）。
 */
export const RT_MODEL = "gpt-live-transcribe";
export const RT_SECRET_URL = "https://api.openai.com/v1/realtime/client_secrets";
export const RT_CALLS_URL = "https://api.openai.com/v1/realtime/calls";

/** 辨識提示詞：滑雪與旅行常用詞，降低同音誤字（例如「雪板」被聽成「学板」）。 */
export const RT_KEYWORDS = Object.freeze([
  "リフト", "ゴンドラ", "ロープウェイ", "ゲレンデ", "リフト券", "圧雪", "非圧雪", "パウダー", "レンタル", "スキー", "スノーボード", "運休", "樹氷", "蔵王",
  "雪板", "雪場", "纜車", "吊椅", "滑雪", "雪靴", "雪杖", "雪鏡",
]);

export type RealtimeEnv = { OPENAI_API_KEY?: string };
export type Fetch = typeof fetch;

/** 兩份官方文件對回應欄位寫法不一（`value` 或 `client_secret`），都接受。 */
export function extractSecret(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.value === "string" && b.value) return b.value;
  const cs = b.client_secret;
  if (typeof cs === "string" && cs) return cs;
  const nested = cs && typeof cs === "object" ? (cs as Record<string, unknown>).value : null;
  if (typeof nested === "string" && nested) return nested;
  return null;
}

/** 手機在每段開始時送的 session.update 也用這份設定，只換 languages。 */
export function transcriptionInput(languages?: string[]) {
  return {
    noise_reduction: { type: "near_field" },
    transcription: { model: RT_MODEL, keywords: [...RT_KEYWORDS], ...(languages ? { languages } : {}) },
    turn_detection: null,
  };
}

export async function createRealtimeSecret(env: RealtimeEnv, doFetch: Fetch = fetch) {
  if (!env.OPENAI_API_KEY) return { status: 503, body: { error: "missing_openai_key" } };
  const res = await doFetch(RT_SECRET_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ session: { type: "transcription", audio: { input: transcriptionInput() } } }),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try { parsed = JSON.parse(text); } catch { /* 非 JSON 錯誤頁 */ }
  if (!res.ok) {
    // 把 OpenAI 的錯誤訊息原樣交給頁面（不含金鑰），方便查證設定。
    const msg = (parsed as { error?: { message?: string } } | null)?.error?.message ?? text.slice(0, 300);
    return { status: 502, body: { error: "openai_error", upstreamStatus: res.status, message: msg } };
  }
  const secret = extractSecret(parsed);
  if (!secret) return { status: 502, body: { error: "no_secret_in_response", keys: parsed && typeof parsed === "object" ? Object.keys(parsed) : [] } };
  return { status: 200, body: { secret, model: RT_MODEL, callsUrl: RT_CALLS_URL, input: transcriptionInput() } };
}
