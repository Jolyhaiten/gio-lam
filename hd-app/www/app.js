/* Làm nét ảnh HD bằng AI (Real-ESRGAN, realesr-general-x4v3) chạy ngay trên máy.
 * Ảnh được chia thành từng ô nhỏ, mỗi ô phóng to 4 lần bằng mô hình,
 * rồi ghép lại (thu nhỏ còn 2x nếu người dùng chọn 2x). */
'use strict';

const MODEL_URL = 'models/realesr-general-x4v3.onnx';
const MODEL_SCALE = 4;        // mô hình luôn phóng to 4 lần
const MAX_OUT_SIDE = 4096;    // cạnh dài tối đa của ảnh kết quả (giới hạn bộ nhớ điện thoại)
const PAD = 12;               // phần chồng lấn giữa các ô để không lộ đường nối
const ALBUM = 'HD App';

const $ = (id) => document.getElementById(id);
const ui = {
  file: $('file'), pick: $('pick'), work: $('work'),
  viewer: $('viewer'), imgBefore: $('imgBefore'), imgAfter: $('imgAfter'), afterWrap: $('afterWrap'),
  divider: $('divider'), tagBefore: $('tagBefore'), tagAfter: $('tagAfter'), slider: $('slider'),
  info: $('info'), scaleRow: $('scaleRow'), progressBox: $('progressBox'), bar: $('bar'),
  progressText: $('progressText'), btnRun: $('btnRun'), btnCancel: $('btnCancel'),
  btnSave: $('btnSave'), btnNew: $('btnNew'), status: $('status'),
};

const state = {
  source: null,      // ImageBitmap ảnh gốc
  resultBlob: null,
  urls: [],
  cancel: false,
  busy: false,
};

// ---------- Capacitor (chỉ có khi chạy trong app Android/iOS) ----------
const Cap = window.Capacitor;
const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
const platform = Cap && Cap.getPlatform ? Cap.getPlatform() : 'web';
const plugin = (name) => (isNative ? Cap.registerPlugin(name) : null);
const Media = plugin('Media');
const Filesystem = plugin('Filesystem');
const Share = plugin('Share');

// ---------- Mô hình AI ----------
let session = null;
let backend = null;

ort.env.wasm.wasmPaths = new URL('vendor/', location.href).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

async function loadSession(preferGpu = true) {
  if (session) return session;
  const tries = [];
  if (preferGpu && navigator.gpu) tries.push('webgpu');
  tries.push('wasm');
  let lastErr;
  for (const ep of tries) {
    try {
      session = await ort.InferenceSession.create(MODEL_URL, { executionProviders: [ep], graphOptimizationLevel: 'all' });
      backend = ep;
      console.log('Mô hình chạy bằng', ep);
      return session;
    } catch (e) {
      console.warn('Không dùng được', ep, e);
      lastErr = e;
    }
  }
  throw lastErr;
}

// ---------- Chọn ảnh ----------
ui.file.addEventListener('change', async () => {
  const f = ui.file.files && ui.file.files[0];
  ui.file.value = '';
  if (!f) return;
  setPickStatus('Đang mở ảnh...');
  try {
    const { canvas, w, h } = await loadImage(f);
    resetResult();
    state.source = canvas;
    state.orig = { w, h };
    ui.imgBefore.src = await toUrl(await canvasToBlob(canvas, 'image/jpeg', 0.92));
    setPickStatus('');
    ui.pick.hidden = true;
    ui.work.hidden = false;
    updateInfo();
  } catch (e) {
    console.error(e);
    const heic = /hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name || '');
    setPickStatus(heic
      ? 'Ảnh định dạng HEIC chưa được hỗ trợ. Hãy chọn ảnh JPG/PNG, hoặc trong Cài đặt camera chọn lưu ảnh dạng JPG.'
      : `Không mở được ảnh này (${f.type || 'không rõ định dạng'}, ${Math.round(f.size / 1024)} KB). Hãy thử ảnh khác.`, true);
  }
});

/** Ảnh đầu vào không bao giờ cần lớn hơn cạnh này (2x → 4096 px là tối đa). */
const MAX_SRC_SIDE = MAX_OUT_SIDE / 2;

/**
 * Đọc ảnh và thu nhỏ ngay về tối đa MAX_SRC_SIDE, để ảnh chụp rất lớn
 * (12–200 MP) không làm tràn bộ nhớ điện thoại. Giữ đúng chiều xoay (EXIF).
 */
async function loadImage(f) {
  let src, w, h;
  try {
    // Cách 1: thẻ <img> — trình duyệt tự giải mã tiết kiệm bộ nhớ và xoay đúng chiều
    src = await decodeWithImg(f);
    w = src.naturalWidth; h = src.naturalHeight;
  } catch (e1) {
    console.warn('Không đọc được bằng <img>, thử createImageBitmap', e1);
    src = await createImageBitmap(f);
    w = src.width; h = src.height;
  }
  if (!w || !h) throw new Error('Ảnh rỗng');
  const k = Math.min(1, MAX_SRC_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  if (src.close) src.close();
  if (src.src) URL.revokeObjectURL(src.src);
  return { canvas, w, h };
}

function decodeWithImg(f) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(f);
    const t = setTimeout(() => { URL.revokeObjectURL(url); reject(new Error('Hết thời gian đọc ảnh')); }, 20000);
    img.onload = () => { clearTimeout(t); resolve(img); };
    img.onerror = () => { clearTimeout(t); URL.revokeObjectURL(url); reject(new Error('Trình duyệt không đọc được ảnh')); };
    img.src = url;
  });
}

function setPickStatus(t, isError = false) {
  if (!ui.work.hidden) return setStatus(t, isError); // đang chọn "Ảnh khác"
  const el = $('pickStatus');
  el.textContent = t;
  el.classList.toggle('error', isError);
}

for (const r of document.querySelectorAll('input[name=scale]')) r.addEventListener('change', updateInfo);

function getScale() {
  return Number(document.querySelector('input[name=scale]:checked').value);
}

/** Kích thước ảnh đầu vào sau khi thu nhỏ (nếu cần) để kết quả không vượt quá giới hạn. */
function plan() {
  const { w, h } = state.orig;
  const s = getScale();
  const f = Math.min(1, MAX_OUT_SIDE / (Math.max(w, h) * s));
  const iw = Math.max(1, Math.round(w * f));
  const ih = Math.max(1, Math.round(h * f));
  return { w, h, s, iw, ih, ow: iw * s, oh: ih * s, shrunk: f < 1 };
}

function updateInfo() {
  if (!state.source) return;
  const p = plan();
  let t = `Ảnh gốc ${p.w}×${p.h} → kết quả ${p.ow}×${p.oh}`;
  if (p.shrunk) t += ' (ảnh gốc đã lớn nên chỉ phóng tới mức tối đa máy xử lý được)';
  ui.info.textContent = t;
}

// ---------- Làm nét ----------
ui.btnRun.addEventListener('click', run);
ui.btnCancel.addEventListener('click', () => { state.cancel = true; setStatus('Đang huỷ...'); });
ui.btnNew.addEventListener('click', () => { if (!state.busy) ui.file.click(); });

async function run() {
  if (state.busy || !state.source) return;
  state.busy = true;
  state.cancel = false;
  resetResult();
  setBusyUi(true);
  setProgress(0);
  try {
    setStatus('Đang tải mô hình AI...');
    await loadSession();
    let canvas;
    try {
      canvas = await upscale();
    } catch (e) {
      if (backend !== 'webgpu' || e.name === 'Cancelled') throw e;
      // GPU lỗi giữa chừng: chạy lại bằng CPU
      console.warn('WebGPU lỗi, chuyển sang CPU', e);
      session = null;
      await loadSession(false);
      canvas = await upscale();
    }
    setStatus('Đang xuất ảnh...');
    state.resultBlob = await canvasToBlob(canvas, 'image/jpeg', 0.95);
    canvas.width = canvas.height = 0; // giải phóng bộ nhớ
    ui.imgAfter.src = await toUrl(state.resultBlob);
    showCompare(true);
    ui.btnSave.hidden = false;
    const p = plan();
    setStatus(`Xong! Ảnh mới ${p.ow}×${p.oh}. Kéo trên ảnh để so sánh trước/sau.`);
  } catch (e) {
    if (e.name === 'Cancelled') setStatus('Đã huỷ.');
    else { console.error(e); setStatus('Có lỗi khi làm nét: ' + (e.message || e), true); }
  } finally {
    state.busy = false;
    setBusyUi(false);
  }
}

async function upscale() {
  const p = plan();
  const s = p.s;

  // Ảnh đầu vào (đã thu nhỏ nếu cần) → mảng điểm ảnh
  const src = document.createElement('canvas');
  src.width = p.iw; src.height = p.ih;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(state.source, 0, 0, p.iw, p.ih);
  const pixels = sctx.getImageData(0, 0, p.iw, p.ih).data;
  src.width = src.height = 0;

  const out = document.createElement('canvas');
  out.width = p.ow; out.height = p.oh;
  const octx = out.getContext('2d');
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';

  // Mọi ô có cùng kích thước cửa sổ để GPU không phải biên dịch lại
  const tile = backend === 'webgpu' ? 256 : 128;
  const winW = Math.min(tile + 2 * PAD, p.iw);
  const winH = Math.min(tile + 2 * PAD, p.ih);
  const tileCanvas = document.createElement('canvas');
  const tctx = tileCanvas.getContext('2d');

  const tiles = [];
  for (let y = 0; y < p.ih; y += tile) for (let x = 0; x < p.iw; x += tile) tiles.push([x, y]);

  const input = new Float32Array(3 * winW * winH);
  const plane = winW * winH;
  const started = performance.now();

  for (let i = 0; i < tiles.length; i++) {
    if (state.cancel) { const e = new Error('Cancelled'); e.name = 'Cancelled'; throw e; }
    const [x, y] = tiles[i];
    const tw = Math.min(tile, p.iw - x);
    const th = Math.min(tile, p.ih - y);
    const wx = clamp(x - PAD, 0, p.iw - winW);
    const wy = clamp(y - PAD, 0, p.ih - winH);

    // RGBA (HWC, 0-255) → RGB (CHW, 0-1)
    for (let r = 0; r < winH; r++) {
      let si = ((wy + r) * p.iw + wx) * 4;
      let di = r * winW;
      for (let c = 0; c < winW; c++, si += 4, di++) {
        input[di] = pixels[si] / 255;
        input[di + plane] = pixels[si + 1] / 255;
        input[di + 2 * plane] = pixels[si + 2] / 255;
      }
    }

    const feeds = { input: new ort.Tensor('float32', input, [1, 3, winH, winW]) };
    const result = await session.run(feeds);
    const o = result.output;
    const data = await o.getData();
    o.dispose && o.dispose();

    // Lấy phần giữa (bỏ phần chồng lấn) → ImageData
    const OW = winW * MODEL_SCALE, OH = winH * MODEL_SCALE, oplane = OW * OH;
    const ox = (x - wx) * MODEL_SCALE, oy = (y - wy) * MODEL_SCALE;
    const cw = tw * MODEL_SCALE, ch = th * MODEL_SCALE;
    const img = new ImageData(cw, ch);
    const d = img.data;
    for (let r = 0; r < ch; r++) {
      let si = (oy + r) * OW + ox;
      let di = r * cw * 4;
      for (let c = 0; c < cw; c++, si++, di += 4) {
        d[di] = to255(data[si]);
        d[di + 1] = to255(data[si + oplane]);
        d[di + 2] = to255(data[si + 2 * oplane]);
        d[di + 3] = 255;
      }
    }
    if (tileCanvas.width !== cw || tileCanvas.height !== ch) { tileCanvas.width = cw; tileCanvas.height = ch; }
    tctx.putImageData(img, 0, 0);
    octx.drawImage(tileCanvas, 0, 0, cw, ch, x * s, y * s, tw * s, th * s);

    const done = (i + 1) / tiles.length;
    const elapsed = (performance.now() - started) / 1000;
    const left = Math.round(elapsed / done - elapsed);
    setProgress(done);
    setStatus(`Đang làm nét... ${i + 1}/${tiles.length} phần` + (i > 0 ? ` (còn khoảng ${fmtTime(left)})` : ''));
    await nextFrame();
  }
  return out;
}

// ---------- So sánh trước / sau ----------
function showCompare(on) {
  for (const el of [ui.afterWrap, ui.divider, ui.tagBefore, ui.tagAfter, ui.slider]) el.hidden = !on;
  setSplit(50);
}

function setSplit(pct) {
  pct = clamp(pct, 0, 100);
  ui.afterWrap.style.clipPath = `inset(0 0 0 ${pct}%)`;
  ui.divider.style.left = pct + '%';
  ui.slider.value = pct;
}

ui.slider.addEventListener('input', () => setSplit(Number(ui.slider.value)));
let dragging = false;
const dragTo = (ev) => {
  const r = ui.viewer.getBoundingClientRect();
  setSplit(((ev.clientX - r.left) / r.width) * 100);
};
ui.viewer.addEventListener('pointerdown', (ev) => {
  if (ui.afterWrap.hidden) return;
  dragging = true; ui.viewer.setPointerCapture(ev.pointerId); dragTo(ev);
});
ui.viewer.addEventListener('pointermove', (ev) => { if (dragging) dragTo(ev); });
ui.viewer.addEventListener('pointerup', () => { dragging = false; });
ui.viewer.addEventListener('pointercancel', () => { dragging = false; });

// ---------- Lưu ảnh ----------
ui.btnSave.addEventListener('click', async () => {
  if (!state.resultBlob) return;
  const name = 'HD_' + new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  ui.btnSave.disabled = true;
  try {
    if (!isNative) {
      const a = document.createElement('a');
      a.href = await toUrl(state.resultBlob);
      a.download = name + '.jpg';
      a.click();
      setStatus('Đã tải ảnh về.');
      return;
    }
    const dataUrl = await blobToDataUrl(state.resultBlob);
    try {
      await saveToGallery(dataUrl, name);
      setStatus('Đã lưu vào thư viện ảnh' + (platform === 'android' ? ` (album "${ALBUM}").` : '.'));
    } catch (e) {
      // Không lưu thẳng được (ví dụ bị từ chối quyền) → mở bảng chia sẻ
      console.warn('Lưu vào thư viện lỗi, chuyển sang chia sẻ', e);
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const res = await Filesystem.writeFile({ path: name + '.jpg', data: base64, directory: 'CACHE' });
      await Share.share({ title: 'Ảnh HD', files: [res.uri] });
    }
  } catch (e) {
    console.error(e);
    setStatus('Không lưu được ảnh: ' + (e.message || e), true);
  } finally {
    ui.btnSave.disabled = false;
  }
});

async function saveToGallery(dataUrl, name) {
  if (platform === 'android') {
    const { path } = await Media.getAlbumsPath();
    try { await Media.createAlbum({ name: ALBUM }); } catch (_) { /* album đã có */ }
    await Media.savePhoto({ path: dataUrl, albumIdentifier: path + '/' + ALBUM, fileName: name });
  } else {
    await Media.savePhoto({ path: dataUrl });
  }
}

// ---------- Tiện ích ----------
function resetResult() {
  state.resultBlob = null;
  ui.btnSave.hidden = true;
  showCompare(false);
  ui.imgAfter.removeAttribute('src');
  setStatus('');
}

function setBusyUi(busy) {
  ui.btnRun.hidden = busy;
  ui.btnCancel.hidden = !busy;
  ui.btnNew.disabled = busy;
  ui.progressBox.hidden = !busy;
  for (const r of document.querySelectorAll('input[name=scale]')) r.disabled = busy;
  if (busy) ui.btnSave.hidden = true;
}

function setProgress(f) {
  const pct = Math.round(f * 100);
  ui.bar.style.width = pct + '%';
  ui.progressText.textContent = pct + '%';
}

function setStatus(t, isError = false) {
  ui.status.textContent = t;
  ui.status.classList.toggle('error', isError);
}

async function toUrl(blob) {
  const u = URL.createObjectURL(blob);
  state.urls.push(u);
  if (state.urls.length > 6) URL.revokeObjectURL(state.urls.shift());
  return u;
}

function canvasToBlob(c, type, q) {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Không xuất được ảnh'))), type, q));
}

function blobToDataUrl(b) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const to255 = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
function fmtTime(sec) {
  if (sec < 60) return sec + ' giây';
  return Math.floor(sec / 60) + ' phút ' + (sec % 60) + ' giây';
}

// Cho phép kiểm thử tự động
window.__hd = { state, plan, loadSession, get backend() { return backend; } };
