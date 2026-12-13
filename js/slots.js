/* Места на ёлке.
   Координаты хранятся в долях от размера картинки ёлки (0..1),
   поэтому работают при любом разрешении доски.

   Откуда берутся места (по убыванию приоритета):
     1) расставленные учителем в редакторе (на время урока);
     2) файл slots.json рядом с index.html;
     3) автоматический анализ картинки ёлки;
     4) готовые места для стандартной ёлки (если браузер не дал
        проанализировать картинку, например при открытии с диска);
     5) простая треугольная раскладка. */
(function () {
  "use strict";

  // ── Параметры автоматической раскладки ──────────────────────────
  const ANALYSIS_WIDTH = 360;   // ширина уменьшенной копии для анализа
  const GAP_BRIDGE = 6;         // через сколько «не зелёных» пикселей перешагивать (снег на ветках)
  const TOP_SKIP = 0.10;        // макушку (доля высоты ёлки) не занимаем
  const EDGE_PUSH = 1.08;       // насколько сдвигать точки к краям веток
  const SEED = 20261225;        // одинаковая раскладка при каждом запуске

  // Готовые места для assets/tree-plain.jpg (посчитаны этим же алгоритмом).
  const BUILTIN = {
    "assets/tree-plain.jpg": {
      tree: {axis: 0.5, top: 0.1133, bottom: 0.9064, left: 0.3278, right: 0.6639},
      points: [
      {x:0.501,y:0.5526},
      {x:0.4796,y:0.1926},
      {x:0.3522,y:0.8001},
      {x:0.6251,y:0.8426},
      {x:0.5714,y:0.3727},
      {x:0.4259,y:0.3774},
      {x:0.485,y:0.8011},
      {x:0.3835,y:0.5854},
      {x:0.6026,y:0.6468},
      {x:0.4995,y:0.3226},
      {x:0.5874,y:0.5073},
      {x:0.449,y:0.6613},
      {x:0.4325,y:0.5},
      {x:0.5167,y:0.4368},
      {x:0.5618,y:0.7607},
      {x:0.5335,y:0.2334},
      {x:0.4134,y:0.8522},
      {x:0.5294,y:0.6557},
      {x:0.3897,y:0.719},
      {x:0.6261,y:0.7411},
      {x:0.5369,y:0.8543},
      {x:0.5569,y:0.2997},
      {x:0.4638,y:0.2757},
      {x:0.4732,y:0.3918},
      {x:0.5515,y:0.573},
      {x:0.4341,y:0.7695},
      {x:0.4461,y:0.5794},
      {x:0.4904,y:0.7081},
      {x:0.4732,y:0.4675},
      {x:0.5361,y:0.5023},
      {x:0.5298,y:0.3695},
      {x:0.6055,y:0.5721},
      {x:0.5638,y:0.4491},
      {x:0.4972,y:0.2513},
      {x:0.488,y:0.6221}
      ],
    },
  };

  const Slots = {
    points: [],           // [{x, y}] в долях
    tree: null,           // {axis, top, bottom, left, right} в долях
    source: "",
    sizePercent: 8,
  };

  function rng(seed) {                      // mulberry32
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Относительный масштаб шарика: выше на ёлке — меньше. */
  Slots.scaleAt = function (yFrac) {
    const t = Slots.tree;
    const k = t ? (yFrac - t.top) / Math.max(0.01, t.bottom - t.top) : 0.5;
    return 0.8 + 0.35 * Math.max(0, Math.min(1, k));
  };

  /* Диаметр шарика в пикселях картинки ёлки. */
  Slots.diameterAt = function (yFrac, imgH) {
    const t = Slots.tree;
    const treeH = (t ? t.bottom - t.top : 0.8) * imgH;
    return treeH * (Slots.sizePercent / 100) * Slots.scaleAt(yFrac);
  };

  /* Анализ формы ёлки по зелёным пикселям. Возвращает null,
     если картинку нельзя прочитать (защита браузера при file://). */
  Slots.analyze = function (img, count) {
    const W = ANALYSIS_WIDTH;
    const H = Math.round(img.naturalHeight * W / img.naturalWidth);
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, W, H);
    let data;
    try { data = g.getImageData(0, 0, W, H).data; }
    catch (e) { return null; }

    // 1. Маска хвои
    const x0 = Math.floor(W * 0.22), x1 = Math.ceil(W * 0.78);
    const mask = new Uint8Array(W * H);
    let sumX = 0, n = 0;
    for (let y = 0; y < H; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 4;
        const r = data[i], gg = data[i + 1], b = data[i + 2];
        if (gg - r >= 6 && gg - b >= -12 && (r + gg + b) / 3 < 150) {
          mask[y * W + x] = 1; sumX += x; n++;
        }
      }
    }
    if (n < 200) return null;
    const axis = Math.round(sumX / n);

    // 2. Для каждой строки — ширина ёлки от оси наружу (перешагивая снег)
    const L = new Float32Array(H).fill(-1), R = new Float32Array(H).fill(-1);
    for (let y = 0; y < H; y++) {
      let found = false;
      for (let dx = -GAP_BRIDGE; dx <= GAP_BRIDGE; dx++) if (mask[y * W + axis + dx]) found = true;
      if (!found) continue;
      let x = axis, gap = 0;
      while (x > x0 && gap <= GAP_BRIDGE) { x--; gap = mask[y * W + x] ? 0 : gap + 1; }
      L[y] = x + gap;
      x = axis; gap = 0;
      while (x < x1 - 1 && gap <= GAP_BRIDGE) { x++; gap = mask[y * W + x] ? 0 : gap + 1; }
      R[y] = x - gap;
    }
    // сглаживание по соседним строкам
    const sm = (A) => {
      const out = new Float32Array(H).fill(-1);
      for (let y = 0; y < H; y++) {
        if (A[y] < 0) continue;
        const v = [];
        for (let k = -3; k <= 3; k++) if (A[y + k] >= 0) v.push(A[y + k]);
        v.sort((a, b) => a - b);
        out[y] = v[v.length >> 1];
      }
      return out;
    };
    const Ls = sm(L), Rs = sm(R);
    let top = -1, bottom = -1;
    for (let y = 0; y < H; y++) if (Ls[y] >= 0 && Rs[y] - Ls[y] >= 2) { if (top < 0) top = y; bottom = y; }
    if (top < 0 || bottom - top < H * 0.3) return null;
    // самые широкие места — края ёлки
    let left = W, right = 0;
    for (let y = top; y <= bottom; y++) if (Ls[y] >= 0) { left = Math.min(left, Ls[y]); right = Math.max(right, Rs[y]); }

    const tree = { axis: axis / W, top: top / H, bottom: bottom / H, left: left / W, right: right / W };
    Slots.tree = tree;
    const pts = spread(count, H, (yPx) => {
      const y = Math.round(yPx);
      return Ls[y] >= 0 ? [Ls[y], Rs[y]] : null;
    }, W, H, top, bottom, axis);
    return { tree, points: pts.map((p) => ({ x: p.x / W, y: p.y / H })) };
  };

  /* Равномерная раскладка count точек внутри силуэта.
     span(y) возвращает [левый, правый] край хвои на строке y. */
  function spread(count, imgH, span, W, H, top, bottom, axis) {
    const rand = rng(SEED);
    const diam = (y) => Slots.diameterAt(y / H, H) * (H / imgH);
    const cands = [];
    const yMin = top + (bottom - top) * TOP_SKIP;
    for (let k = 0; k < 6000 && cands.length < 3000; k++) {
      const y = yMin + rand() * (bottom - yMin);
      const s = span(y);
      if (!s) continue;
      const d = diam(y);
      if (y > bottom - d * 0.6) continue;
      const lo = s[0] + d * 0.62, hi = s[1] - d * 0.62;
      if (hi <= lo) continue;
      const x = lo + rand() * (hi - lo);
      cands.push({ x, y, d, lo, hi });
    }
    if (!cands.length) return [];
    // самый «средний» кандидат — первая точка
    const mid = { x: axis, y: (yMin + bottom) / 2 };
    let first = 0, best = Infinity;
    cands.forEach((c, i) => { const q = Math.hypot(c.x - mid.x, c.y - mid.y); if (q < best) { best = q; first = i; } });
    const chosen = [cands[first]];
    const minD = cands.map((c) => Math.hypot(c.x - cands[first].x, c.y - cands[first].y) / ((c.d + cands[first].d) / 2));
    // жадно добавляем самую далёкую от уже выбранных точку
    while (chosen.length < count) {
      let bi = -1, bv = -1;
      for (let i = 0; i < cands.length; i++) if (minD[i] > bv) { bv = minD[i]; bi = i; }
      if (bi < 0 || bv <= 0) break;
      const p = cands[bi];
      chosen.push(p);
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        const q = Math.hypot(c.x - p.x, c.y - p.y) / ((c.d + p.d) / 2);
        if (q < minD[i]) minD[i] = q;
      }
    }
    // лёгкий сдвиг к краям веток, как на настоящей ёлке
    return chosen.map((p) => {
      const x = Math.max(p.lo, Math.min(p.hi, axis + (p.x - axis) * EDGE_PUSH));
      return { x, y: p.y };
    });
  }

  /* Запасная раскладка: равнобедренный треугольник по центру. */
  function triangleLayout(count) {
    const tree = { axis: 0.5, top: 0.08, bottom: 0.84, left: 0.33, right: 0.67 };
    Slots.tree = tree;
    const W = 1000, H = 1000 * 9 / 16;
    const span = (y) => {
      const k = (y / H - tree.top) / (tree.bottom - tree.top);
      const hw = k * (tree.right - tree.left) / 2 * W;
      return [tree.axis * W - hw, tree.axis * W + hw];
    };
    const pts = spread(count, H, span, W, H, tree.top * H, tree.bottom * H, tree.axis * W);
    return pts.map((p) => ({ x: p.x / W, y: p.y / H }));
  }

  async function loadSlotsFile() {
    if (location.protocol === "file:") return null;
    try {
      const r = await fetch("slots.json", { cache: "no-store" });
      if (!r.ok) return null;
      const j = await r.json();
      if (Array.isArray(j.points) && j.points.length) return j;
    } catch (e) { /* нет файла — не страшно */ }
    return null;
  }

  /* Главная функция: решает, откуда взять места. */
  Slots.init = async function (img, cfg) {
    Slots.sizePercent = cfg.ornamentSizePercent || 8;
    const count = cfg.slotsCount || 35;
    const auto = Slots.analyze(img, count);        // заодно находит форму ёлки
    const builtin = BUILTIN[cfg.treeImage];
    if (!auto && builtin) Slots.tree = builtin.tree;

    if (Slots.editorPoints && Slots.editorPoints.length) {
      Slots.points = Slots.editorPoints; Slots.source = "editor";
    } else {
      const file = await loadSlotsFile();
      if (file) {
        Slots.points = file.points; Slots.source = "slots.json";
        if (file.tree) Slots.tree = file.tree;
      } else if (auto && auto.points.length >= count) {
        Slots.points = auto.points; Slots.source = "auto";
      } else if (builtin) {
        Slots.points = builtin.points.slice(0, count); Slots.source = "builtin";
      } else {
        Slots.points = triangleLayout(count); Slots.source = "triangle";
      }
    }
    if (!Slots.tree) Slots.tree = { axis: 0.5, top: 0.08, bottom: 0.84, left: 0.33, right: 0.67 };
    return Slots.points;
  };

  Slots.BUILTIN = BUILTIN;
  window.Slots = Slots;
})();
