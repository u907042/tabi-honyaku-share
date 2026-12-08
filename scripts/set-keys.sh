#!/usr/bin/env bash
# 用法：執行 scripts/set-keys.sh 設定本機金鑰，按 Enter 可略過並保留原值。
# 加上 --deploy 會把本次輸入的金鑰也寫入 Cloudflare Worker。
set +x
set -euo pipefail
umask 077

case "$#:${1:-}" in
  0:|1:--deploy) ;;
  *) echo '用法：scripts/set-keys.sh [--deploy]' >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."

printf 'OpenAI API key（Enter 略過）：' >&2
IFS= read -rs openai_key
printf '\nAnthropic API key（Enter 略過）：' >&2
IFS= read -rs anthropic_key
printf '\n' >&2

[[ "$openai_key" =~ [^[:space:]] ]] || openai_key=''
[[ "$anthropic_key" =~ [^[:space:]] ]] || anthropic_key=''

# 先在同個目錄寫完再替換，避免中斷時毀損既有設定。
vars_file=$(mktemp .dev.vars.XXXXXX)
trap 'rm -f "$vars_file"' EXIT
if [[ -f .dev.vars ]]; then
  awk -v openai="${#openai_key}" -v anthropic="${#anthropic_key}" '
    /^OPENAI_API_KEY=/ && openai { next }
    /^ANTHROPIC_API_KEY=/ && anthropic { next }
    /^DEV_BYPASS_ACCESS=/ { next }
    { print }
  ' .dev.vars > "$vars_file"
fi
if [[ -n "$openai_key" ]]; then
  printf 'OPENAI_API_KEY=%s\n' "$openai_key" >> "$vars_file"
fi
if [[ -n "$anthropic_key" ]]; then
  printf 'ANTHROPIC_API_KEY=%s\n' "$anthropic_key" >> "$vars_file"
fi
printf 'DEV_BYPASS_ACCESS=1\n' >> "$vars_file"
mv -f "$vars_file" .dev.vars

if [[ ${1:-} == --deploy ]]; then
  if [[ -n "$openai_key" ]]; then
    printf %s "$openai_key" | npx wrangler secret put OPENAI_API_KEY
  fi
  if [[ -n "$anthropic_key" ]]; then
    printf %s "$anthropic_key" | npx wrangler secret put ANTHROPIC_API_KEY
  fi
fi
