# 旅遊翻譯（tabi-honyaku）

到日本旅行用的日文⇄繁體中文翻譯 App（手機網頁，可加入主畫面）。

- **對話**：按「我說」或「對方說」開始講，講完按「停止」，整段一次翻好。只出文字、不出聲。對方說的日文和給對方看的日文都會倒過來顯示，手機平放在桌上，坐對面的人就能直接讀。
- **拍照**：拍菜單、告示、纜車停駛公告、藥品，逐項翻成中文，最後列出要注意的事（過敏原、停駛、截止時間等）。
- **文字**：輸入中文得到給店員看的日文（附讀音與回譯），輸入日文得到中文。

用到的服務都要你自己的帳號：

| 服務 | 用途 | 費用（參考） |
|---|---|---|
| Cloudflare（免費方案即可） | 放網站、登入保護（Access，50 人內免費） | 免費 |
| OpenAI API | 對話的即時語音轉寫（`gpt-live-transcribe`） | 約 US$0.017／分鐘（只算按住說話的時間） |
| Anthropic API | 翻譯、拍照、文字（Claude Sonnet／Opus） | 依用量，一段話約幾美分以內 |

金鑰只存在你的 Cloudflare Worker 裡，手機拿不到；App 不保存對話或照片。

## 一次架好

需要 Node.js 22.13 以上、一個 Cloudflare 帳號、OpenAI 與 Anthropic 的 API 金鑰。也可以在 GitHub 按 **Use this template** 複製成你自己的 repo，再 clone 你那一份。

```sh
git clone https://github.com/u907042/tabi-honyaku-share.git tabi-honyaku
cd tabi-honyaku
scripts/setup.sh
```

`setup.sh` 會依序：安裝套件 → 登入 Cloudflare → 第一次部署 → 帶你在 Cloudflare Access 建登入保護、貼上 team 網址與 AUD → 輸入兩把 API 金鑰 → 正式部署 → 檢查沒登入的人會被擋下。中途只有建 Access 應用程式那一步要在 Cloudflare 網頁上點（約 3 分鐘，腳本會列出步驟）。

架好後用手機 Safari 打開腳本印出的網址，以你在 Access 規則裡填的 email 登入，再「分享 → 加入主畫面」。

> 安全設計：`wrangler.jsonc` 的 `ACCESS_TEAM_DOMAIN` 或 `ACCESS_AUD` 沒填好時，所有翻譯 API 一律拒絕，網站不會變成任何人都能刷你額度的代理。

## 之後更新

改完程式後重新部署：

```sh
npm run test:ci
npx wrangler deploy
```

也可以用 GitHub Actions 的 **Deploy to Cloudflare**（`.github/workflows/deploy.yml`）：在 repo 的 Actions secrets 設 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`（另設 `ANTHROPIC_API_KEY`、`OPENAI_API_KEY` 會一併更新金鑰），再手動執行。

## 本機開發

```sh
npm ci
scripts/set-keys.sh     # 金鑰寫進 .dev.vars（已被 gitignore），並開啟只在 localhost 有效的登入略過
npm run dev             # http://localhost:8787
```

`npm run test:ci` 做型別檢查與單元測試。設計細節見 [SPEC.md](SPEC.md)。

## 自訂

- 翻譯用語、滑雪與旅行詞彙表：`worker/claude.ts` 的 `BASE_SYSTEM`。
- 語音辨識提示詞：`worker/realtime.ts` 的 `RT_KEYWORDS`。
- 使用的 Claude 模型：`worker/claude.ts` 的 `MODELS`。

## 授權

MIT，見 [LICENSE](LICENSE)。opencc-js 字典檔的授權在 `public/vendor/opencc/`。
