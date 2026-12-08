#!/usr/bin/env bash
# 一次做完部署：安裝套件 → 登入 Cloudflare → 第一次部署 → 填 Access 設定 → 寫入兩把 API 金鑰 → 正式部署 → 自我檢查。
# 用法：在專案根目錄執行 scripts/setup.sh。可重複執行；已填好的設定按 Enter 沿用。
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ask() { local p=$1 v; read -r -p "$p" v; printf '%s' "$v"; }
cur() { node -e 'const s=require("fs").readFileSync("wrangler.jsonc","utf8");const m=s.match(new RegExp(`"${process.argv[1]}":\\s*"([^"]*)"`));process.stdout.write(m?m[1]:"")' "$1"; }
setvar() { node -e 'const fs=require("fs");let s=fs.readFileSync("wrangler.jsonc","utf8");s=s.replace(new RegExp(`("${process.argv[1]}":\\s*)"[^"]*"`),`$1${JSON.stringify(process.argv[2])}`);fs.writeFileSync("wrangler.jsonc",s)' "$1" "$2"; }
deploy() {
  local build; build=$(date +%Y%m%d%H%M%S)
  sed -i.bak "s/__BUILD__/${build}/" public/sw.js
  npx wrangler deploy "$@" | tee /tmp/tabi-deploy.log
  mv public/sw.js.bak public/sw.js
}

command -v node >/dev/null || { echo "需要 Node.js 22.13 以上：https://nodejs.org/"; exit 1; }

say "1/6 安裝套件"
npm ci --no-audit --no-fund

say "2/6 登入 Cloudflare（會開瀏覽器）"
npx wrangler whoami >/dev/null 2>&1 || npx wrangler login

say "3/6 第一次部署（先建立 Worker；Access 設定好之前，翻譯 API 一律拒絕）"
deploy
url=$(grep -oE 'https://[a-z0-9.-]+\.workers\.dev' /tmp/tabi-deploy.log | head -1)
echo "Worker 網址：${url:-（沒抓到，請看上面的輸出）}"

say "4/6 Cloudflare Access（只讓你指定的人登入）"
cat <<EOF
請在 Cloudflare 後台做（約 3 分鐘）：
  1. 打開 https://one.dash.cloudflare.com/ → Access controls → Applications → Create new application
  2. 選 Self-hosted and private → 目的地選 Workers → Scope 選 tabi-honyaku
  3. Access policies：新增一條 Allow 規則，Include 選 Emails，填你自己（和同行者）的 email
  4. Create 後，到這個應用程式的 Additional settings → AUD tag，複製那串 64 碼
  5. team 網址在 Settings → Team name，格式是 https://<team>.cloudflareaccess.com
EOF
team=$(cur ACCESS_TEAM_DOMAIN); aud=$(cur ACCESS_AUD)
while :; do
  v=$(ask "team 網址${team:+（Enter 沿用 $team）}：") ; v=${v:-$team}; v=${v%/}
  [[ $v =~ ^https://[a-z0-9-]+\.cloudflareaccess\.com$ ]] && { team=$v; break; }
  echo "格式要像 https://your-team.cloudflareaccess.com"
done
while :; do
  v=$(ask "AUD tag${aud:+（Enter 沿用）}：") ; v=${v:-$aud}
  [[ $v =~ ^[0-9a-f]{64}$ ]] && { aud=$v; break; }
  echo "AUD 是 64 個 0-9a-f 字元"
done
setvar ACCESS_TEAM_DOMAIN "$team"; setvar ACCESS_AUD "$aud"

say "5/6 API 金鑰（輸入時不顯示；Enter 略過＝保留 Worker 既有的那把）"
echo "需要：OpenAI 金鑰（用 gpt-live-transcribe 即時轉寫）、Anthropic 金鑰（Claude 翻譯、拍照）。"
scripts/set-keys.sh --deploy

say "6/6 正式部署並檢查"
deploy
code=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$url/api/session" || true)
if [[ $code == 302\ *cloudflareaccess.com* ]]; then
  echo "✅ 完成：沒登入的人會被導到 Access 登入頁。"
  echo "   用手機 Safari 打開 $url ，用你在規則裡填的 email 登入，再「加入主畫面」。"
else
  echo "⚠️ 預期沒登入時會被導到登入頁，實際回應：$code"
  echo "   請確認 Access 應用程式的目的地選的是這支 Worker（tabi-honyaku）。"
  exit 1
fi
