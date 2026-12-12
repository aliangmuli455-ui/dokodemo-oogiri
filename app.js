'use strict';

(() => {
  // ------------------------------------------------------------------
  // constants
  // ------------------------------------------------------------------
  const FONTS = {
    gothic: { label: 'ゴシック', weight: 800, css: '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Noto Sans CJK JP","Yu Gothic",YuGothic,Meiryo,sans-serif' },
    maru: { label: '丸ゴシック', weight: 700, web: 'Zen Maru Gothic', css: '"Zen Maru Gothic","Hiragino Maru Gothic ProN",sans-serif' },
    dela: { label: '極太', weight: 400, web: 'Dela Gothic One', css: '"Dela Gothic One",sans-serif' },
    pop: { label: 'ポップ', weight: 400, web: 'Reggae One', css: '"Reggae One",sans-serif' },
    hand: { label: '手書き風', weight: 400, web: 'Yusei Magic', css: '"Yusei Magic",sans-serif' },
    mincho: { label: '明朝', weight: 800, web: 'Shippori Mincho B1', css: '"Shippori Mincho B1","Hiragino Mincho ProN","Yu Mincho",YuMincho,serif' },
  };
  const STROKE_COLORS = ['#e60012', '#111111', '#1e5bff', '#ff8a00', '#ffd400', '#12a150', '#ffffff'];
  const FILL_COLORS = ['#ffffff', '#111111', '#fff6b3', '#ffe3ea', 'transparent'];
  const TEXT_COLORS = ['#111111', '#e60012', '#1e5bff', '#12a150', '#ffffff'];
  const BG_COLORS = ['#ffffff', '#111111', '#fff6b3', '#e60012', '#1e5bff'];
  const COLOR_NAMES = {
    '#111111': '黒', '#e60012': '赤', '#1e5bff': '青', '#12a150': '緑', '#ffffff': '白',
    '#ff8a00': 'オレンジ', '#ffd400': '黄', '#fff6b3': 'クリーム', '#ffe3ea': 'ピンク', transparent: 'なし（透明）',
  };
  const STYLE_KEYS = ['stroke', 'fill', 'borderW', 'radius', 'shadow'];

  // characters that must not start a line (kinsoku)
  const NO_START = new Set([...'、。，．,.!?！？)）]］}｝」』】〕〉》ー～〜…‥・ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ々ゝゞヽヾ']);
  const WORD_CHAR = /[A-Za-z0-9'’\-]/;
  const LINE_H = 1.3;

  const MAX_AREA = 16e6; // iOS Safari canvas limit is ~16.7M px
  const MAX_SIDE = 8192;
  const MAX_PREVIEW_SIDE = 4096;
  const HISTORY_MAX = 100;

  // ------------------------------------------------------------------
  // helpers
  // ------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const num = (v, def) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
  let uid = 0;
  const newId = () => 'b' + Date.now().toString(36) + (uid++).toString(36);
  const fontStr = (f, size) => `${f.weight} ${size}px ${f.css}`;
  const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

  const el = {};
  [
    'file', 'stage', 'empty', 'frame', 'canvas', 'overlay', 'boxLayer', 'bandHit', 'guideV', 'guideH',
    'addBox', 'dupBox', 'frontBox', 'backBox', 'delBox', 'undo', 'redo', 'noSel', 'boxFields',
    'strokeSw', 'fillSw', 'borderW', 'borderWOut', 'radius', 'radiusOut', 'shadow',
    'gx', 'gy', 'gw', 'gh', 'presets', 'rot', 'rotOut', 'rotSteps', 'rotLabel',
    'ansFields', 'ansCard', 'ansOn', 'ansBody', 'ansText', 'ansHeight', 'ansHeightOut', 'ansFontChips',
    'ansColorSw', 'ansBgSw', 'ansAlignSeg', 'ansAuto', 'ansSize', 'ansSizeOut',
    'format', 'download', 'share', 'toast',
  ].forEach((id) => { el[id] = $(id); });

  // ------------------------------------------------------------------
  // state
  // ------------------------------------------------------------------
  const ANSWER_DEFAULT = {
    enabled: false,
    text: '',
    height: 22, // percent of image width
    font: 'gothic',
    color: '#111111',
    bg: '#ffffff',
    align: 'center',
    autoSize: true,
    fontSize: 60,
  };

  const state = {
    src: null, // HTMLImageElement or canvas at working resolution
    srcUrl: null,
    imgW: 0,
    imgH: 0,
    name: '',
    boxes: [],
    sel: null,
    answer: { ...ANSWER_DEFAULT },
  };
  let viewScale = 1; // CSS px per output px
  let bgCache = null; // downscaled image for the preview
  let version = 0; // bumps on every visual change
  let fontEpoch = 0; // bumps when web fonts finish loading
  let answerLayoutCache = null;

  const savedStyle = lsGet('oogiri.style');
  let lastStyle = savedStyle && savedStyle.style ? savedStyle.style : null;
  let lastStyleM = savedStyle && savedStyle.m ? savedStyle.m : 1000;

  const selBox = () => state.boxes.find((b) => b.id === state.sel) || null;
  const minDim = () => Math.min(state.imgW, state.imgH) || 1000;
  const bandH = () => (state.answer.enabled ? Math.max(1, Math.round(state.imgW * state.answer.height / 100)) : 0);
  const outW = () => state.imgW;
  const outH = () => state.imgH + bandH();

  function defaultStyle() {
    return {
      stroke: '#e60012',
      fill: '#ffffff',
      borderW: Math.max(3, Math.round(minDim() * 0.016)),
      radius: 0,
      shadow: false,
    };
  }

  function sanitizeStyle(o, d) {
    return {
      stroke: isHex(o.stroke) ? o.stroke : d.stroke,
      fill: isHex(o.fill) || o.fill === 'transparent' ? o.fill : d.fill,
      borderW: clamp(Math.round(num(o.borderW, d.borderW)), 0, 4000),
      radius: clamp(Math.round(num(o.radius, d.radius)), 0, 50),
      shadow: !!o.shadow,
    };
  }

  function rememberStyle(b) {
    lastStyle = {};
    STYLE_KEYS.forEach((k) => { lastStyle[k] = b[k]; });
    lastStyleM = minDim();
    lsSet('oogiri.style', { style: lastStyle, m: lastStyleM });
  }

  function styleForNewBox() {
    const d = defaultStyle();
    if (!lastStyle) return d;
    const s = sanitizeStyle(lastStyle, d);
    // border width is in image pixels, so rescale it to the current image
    s.borderW = Math.max(0, Math.round(s.borderW * (minDim() / (lastStyleM || 1))));
    return s;
  }

  // ------------------------------------------------------------------
  // geometry: a box is an unrotated rect (x, y, w, h) turned by `rot`
  // degrees (clockwise) around its center
  // ------------------------------------------------------------------
  const DEG = Math.PI / 180;

  function normAngle(deg) {
    let a = ((deg + 180) % 360 + 360) % 360 - 180;
    if (a === -180) a = 180;
    return Math.round(a * 10) / 10;
  }

  // snap to right angles (and softly to 45°); `fine` = 15° steps
  function snapAngle(deg, fine) {
    if (fine) return normAngle(Math.round(deg / 15) * 15);
    for (const s of [0, 90, -90, 180, -180]) if (Math.abs(deg - s) < 5) return normAngle(s);
    for (const s of [45, -45, 135, -135]) if (Math.abs(deg - s) < 3) return s;
    return Math.round(deg);
  }

  // half size of the axis-aligned bounding box of a rotated box
  function extents(b) {
    const t = (b.rot || 0) * DEG;
    const c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
    return { ex: (b.w * c + b.h * s) / 2, ey: (b.w * s + b.h * c) / 2 };
  }

  // place the box center at (cx, cy), keeping its bounding box inside the
  // image (or, if it is bigger than the image, keeping the image covered)
  function setCenter(b, cx, cy) {
    const W = state.imgW, H = state.imgH;
    const { ex, ey } = extents(b);
    cx = clamp(cx, Math.min(ex, W - ex), Math.max(ex, W - ex));
    cy = clamp(cy, Math.min(ey, H - ey), Math.max(ey, H - ey));
    b.x = Math.round(cx - b.w / 2);
    b.y = Math.round(cy - b.h / 2);
  }

  const centerOf = (b) => ({ cx: b.x + b.w / 2, cy: b.y + b.h / 2 });

  function clampBox(b) {
    const { cx, cy } = centerOf(b);
    setCenter(b, cx, cy);
  }

  function setRot(b, deg) {
    const { cx, cy } = centerOf(b);
    b.rot = normAngle(deg);
    setCenter(b, cx, cy);
  }

  function sanitizeBox(o) {
    if (!o || typeof o !== 'object') return null;
    const W = state.imgW, H = state.imgH;
    const b = {
      id: typeof o.id === 'string' && o.id ? o.id : newId(),
      ...sanitizeStyle(o, defaultStyle()),
      w: clamp(Math.round(num(o.w, W * 0.45)), 1, W),
      h: clamp(Math.round(num(o.h, H * 0.3)), 1, H),
      rot: normAngle(clamp(num(o.rot, 0), -360, 360)),
    };
    b.x = Math.round(num(o.x, 0));
    b.y = Math.round(num(o.y, 0));
    clampBox(b);
    return b;
  }

  function sanitizeAnswer(o) {
    const d = ANSWER_DEFAULT;
    if (!o || typeof o !== 'object') return { ...d };
    return {
      enabled: !!o.enabled,
      text: typeof o.text === 'string' ? o.text : '',
      height: clamp(Math.round(num(o.height, d.height)), 8, 80),
      font: FONTS[o.font] ? o.font : d.font,
      color: isHex(o.color) ? o.color : d.color,
      bg: isHex(o.bg) ? o.bg : d.bg,
      align: ['start', 'center', 'end'].includes(o.align) ? o.align : d.align,
      autoSize: o.autoSize !== false,
      fontSize: clamp(num(o.fontSize, d.fontSize), 2, 8000),
    };
  }

  // ------------------------------------------------------------------
  // persistence (IndexedDB)
  // ------------------------------------------------------------------
  const store = (() => {
    let dbp = null;
    const open = () => {
      if (!dbp) {
        dbp = new Promise((resolve, reject) => {
          const req = indexedDB.open('dokodemo-oogiri', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('kv');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      }
      return dbp;
    };
    const run = async (mode, fn) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('kv', mode);
        const req = fn(tx.objectStore('kv'));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    };
    return {
      get: (k) => run('readonly', (s) => s.get(k)),
      set: (k, v) => run('readwrite', (s) => s.put(v, k)),
    };
  })();

  const docData = () => ({ boxes: state.boxes, sel: state.sel, answer: state.answer });

  let saveTimer = 0;
  function scheduleSave() {
    if (!state.src) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { store.set('doc', docData()).catch(() => {}); }, 400);
  }

  async function saveImage(blob, name) {
    try {
      const buf = await blob.arrayBuffer();
      await store.set('image', { buf, type: blob.type || 'image/png', name });
      await store.set('doc', docData());
    } catch (err) {
      console.warn('autosave failed', err);
    }
  }

  async function restore() {
    try {
      const img = await store.get('image');
      if (!img || !img.buf) return;
      const doc = (await store.get('doc')) || {};
      await loadImage(new Blob([img.buf], { type: img.type }), img.name, {
        boxes: Array.isArray(doc.boxes) ? doc.boxes : [],
        sel: doc.sel,
        answer: doc.answer,
      });
      toast('前回の続きから再開しました');
    } catch (err) {
      console.warn('restore failed', err);
    }
  }

  // ------------------------------------------------------------------
  // history (undo / redo)
  // ------------------------------------------------------------------
  const hist = { stack: [], i: -1 };
  let pendingCommit = 0;
  const snapshot = () => JSON.stringify({ boxes: state.boxes, answer: state.answer });

  function resetHistory() {
    clearTimeout(pendingCommit);
    pendingCommit = 0;
    hist.stack = [{ data: snapshot(), sel: state.sel }];
    hist.i = 0;
    syncToolbar();
  }

  function commit() {
    clearTimeout(pendingCommit);
    pendingCommit = 0;
    const s = snapshot();
    if (hist.stack[hist.i] && hist.stack[hist.i].data === s) return;
    hist.stack.splice(hist.i + 1);
    hist.stack.push({ data: s, sel: state.sel });
    if (hist.stack.length > HISTORY_MAX) hist.stack.shift();
    hist.i = hist.stack.length - 1;
    syncToolbar();
  }

  function commitSoon() {
    clearTimeout(pendingCommit);
    pendingCommit = setTimeout(commit, 700);
  }

  function flushCommit() {
    if (pendingCommit) commit();
  }

  function applyHistory(entry) {
    const data = JSON.parse(entry.data);
    state.boxes = data.boxes;
    state.answer = data.answer;
    if (!state.boxes.some((b) => b.id === state.sel)) {
      state.sel = state.boxes.some((b) => b.id === entry.sel) ? entry.sel : null;
    }
    layoutStage();
    changed();
    syncAll();
  }

  function undo() {
    flushCommit();
    if (hist.i <= 0) return;
    hist.i--;
    applyHistory(hist.stack[hist.i]);
  }

  function redo() {
    flushCommit();
    if (hist.i >= hist.stack.length - 1) return;
    hist.i++;
    applyHistory(hist.stack[hist.i]);
  }

  // ------------------------------------------------------------------
  // image loading
  // ------------------------------------------------------------------
  async function loadImage(blob, name, restoreDoc) {
    let url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
    let w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) { URL.revokeObjectURL(url); throw new Error('empty image'); }
    let src = img;
    let resized = false;
    const s = Math.min(1, Math.sqrt(MAX_AREA / (w * h)), MAX_SIDE / Math.max(w, h));
    if (s < 1) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * s));
      c.height = Math.max(1, Math.round(h * s));
      const cx = c.getContext('2d');
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      url = null;
      src = c; w = c.width; h = c.height; resized = true;
    }

    const prevW = state.imgW;
    if (state.srcUrl) URL.revokeObjectURL(state.srcUrl);
    Object.assign(state, { src, srcUrl: url, imgW: w, imgH: h, name: name || 'image', boxes: [], sel: null });
    bgCache = null;
    answerLayoutCache = null;
    exportCache = null;

    el.empty.hidden = true;
    el.frame.hidden = false;
    el.stage.classList.remove('is-empty');

    if (restoreDoc) {
      state.boxes = restoreDoc.boxes.map(sanitizeBox).filter(Boolean);
      state.sel = state.boxes.some((b) => b.id === restoreDoc.sel) ? restoreDoc.sel : null;
      state.answer = sanitizeAnswer(restoreDoc.answer);
    } else {
      // new image: keep the answer settings, clear the text
      const a = state.answer;
      a.text = '';
      if (prevW) a.fontSize = Math.max(4, Math.round(a.fontSize * (w / prevW)));
      addBox(null, true);
    }
    ensureFont(state.answer.font, state.answer.text);
    resetHistory();
    layoutStage();
    changed();
    syncAll();
    if (!restoreDoc) saveImage(blob, name);
    if (resized) toast(`大きい画像なので ${w}×${h} に縮小しました`);
    else if (!restoreDoc && !lsGet('oogiri.rotHint')) {
      lsSet('oogiri.rotHint', 1);
      toast('枠の上の丸いつまみをドラッグすると回転できます');
    }
  }

  function openFile(file) {
    if (!file) return;
    loadImage(file, file.name).catch((err) => {
      console.warn(err);
      toast('この形式の画像は読み込めませんでした。JPEG・PNG・WebP などをお試しください');
    });
  }

  // ------------------------------------------------------------------
  // fonts
  // ------------------------------------------------------------------
  function ensureFont(fontKey, text) {
    const f = FONTS[fontKey];
    if (!f || !f.web || !document.fonts || !document.fonts.load) return Promise.resolve();
    return document.fonts.load(`${f.weight} 32px "${f.web}"`, text || 'あ')
      .then((faces) => { if (faces && faces.length) { fontEpoch++; scheduleRender(); } })
      .catch(() => {});
  }
  if (document.fonts) {
    if (document.fonts.addEventListener) {
      document.fonts.addEventListener('loadingdone', () => { fontEpoch++; scheduleRender(); });
    }
    document.fonts.ready.then(() => { fontEpoch++; scheduleRender(); });
  }

  // ------------------------------------------------------------------
  // answer text layout
  // ------------------------------------------------------------------
  function wrapLines(ctx, text, maxW) {
    const out = [];
    for (const para of text.split('\n')) {
      let line = [];
      let lineStr = '';
      for (const c of [...para]) {
        const test = lineStr + c;
        if (line.length && ctx.measureText(test).width > maxW) {
          if (NO_START.has(c) && line.length > 1) {
            // push the previous char down together with the punctuation (oidashi)
            const last = line.pop();
            out.push(line.join(''));
            line = [last, c];
          } else if (WORD_CHAR.test(c)) {
            // avoid breaking inside a latin word
            let k = line.length - 1;
            while (k >= 0 && WORD_CHAR.test(line[k])) k--;
            if (k >= 0 && k < line.length - 1) {
              out.push(line.slice(0, line[k] === ' ' ? k : k + 1).join(''));
              line = line.slice(k + 1).concat(c);
            } else {
              out.push(line.join(''));
              line = [c];
            }
          } else if (c === ' ') {
            out.push(line.join(''));
            line = [];
          } else {
            out.push(line.join(''));
            line = [c];
          }
          lineStr = line.join('');
        } else {
          line.push(c);
          lineStr = test;
        }
      }
      out.push(lineStr);
    }
    return out;
  }

  function computeLayout(ctx, spec, inner) {
    const f = FONTS[spec.font] || FONTS.gothic;
    const tryFit = (size) => {
      ctx.font = fontStr(f, size);
      const lines = wrapLines(ctx, spec.text, inner.w);
      const bh = lines.length * size * LINE_H - (LINE_H - 1) * size;
      let mw = 0;
      for (const l of lines) mw = Math.max(mw, ctx.measureText(l).width);
      return { ok: bh <= inner.h + 0.01 && mw <= inner.w + 0.01, lines, size };
    };
    if (!spec.autoSize) return tryFit(spec.fontSize);
    let lo = 2;
    let hi = Math.max(2, inner.h);
    let best = tryFit(lo);
    if (!best.ok) return best;
    const top = tryFit(hi);
    if (top.ok) return top;
    for (let i = 0; i < 16 && hi - lo > 0.25; i++) {
      const mid = (lo + hi) / 2;
      const r = tryFit(mid);
      if (r.ok) { lo = mid; best = r; } else { hi = mid; }
    }
    return best;
  }

  function answerInner() {
    const H = bandH();
    const padY = H * 0.14;
    const padX = Math.max(state.imgW * 0.04, padY);
    return { x: padX, y: state.imgH + padY, w: Math.max(1, state.imgW - padX * 2), h: Math.max(1, H - padY * 2) };
  }

  function getAnswerLayout(ctx, spec, inner) {
    const key = [spec.text, spec.font, spec.autoSize, spec.fontSize, inner.w.toFixed(2), inner.h.toFixed(2), fontEpoch].join('|');
    if (answerLayoutCache && answerLayoutCache.key === key) return answerLayoutCache.lay;
    const lay = computeLayout(ctx, spec, inner);
    answerLayoutCache = { key, lay };
    return lay;
  }

  // ------------------------------------------------------------------
  // drawing (all coordinates are output pixels)
  // ------------------------------------------------------------------
  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    if (r <= 0) { ctx.rect(x, y, w, h); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawBox(ctx, b, scale) {
    const bw = Math.min(b.borderW, Math.min(b.w, b.h) / 2);
    const r = (b.radius / 100) * Math.min(b.w, b.h);
    const half = bw / 2;
    ctx.save();
    if (b.rot) {
      const { cx, cy } = centerOf(b);
      ctx.translate(cx, cy);
      ctx.rotate(b.rot * DEG);
      ctx.translate(-cx, -cy);
    }
    roundRectPath(ctx, b.x + half, b.y + half, Math.max(0, b.w - bw), Math.max(0, b.h - bw), r - half);
    if (b.shadow) {
      // shadow parameters are in device pixels, so scale them manually
      const m = minDim();
      ctx.shadowColor = 'rgba(0,0,0,0.38)';
      ctx.shadowBlur = m * 0.025 * scale;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = m * 0.01 * scale;
    }
    if (b.fill !== 'transparent') {
      ctx.fillStyle = b.fill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
    }
    if (bw > 0) {
      ctx.lineJoin = 'miter';
      ctx.lineWidth = bw;
      ctx.strokeStyle = b.stroke;
      ctx.stroke();
    }
    ctx.restore();
  }

  // boxes never paint outside the image (e.g. a rotated corner over the answer space)
  function drawBoxes(ctx, scale) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, state.imgW, state.imgH);
    ctx.clip();
    for (const b of state.boxes) drawBox(ctx, b, scale);
    ctx.restore();
  }

  function drawAnswer(ctx, preview) {
    const a = state.answer;
    if (!a.enabled) return;
    const H = bandH();
    ctx.save();
    ctx.fillStyle = a.bg;
    ctx.fillRect(0, state.imgH, state.imgW, H);
    const hasText = !!a.text.trim();
    if (!hasText && !preview) { ctx.restore(); return; }
    const spec = hasText ? a : { ...a, text: 'ここに回答が入ります', autoSize: true };
    const inner = answerInner();
    const lay = hasText ? getAnswerLayout(ctx, spec, inner) : computeLayout(ctx, { ...spec, fontSize: 0 }, inner);
    const f = FONTS[a.font] || FONTS.gothic;
    const s = hasText ? lay.size : Math.min(lay.size, H * 0.22);
    ctx.beginPath();
    ctx.rect(0, state.imgH, state.imgW, H);
    ctx.clip();
    ctx.font = fontStr(f, s);
    ctx.fillStyle = a.color;
    if (!hasText) ctx.globalAlpha = 0.3;
    ctx.textBaseline = 'middle';
    let x = inner.x + inner.w / 2;
    ctx.textAlign = 'center';
    if (a.align === 'start') { x = inner.x; ctx.textAlign = 'left'; }
    if (a.align === 'end') { x = inner.x + inner.w; ctx.textAlign = 'right'; }
    const lines = hasText ? lay.lines : [spec.text];
    const blockH = lines.length * s * LINE_H - (LINE_H - 1) * s;
    const y0 = inner.y + (inner.h - blockH) / 2;
    lines.forEach((line, i) => ctx.fillText(line, x, y0 + i * s * LINE_H + s / 2));
    ctx.restore();
  }

  function renderPreview() {
    if (!state.src) return;
    const cv = el.canvas;
    if (!cv.width || !cv.height) return;
    const ctx = cv.getContext('2d');
    const sx = cv.width / outW();
    const sy = cv.height / outH();
    const imgPxH = Math.max(1, Math.round(state.imgH * sy));
    if (!bgCache || bgCache.width !== cv.width || bgCache.height !== imgPxH) {
      bgCache = document.createElement('canvas');
      bgCache.width = cv.width;
      bgCache.height = imgPxH;
      const bctx = bgCache.getContext('2d');
      bctx.imageSmoothingQuality = 'high';
      bctx.drawImage(state.src, 0, 0, bgCache.width, bgCache.height);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(bgCache, 0, 0);
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    drawBoxes(ctx, sx);
    drawAnswer(ctx, true);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    syncAnswerSizeOut();
  }

  let rafId = 0;
  function scheduleRender() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      renderPreview();
      syncOverlay();
    });
  }

  function changed() {
    version++;
    scheduleRender();
    scheduleSave();
  }

  // ------------------------------------------------------------------
  // stage layout & overlay
  // ------------------------------------------------------------------
  function layoutStage() {
    if (!state.src) return;
    const W = outW(), H = outH();
    const cs = getComputedStyle(el.stage);
    const aw = el.stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = el.stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (aw <= 0 || ah <= 0) return;
    const s = Math.min(aw / W, ah / H);
    const dw = Math.max(1, Math.floor(W * s));
    const dh = Math.max(1, Math.floor(H * s));
    viewScale = dw / W;
    el.frame.style.width = dw + 'px';
    el.frame.style.height = dh + 'px';
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const ps = Math.min((dw * dpr) / W, MAX_PREVIEW_SIDE / W, MAX_PREVIEW_SIDE / H);
    const cw = Math.max(1, Math.round(W * ps));
    const ch = Math.max(1, Math.round(H * ps));
    if (el.canvas.width !== cw || el.canvas.height !== ch) {
      el.canvas.width = cw;
      el.canvas.height = ch;
    }
    // guides and the answer tap area follow the image area, not the whole frame
    const imgDispH = state.imgH * viewScale;
    el.guideV.style.height = imgDispH + 'px';
    el.guideV.style.bottom = 'auto';
    el.guideH.style.top = imgDispH / 2 + 'px';
    el.bandHit.hidden = !state.answer.enabled;
    el.bandHit.style.height = bandH() * viewScale + 'px';
    scheduleRender();
  }

  const boxEls = new Map();
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  function createBoxEl(id) {
    const node = document.createElement('div');
    node.className = 'box';
    node.dataset.id = id;
    for (const h of HANDLES) {
      const hd = document.createElement('div');
      hd.className = 'h';
      hd.dataset.h = h;
      node.appendChild(hd);
    }
    const rh = document.createElement('div');
    rh.className = 'rh';
    rh.title = 'ドラッグで回転（ダブルクリックで0°に戻す）';
    node.appendChild(rh);
    return node;
  }

  const HANDLE_ANGLE = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
  const RESIZE_CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];

  // distance (CSS px) from the box edge to the rotate knob; must match style.css
  const rhDistance = () => (window.matchMedia('(pointer: coarse)').matches ? 36 : 30);

  function syncOverlay() {
    const ids = new Set(state.boxes.map((b) => b.id));
    for (const [id, node] of boxEls) {
      if (!ids.has(id)) { node.remove(); boxEls.delete(id); }
    }
    const fw = el.frame.clientWidth, fh = el.frame.clientHeight;
    state.boxes.forEach((b, i) => {
      let node = boxEls.get(b.id);
      if (!node) { node = createBoxEl(b.id); boxEls.set(b.id, node); }
      if (el.boxLayer.children[i] !== node) el.boxLayer.insertBefore(node, el.boxLayer.children[i] || null);
      const w = b.w * viewScale, h = b.h * viewScale;
      node.style.left = b.x * viewScale + 'px';
      node.style.top = b.y * viewScale + 'px';
      node.style.width = w + 'px';
      node.style.height = h + 'px';
      node.style.transform = b.rot ? `rotate(${b.rot}deg)` : '';
      const selected = b.id === state.sel;
      node.classList.toggle('selected', selected);
      node.classList.toggle('small', w < 48 || h < 48);
      if (!selected) return;

      // put the rotate knob below the box when it would be off screen above it
      const t = (b.rot || 0) * DEG;
      const ccx = (b.x + b.w / 2) * viewScale, ccy = (b.y + b.h / 2) * viewScale;
      const knobAt = (dir) => {
        const d = dir * (h / 2 + rhDistance());
        return { x: ccx - d * Math.sin(t), y: ccy + d * Math.cos(t) };
      };
      // (the stage clips anything more than its 16px padding outside the frame)
      const visible = (p) => p.x >= 0 && p.x <= fw && p.y >= 0 && p.y <= fh;
      const above = visible(knobAt(-1)), below = visible(knobAt(1));
      node.classList.toggle('rh-below', !above && below);
      node.classList.toggle('rh-inside', !above && !below);

      // resize cursors follow the rotation
      node.querySelectorAll('.h').forEach((hd) => {
        const a = ((HANDLE_ANGLE[hd.dataset.h] + (b.rot || 0)) % 180 + 180) % 180;
        hd.style.cursor = RESIZE_CURSORS[Math.round(a / 45) % 4];
      });
    });
  }

  function showRotLabel(deg, clientX, clientY) {
    const r = el.frame.getBoundingClientRect();
    el.rotLabel.textContent = `${Math.round(deg)}°`;
    el.rotLabel.style.left = clientX - r.left + 'px';
    el.rotLabel.style.top = clientY - r.top + 'px';
    el.rotLabel.hidden = false;
  }

  function hideRotLabel() {
    el.rotLabel.hidden = true;
  }

  function showGuides(v, h) {
    el.guideV.classList.toggle('show', !!v);
    el.guideH.classList.toggle('show', !!h);
  }

  // ------------------------------------------------------------------
  // box operations
  // ------------------------------------------------------------------
  function addBox(rect, silent) {
    if (!state.src) return null;
    const W = state.imgW, H = state.imgH;
    const w = clamp(Math.round(rect && rect.w != null ? rect.w : W * 0.45), 1, W);
    const h = clamp(Math.round(rect && rect.h != null ? rect.h : H * 0.3), 1, H);
    let x = rect && rect.x != null ? rect.x : Math.round((W - w) / 2);
    let y = rect && rect.y != null ? rect.y : Math.round((H - h) / 2);
    const step = Math.max(1, Math.round(minDim() * 0.04));
    for (let guard = 0; guard < 20 && state.boxes.some((o) => Math.abs(o.x - x) < 2 && Math.abs(o.y - y) < 2); guard++) {
      x = clamp(x + step, 0, W - w);
      y = clamp(y + step, 0, H - h);
    }
    const b = { id: newId(), ...styleForNewBox(), x, y, w, h, rot: 0 };
    state.boxes.push(b);
    state.sel = b.id;
    changed();
    syncAll();
    if (!silent) commit();
    return b;
  }

  function duplicateSel() {
    const b = selBox();
    if (!b) return;
    const step = Math.max(1, Math.round(minDim() * 0.04));
    const c = { ...b, id: newId() };
    const { cx, cy } = centerOf(b);
    setCenter(c, cx + step, cy + step);
    if (c.x === b.x && c.y === b.y) setCenter(c, cx - step, cy - step);
    state.boxes.splice(state.boxes.indexOf(b) + 1, 0, c);
    state.sel = c.id;
    changed();
    syncAll();
    commit();
  }

  function deleteSel() {
    const b = selBox();
    if (!b) return;
    flushCommit();
    state.boxes = state.boxes.filter((o) => o !== b);
    state.sel = null;
    changed();
    syncAll();
    commit();
    toast('枠を削除しました（元に戻すで復活できます）');
  }

  function moveOrder(dir) {
    const b = selBox();
    if (!b) return;
    const i = state.boxes.indexOf(b);
    const j = clamp(i + dir, 0, state.boxes.length - 1);
    if (i === j) return;
    state.boxes.splice(i, 1);
    state.boxes.splice(j, 0, b);
    changed();
    syncAll();
    commit();
  }

  function setBoxProp(prop, value, commitNow) {
    const b = selBox();
    if (!b) return;
    b[prop] = value;
    if (STYLE_KEYS.includes(prop)) rememberStyle(b);
    changed();
    if (commitNow) commit();
  }

  function setAnswerProp(prop, value, commitNow) {
    state.answer[prop] = value;
    changed();
    if (commitNow) commit();
  }

  function select(id) {
    if (state.sel === id) return;
    flushCommit();
    state.sel = id;
    syncAll();
  }

  function moveBox(b, o, dx, dy) {
    const W = state.imgW, H = state.imgH;
    let cx = o.x + o.w / 2 + dx, cy = o.y + o.h / 2 + dy;
    const th = 8 / viewScale;
    let gv = false, gh = false;
    if (Math.abs(cx - W / 2) < th) { cx = W / 2; gv = true; }
    if (Math.abs(cy - H / 2) < th) { cy = H / 2; gh = true; }
    setCenter(b, cx, cy);
    showGuides(gv, gh);
  }

  const minBoxSize = () => Math.min(Math.max(8, 16 / viewScale), state.imgW, state.imgH);

  function resizeBox(b, o, mode, dx, dy) {
    if (o.rot) { resizeRotated(b, o, mode, dx, dy); return; }
    const W = state.imgW, H = state.imgH;
    const min = minBoxSize();
    let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
    if (mode.includes('w')) x1 = clamp(o.x + dx, 0, x2 - min);
    if (mode.includes('e')) x2 = clamp(x2 + dx, x1 + min, W);
    if (mode.includes('n')) y1 = clamp(o.y + dy, 0, y2 - min);
    if (mode.includes('s')) y2 = clamp(y2 + dy, y1 + min, H);
    b.x = Math.round(x1);
    b.y = Math.round(y1);
    b.w = Math.round(x2) - b.x;
    b.h = Math.round(y2) - b.y;
  }

  // resize along the box's own (rotated) axes, keeping the opposite side in place
  function resizeRotated(b, o, mode, dx, dy) {
    const W = state.imgW, H = state.imgH;
    const min = minBoxSize();
    const cos = Math.cos(o.rot * DEG), sin = Math.sin(o.rot * DEG);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    let l = -o.w / 2, r = o.w / 2, t = -o.h / 2, btm = o.h / 2;
    if (mode.includes('w')) l = Math.min(l + lx, r - min);
    if (mode.includes('e')) r = Math.max(r + lx, l + min);
    if (mode.includes('n')) t = Math.min(t + ly, btm - min);
    if (mode.includes('s')) btm = Math.max(btm + ly, t + min);
    if (r - l > W) { if (mode.includes('w')) l = r - W; else r = l + W; }
    if (btm - t > H) { if (mode.includes('n')) t = btm - H; else btm = t + H; }
    const mx = (l + r) / 2, my = (t + btm) / 2;
    b.w = Math.round(r - l);
    b.h = Math.round(btm - t);
    setCenter(b, o.x + o.w / 2 + mx * cos - my * sin, o.y + o.h / 2 + mx * sin + my * cos);
  }

  function applyGeom(b, k, v) {
    const W = state.imgW, H = state.imgH;
    if (k === 'x') b.x = v;
    if (k === 'y') b.y = v;
    if (k === 'w') b.w = clamp(v, 1, W);
    if (k === 'h') b.h = clamp(v, 1, H);
    clampBox(b);
  }

  function applyPreset(name) {
    const b = selBox();
    if (!b) return;
    const W = state.imgW, H = state.imgH;
    const m = Math.round(minDim() * 0.04);
    const bandHeight = clamp(Math.round(H * 0.2), 1, Math.max(1, H - m * 2));
    const { cx, cy } = centerOf(b);
    switch (name) {
      case 'center': setCenter(b, W / 2, H / 2); break;
      case 'hcenter': setCenter(b, W / 2, cy); break;
      case 'vcenter': setCenter(b, cx, H / 2); break;
      // bands are horizontal by definition, so they also reset the rotation
      case 'top': b.rot = 0; b.x = m; b.y = m; b.w = Math.max(1, W - m * 2); b.h = bandHeight; clampBox(b); break;
      case 'bottom': b.rot = 0; b.x = m; b.w = Math.max(1, W - m * 2); b.h = bandHeight; b.y = H - bandHeight - m; clampBox(b); break;
      default: return;
    }
    changed();
    syncAll();
    commit();
  }

  function focusAnswer() {
    if (!state.src) return;
    if (!state.answer.enabled) return;
    el.ansText.focus({ preventScroll: true });
    // wait for the panel to re-layout (deselecting a box changes it) before scrolling
    requestAnimationFrame(() => el.ansCard.scrollIntoView({ block: 'start' }));
  }

  // ------------------------------------------------------------------
  // pointer interaction
  // ------------------------------------------------------------------
  let drag = null;
  let suppressClick = false;
  let lastKnobTap = 0;

  el.boxLayer.addEventListener('pointerdown', (e) => {
    if (drag) return; // a second finger is handled below (twist / pinch)
    const node = e.target.closest('.box');
    if (!node) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const id = node.dataset.id;
    const b = state.boxes.find((o) => o.id === id);
    if (!b) return;
    // leave text fields so keyboard shortcuts act on the box (also closes the mobile keyboard)
    const active = document.activeElement;
    if (active && active !== document.body && typeof active.blur === 'function') active.blur();
    select(id);
    const handle = e.target.closest('.h');
    const knob = e.target.closest('.rh');
    drag = {
      id,
      mode: knob ? 'rot' : handle ? handle.dataset.h : 'move',
      sx: e.clientX,
      sy: e.clientY,
      lx: e.clientX, // latest position of this pointer
      ly: e.clientY,
      o: { x: b.x, y: b.y, w: b.w, h: b.h, rot: b.rot || 0 },
      moved: false,
      pid: e.pointerId,
      touch: e.pointerType === 'touch',
    };
    if (knob) {
      const r = el.frame.getBoundingClientRect();
      drag.ccx = r.left + (b.x + b.w / 2) * viewScale;
      drag.ccy = r.top + (b.y + b.h / 2) * viewScale;
      drag.a0 = Math.atan2(e.clientY - drag.ccy, e.clientX - drag.ccx);
      document.body.classList.add('rotating');
    }
  });

  // a second finger while the first one holds a box: twist to rotate, pinch to resize
  window.addEventListener('pointerdown', (e) => {
    if (!drag || !drag.touch || drag.mode === 'gesture') return;
    if (e.pointerType !== 'touch' || e.pointerId === drag.pid) return;
    const b = state.boxes.find((o) => o.id === drag.id);
    if (!b) return;
    e.preventDefault();
    const p1 = { x: drag.lx, y: drag.ly };
    const p2 = { x: e.clientX, y: e.clientY };
    const { cx, cy } = centerOf(b);
    drag.mode = 'gesture';
    drag.moved = true;
    drag.pts = new Map([[drag.pid, p1], [e.pointerId, p2]]);
    drag.g = {
      ang: Math.atan2(p2.y - p1.y, p2.x - p1.x),
      dist: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
      mx: (p1.x + p2.x) / 2,
      my: (p1.y + p2.y) / 2,
      rot: b.rot || 0, w: b.w, h: b.h, cx, cy,
    };
    document.body.classList.remove('rotating');
    showGuides(false, false);
  }, { passive: false });

  function rotateByKnob(b, e) {
    const a = Math.atan2(e.clientY - drag.ccy, e.clientX - drag.ccx);
    b.rot = snapAngle(normAngle(drag.o.rot + (a - drag.a0) / DEG), e.shiftKey);
    setCenter(b, drag.o.x + drag.o.w / 2, drag.o.y + drag.o.h / 2);
    showRotLabel(b.rot, e.clientX, e.clientY);
  }

  function applyGesture(b) {
    const [p1, p2] = [...drag.pts.values()];
    const g = drag.g;
    const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const dist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    const min = minBoxSize();
    const s = clamp(dist / g.dist, Math.max(min / g.w, min / g.h), Math.min(state.imgW / g.w, state.imgH / g.h));
    b.w = Math.round(g.w * s);
    b.h = Math.round(g.h * s);
    b.rot = snapAngle(normAngle(g.rot + (ang - g.ang) / DEG), false);
    setCenter(b, g.cx + (mx - g.mx) / viewScale, g.cy + (my - g.my) / viewScale);
    showRotLabel(b.rot, mx, my);
  }

  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const b = state.boxes.find((o) => o.id === drag.id);
    if (drag.mode === 'gesture') {
      if (!b || !drag.pts.has(e.pointerId)) return;
      e.preventDefault();
      drag.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      applyGesture(b);
    } else {
      if (e.pointerId !== drag.pid) return;
      drag.lx = e.clientX;
      drag.ly = e.clientY;
      const ddx = e.clientX - drag.sx, ddy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(ddx, ddy) < 4) return;
      drag.moved = true;
      e.preventDefault();
      if (!b) return;
      if (drag.mode === 'move') moveBox(b, drag.o, ddx / viewScale, ddy / viewScale);
      else if (drag.mode === 'rot') rotateByKnob(b, e);
      else resizeBox(b, drag.o, drag.mode, ddx / viewScale, ddy / viewScale);
    }
    changed();
    syncGeometryInputs();
    syncRotInputs();
  }, { passive: false });

  function endDrag(e) {
    if (!drag) return;
    if (drag.mode === 'gesture' ? !drag.pts.has(e.pointerId) : e.pointerId !== drag.pid) return;
    const d = drag;
    drag = null; // when one finger of a twist lifts, the other one stops too
    showGuides(false, false);
    hideRotLabel();
    document.body.classList.remove('rotating');
    if (d.moved) {
      commit();
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    } else if (d.mode === 'rot' && e.type === 'pointerup') {
      // double-click / double-tap on the knob resets the angle
      const now = performance.now();
      if (now - lastKnobTap < 400) {
        lastKnobTap = 0;
        const b = state.boxes.find((o) => o.id === d.id);
        if (b && b.rot) {
          setRot(b, 0);
          changed();
          syncAll();
          commit();
        }
      } else {
        lastKnobTap = now;
      }
    }
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  // while a box is held, a second finger elsewhere on the stage must not pinch-zoom or scroll the page
  el.stage.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });

  el.stage.addEventListener('click', (e) => {
    if (suppressClick || !state.src) return;
    if (e.target.closest('.box') || e.target.closest('.empty')) return;
    select(null);
    if (e.target === el.bandHit) focusAnswer();
  });

  // ------------------------------------------------------------------
  // panel
  // ------------------------------------------------------------------
  function buildFontChips(container, onPick) {
    for (const [key, f] of Object.entries(FONTS)) {
      const bt = document.createElement('button');
      bt.type = 'button';
      bt.className = 'chip';
      bt.dataset.v = key;
      const sample = document.createElement('b');
      sample.textContent = 'あア亜';
      sample.style.fontFamily = f.css;
      sample.style.fontWeight = String(f.weight);
      const label = document.createElement('small');
      label.textContent = f.label;
      bt.append(sample, label);
      container.appendChild(bt);
    }
    container.addEventListener('click', (e) => {
      const bt = e.target.closest('.chip');
      if (bt) onPick(bt.dataset.v);
    });
  }

  function buildSwatches(container, colors, onPick) {
    for (const c of colors) {
      const bt = document.createElement('button');
      bt.type = 'button';
      bt.className = 'sw' + (c === 'transparent' ? ' none' : '');
      bt.dataset.v = c;
      if (c !== 'transparent') bt.style.setProperty('--c', c);
      bt.setAttribute('aria-label', COLOR_NAMES[c] || c);
      bt.title = COLOR_NAMES[c] || c;
      container.appendChild(bt);
    }
    const lab = document.createElement('label');
    lab.className = 'sw-custom';
    lab.title = 'ほかの色';
    const inp = document.createElement('input');
    inp.type = 'color';
    inp.setAttribute('aria-label', 'ほかの色を選ぶ');
    lab.appendChild(inp);
    container.appendChild(lab);

    container.addEventListener('click', (e) => {
      const bt = e.target.closest('.sw');
      if (!bt) return;
      onPick(bt.dataset.v, true);
      syncPanel();
    });
    inp.addEventListener('input', () => {
      onPick(inp.value, false);
      syncSwatches(container, inp.value);
    });
    inp.addEventListener('change', () => { commit(); syncPanel(); });
  }

  function syncSwatches(container, value) {
    const v = String(value).toLowerCase();
    let matched = false;
    container.querySelectorAll('.sw').forEach((bt) => {
      const on = bt.dataset.v.toLowerCase() === v;
      bt.setAttribute('aria-pressed', String(on));
      if (on) matched = true;
    });
    const lab = container.querySelector('.sw-custom');
    const inp = lab.querySelector('input');
    lab.setAttribute('aria-pressed', String(!matched));
    if (isHex(value)) {
      lab.style.setProperty('--c', value);
      if (document.activeElement !== inp) inp.value = value;
    }
  }

  function setPressed(container, value) {
    container.querySelectorAll('button[data-v]').forEach((bt) => {
      bt.setAttribute('aria-pressed', String(bt.dataset.v === value));
    });
  }

  function syncToolbar() {
    const has = !!state.src;
    const b = selBox();
    const i = b ? state.boxes.indexOf(b) : -1;
    el.addBox.disabled = !has;
    el.dupBox.disabled = !b;
    el.delBox.disabled = !b;
    el.frontBox.disabled = !b || i === state.boxes.length - 1;
    el.backBox.disabled = !b || i === 0;
    el.undo.disabled = hist.i <= 0;
    el.redo.disabled = hist.i >= hist.stack.length - 1;
    el.download.disabled = !has;
    el.share.disabled = !has;
  }

  function syncGeometryInputs(force) {
    const b = selBox();
    if (!b) return;
    // X/Y are the top-left of the box before rotation, so they have no fixed range
    const pairs = [[el.gx, b.x, null], [el.gy, b.y, null], [el.gw, b.w, state.imgW], [el.gh, b.h, state.imgH]];
    for (const [inp, v, max] of pairs) {
      if (max == null) inp.removeAttribute('max'); else inp.max = String(max);
      if (force || document.activeElement !== inp) inp.value = String(v);
    }
  }

  function syncRotInputs() {
    const b = selBox();
    if (!b) return;
    const deg = Math.round(b.rot || 0);
    if (document.activeElement !== el.rot) el.rot.value = String(deg);
    el.rotOut.textContent = `${deg}°`;
  }

  function syncAnswerSizeOut() {
    const a = state.answer;
    if (!a.enabled || !a.autoSize) return;
    if (answerLayoutCache && a.text.trim()) {
      const size = Math.round(answerLayoutCache.lay.size);
      el.ansSizeOut.textContent = `自動 ${size}px`;
      if (Number(el.ansSize.max) < size) el.ansSize.max = String(size);
      el.ansSize.value = String(size);
    } else {
      el.ansSizeOut.textContent = '自動';
    }
  }

  function syncPanel() {
    const b = selBox();
    el.boxFields.disabled = !b;
    el.noSel.hidden = !!b;
    el.noSel.textContent = state.src ? '枠をタップすると位置やデザインを変えられます' : 'まずは画像を選んでください';
    if (b) {
      syncSwatches(el.strokeSw, b.stroke);
      syncSwatches(el.fillSw, b.fill);
      const bwMax = Math.max(20, Math.round(minDim() * 0.08), b.borderW);
      el.borderW.max = String(bwMax);
      el.borderW.value = String(b.borderW);
      el.borderWOut.textContent = `${b.borderW}px`;
      el.radius.value = String(b.radius);
      el.radiusOut.textContent = `${b.radius}%`;
      el.shadow.checked = b.shadow;
      syncGeometryInputs();
      syncRotInputs();
    }

    const a = state.answer;
    el.ansFields.disabled = !state.src;
    el.ansOn.checked = a.enabled;
    el.ansBody.hidden = !a.enabled;
    if (document.activeElement !== el.ansText) el.ansText.value = a.text;
    el.ansHeight.value = String(a.height);
    el.ansHeightOut.textContent = state.src ? `${bandH() || Math.round(state.imgW * a.height / 100)}px` : `${a.height}%`;
    setPressed(el.ansFontChips, a.font);
    syncSwatches(el.ansColorSw, a.color);
    syncSwatches(el.ansBgSw, a.bg);
    setPressed(el.ansAlignSeg, a.align);
    el.ansAuto.checked = a.autoSize;
    el.ansSize.disabled = a.autoSize;
    el.ansSize.max = String(Math.max(40, bandH(), Math.round(a.fontSize)));
    if (a.autoSize) {
      syncAnswerSizeOut();
    } else {
      el.ansSize.value = String(Math.round(a.fontSize));
      el.ansSizeOut.textContent = `${Math.round(a.fontSize)}px`;
    }
  }

  function syncAll() {
    syncOverlay();
    syncPanel();
    syncToolbar();
  }

  // ------------------------------------------------------------------
  // export
  // ------------------------------------------------------------------
  let exportCache = null;

  async function getExportBlob(type) {
    if (exportCache && exportCache.version === version && exportCache.type === type) return exportCache.blob;
    if (state.answer.enabled) await ensureFont(state.answer.font, state.answer.text);
    const v = version;
    const W = outW(), H = outH();
    // keep within the iOS canvas limit when the answer space makes the output larger
    const s = Math.min(1, Math.sqrt(MAX_AREA / (W * H)));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * s));
    c.height = Math.max(1, Math.round(H * s));
    const ctx = c.getContext('2d');
    if (type === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    const sx = c.width / W, sy = c.height / H;
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.src, 0, 0, state.imgW, state.imgH);
    drawBoxes(ctx, sx);
    drawAnswer(ctx, false);
    const blob = await new Promise((resolve, reject) => {
      c.toBlob((bl) => (bl ? resolve(bl) : reject(new Error('toBlob failed'))), type, 0.92);
    });
    c.width = 0;
    c.height = 0;
    exportCache = { version: v, type, blob };
    return blob;
  }

  function fileName(type) {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    return `oogiri_${stamp}.${type === 'image/jpeg' ? 'jpg' : 'png'}`;
  }

  function setBusy(btn, isBusy, label) {
    const span = btn.querySelector('span');
    if (isBusy) {
      btn.dataset.label = span.textContent;
      span.textContent = label;
      btn.disabled = true;
    } else {
      span.textContent = btn.dataset.label || span.textContent;
      btn.disabled = !state.src;
    }
  }

  let busy = false;
  async function download() {
    if (!state.src || busy) return;
    busy = true;
    flushCommit();
    setBusy(el.download, true, '書き出し中…');
    try {
      const type = el.format.value;
      const blob = await getExportBlob(type);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(type);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      toast('画像を書き出しました');
    } catch (err) {
      console.error(err);
      toast('画像の書き出しに失敗しました');
    } finally {
      setBusy(el.download, false);
      busy = false;
    }
  }

  async function share() {
    if (!state.src || busy) return;
    busy = true;
    flushCommit();
    const type = el.format.value;
    const ready = !!(exportCache && exportCache.version === version && exportCache.type === type);
    if (!ready) setBusy(el.share, true, '準備中…');
    try {
      const blob = await getExportBlob(type);
      const file = new File([blob], fileName(type), { type });
      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        toast('この端末は画像の共有に対応していません。ダウンロードをお使いください');
        return;
      }
      await navigator.share({ files: [file] });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (err && err.name === 'NotAllowedError') {
        // Safari drops the user gesture if preparing the image took too long
        toast('準備できました。もう一度「共有・保存」を押してください');
        return;
      }
      console.error(err);
      toast('共有できませんでした');
    } finally {
      if (!ready) setBusy(el.share, false);
      busy = false;
    }
  }

  function canShareFiles() {
    try {
      if (!navigator.share || !navigator.canShare) return false;
      return navigator.canShare({ files: [new File([new Blob(['x'], { type: 'image/png' })], 'x.png', { type: 'image/png' })] });
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------------
  // toast
  // ------------------------------------------------------------------
  let toastTimer = 0;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2600);
  }

  // ------------------------------------------------------------------
  // wiring
  // ------------------------------------------------------------------
  function init() {
    buildSwatches(el.strokeSw, STROKE_COLORS, (v, now) => setBoxProp('stroke', v, now));
    buildSwatches(el.fillSw, FILL_COLORS, (v, now) => setBoxProp('fill', v, now));
    buildSwatches(el.ansColorSw, TEXT_COLORS, (v, now) => setAnswerProp('color', v, now));
    buildSwatches(el.ansBgSw, BG_COLORS, (v, now) => setAnswerProp('bg', v, now));
    buildFontChips(el.ansFontChips, (key) => {
      setAnswerProp('font', key, true);
      ensureFont(key, state.answer.text);
      syncPanel();
    });

    el.file.addEventListener('change', () => {
      openFile(el.file.files && el.file.files[0]);
      el.file.value = '';
    });

    // toolbar
    el.addBox.addEventListener('click', () => addBox(null));
    el.dupBox.addEventListener('click', duplicateSel);
    el.delBox.addEventListener('click', deleteSel);
    el.frontBox.addEventListener('click', () => moveOrder(1));
    el.backBox.addEventListener('click', () => moveOrder(-1));
    el.undo.addEventListener('click', undo);
    el.redo.addEventListener('click', redo);

    // box design
    el.borderW.addEventListener('input', () => {
      const v = Number(el.borderW.value);
      setBoxProp('borderW', v);
      el.borderWOut.textContent = `${v}px`;
    });
    el.borderW.addEventListener('change', () => commit());
    el.radius.addEventListener('input', () => {
      const v = Number(el.radius.value);
      setBoxProp('radius', v);
      el.radiusOut.textContent = `${v}%`;
    });
    el.radius.addEventListener('change', () => commit());
    el.shadow.addEventListener('change', () => setBoxProp('shadow', el.shadow.checked, true));

    // box geometry
    for (const [k, inp] of [['x', el.gx], ['y', el.gy], ['w', el.gw], ['h', el.gh]]) {
      inp.addEventListener('input', () => {
        const b = selBox();
        if (!b || inp.value === '') return;
        const v = Math.round(Number(inp.value));
        if (!Number.isFinite(v)) return;
        applyGeom(b, k, v);
        changed();
        syncGeometryInputs();
      });
      inp.addEventListener('change', () => { syncGeometryInputs(true); commit(); });
      inp.addEventListener('blur', () => syncGeometryInputs(true));
    }
    el.presets.addEventListener('click', (e) => {
      const bt = e.target.closest('button[data-preset]');
      if (bt) applyPreset(bt.dataset.preset);
    });

    // rotation
    el.rot.addEventListener('input', () => {
      const b = selBox();
      if (!b) return;
      setRot(b, Number(el.rot.value));
      changed();
      syncGeometryInputs();
      el.rotOut.textContent = `${Math.round(b.rot)}°`;
    });
    el.rot.addEventListener('change', () => commit());
    el.rotSteps.addEventListener('click', (e) => {
      const bt = e.target.closest('button[data-rot]');
      const b = selBox();
      if (!bt || !b) return;
      const v = bt.dataset.rot;
      setRot(b, v === 'reset' ? 0 : (b.rot || 0) + Number(v));
      changed();
      syncAll();
      commit();
    });

    // answer space
    el.ansOn.addEventListener('change', () => {
      flushCommit();
      setAnswerProp('enabled', el.ansOn.checked);
      layoutStage();
      commit();
      syncPanel();
    });
    el.ansText.addEventListener('input', () => {
      state.answer.text = el.ansText.value;
      ensureFont(state.answer.font, state.answer.text);
      changed();
      commitSoon();
    });
    el.ansText.addEventListener('blur', flushCommit);
    el.ansHeight.addEventListener('input', () => {
      setAnswerProp('height', Number(el.ansHeight.value));
      layoutStage();
      el.ansHeightOut.textContent = `${bandH()}px`;
    });
    el.ansHeight.addEventListener('change', () => { commit(); syncPanel(); });
    el.ansAlignSeg.addEventListener('click', (e) => {
      const bt = e.target.closest('button[data-v]');
      if (!bt) return;
      setAnswerProp('align', bt.dataset.v, true);
      syncPanel();
    });
    el.ansAuto.addEventListener('change', () => {
      const a = state.answer;
      if (!el.ansAuto.checked && answerLayoutCache && a.text.trim()) {
        a.fontSize = Math.max(4, Math.round(answerLayoutCache.lay.size));
      }
      setAnswerProp('autoSize', el.ansAuto.checked, true);
      syncPanel();
    });
    el.ansSize.addEventListener('input', () => {
      const v = Number(el.ansSize.value);
      setAnswerProp('fontSize', v);
      el.ansSizeOut.textContent = `${v}px`;
    });
    el.ansSize.addEventListener('change', () => commit());

    // export
    const fmt = lsGet('oogiri.format');
    if (fmt === 'image/png' || fmt === 'image/jpeg') el.format.value = fmt;
    el.format.addEventListener('change', () => lsSet('oogiri.format', el.format.value));
    el.download.addEventListener('click', download);
    if (canShareFiles()) {
      el.share.hidden = false;
      el.share.addEventListener('click', share);
    }

    // drag & drop
    let depth = 0;
    const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      el.stage.classList.add('dragover');
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) el.stage.classList.remove('dragover');
    });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      el.stage.classList.remove('dragover');
      const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/')) || e.dataTransfer.files[0];
      openFile(f);
    });

    // paste
    window.addEventListener('paste', (e) => {
      const files = e.clipboardData ? [...e.clipboardData.files] : [];
      const f = files.find((x) => x.type.startsWith('image/'));
      if (!f) return;
      e.preventDefault();
      openFile(f);
    });

    // keyboard
    window.addEventListener('keydown', (e) => {
      const t = e.target;
      const typing = t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 's') { e.preventDefault(); download(); return; }
      if (typing) return;
      if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && key === 'y') { e.preventDefault(); redo(); return; }
      const b = selBox();
      if (!b) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); return; }
      if (mod && key === 'd') { e.preventDefault(); duplicateSel(); return; }
      if (e.key === 'Escape') { select(null); return; }
      // [ and ] rotate by 15° (Shift: 1°)
      // (match the character, not the key position: JIS and US keyboards differ)
      const rotDir = { '[': -1, '{': -1, ']': 1, '}': 1 }[e.key];
      if (rotDir && !mod) {
        e.preventDefault();
        const step = (e.shiftKey ? 1 : 15) * rotDir;
        setRot(b, (b.rot || 0) + step);
        changed();
        syncGeometryInputs();
        syncRotInputs();
        commitSoon();
        return;
      }
      const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (arrows[e.key]) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const { cx, cy } = centerOf(b);
        setCenter(b, cx + arrows[e.key][0] * step, cy + arrows[e.key][1] * step);
        changed();
        syncGeometryInputs();
        commitSoon();
      }
    });

    if (window.ResizeObserver) new ResizeObserver(() => layoutStage()).observe(el.stage);
    else window.addEventListener('resize', layoutStage);

    resetHistory();
    syncAll();
    restore();

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {});
      });
    }
  }

  init();
})();
