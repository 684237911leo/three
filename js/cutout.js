/* Обработка фото листа: поиск листа по 4 чёрным квадратам, выпрямление
   перспективы, вырезание круга, удаление бумаги.

   Порядок поиска:
     1) 4 квадрата по углам листа (самый надёжный способ);
     2) если квадратов не видно — ищем сам напечатанный круг;
     3) если и круга нет — вырезаем круг из центра фото.

   Вся тяжёлая работа — в функции CUTOUT_CORE: она не трогает страницу
   и запускается в Web Worker, чтобы доска не зависала. Если Worker
   недоступен, та же функция выполняется на странице. */
(function () {
  "use strict";

  // ── Параметры ───────────────────────────────────────────────────
  const SOURCE_MAX = 2000;   // фото уменьшаем до этой длинной стороны (хватает для качества)
  const OUT = 512;           // размер готового рисунка (квадрат, круг по центру)

  /* Ядро обработки. Всё внутри — чистые вычисления над пикселями. */
  function CUTOUT_CORE() {
    const DETECT_MAX = 1000;     // размер копии для поиска квадратов/круга
    const SUPER = 2;             // сглаживание при вырезании (2×2 выборки на пиксель)
    const INNER_MARGIN_MM = 2.5; // отступ внутрь от напечатанной линии круга
    const EMPTY_INK = 0.01;      // меньше 1% «рисунка» — шарик слишком светлый

    // ---------- вспомогательное ----------
    function lumAt(d, i) { return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }

    /* Уменьшенная серая копия. */
    function grayDown(img, max) {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
      const g = new Float32Array(w * h);
      const sx = img.width / w, sy = img.height / h, d = img.data;
      for (let y = 0; y < h; y++) {
        const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
        for (let x = 0; x < w; x++) {
          const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
          let s = 0, n = 0;
          for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) {
            s += lumAt(d, (yy * img.width + xx) * 4); n++;
          }
          g[y * w + x] = s / n;
        }
      }
      return { g, w, h, k: w / img.width };
    }

    /* Тёмные пиксели относительно окрестности (адаптивный порог). */
    function darkMask(G, win, ratio, absMax) {
      const { g, w, h } = G;
      const I = new Float64Array((w + 1) * (h + 1));
      for (let y = 0; y < h; y++) {
        let row = 0;
        for (let x = 0; x < w; x++) {
          row += g[y * w + x];
          I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
        }
      }
      const m = new Uint8Array(w * h), r = win >> 1;
      for (let y = 0; y < h; y++) {
        const ya = Math.max(0, y - r), yb = Math.min(h, y + r + 1);
        for (let x = 0; x < w; x++) {
          const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1);
          const s = I[yb * (w + 1) + xb] - I[ya * (w + 1) + xb] - I[yb * (w + 1) + xa] + I[ya * (w + 1) + xa];
          const mean = s / ((yb - ya) * (xb - xa));
          const v = g[y * w + x];
          m[y * w + x] = v < mean * ratio && v < absMax ? 1 : 0;
        }
      }
      return m;
    }

    /* Связные области маски с основной статистикой. */
    function components(mask, w, h, minArea) {
      const lab = new Int32Array(w * h).fill(-1);
      const out = [], stack = new Int32Array(w * h);
      for (let s = 0; s < w * h; s++) {
        if (!mask[s] || lab[s] >= 0) continue;
        const id = out.length;
        let sp = 0, area = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
        stack[sp++] = s; lab[s] = id;
        while (sp) {
          const p = stack[--sp], x = p % w, y = (p / w) | 0;
          area++; sx += x; sy += y;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          if (x > 0 && mask[p - 1] && lab[p - 1] < 0) { lab[p - 1] = id; stack[sp++] = p - 1; }
          if (x < w - 1 && mask[p + 1] && lab[p + 1] < 0) { lab[p + 1] = id; stack[sp++] = p + 1; }
          if (y > 0 && mask[p - w] && lab[p - w] < 0) { lab[p - w] = id; stack[sp++] = p - w; }
          if (y < h - 1 && mask[p + w] && lab[p + w] < 0) { lab[p + w] = id; stack[sp++] = p + w; }
        }
        out.push({ id, area, cx: sx / area, cy: sy / area, x0, y0, x1, y1 });
      }
      return { comps: out.filter((c) => c.area >= minArea), lab };
    }

    /* Доля «дырки» внутри области (у левого верхнего квадрата — белое окошко). */
    function holeRatio(c, lab, w) {
      const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
      const outside = new Uint8Array(bw * bh), st = [];
      const isMe = (x, y) => lab[(c.y0 + y) * w + c.x0 + x] === c.id;
      for (let x = 0; x < bw; x++) { st.push(x, 0, x, bh - 1); }
      for (let y = 0; y < bh; y++) { st.push(0, y, bw - 1, y); }
      while (st.length) {
        const y = st.pop(), x = st.pop();
        if (x < 0 || y < 0 || x >= bw || y >= bh) continue;
        const i = y * bw + x;
        if (outside[i] || isMe(x, y)) continue;
        outside[i] = 1;
        st.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
      }
      let hole = 0;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (!outside[y * bw + x] && !isMe(x, y)) hole++;
      return hole / c.area;
    }

    function cross(o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); }

    function sortClockwise(pts) {
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      return pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    }

    function quadArea(q) {
      let s = 0;
      for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a.x * b.y - b.x * a.y; }
      return Math.abs(s) / 2;
    }

    /* Поиск 4 квадратов. Возвращает их центры (в пикселях исходника)
       в порядке: левый верхний, правый верхний, правый нижний, левый нижний. */
    function findMarkers(G, sheet) {
      const { w, h } = G, minSide = Math.min(w, h);
      const mask = darkMask(G, Math.max(15, Math.round(minSide / 6)) | 1, 0.6, 130);
      const { comps, lab } = components(mask, w, h, Math.pow(minSide * 0.012, 2));
      const maxArea = Math.pow(minSide * 0.16, 2);
      let cands = comps.filter((c) => {
        const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1, asp = bw / bh;
        return c.area <= maxArea && asp > 0.4 && asp < 2.5 && c.area / (bw * bh) >= 0.45;
      });
      cands.sort((a, b) => b.area - a.area);
      cands = cands.slice(0, 16);
      const target = sheet.markerSpanRatio; // ширина/высота прямоугольника из центров квадратов
      let best = null, bestA = 0;
      const n = cands.length;
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++)
        for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
          const set = [cands[a], cands[b], cands[c], cands[d]];
          const areas = set.map((s) => s.area);
          if (Math.max(...areas) / Math.min(...areas) > 4) continue;
          const q = sortClockwise(set.map((s) => ({ x: s.cx, y: s.cy, c: s })));
          // выпуклость
          let sign = 0, ok = true;
          for (let i = 0; i < 4; i++) {
            const cr = cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
            if (sign === 0) sign = Math.sign(cr); else if (Math.sign(cr) !== sign) { ok = false; break; }
          }
          if (!ok) continue;
          const L = (i) => Math.hypot(q[i].x - q[(i + 1) % 4].x, q[i].y - q[(i + 1) % 4].y);
          const s0 = (L(0) + L(2)) / 2, s1 = (L(1) + L(3)) / 2;
          if (Math.min(L(0), L(2)) / Math.max(L(0), L(2)) < 0.45) continue;
          if (Math.min(L(1), L(3)) / Math.max(L(1), L(3)) < 0.45) continue;
          const asp = Math.min(s0, s1) / Math.max(s0, s1);
          if (asp < target * 0.6 || asp > Math.min(1, target * 1.45)) continue;
          // квадрат должен быть мал по сравнению с листом
          const meanSide = Math.sqrt(areas.reduce((x, y) => x + y, 0) / 4);
          if (meanSide > Math.min(s0, s1) * 0.2) continue;
          const A = quadArea(q);
          if (A > bestA) { bestA = A; best = q; }
        }
      if (!best) return null;

      // какой из углов — левый верхний (с белым окошком)
      const holes = best.map((p) => holeRatio(p.c, lab, w));
      let tl = holes.indexOf(Math.max(...holes));
      let oriented = holes[tl] > 0.06;
      if (!oriented) {
        // окошко не видно — считаем, что лист снят «как есть», вертикально:
        // левый верхний — ближайший к левому верхнему углу кадра на короткой стороне
        const L0 = Math.hypot(best[0].x - best[1].x, best[0].y - best[1].y);
        const L1 = Math.hypot(best[1].x - best[2].x, best[1].y - best[2].y);
        // короткая сторона листа — верх: выбираем начало так, чтобы сторона [i,i+1] была короткой
        const startCands = L0 < L1 ? [0, 2] : [1, 3];
        tl = startCands.reduce((bi, i) => (best[i].x + best[i].y < best[bi].x + best[bi].y ? i : bi), startCands[0]);
      }
      const ordered = [0, 1, 2, 3].map((i) => best[(tl + i) % 4]);
      return { pts: ordered.map((p) => ({ x: p.x / G.k, y: p.y / G.k })), oriented };
    }

    /* Запасной путь: поиск напечатанного круга — большого тонкого кольца. */
    function findCircle(G) {
      const { w, h } = G, minSide = Math.min(w, h);
      const mask = darkMask(G, Math.max(15, Math.round(minSide / 10)) | 1, 0.7, 150);
      const { comps } = components(mask, w, h, minSide * 2);
      let best = null;
      for (const c of comps) {
        const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
        const asp = bw / bh;
        if (Math.min(bw, bh) < minSide * 0.3 || asp < 0.6 || asp > 1.67) continue;
        if (c.area / (bw * bh) > 0.35) continue;                    // кольцо, а не пятно
        const dc = Math.abs((c.x0 + c.x1) / 2 - c.cx) / bw + Math.abs((c.y0 + c.y1) / 2 - c.cy) / bh;
        if (dc > 0.12) continue;                                     // центр масс в центре рамки
        if (!best || bw * bh > (best.x1 - best.x0) * (best.y1 - best.y0)) best = c;
      }
      if (!best) return null;
      return {
        cx: (best.x0 + best.x1) / 2 / G.k, cy: (best.y0 + best.y1) / 2 / G.k,
        rx: (best.x1 - best.x0) / 2 / G.k, ry: (best.y1 - best.y0) / 2 / G.k,
      };
    }

    /* Перспективное преобразование по 4 парам точек (src → dst). */
    function homography(src, dst) {
      const A = [], b = [];
      for (let i = 0; i < 4; i++) {
        const { x, y } = src[i], X = dst[i].x, Y = dst[i].y;
        A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
        A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
      }
      const h = solve(A, b);
      return h ? [...h, 1] : null;
    }

    function solve(A, b) {           // метод Гаусса
      const n = b.length, M = A.map((r, i) => [...r, b[i]]);
      for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
        if (Math.abs(M[p][c]) < 1e-12) return null;
        [M[c], M[p]] = [M[p], M[c]];
        for (let r = 0; r < n; r++) {
          if (r === c) continue;
          const f = M[r][c] / M[c][c];
          for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
        }
      }
      return M.map((r, i) => r[n] / r[i]);
    }

    function applyH(H, x, y) {
      const z = H[6] * x + H[7] * y + H[8];
      return { x: (H[0] * x + H[1] * y + H[2]) / z, y: (H[3] * x + H[4] * y + H[5]) / z };
    }

    /* Цвет исходника в точке (билинейно), 0..255. */
    function sample(img, x, y, out) {
      const w = img.width, h = img.height, d = img.data;
      x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
      const i = (y0 * w + x0) * 4, j = i + w * 4;
      for (let c = 0; c < 3; c++) {
        const a = d[i + c] + (d[i + 4 + c] - d[i + c]) * fx;
        const b = d[j + c] + (d[j + 4 + c] - d[j + c]) * fx;
        out[c] = a + (b - a) * fy;
      }
      return out;
    }

    /* Модель освещённой бумаги: гладкая поверхность (многочлен 2-й степени)
       по образцам чистой бумаги; тёмные образцы (рисунок, тени) отбрасываются. */
    function fitPaper(samples, W, H) {
      const feats = (x, y) => { const u = x / W * 2 - 1, v = y / H * 2 - 1; return [1, u, v, u * u, u * v, v * v]; };
      let use = samples.map(() => true), coef = null;
      for (let iter = 0; iter < 4; iter++) {
        coef = [0, 1, 2].map((ch) => {
          const N = Array.from({ length: 6 }, () => new Array(6).fill(0)), r = new Array(6).fill(0);
          samples.forEach((s, i) => {
            if (!use[i]) return;
            const f = feats(s.x, s.y);
            for (let a = 0; a < 6; a++) { r[a] += f[a] * s.c[ch]; for (let b = 0; b < 6; b++) N[a][b] += f[a] * f[b]; }
          });
          for (let a = 0; a < 6; a++) N[a][a] += 1e-6;
          return solve(N, r) || [255, 0, 0, 0, 0, 0];
        });
        let changed = false;
        samples.forEach((s, i) => {
          const f = feats(s.x, s.y);
          const p = [0, 1, 2].map((ch) => coef[ch].reduce((acc, k, j) => acc + k * f[j], 0));
          const lp = 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
          const ls = 0.299 * s.c[0] + 0.587 * s.c[1] + 0.114 * s.c[2];
          const ok = ls > lp * 0.88;
          if (ok !== use[i]) { use[i] = ok; changed = true; }
        });
        if (!changed) break;
      }
      return (x, y, out) => {
        const f = feats(x, y);
        for (let ch = 0; ch < 3; ch++) {
          const c = coef[ch];
          out[ch] = Math.max(20, c[0] * f[0] + c[1] * f[1] + c[2] * f[2] + c[3] * f[3] + c[4] * f[4] + c[5] * f[5]);
        }
        return out;
      };
    }

    // ---------- часть 1 (тяжёлая): найти лист, вырезать круг ----------
    /* Возвращает nrm — цвет каждой точки круга, делённый на цвет бумаги
       (1 = бумага), и d — насколько точка не похожа на бумагу (0 = бумага). */
    function analyze(img, opts) {
      const sheet = opts.sheet;
      const G = grayDown(img, DETECT_MAX);

      // 1. Откуда брать пиксели: toImg(ux, uy) — точка единичного круга → пиксель фото
      let method = "center", toImg, paperSamples = [];
      const tmp = [0, 0, 0];
      const mk = findMarkers(G, sheet);
      if (mk) {
        const src = sheet.markerCenters, H = homography(src, mk.pts);
        if (H) {
          method = mk.oriented ? "markers" : "markers-noorient";
          const c = sheet.circle, rIn = c.r - c.stroke / 2 - INNER_MARGIN_MM;
          toImg = (ux, uy) => applyH(H, c.cx + ux * rIn, c.cy + uy * rIn);
          // образцы бумаги вокруг круга (кроме квадратов и подписи)
          const m = sheet.marker;
          for (let y = 4; y <= sheet.h - 4; y += 3) for (let x = 4; x <= sheet.w - 4; x += 3) {
            if (Math.hypot(x - c.cx, y - c.cy) < c.r + 4) continue;
            if (sheet.markerCenters.some((p) => Math.abs(x - p.x) < m.size / 2 + 4 && Math.abs(y - p.y) < m.size / 2 + 4)) continue;
            if (Math.abs(y - sheet.caption.y) < 8 && Math.abs(x - sheet.w / 2) < 75) continue;
            const q = applyH(H, x, y);
            paperSamples.push({ x: q.x, y: q.y, c: sample(img, q.x, q.y, [0, 0, 0]) });
          }
        }
      }
      if (!toImg) {
        const ci = findCircle(G);
        let cx, cy, rx, ry, k = 0.93;
        if (ci) { method = "circle"; ({ cx, cy, rx, ry } = ci); }
        else {
          cx = img.width / 2; cy = img.height / 2;
          rx = ry = Math.min(img.width, img.height) * 0.42; k = 1;
        }
        const ax = rx * k, ay = ry * k;
        toImg = (ux, uy) => ({ x: cx + ux * ax, y: cy + uy * ay });
        for (let a = 0; a < 96; a++) for (const s of [1.12, 1.22, 1.32]) {
          const x = cx + Math.cos(a / 96 * Math.PI * 2) * rx * s, y = cy + Math.sin(a / 96 * Math.PI * 2) * ry * s;
          if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
          paperSamples.push({ x, y, c: sample(img, x, y, [0, 0, 0]) });
        }
      }
      // 2. Модель бумаги (освещение и оттенок листа в каждой точке)
      let paper;
      if (paperSamples.length >= 20) paper = fitPaper(paperSamples, img.width, img.height);
      else {
        // совсем без образцов — медиана самых светлых пикселей круга
        const v = [];
        for (let i = 0; i < 400; i++) { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()); const q = toImg(Math.cos(a) * r, Math.sin(a) * r); v.push(sample(img, q.x, q.y, [0, 0, 0])); }
        v.sort((p, q) => (q[0] + q[1] + q[2]) - (p[0] + p[1] + p[2]));
        const top = v.slice(0, 40), med = [0, 1, 2].map((ch) => top.map((t) => t[ch]).sort((a, b) => a - b)[20]);
        paper = (x, y, out) => { out[0] = med[0]; out[1] = med[1]; out[2] = med[2]; return out; };
      }

      // 3. Вырезаем круг с выравниванием освещения (цвет / цвет бумаги)
      const N = OUT_SIZE, R = N / 2;
      const nrm = new Float32Array(N * N * 3);
      const pc = [0, 0, 0];
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        let r = 0, g = 0, b = 0;
        for (let sy = 0; sy < SUPER; sy++) for (let sx = 0; sx < SUPER; sx++) {
          const ux = ((x + (sx + 0.5) / SUPER) - R) / R, uy = ((y + (sy + 0.5) / SUPER) - R) / R;
          const q = toImg(ux, uy);
          sample(img, q.x, q.y, tmp);
          paper(q.x, q.y, pc);
          r += tmp[0] / pc[0]; g += tmp[1] / pc[1]; b += tmp[2] / pc[2];
        }
        const s = SUPER * SUPER, i = (y * N + x) * 3;
        nrm[i] = r / s; nrm[i + 1] = g / s; nrm[i + 2] = b / s;
      }

      // 4. «Непохожесть на бумагу» d: 0 — бумага, больше — рисунок
      const dRaw = new Float32Array(N * N);
      for (let p = 0; p < N * N; p++) {
        const i = p * 3;
        dRaw[p] = Math.max(0, 1 - nrm[i], 1 - nrm[i + 1], 1 - nrm[i + 2]);
      }
      const d = new Float32Array(N * N);              // лёгкое сглаживание от шума бумаги
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
          s += dRaw[yy * N + xx]; n++;
        }
        d[y * N + x] = s / n;
      }
      return { nrm, d, size: N, method };
    }

    /* Расстояние каждой точки квадрата N×N от центра (считается один раз). */
    let radiiCache = null;
    function radii(N) {
      if (radiiCache && radiiCache.N === N) return radiiCache.RR;
      const RR = new Float32Array(N * N), R = N / 2;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) RR[y * N + x] = Math.hypot(x + 0.5 - R, y + 0.5 - R);
      radiiCache = { N, RR };
      return RR;
    }

    /* Размытие «коробкой» радиуса r по строкам и столбцам (на месте). */
    function blur(a, N, r) {
      const tmp = new Float32Array(N), k = 1 / (2 * r + 1);
      for (let y = 0; y < N; y++) {
        const o = y * N; let s = 0;
        for (let x = -r; x <= r; x++) s += a[o + Math.min(N - 1, Math.max(0, x))];
        for (let x = 0; x < N; x++) {
          tmp[x] = s * k;
          s += a[o + Math.min(N - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
        }
        a.set(tmp, o);
      }
      for (let x = 0; x < N; x++) {
        let s = 0;
        for (let y = -r; y <= r; y++) s += a[Math.min(N - 1, Math.max(0, y)) * N + x];
        for (let y = 0; y < N; y++) {
          tmp[y] = s * k;
          s += a[Math.min(N - 1, y + r + 1) * N + x] - a[Math.max(0, y - r) * N + x];
        }
        for (let y = 0; y < N; y++) a[y * N + x] = tmp[y];
      }
    }

    // ---------- яркость рисунка ----------
    /* Усиление g растягивает «непохожесть на бумагу» вокруг уровня шума
       бумаги NOISE: шум бумаги не растёт, а бледные штрихи карандаша
       становятся темнее и насыщеннее. g = 1 — без изменений. */
    const NOISE = 0.05;
    const boost = (e, g) => (g === 1 ? e : Math.min(1, Math.max(0, NOISE + g * (e - NOISE))));

    /* Автоусиление: если самые сильные штрихи бледные (карандаш), поднимаем
       их до уверенного цвета. Яркие рисунки (фломастер, гуашь) не трогаем. */
    function autoGain(an, opts) {
      const N = an.size, R = N / 2, d = an.d, vals = [];
      let area = 0;
      for (let y = 0; y < N; y += 2) for (let x = 0; x < N; x += 2) {
        if (Math.hypot(x + 0.5 - R, y + 0.5 - R) > R - 8) continue;
        area++;
        const v = d[y * N + x];
        if (v > NOISE + 0.035) vals.push(v);
      }
      if (vals.length < area * 0.004) return 1;          // почти пусто — нечего усиливать
      vals.sort((a, b) => a - b);
      const p90 = vals[Math.floor(vals.length * 0.9)];
      return Math.round(Math.min(AUTO_MAX, Math.max(1, (AUTO_TARGET - NOISE) / (p90 - NOISE))) * 100) / 100;
    }
    const AUTO_TARGET = 0.5, AUTO_MAX = 3.5;
    const COLOR_EXTRA = 2, DARKEN = 1.8, SAT_PER_GAIN = 0.8, CHROMA_R = 2;
    const THICK_PER_GAIN = 3, THICK_MAX = 10, THICK_DENSITY = 3;  // утолщение линий (px из 512) и плотность

    // ---------- часть 2 (быстрая): убрать бумагу ----------
    function finish(an, opts) {
      const N = an.size, R = N / 2, nrm0 = an.nrm, d0 = an.d;
      const sens = opts.sensitivity == null ? 0.5 : opts.sensitivity;
      const g = Math.max(1, Math.min(6, +opts.gain || 1));
      const d = g === 1 ? d0 : new Float32Array(N * N);
      const RR = radii(N);                             // расстояние каждой точки от центра
      // у самого края круга (тень от напечатанной линии) яркость не усиливаем
      const rimR = R - 3;
      if (g !== 1) for (let p = 0; p < N * N; p++) d[p] = RR[p] > rimR ? d0[p] : boost(d0[p], g);
      const gc = 1 + (g - 1) * COLOR_EXTRA;           // темноту линии — сильнее, чем прозрачность
      const gs = 1 + (g - 1) * SAT_PER_GAIN;          // насыщенность цвета
      const tLo = 0.05 + 0.10 * sens, tHi = tLo + 0.10;

      // 5. Бумага — только то, что связано с краем круга (заливка от краёв).
      //    Светлые места внутри рисунка (белый мел, незакрашенное) остаются.
      const bg = new Uint8Array(N * N), st = new Int32Array(N * N);
      let sp = 0;
      for (let p = 0; p < N * N; p++) {
        const rr = RR[p];
        if (rr < R + 0.5 && rr > R - 6 && d[p] < tHi) { bg[p] = 1; st[sp++] = p; }
      }
      const visit = (q) => {
        if (!bg[q] && d[q] < tHi && RR[q] < R + 1) { bg[q] = 1; st[sp++] = q; }
      };
      while (sp) {
        const p = st[--sp], x = p % N;
        if (x > 0) visit(p - 1);
        if (x < N - 1) visit(p + 1);
        if (p >= N) visit(p - N);
        if (p < N * N - N) visit(p + N);
      }

      // 6. Прозрачность и цвет
      const rgba = new Uint8ClampedArray(N * N * 4);
      const alpha = new Float32Array(N * N);
      for (let p = 0; p < N * N; p++) {
        if (!bg[p]) { alpha[p] = 1; continue; }
        const t = Math.min(1, Math.max(0, (d[p] - tLo) / (tHi - tLo)));
        alpha[p] = t * t * (3 - 2 * t);
      }
      // цвет рисунка без примеси бумаги (для полупрозрачных краёв)
      const col = new Float32Array(N * N * 3);
      // При усилении: темнота линии — из каждой точки, а оттенок — сглаженный
      // по соседям. Иначе цветной шум фото (JPEG) на бледных штрихах
      // превращается в розово-зелёные крапинки.
      let M = null, Cs = null, Wt = null;
      if (g !== 1 && an._chroma) ({ M, Cs, Wt } = an._chroma);   // не зависит от ползунка — считаем один раз
      else if (g !== 1) {
        M = new Float32Array(N * N); Wt = new Float32Array(N * N);
        Cs = [0, 1, 2].map(() => new Float32Array(N * N));
        for (let p = 0; p < N * N; p++) {
          const i = p * 3;
          const e0 = 1 - Math.min(1, nrm0[i]), e1 = 1 - Math.min(1, nrm0[i + 1]), e2 = 1 - Math.min(1, nrm0[i + 2]);
          const m = (e0 + e1 + e2) / 3, w = Math.max(0, Math.max(e0, e1, e2) - NOISE);
          M[p] = m; Wt[p] = w;
          Cs[0][p] = (e0 - m) * w; Cs[1][p] = (e1 - m) * w; Cs[2][p] = (e2 - m) * w;
        }
        for (const ch of [Wt, Cs[0], Cs[1], Cs[2]]) { blur(ch, N, CHROMA_R); blur(ch, N, CHROMA_R); }
        an._chroma = { M, Cs, Wt };
      }
      for (let p = 0; p < N * N; p++) {
        const i = p * 3, strong = g !== 1 && RR[p] <= rimR;
        const m2 = strong ? 1 - Math.pow(1 - boost(M[p], gc), DARKEN) : 0;   // средние тона — темнее
        const wInv = strong && Wt[p] > 1e-4 ? gs / Wt[p] : 0;
        for (let c = 0; c < 3; c++) {
          let v = Math.min(1, nrm0[i + c]);
          if (strong) v = 1 - Math.min(1, Math.max(0, m2 + Cs[c][p] * wInv));
          if (bg[p] && alpha[p] > 0.02 && alpha[p] < 1) v = Math.max(0, Math.min(1, 1 - (1 - v) / alpha[p]));
          col[i + c] = v;
        }
      }

      // 7. Тонкие линии чуть толще (на маленьком шарике на доске иначе
      //    штрих карандаша тоньше пикселя). Мягко: размываем рисунок и снова
      //    делаем его плотным — зернистый штрих становится ровной линией,
      //    а отдельные крупинки шума исчезают. Растёт только в сторону бумаги:
      //    заливки и белые места внутри рисунка не меняются.
      const t = g > 1 ? Math.min(THICK_MAX, (g - 1) * THICK_PER_GAIN) : 0;
      if (t >= 1) {
        const r1 = Math.max(1, Math.round(t / 2));
        const pa = new Float32Array(N * N), pc = [0, 1, 2].map(() => new Float32Array(N * N));
        for (let p = 0; p < N * N; p++) {
          // самый край круга (тень от напечатанной линии) не утолщаем
          const a = RR[p] < rimR ? alpha[p] : 0;
          pa[p] = a;
          for (let c = 0; c < 3; c++) pc[c][p] = col[p * 3 + c] * a;
        }
        for (const ch of [pa, pc[0], pc[1], pc[2]]) { blur(ch, N, r1); blur(ch, N, r1); }
        for (let p = 0; p < N * N; p++) {
          if (!bg[p] || pa[p] < 1e-4) continue;
          const a2 = Math.min(1, pa[p] * THICK_DENSITY);
          if (a2 <= alpha[p]) continue;
          alpha[p] = a2;
          for (let c = 0; c < 3; c++) col[p * 3 + c] = Math.min(1, pc[c][p] / pa[p]);
        }
      }

      let ink = 0, area = 0;
      for (let p = 0; p < N * N; p++) {
        const o = p * 4;
        // мягкий край круга (2–3 пикселя)
        const edge = Math.min(1, Math.max(0, (R - 0.5 - RR[p]) / 2.5));
        let a = alpha[p];
        if (edge > 0) { area++; ink += a; }
        a *= edge;
        rgba[o] = Math.round(col[p * 3] * 255);
        rgba[o + 1] = Math.round(col[p * 3 + 1] * 255);
        rgba[o + 2] = Math.round(col[p * 3 + 2] * 255);
        rgba[o + 3] = Math.round(a * 255);
      }
      const inkRatio = ink / area;
      return { rgba, size: N, method: an.method, inkRatio, empty: inkRatio < EMPTY_INK, gain: g };
    }

    /* Всё сразу (для доски): анализ, автоусиление, готовый рисунок. */
    function process(img, opts) {
      const an = analyze(img, opts);
      const gain = opts.gain || autoGain(an, opts);
      return finish(an, Object.assign({}, opts, { gain }));
    }

    const OUT_SIZE = 512;
    return { analyze, finish, autoGain, process };
  }

  // ── Запуск: тяжёлая часть в Web Worker, а если нельзя — на странице ──
  let worker = null, workerFailed = false, jobId = 0;
  const pending = new Map();
  let localCore = null;
  const core = () => localCore || (localCore = CUTOUT_CORE());

  function getWorker() {
    if (worker || workerFailed) return worker;
    try {
      const src = `const core = (${CUTOUT_CORE.toString()})();
        onmessage = (e) => {
          try {
            const r = core.analyze(e.data.img, e.data.opts);
            postMessage({ id: e.data.id, r }, [r.nrm.buffer, r.d.buffer]);
          } catch (err) { postMessage({ id: e.data.id, error: String(err) }); }
        };`;
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
      worker.onmessage = (e) => {
        const job = pending.get(e.data.id);
        if (!job) return;
        pending.delete(e.data.id);
        if (e.data.error) job.reject(new Error(e.data.error)); else job.resolve(e.data.r);
      };
      worker.onerror = () => { workerFailed = true; worker = null; pending.forEach((j) => j.fallback()); pending.clear(); };
    } catch (e) {
      workerFailed = true; worker = null;
    }
    return worker;
  }

  function runAnalyze(img, opts) {
    const w = getWorker();
    if (!w) return Promise.resolve(core().analyze(img, opts));
    return new Promise((resolve, reject) => {
      const id = ++jobId;
      // копия на случай, если Worker упадёт и придётся считать на странице
      const backup = { width: img.width, height: img.height, data: img.data.slice() };
      pending.set(id, { resolve, reject, fallback: () => resolve(core().analyze(backup, opts)) });
      w.postMessage({ id, img, opts }, [img.data.buffer]);
    });
  }

  /* Загрузка фото (File/Blob или готовый canvas) в пиксели, с уменьшением до SOURCE_MAX. */
  async function decode(blob) {
    let bmp;
    if (!(blob instanceof Blob)) bmp = blob;
    else try {
      bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch (e) {
      bmp = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = () => rej(new Error("not an image"));
        im.src = URL.createObjectURL(blob);
      });
    }
    const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
    const k = Math.min(1, SOURCE_MAX / Math.max(w0, h0));
    const w = Math.round(w0 * k), h = Math.round(h0 * k);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(bmp, 0, 0, w, h);
    if (bmp.close && bmp !== blob) bmp.close();
    const id = g.getImageData(0, 0, w, h);
    return { width: w, height: h, data: id.data };
  }

  function sheetInfo() {
    const S = window.SHEET;
    return {
      w: S.w, h: S.h, marker: S.marker, circle: S.circle, caption: S.caption,
      markerCenters: S.markerCenters,
      markerSpanRatio: (S.markerCenters[1].x - S.markerCenters[0].x) / (S.markerCenters[3].y - S.markerCenters[0].y),
    };
  }

  function toCanvas(r) {
    const c = document.createElement("canvas");
    c.width = c.height = r.size;
    c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(r.rgba.buffer || r.rgba), r.size, r.size), 0, 0);
    return c;
  }

  /* Часть 1: фото → разбор (лист найден, круг вырезан, бумага ещё не убрана).
     method: "markers" — нашли 4 квадрата; "markers-noorient" — квадраты есть,
     окошко не видно; "circle" — нашли круг; "center" — вырезано по центру. */
  async function analyze(photo) {
    const t0 = performance.now();
    const img = await decode(photo);
    const an = await runAnalyze(img, { sheet: sheetInfo() });
    an.autoGain = core().autoGain(an, {});
    an.ms = Math.round(performance.now() - t0);
    return an;
  }

  /* Часть 2 (быстро, можно на каждый сдвиг ползунка): разбор → готовый рисунок
     512×512 с прозрачностью. gain — яркость рисунка (1 — как есть).
     milky — белый «матовый» фон шарика вместо прозрачного (null — сам решит:
     белый нужен бледным рисункам линиями, иначе они теряются на тёмной ёлке). */
  function finish(an, cfg, gain, milky) {
    const r = core().finish(an, { sensitivity: cfg ? cfg.paperRemovalSensitivity : 0.5, gain: gain || an.autoGain });
    const auto = r.inkRatio < MILKY_INK && (gain || an.autoGain) > MILKY_GAIN;
    const useMilky = milky == null ? auto : !!milky;
    const c = toCanvas(r);
    if (useMilky) {
      const g = c.getContext("2d"), R = c.width / 2;
      g.globalCompositeOperation = "destination-over";
      g.fillStyle = MILKY_COLOR;
      g.beginPath(); g.arc(R, R, R - 0.5, 0, Math.PI * 2); g.fill();
    }
    return { canvas: c, method: an.method, empty: r.empty, inkRatio: r.inkRatio, gain: r.gain, milky: useMilky, milkyAuto: auto };
  }
  const MILKY_INK = 0.1, MILKY_GAIN = 1.2, MILKY_COLOR = "rgba(250, 250, 246, 0.93)";

  /* Всё сразу (доска, фото из файла): с автоматической яркостью. */
  async function process(photo, cfg) {
    const an = await analyze(photo);
    const t1 = performance.now();
    const r = finish(an, cfg);
    r.ms = an.ms + Math.round(performance.now() - t1);
    return r;
  }

  window.Cutout = { process, analyze, finish, OUT, _core: CUTOUT_CORE };
})();
