// 呼叫 Worker 的串流端點：邊收邊交給 onChunk。錯誤轉成中文訊息。

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const MESSAGES = {
  unauthorized: "登入已過期，請重新整理頁面登入",
  missing_anthropic_key: "伺服器還沒設定 Anthropic 金鑰",
  missing_openai_key: "伺服器還沒設定 OpenAI 金鑰",
  image_too_large: "照片太大",
  bad_image_type: "照片格式不支援",
  too_long: "文字太長（上限 2000 字）",
  empty: "沒有內容",
};

export async function errorFrom(res) {
  let body = null;
  try { body = await res.json(); } catch { /* 非 JSON */ }
  const code = body?.error ?? `HTTP ${res.status}`;
  const detail = body?.message ? `：${body.message}` : "";
  return new ApiError(`${MESSAGES[code] ?? code}${detail}`, res.status);
}

export async function streamText(url, init, onChunk, signal) {
  const res = await fetch(url, { ...init, signal, cache: "no-store" });
  if (!res.ok) throw await errorFrom(res);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let all = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const piece = dec.decode(value, { stream: true });
    all += piece;
    onChunk(all, piece);
  }
  return all;
}
