import { createTalk, LANES } from "./talk.js";
import { streamText } from "./stream.js";
import { prepareImage } from "./image.js";
import { toTaiwan } from "./zh.js";

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const views = { talk: $("#view-talk"), photo: $("#view-photo"), text: $("#view-text") };
const show = $("#show");

// ---------- 分頁 ----------
function setView(name) {
  for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  localStorage.setItem("view", name);
  document.body.classList.toggle("talk-mode", name === "talk");
}
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
setView(localStorage.getItem("view") || "talk");

// ---------- 給對方看（大字全螢幕） ----------
function showBig(text) {
  $("#show-text").textContent = text;
  // 預設倒過來：手機放在桌上，坐對面的人直接看得懂；按「轉向」可轉回來。
  show.classList.add("flipped");
  show.showModal();
}
$("#show-flip").addEventListener("click", () => show.classList.toggle("flipped"));
$("#show-close").addEventListener("click", () => show.close());

// ---------- 對話 ----------
let raf = 0;
const talk = createTalk({ onChange: () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderTalk(); }); } });

function renderTalk() {
  const s = talk.state;
  for (const dir of Object.keys(LANES)) {
    const btn = $(`[data-dir="${dir}"]`);
    btn.classList.toggle("live", s.speaking === dir);
    btn.disabled = s.connecting;
    btn.querySelector("span").textContent = s.connectingDir === dir ? "連線中…" : s.speaking === dir ? "收音中" : LANES[dir].lang === "zh" ? "中文" : "日文";
  }
  $("#talk-stop").disabled = !s.speaking;
  $("#talk-error").textContent = s.error;
  $("#talk-error").hidden = !s.error;
  $("#talk-log").textContent = s.log.join("\n");

  // 由舊到新往下排，最新一段貼著下方的說話按鈕；原本就在底部附近才自動捲到底，往上翻舊紀錄時不打擾。
  const nearBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
  const html = s.segments
    .map((seg) => {
      const ja = seg.dir === "zh2ja";
      // 說話時即時顯示原文（中文轉寫是簡體，先轉台灣繁體）；按結束後整段交給 Claude 翻譯。
      const source = ja ? toTaiwan(seg.source) : seg.source;
      const best = seg.translation;
      const badge = { speaking: "收音中", transcribing: "整理原文", translating: "翻譯中", done: "" }[seg.state];
      const waiting = { speaking: "說完按「停止」，整段翻譯", transcribing: "整理原文…", translating: "翻譯中…", done: "（沒有聽到內容）" }[seg.state];
      return `<article class="seg ${ja ? "mine" : "theirs"}">
        <header><span>${esc(LANES[seg.dir].who)}</span>${badge ? `<em>${esc(badge)}</em>` : ""}</header>
        ${ja ? `<p class="src">${esc(source) || "…"}</p>` : `<p class="src their flip" lang="ja">${esc(source) || "…"}</p>`}
        ${best ? `<p class="out ${ja ? "ja big flip" : ""}"${ja ? ' lang="ja"' : ""}>${esc(best)}</p>` : `<p class="wait">${esc(waiting)}</p>`}
      </article>`;
    })
    .join("");
  $("#talk-list").innerHTML = html || `<p class="hint">點「我說」講中文，日文譯文會倒過來顯示，手機放桌上讓對面的人看；點「對方說」讓對方講日文，畫面顯示中文。說完按中間的「停止」才整段翻譯；只有文字、不出聲。</p>`;
  if (html && nearBottom) window.scrollTo(0, document.documentElement.scrollHeight);
}
document.querySelectorAll("[data-dir]").forEach((b) => b.addEventListener("click", () => talk.start(b.dataset.dir)));
$("#talk-stop").addEventListener("click", () => talk.stop());
$("#talk-clear").addEventListener("click", () => talk.clear());
renderTalk();

// ---------- 拍照 ----------
const camera = $("#camera");
let photoAbort = null;
$("#photo-take").addEventListener("click", () => camera.click());
camera.addEventListener("change", async () => {
  const file = camera.files?.[0];
  camera.value = "";
  if (!file) return;
  photoAbort?.abort();
  photoAbort = new AbortController();
  const out = $("#photo-out");
  out.textContent = "照片處理中…";
  try {
    const { blob, dataUrl } = await prepareImage(file);
    $("#photo-preview").src = dataUrl;
    $("#photo-preview").hidden = false;
    const form = new FormData();
    form.append("image", blob, "photo.jpg");
    const note = $("#photo-note").value.trim();
    if (note) form.append("note", note);
    out.textContent = "翻譯中…";
    await streamText("/api/photo", { method: "POST", body: form }, (all) => { out.textContent = all; }, photoAbort.signal);
  } catch (err) {
    if (err?.name !== "AbortError") out.textContent = `失敗：${err?.message || err}`;
  }
});

// ---------- 文字 ----------
let textAbort = null;
async function translateText() {
  const text = $("#text-in").value.trim();
  if (!text) return;
  textAbort?.abort();
  textAbort = new AbortController();
  const out = $("#text-out");
  const big = $("#text-show");
  big.hidden = true;
  out.textContent = "翻譯中…";
  try {
    const all = await streamText(
      "/api/text",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) },
      (all) => { out.textContent = all; },
      textAbort.signal,
    );
    const ja = all.match(/^日文：(.+)$/m)?.[1]?.trim();
    if (ja) {
      big.dataset.show = ja;
      big.hidden = false;
    }
  } catch (err) {
    if (err?.name !== "AbortError") out.textContent = `失敗：${err?.message || err}`;
  }
}
$("#text-go").addEventListener("click", translateText);
$("#text-in").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) translateText(); });
$("#text-show").addEventListener("click", (e) => showBig(e.currentTarget.dataset.show));
$("#text-clear").addEventListener("click", () => { $("#text-in").value = ""; $("#text-out").textContent = ""; $("#text-show").hidden = true; $("#text-in").focus(); });

// ---------- 登入檢查與離線外殼 ----------
fetch("/api/session", { cache: "no-store" })
  .then((r) => { if (r.status === 401) $("#login-banner").hidden = false; })
  .catch(() => {});
if ("serviceWorker" in navigator && location.hostname !== "localhost") navigator.serviceWorker.register("/sw.js").catch(() => {});
