// 即時轉寫 WebSocket 實測：node scripts/transcribe-spike.mjs <24kHz PCM16 wav> <ja|zh> [model]。金鑰讀 .dev.vars，不印出。
// 手動輪次：送完語音後 commit，等 completed；確認不出聲、整段文字、按分鐘計費的轉寫路線可用。
import { createRequire } from "node:module"; import fs from "node:fs";
const require = createRequire(new URL("../package.json", import.meta.url)); const WebSocket = require("ws");
const key = fs.readFileSync(new URL("../.dev.vars", import.meta.url),"utf8").match(/^OPENAI_API_KEY=(.+)$/m)[1].trim();
const [wav, lang, model = "gpt-live-transcribe"] = process.argv.slice(2);
const pcm = fs.readFileSync(wav); const data = pcm.subarray(pcm.indexOf("data")+8);
const ws = new WebSocket("wss://api.openai.com/v1/realtime?intent=transcription", { headers: { Authorization: `Bearer ${key}` } });
const out = { model, delta: "", completed: "", types: {} }; const t0 = Date.now(); let sentAt = 0, firstDelta = 0;
ws.on("message", (m) => { const e = JSON.parse(m); out.types[e.type] = (out.types[e.type]||0)+1;
  if (e.type === "conversation.item.input_audio_transcription.delta") { out.delta += e.delta ?? ""; firstDelta ||= Date.now()-t0; }
  else if (e.type === "conversation.item.input_audio_transcription.completed") { out.completed = e.transcript; out.completedAfterCommitMs = Date.now()-sentAt; ws.close(); }
  else if (e.type === "error") { console.log("ERROR", JSON.stringify(e.error)); }
  else if (e.type === "session.updated") console.log("updated", JSON.stringify(e.session?.audio?.input ?? {})); });
ws.on("open", async () => {
  ws.send(JSON.stringify({ type: "session.update", session: { type: "transcription", audio: { input: { format: { type: "audio/pcm", rate: 24000 }, noise_reduction: { type: "near_field" }, transcription: { model, languages: [lang] }, turn_detection: null } } } }));
  const chunk = 4800; // 100ms
  for (let i = 0; i < data.length; i += chunk) { ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: data.subarray(i, i+chunk).toString("base64") })); await new Promise(r=>setTimeout(r,100)); }
  sentAt = Date.now(); ws.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
  setTimeout(() => ws.close(), 20000); });
ws.on("close", () => console.log(JSON.stringify({ lang, firstDeltaMs: firstDelta, ...out }, null, 1)));
ws.on("error", (e) => console.log("WSERR", e.message));
