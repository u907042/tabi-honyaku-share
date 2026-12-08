// 把相機原圖縮成長邊 1600px 的 JPEG 再上傳翻譯。

export const V = 2;
const MAX_SIDE = 1600;
const QUALITY = 0.85;

const loadImage = (url) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("照片無法讀取"));
    img.src = url;
  });

const toDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** 把來源（圖片或影片畫面）的 sx,sy,sw,sh 區域畫成 JPEG。 */
async function render(source, sx, sy, sw, sh) {
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  canvas.getContext("2d").drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
  if (!blob) throw new Error("照片無法轉檔");
  return { blob, dataUrl: await toDataUrl(blob) };
}

/** 系統相機或相簿選的照片。 */
export async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    return await render(img, 0, 0, img.naturalWidth, img.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 取景畫面的一格。畫面以 object-fit: cover 顯示，所以只截使用者實際看到的那一塊，
 * 辨識「最靠近中央的價格牌」才會和取景一致。
 */
export async function prepareFrame(video) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) throw new Error("相機還沒準備好");
  const cw = video.clientWidth || vw;
  const ch = video.clientHeight || vh;
  const scale = Math.max(cw / vw, ch / vh);
  const sw = Math.min(vw, cw / scale);
  const sh = Math.min(vh, ch / scale);
  return render(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh);
}
