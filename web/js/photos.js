// Photos are resized in the browser and kept as small JPEG text (Firebase Storage needs a paid plan).
// The size limits match firestore.rules.
export const MAX_PHOTOS = 4;
export const PHOTO = { max: 900, limit: 130000 };   // full photo: about 100 KB
export const THUMB = { max: 320, limit: 24000 };    // browse-card copy of the cover
export const AVATAR = { max: 160, limit: 24000, square: true };

const OK_TYPES = ["image/jpeg", "image/png", "image/webp"];

function loadImage(source) {
  const fromFile = typeof source !== "string";
  if (fromFile && "createImageBitmap" in window) {
    return createImageBitmap(source, { imageOrientation: "from-image" }).catch(() => viaTag(source, true));
  }
  return viaTag(source, fromFile);
}
function viaTag(source, fromFile) {
  return new Promise((resolve, reject) => {
    const url = fromFile ? URL.createObjectURL(source) : source;
    const img = new Image();
    img.onload = () => { if (fromFile) URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { if (fromFile) URL.revokeObjectURL(url); reject(new Error("bad image")); };
    img.src = url;
  });
}

// Takes a File (or a data URL), scales it down (cropping to a square if asked), and lowers the
// JPEG quality until it fits under `limit` characters. Returns a data URL.
export async function resizeImage(source, { max, limit, square = false }) {
  if (typeof source !== "string") {
    if (!OK_TYPES.includes(source.type)) throw new Error("Please pick a JPG, PNG or WebP picture.");
    if (source.size > 20 * 1024 * 1024) throw new Error("That picture is too big (over 20 MB).");
  }
  let img;
  try { img = await loadImage(source); } catch { throw new Error("Couldn't read that picture. Try a JPG or PNG."); }
  const w = img.width, h = img.height;
  let sx = 0, sy = 0, sw = w, sh = h;
  if (square) { const s = Math.min(w, h); sx = (w - s) / 2; sy = (h - s) / 2; sw = s; sh = s; }
  const scale = Math.min(1, max / Math.max(sw, sh));
  const cw = Math.max(1, Math.round(sw * scale));
  const ch = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
  if (img.close) img.close();
  for (let q = 0.8; q >= 0.3; q -= 0.1) {
    const data = canvas.toDataURL("image/jpeg", q);
    if (data.length <= limit) return data;
  }
  throw new Error("Couldn't make that picture small enough. Try a different one.");
}
