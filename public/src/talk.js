// 對話：一條 WebRTC 連線做即時語音轉寫（OpenAI gpt-live-transcribe，只出文字、不出聲），輪流說。
// 說話時畫面即時顯示原文；按「結束」才把整段原文交給 Claude 一次翻好（使用者 2026-12-07：整段翻譯、不要逐句）。
// 按「停止」拿到整段原文後就斷線（使用者 2026-12-07：斷線與停止相同）；離開畫面也斷線。轉寫按音訊分鐘計費。

import { errorFrom, streamText } from "./stream.js";

const IDLE_CLOSE_MS = 90_000;
const COMPLETE_TIMEOUT_MS = 8000; // commit 後等完整原文的上限，逾時就用已收到的即時原文
const LOG_MAX = 80;

export const LANES = {
  zh2ja: { lang: "zh", label: "我說（中文）", who: "我" },
  ja2zh: { lang: "ja", label: "對方說（日文）", who: "對方" },
};

export function createTalk({ onChange }) {
  const s = {
    mic: null,
    conn: null, // { pc, dc, track, input, status }
    speaking: null, // 正在說的方向
    // state: speaking → transcribing（已按結束、等完整原文）→ translating → done
    segments: [], // { id, dir, itemId, source, translation, state, stoppedAt }
    connecting: false,
    connectingDir: null, // 正在為哪一方連線（按鈕上顯示「連線中」）
    closeAfter: false, // 按了停止：這段原文拿到後就斷線
    error: "",
    log: [],
    lastActivity: 0,
  };
  const changed = () => onChange(s);
  const log = (line) => {
    s.log.push(`${new Date().toLocaleTimeString("zh-TW", { hour12: false })} ${line}`);
    if (s.log.length > LOG_MAX) s.log.shift();
  };
  const send = (obj) => {
    if (s.conn?.dc?.readyState === "open") s.conn.dc.send(JSON.stringify(obj));
  };

  async function ensureMic() {
    if (s.mic && s.mic.getAudioTracks().some((t) => t.readyState === "live")) return;
    s.mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
  }

  async function connect() {
    const conn = { status: "connecting" };
    s.conn = conn;
    const res = await fetch("/api/rt-session", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", cache: "no-store" });
    if (!res.ok) throw await errorFrom(res);
    const session = await res.json();
    conn.input = session.input;
    log(`取得連線金鑰（${session.model}）`);

    const pc = new RTCPeerConnection();
    const track = s.mic.getAudioTracks()[0].clone();
    track.enabled = false;
    pc.addTrack(track, new MediaStream([track]));
    const dc = pc.createDataChannel("oai-events");
    const opened = new Promise((resolve, reject) => {
      dc.onopen = resolve;
      setTimeout(() => reject(new Error("即時轉寫連線逾時")), 10_000);
    });
    dc.onmessage = ({ data }) => handleEvent(data);
    pc.onconnectionstatechange = () => {
      log(`連線 ${pc.connectionState}`);
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        conn.status = "closed";
        changed();
      }
    };
    Object.assign(conn, { pc, dc, track });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const sdp = await fetch(session.callsUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.secret}`, "Content-Type": "application/sdp" },
      body: offer.sdp,
    });
    if (!sdp.ok) throw new Error(`OpenAI 連線失敗 HTTP ${sdp.status}：${(await sdp.text()).slice(0, 200)}`);
    await pc.setRemoteDescription({ type: "answer", sdp: await sdp.text() });
    await opened;
    conn.status = "open";
    log("已連線");
  }

  const byItem = (itemId) => s.segments.find((x) => x.itemId === itemId);
  // 還沒對上 item 的段落：正在說的，或已按結束、還在等 commit 回覆的（由舊到新）。
  const unmatched = () => s.segments.find((x) => !x.itemId && (x.state === "speaking" || x.state === "transcribing"));

  function handleEvent(data) {
    let ev;
    try { ev = JSON.parse(data); } catch { return; }
    s.lastActivity = Date.now();
    switch (ev.type) {
      case "conversation.item.input_audio_transcription.delta": {
        let seg = byItem(ev.item_id);
        if (!seg) { seg = unmatched(); if (seg) seg.itemId = ev.item_id; }
        if (!seg || seg.final) return;
        seg.source += ev.delta ?? "";
        changed();
        return;
      }
      case "input_audio_buffer.committed": {
        if (!byItem(ev.item_id)) { const seg = unmatched(); if (seg) seg.itemId = ev.item_id; }
        return;
      }
      case "conversation.item.input_audio_transcription.completed": {
        const seg = byItem(ev.item_id);
        if (!seg || seg.final) return;
        seg.source = ev.transcript ?? seg.source;
        finish(seg);
        return;
      }
      case "conversation.item.input_audio_transcription.failed": {
        const seg = byItem(ev.item_id);
        log(`轉寫失敗：${ev.error?.message ?? ""}`);
        if (seg && !seg.final) finish(seg);
        return;
      }
      case "error":
        log(`錯誤 ${ev.error?.code ?? ""} ${ev.error?.message ?? ""}`);
        // 緩衝區是空的時 commit 會回錯誤（例如剛開始就按結束），不必顯示給使用者。
        if (ev.error?.code !== "input_audio_buffer_commit_empty") {
          s.error = `即時轉寫錯誤：${ev.error?.message ?? ev.error?.code ?? "未知"}`;
          changed();
        }
        return;
      default:
        if (!/^(session\.|conversation\.item\.(added|done)|input_audio_buffer\.cleared)/.test(ev.type)) log(ev.type);
    }
  }

  async function ensureConnected() {
    await ensureMic();
    if (s.conn && s.conn.status !== "closed") return;
    s.connecting = true;
    changed();
    try {
      await connect();
    } finally {
      s.connecting = false;
      s.connectingDir = null;
    }
  }

  /** 點「我說／對方說」：開始這一方說話（另一方正在說就先結束那段）。必須在使用者手勢裡呼叫（iOS 才允許收音）。 */
  async function start(dir) {
    s.error = "";
    s.lastActivity = Date.now();
    if (s.speaking === dir) return; // 已在收音，結束要按「停止」
    if (s.speaking) stop();
    s.closeAfter = false;
    s.connectingDir = dir;
    try {
      await ensureConnected();
    } catch (err) {
      s.error = err?.message || String(err);
      log(`連線失敗：${s.error}`);
      closeAll();
      changed();
      return;
    }
    // 換成這一段的語言，並丟掉上一段結束後累積的靜音。
    send({ type: "session.update", session: { type: "transcription", audio: { input: { ...s.conn.input, transcription: { ...s.conn.input.transcription, languages: [LANES[dir].lang] } } } } });
    send({ type: "input_audio_buffer.clear" });
    s.conn.track.enabled = true;
    s.speaking = dir;
    s.segments.push({ id: crypto.randomUUID(), dir, itemId: "", source: "", translation: "", state: "speaking", stoppedAt: 0 });
    changed();
  }

  function stop() {
    const dir = s.speaking;
    if (!dir) return;
    if (s.conn?.track) s.conn.track.enabled = false;
    const seg = [...s.segments].reverse().find((x) => x.dir === dir && x.state === "speaking");
    if (seg) {
      seg.state = "transcribing";
      seg.stoppedAt = Date.now();
    }
    send({ type: "input_audio_buffer.commit" });
    s.closeAfter = true;
    s.speaking = null;
    s.lastActivity = Date.now();
    changed();
  }

  function finish(seg) {
    seg.final = true;
    // 停止後這段原文到齊、也沒有別段在等，就斷線（翻譯走 Claude，不需要這條連線）。
    if (s.closeAfter && !s.speaking && s.conn && !s.segments.some((x) => x.state === "transcribing" && !x.final)) {
      s.closeAfter = false;
      log("這段原文已到齊，斷線");
      closeAll({ keepMic: true });
    }
    if (seg.source.trim()) translate(seg);
    else { seg.state = "done"; changed(); }
  }

  async function translate(seg) {
    seg.state = "translating";
    changed();
    const context = s.segments
      .filter((x) => x !== seg && x.state === "done" && x.source)
      .slice(-4)
      .map((x) => `${LANES[x.dir].who}：${x.source}${x.translation ? `（譯：${x.translation}）` : ""}`);
    try {
      await streamText(
        "/api/refine",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ direction: seg.dir, source: seg.source, context }) },
        (all) => { seg.translation = all; changed(); },
      );
    } catch (err) {
      log(`翻譯失敗：${err?.message || err}`);
      s.error = `翻譯失敗：${err?.message || err}`;
    }
    seg.state = "done";
    changed();
  }

  /** keepMic：按停止後只關 OpenAI 連線（計費的部分），麥克風留著，下一段不必重新取得權限。 */
  function closeAll({ keepMic = false } = {}) {
    for (const seg of s.segments) {
      if (seg.state === "speaking") { seg.state = "transcribing"; seg.stoppedAt = Date.now(); }
    }
    const conn = s.conn;
    if (conn) {
      try { conn.dc?.close(); } catch { /* ignore */ }
      try { conn.pc?.close(); } catch { /* ignore */ }
      conn.track?.stop();
    }
    s.conn = null;
    if (!keepMic) {
      s.mic?.getTracks().forEach((t) => t.stop());
      s.mic = null;
    }
    s.speaking = null;
  }

  // 週期檢查：等不到完整原文的段落改用已收到的即時原文翻譯；閒置太久就斷線。
  setInterval(() => {
    const now = Date.now();
    for (const seg of s.segments) {
      if (seg.state === "transcribing" && !seg.final && (now - seg.stoppedAt >= COMPLETE_TIMEOUT_MS || !s.conn)) {
        log("等不到完整原文，改用即時原文翻譯");
        finish(seg);
      }
    }
    if (!s.speaking && s.conn && now - s.lastActivity > IDLE_CLOSE_MS) {
      log("閒置 90 秒，自動斷線（省轉寫費用）");
      closeAll();
      changed();
    }
  }, 300);

  // 手機鎖屏或切到別的 App 時計時器會被凍結，閒置斷線不可靠：一離開畫面就斷線，避免持續計費。
  const leave = () => {
    if (!s.conn) return;
    log("離開畫面，自動斷線");
    closeAll();
    changed();
  };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") leave(); });
  window.addEventListener("pagehide", leave);

  return {
    state: s,
    start,
    stop,
    clear() { s.segments = s.segments.filter((x) => x.state !== "done"); changed(); },
  };
}
