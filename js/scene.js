/* Сцена: подгонка ёлки под экран, заглушка-ёлка, падающий снег.
   Всё, что лежит в #stage, задаётся в пикселях картинки ёлки
   и масштабируется вместе с ней. */
(function () {
  "use strict";

  // ── Основные параметры ──────────────────────────────────────────
  const SNOW_FPS = 40;            // ограничение частоты кадров снега
  // Где на картинке находится сама ёлка (доли ширины/высоты).
  // Она всегда должна целиком помещаться на экране.
  const TREE_BOX = { x0: 0.30, x1: 0.70, y0: 0.04, y1: 0.93 };

  const Scene = {
    stage: null,
    width: 1920,      // размер картинки ёлки в пикселях
    height: 1080,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    treeImg: null,
    treeIsFallback: false,
    onResize: [],
  };

  /* Загрузка картинки ёлки. Если файла нет — рисуем заглушку. */
  Scene.loadTree = function (src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => {
        Scene.treeIsFallback = true;
        const fb = new Image();
        fb.onload = () => resolve(fb);
        fb.src = drawFallbackTree(1920, 1080);
      };
      img.src = src;
    });
  };

  /* Временная ёлка, нарисованная кодом (если нет файла картинки). */
  function drawFallbackTree(W, H) {
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    // небо
    let gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, "#3d5778"); gr.addColorStop(0.6, "#8aa3bf"); gr.addColorStop(1, "#c9d6e4");
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // дальние холмы
    g.fillStyle = "#a9bacd";
    g.beginPath(); g.moveTo(0, H * 0.62);
    for (let x = 0; x <= W; x += 40) g.lineTo(x, H * 0.6 + Math.sin(x / 170) * 18);
    g.lineTo(W, H); g.lineTo(0, H); g.fill();
    // сугробы
    gr = g.createLinearGradient(0, H * 0.7, 0, H);
    gr.addColorStop(0, "#e6eef6"); gr.addColorStop(1, "#c3d2e2");
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(0, H * 0.75);
    for (let x = 0; x <= W; x += 40) g.lineTo(x, H * 0.76 + Math.sin(x / 230) * 14);
    g.lineTo(W, H); g.lineTo(0, H); g.fill();
    // ствол
    const cx = W / 2;
    g.fillStyle = "#4a3324";
    g.fillRect(cx - 18, H * 0.8, 36, H * 0.08);
    // ярусы хвои
    const tiers = 7, top = H * 0.07, bottom = H * 0.84;
    for (let i = 0; i < tiers; i++) {
      const t = i / (tiers - 1);
      const y0 = top + (bottom - top) * (t * 0.82);
      const y1 = top + (bottom - top) * (0.22 + t * 0.78);
      const hw = 60 + t * 300;
      gr = g.createLinearGradient(cx - hw, 0, cx + hw, 0);
      gr.addColorStop(0, "#1d4a2f"); gr.addColorStop(0.5, "#2f6b45"); gr.addColorStop(1, "#173d27");
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(cx, y0);
      g.quadraticCurveTo(cx + hw * 0.6, y1 - (y1 - y0) * 0.3, cx + hw, y1);
      g.quadraticCurveTo(cx, y1 - 25, cx - hw, y1);
      g.quadraticCurveTo(cx - hw * 0.6, y1 - (y1 - y0) * 0.3, cx, y0);
      g.fill();
      // снег на ветках
      g.strokeStyle = "rgba(240,246,252,0.8)"; g.lineWidth = 6;
      g.beginPath(); g.moveTo(cx - hw * 0.8, y1 - 8); g.quadraticCurveTo(cx, y1 - 30, cx + hw * 0.8, y1 - 8); g.stroke();
    }
    return c.toDataURL("image/png");
  }

  /* Подгонка сцены под экран: стараемся заполнить экран целиком,
     но так, чтобы ёлка всегда была видна полностью. */
  Scene.fit = function () {
    const vw = window.innerWidth, vh = window.innerHeight;
    const W = Scene.width, H = Scene.height;
    const cover = Math.max(vw / W, vh / H);
    const contain = Math.min(vw / W, vh / H);
    const needX = 2 * Math.max(W / 2 - TREE_BOX.x0 * W, TREE_BOX.x1 * W - W / 2);
    const needY = 2 * Math.max(H / 2 - TREE_BOX.y0 * H, TREE_BOX.y1 * H - H / 2);
    const treeFit = Math.min(vw / needX, vh / needY);
    const s = Math.max(contain, Math.min(cover, treeFit));
    Scene.scale = s;
    Scene.offsetX = (vw - W * s) / 2;
    Scene.offsetY = (vh - H * s) / 2;
    Scene.stage.style.width = W + "px";
    Scene.stage.style.height = H + "px";
    Scene.stage.style.transform =
      `translate(${Scene.offsetX}px, ${Scene.offsetY}px) scale(${s})`;
    Scene.onResize.forEach((fn) => fn());
  };

  /* Перевод координат экрана в координаты картинки ёлки. */
  Scene.toStage = function (clientX, clientY) {
    return {
      x: (clientX - Scene.offsetX) / Scene.scale,
      y: (clientY - Scene.offsetY) / Scene.scale,
    };
  };

  Scene.init = async function (cfg) {
    Scene.stage = document.getElementById("stage");
    // С диска (двойной клик) берём ёлку из assets/tree-data.js — иначе
    // браузер не разрешит сохранить ёлку как картинку.
    const src = location.protocol === "file:" && window.TREE_DATA_URL ? window.TREE_DATA_URL : cfg.treeImage;
    const img = await Scene.loadTree(src);
    Scene.treeImg = img;
    Scene.width = img.naturalWidth;
    Scene.height = img.naturalHeight;
    img.id = "tree";
    img.alt = "";
    img.draggable = false;
    Scene.stage.prepend(img);
    Scene.fit();
    window.addEventListener("resize", Scene.fit);
    Snow.start(cfg);
  };

  // ── Снег ────────────────────────────────────────────────────────
  const Snow = {
    canvas: null, ctx: null, flakes: [], running: false,
    enabled: true, count: 100, intensity: 1, // intensity > 1 — снег гуще
    last: 0, dpr: 1,
  };

  function makeFlake(w, h, anywhere) {
    const depth = Math.random();                 // 0 — далеко, 1 — близко
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -10,
      r: (0.8 + depth * 2.4) * Snow.dpr,
      vy: (12 + depth * 38) * Snow.dpr,          // пикселей в секунду
      drift: (6 + Math.random() * 14) * Snow.dpr,
      phase: Math.random() * Math.PI * 2,
      freq: 0.3 + Math.random() * 0.6,
      a: 0.35 + depth * 0.5,
    };
  }

  Snow.resize = function () {
    if (!Snow.canvas) return;
    Snow.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    Snow.canvas.width = Math.round(window.innerWidth * Snow.dpr);
    Snow.canvas.height = Math.round(window.innerHeight * Snow.dpr);
  };

  Snow.setCount = function (n) {
    const w = Snow.canvas.width, h = Snow.canvas.height;
    n = Math.max(0, Math.min(120, n | 0));
    while (Snow.flakes.length < n) Snow.flakes.push(makeFlake(w, h, true));
    Snow.flakes.length = n;
  };

  Snow.start = function (cfg) {
    Snow.canvas = document.getElementById("snow");
    Snow.ctx = Snow.canvas.getContext("2d");
    Snow.enabled = cfg.snow !== false;
    Snow.count = cfg.snowCount;
    Snow.resize();
    window.addEventListener("resize", Snow.resize);
    Snow.setCount(Snow.count);
    if (!Snow.running) { Snow.running = true; requestAnimationFrame(Snow.frame); }
  };

  Snow.frame = function (t) {
    requestAnimationFrame(Snow.frame);
    if (document.hidden) { Snow.last = t; return; }
    if (t - Snow.last < 1000 / SNOW_FPS) return;      // ограничиваем частоту
    const dt = Math.min(0.1, (t - (Snow.last || t)) / 1000);
    Snow.last = t;
    const g = Snow.ctx, w = Snow.canvas.width, h = Snow.canvas.height;
    g.clearRect(0, 0, w, h);
    if (!Snow.enabled) return;
    g.fillStyle = "#fff";
    const sp = Snow.intensity;
    for (const f of Snow.flakes) {
      f.y += f.vy * dt * (0.7 + 0.3 * sp);
      f.phase += f.freq * dt;
      const x = f.x + Math.sin(f.phase) * f.drift;
      if (f.y > h + 10) Object.assign(f, makeFlake(w, h, false));
      g.globalAlpha = f.a;
      g.beginPath();
      g.arc(x, f.y, f.r, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  };

  Scene.snow = Snow;
  window.Scene = Scene;
})();
