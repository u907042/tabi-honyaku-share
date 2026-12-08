/**
 * Claude 端點：精修（Sonnet 5.5）、拍照（Opus 5.5）、文字（Opus 5.5）。
 * 一律串流，Worker 把事件轉成純文字片段交給頁面。共用的系統提示加 cache_control。
 * server-side fallbacks "default"：誤擋（refusal）時由 API 自動換模型重跑。
 */
import Anthropic from "@anthropic-ai/sdk";

export type ClaudeEnv = { ANTHROPIC_API_KEY?: string };

export const MODELS = Object.freeze({ refine: "claude-sonnet-5-5", photo: "claude-opus-5-5", text: "claude-opus-5-5" });
export const LIMITS = Object.freeze({ maxImageBytes: 5_000_000, maxText: 2000, maxSegment: 6000, maxContextItems: 6 });
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export const BASE_SYSTEM = [
  "你是陪同台灣旅客在日本旅行的專業口譯。常見場景：滑雪場、溫泉旅館、餐廳、超市、藥妝店、車站。",
  "",
  "共同原則：",
  "- 中文一律用台灣繁體中文與台灣慣用語（例如：計程車、捷運、便利商店、纜車、雪道），不要出現簡體字。",
  "- 忠實翻譯，不加油添醋，不省略否定、條件、數字、價格、時間、日期、樓層、號碼。金額保留「円」。",
  "- 翻成日文時用自然、有禮貌的です・ます體，像旅客自己會講的話；對店員、旅館、雪場人員不必過度謙讓。",
  "- 專有名詞（地名、雪場、纜車線名、店名、料理名）保留日文原文，第一次出現時在括號附中文或讀音。",
  "- 語音辨識的原文可能有錯字或同音誤字，依上下文推斷原意；真的無法判斷時照字面翻並在句尾加「（？）」。",
  "",
  "滑雪與旅行常用詞（日文 → 台灣用語）：",
  "ゲレンデ＝滑雪場／雪道區；コース＝雪道；初級・中級・上級コース；圧雪＝壓雪；非圧雪＝未壓雪（粉雪）；新雪・パウダー＝新雪／粉雪；アイスバーン＝結冰面；",
  "リフト＝吊椅纜車；ゴンドラ＝箱型纜車；ロープウェイ＝空中纜車；リフト券＝纜車券；1日券・半日券・ナイター券＝一日券／半日券／夜滑券；運休＝停駛；強風のため運休＝因強風停駛；",
  "減速運転＝減速運轉；営業時間＝營業時間；最終乗車＝末班搭乘；コース外滑走禁止＝禁止滑出雪道外；立入禁止＝禁止進入；雪崩＝雪崩；視界不良＝能見度差；",
  "レンタル＝租借；板・ブーツ・ストック・ウェア・ヘルメット・ゴーグル＝雪板／雪靴／雪杖／雪衣／安全帽／雪鏡；スクール・レッスン＝滑雪學校／課程；",
  "樹氷＝樹冰（蔵王的冰雪怪物）；蔵王温泉＝藏王溫泉；共同浴場＝公共浴場；源泉かけ流し＝源泉放流；貸切風呂＝包租湯屋；",
  "チェックイン・アウト＝入住／退房；素泊まり＝不含餐住宿；一泊二食＝一泊二食；送迎バス＝接駁巴士；路線バス＝公車；",
  "税込・税抜＝含稅／未稅；お会計＝結帳；お通し＝小菜（居酒屋座位費）；おかわり自由＝免費續；アレルギー＝過敏；",
  "えび・かに・小麦・そば・卵・乳・落花生（ピーナッツ）・くるみ＝蝦／蟹／小麥／蕎麥／蛋／奶／花生／核桃。",
].join("\n");

const REFINE_INSTRUCTIONS = [
  "任務：口譯一整段話。對話中有人按住按鈕說完一段話，語音辨識把整段原文交給你，你要整段一次翻好。",
  "- 方向 ja→zh：輸出台灣繁體中文；方向 zh→ja：輸出給對方看的日文。",
  "- 整段理解後再翻，譯成通順連貫的一段話，不要逐句硬翻；段落很長時可依意思分成幾段。",
  "- 原文是語音辨識結果：中文可能是簡體、可能有同音誤字，依上下文推斷原意。",
  "- 參考前文理解上下文，但只翻譯「這一段原文」。",
  "- 只輸出譯文本身，不要加標籤、引號、說明或原文。",
].join("\n");

const TEXT_INSTRUCTIONS = [
  "任務：翻譯旅客輸入的文字。先判斷輸入是中文還是日文。",
  "輸入是中文時，照下面格式輸出（每項一行）：",
  "日文：給日本人看的自然日文",
  "讀音：上面日文的平假名讀法（漢字改平假名，標點保留）",
  "回譯：把日文直譯回中文，讓旅客確認意思沒跑掉",
  "輸入是日文時，照下面格式輸出：",
  "中文：台灣繁體中文翻譯",
  "說明：只有在有文化背景、隱含意思、要注意的事時才寫這一行，否則省略",
  "不要輸出其他內容。",
].join("\n");

const PHOTO_INSTRUCTIONS = [
  "任務：旅客拍了一張日本的照片（菜單、告示、公告、包裝、藥品、收據、地圖、時刻表等），請翻成台灣繁體中文。",
  "格式：",
  "第一行：【這是什麼】一句話說明。",
  "接著逐項翻譯照片上的文字，順序照版面由上而下；菜單與價目表每項一行：「日文原文 — 中文翻譯 — 價格」。",
  "最後一段「⚠ 注意」：列出旅客該知道的事，例如過敏原、辣度、含酒精、停駛或關閉、截止時間、限制條件、額外費用（お通し、服務費）。沒有就省略這段。",
  "看不清楚的字寫「（看不清）」，不要猜。純文字輸出，不用 Markdown 標題或表格。",
].join("\n");

type Block = Anthropic.Beta.BetaContentBlockParam;

function systemBlocks(task: string): Anthropic.Beta.BetaTextBlockParam[] {
  return [
    { type: "text", text: BASE_SYSTEM, cache_control: { type: "ephemeral", ttl: "1h" } },
    { type: "text", text: task },
  ];
}

export type ClaudeRequest = Anthropic.Beta.MessageCreateParamsStreaming;

export function buildRefine(input: unknown): ClaudeRequest | string {
  if (!input || typeof input !== "object") return "bad_body";
  const b = input as Record<string, unknown>;
  const direction = b.direction === "ja2zh" || b.direction === "zh2ja" ? b.direction : null;
  const source = typeof b.source === "string" ? b.source.trim().slice(0, LIMITS.maxSegment) : "";
  const quick = typeof b.quick === "string" ? b.quick.trim().slice(0, LIMITS.maxText) : "";
  if (!direction) return "bad_direction";
  if (!source && !quick) return "empty";
  const context = Array.isArray(b.context)
    ? b.context.filter((x): x is string => typeof x === "string").slice(-LIMITS.maxContextItems).map((s) => s.slice(0, 400))
    : [];
  const user = [
    `方向：${direction === "ja2zh" ? "ja→zh（日文翻中文）" : "zh→ja（中文翻日文）"}`,
    context.length ? `前文（由舊到新）：\n${context.join("\n")}` : "前文：（無）",
    `這一段原文（語音辨識）：${source || "（無）"}`,
    ...(quick ? [`參考譯文：${quick}`] : []),
  ].join("\n\n");
  return {
    model: MODELS.refine,
    max_tokens: 4000,
    stream: true,
    betas: [FALLBACK_BETA],
    fallbacks: "default",
    thinking: { type: "between_tools" },
    output_config: { effort: "low" },
    system: systemBlocks(REFINE_INSTRUCTIONS),
    messages: [{ role: "user", content: user }],
  };
}

export function buildText(input: unknown): ClaudeRequest | string {
  const text = input && typeof input === "object" && typeof (input as { text?: unknown }).text === "string"
    ? (input as { text: string }).text.trim()
    : "";
  if (!text) return "empty";
  if (text.length > LIMITS.maxText) return "too_long";
  return {
    model: MODELS.text,
    max_tokens: 32000,
    stream: true,
    betas: [FALLBACK_BETA],
    fallbacks: "default",
    output_config: { effort: "low" },
    system: systemBlocks(TEXT_INSTRUCTIONS),
    messages: [{ role: "user", content: text }],
  };
}

export function buildPhoto(mediaType: string, base64: string, note: string): ClaudeRequest {
  const content: Block[] = [
    { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: base64 } },
    { type: "text", text: note ? `旅客補充：${note.slice(0, 200)}` : "請翻譯這張照片。" },
  ];
  return {
    model: MODELS.photo,
    max_tokens: 64000,
    stream: true,
    betas: [FALLBACK_BETA],
    fallbacks: "default",
    output_config: { effort: "medium" },
    system: systemBlocks(PHOTO_INSTRUCTIONS),
    messages: [{ role: "user", content }],
  };
}

export async function readPhoto(request: Request): Promise<{ mediaType: string; base64: string; note: string } | string> {
  let form: FormData;
  try { form = await request.formData(); } catch { return "bad_form"; }
  const file = form.get("image");
  if (!file || typeof file === "string") return "no_image";
  const f = file as unknown as File;
  const type = f.type === "image/jpg" ? "image/jpeg" : f.type;
  if (!IMAGE_TYPES.has(type)) return "bad_image_type";
  if (f.size > LIMITS.maxImageBytes) return "image_too_large";
  const bytes = new Uint8Array(await f.arrayBuffer());
  const note = typeof form.get("note") === "string" ? String(form.get("note")).trim() : "";
  return { mediaType: type, base64: bytesToBase64(bytes), note };
}

function bytesToBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** 最小介面：方便測試時替換。回傳 Anthropic 串流事件。 */
export type StreamEvents = (params: ClaudeRequest) => Promise<AsyncIterable<Anthropic.Beta.BetaRawMessageStreamEvent>>;

export const defaultStreamer = (apiKey: string): StreamEvents => {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  return async (params) => client.beta.messages.create(params);
};

/** 把 Anthropic 串流事件轉成純文字串流。被拒絕或截斷時在尾端附一行說明。 */
export function textStream(events: AsyncIterable<Anthropic.Beta.BetaRawMessageStreamEvent>): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      let stop: string | null | undefined;
      try {
        for await (const ev of events) {
          if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") controller.enqueue(enc.encode(ev.delta.text));
          else if (ev.type === "message_delta") stop = ev.delta.stop_reason;
        }
        if (stop === "refusal") controller.enqueue(enc.encode("\n（模型拒絕翻譯這段內容）"));
        else if (stop === "max_tokens") controller.enqueue(enc.encode("\n（內容太長，已截斷）"));
      } catch (err) {
        controller.enqueue(enc.encode(`\n（翻譯中斷：${errorLabel(err)}）`));
      }
      controller.close();
    },
  });
}

export function errorLabel(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "Anthropic 金鑰無效";
  if (err instanceof Anthropic.RateLimitError) return "呼叫太頻繁或額度用完";
  if (err instanceof Anthropic.BadRequestError) return `請求錯誤 ${err.message.slice(0, 160)}`;
  if (err instanceof Anthropic.APIError) return `API 錯誤 ${err.status ?? ""}`;
  return "網路錯誤";
}
