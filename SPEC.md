# 旅遊翻譯（tabi-honyaku）雛形規格

目標：到日本旅行（特別是滑雪）用的日文⇄繁體中文翻譯 App。品質與速度優先，API 費用其次。

## 架構

- PWA（無建置步驟的原生 ES modules，`public/`）＋ Cloudflare Worker（`worker/`）。
- 身分：Cloudflare Access（例如 Google 登入）。Worker 在每個 `/api/*` 驗 `Cf-Access-Jwt-Assertion`；`ACCESS_TEAM_DOMAIN` 或 `ACCESS_AUD` 未設時一律拒絕（不會變成公開的 API 代理）。
- 金鑰只在 Worker secret：`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`。手機只拿到 OpenAI 的短效 client secret。
- 不存任何對話、照片；Worker 不記 log 內容。

## 三個功能

### 1. 對話 — OpenAI `gpt-live-transcribe` 即時轉寫＋Claude 整段翻譯

- 只出文字、不出聲；整段翻譯，不逐句翻。
- 一條 WebRTC 轉寫連線（`/v1/realtime/calls`，session type `transcription`，`turn_detection: null`）。輪流說：畫面下方三顆大按鈕「我說」「停止」「對方說」，按「我說」或「對方說」開始，說完按中間的「停止」；上方有「清除對話」。按「停止」拿到整段原文就斷線（不另設斷線鍵），下一段再按會重新連線（約 1–2 秒）。
- 開始時以 `session.update` 指定該段語言（zh 或 ja）並 `input_audio_buffer.clear`；說話時畫面即時顯示原文（中文轉寫是簡體，前端轉台灣繁體）。
- 結束時 `input_audio_buffer.commit`，拿到該段完整原文（約 0.6–0.7 秒）後，整段送 `/api/refine`（Claude Sonnet 5.5，effort low，串流）一次翻好；實測按結束到譯文出現約 2.3–2.5 秒。
- 對方說的日文原文也倒過來顯示，讓對方確認辨識的就是他說的話。
- 給對方看的日文譯文倒過來顯示（旋轉 180 度），對話紀錄裡已經倒過來，不另設「給對方看」鍵；文字分頁的「大字給對方看」全螢幕也預設倒過來，可按「轉向」轉回。
- 辨識提示詞（keywords）放滑雪與旅行常用詞，降低同音誤字。
- 費用：轉寫 US$0.017／分（原本 `gpt-realtime-translate` 是 US$0.034／分且兩條連線同時開；該模型按音訊分鐘計費，沒有只回文字的選項）。

### 2. 拍照 — Claude Opus 5.5（effort medium，串流）

- 拍菜單、告示、纜車運休公告、藥品、收據 → 逐項翻成繁中，最後列「要注意的事」（過敏原、價格、停駛、期限）。

### 3. 文字 — Claude Opus 5.5（effort low，串流）

- 自動判斷方向：輸入中文 → 給店員看的自然日文（大字）＋平假名讀音＋中文回譯；輸入日文 → 繁中翻譯＋必要說明。

## 共用的提示背景（prompt cache）

固定的系統提示放：旅遊情境、滑雪術語表（ゲレンデ、圧雪、非圧雪、リフト運休、樹氷、レンタル、スクール…）、輸出用繁體中文（台灣用語）。Claude 呼叫都加 `cache_control` 與 server-side `fallbacks: "default"`（遇到誤擋時自動換模型）。

## Worker API

| 路徑 | 說明 |
|---|---|
| `POST /api/rt-session` | 向 OpenAI `/v1/realtime/client_secrets` 要轉寫 session 的短效 secret，回 `{secret, model, callsUrl, input}`（相容回應欄位 `value` 或 `client_secret`／`client_secret.value`） |
| `POST /api/refine` `{source, direction, context[]}` | 整段翻譯，Sonnet 5.5 串流純文字（原文上限 6000 字） |
| `POST /api/photo` multipart `image` | Opus 5.5 串流純文字 |
| `POST /api/text` `{text}` | Opus 5.5 串流純文字 |
| `GET /api/session` | 登入檢查 |

串流回應一律 `text/plain; charset=utf-8` 的純文字片段（Worker 把 Anthropic 事件轉成文字）。

## 不在雛形範圍

離線常用句卡、行程與旅館名的自訂詞庫畫面、用量統計。實測後再加。

## 驗收

- `npm run test:ci`（型別檢查＋單元測試：Access 關卡、請求驗證、OpenAI secret 回應欄位相容、Anthropic 串流轉文字）。
- 本機 `wrangler dev` 打開頁面三個分頁都能操作（無金鑰時顯示明確錯誤）。
- 部署後手機實測：中→日、日→中、拍照、文字各一次。

## 實測紀錄（2026-12-07，本機）

- OpenAI `gpt-realtime-translate` 輸出語言代碼只收 `ja`、`zh` 這類兩碼；`zh-TW`、`zh-Hant` 會被拒（invalid_value）。
- `zh` 輸出的字幕是**簡體**，中文語音辨識原文也是簡體；台灣繁體靠 Claude 精修那一行。
- 連線 client secret 回應欄位是 `value`（35 字元），`extractSecret` 已涵蓋。
- 首段譯文延遲：日→中約 2.9 秒、中→日約 1.5 秒（合成語音、WebSocket）。
- 快速譯文會出錯：「すみません」被譯成「みなさん」、ゴンドラ與ロープウェイ混用；精修有其必要。
- Claude：文字翻譯約 4.8 秒、精修約 1–2 秒、拍照菜單約 11 秒，三條路徑格式都符合規格，拍照有標出蝦過敏。
