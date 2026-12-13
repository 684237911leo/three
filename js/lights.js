/* «Зажечь ёлку»: фон темнеет, ёлка светится, лампочки гирлянды загораются
   по одной и мерцают, на макушке загорается звезда, снег идёт гуще.
   Гирлянда и звезда рисуются кодом по дорожкам из js/slots.js. */
(function () {
  "use strict";

  // ── Параметры ───────────────────────────────────────────────────
  const FPS = 30;                // частота перерисовки гирлянды
  const RES = 0.75;              // разрешение холста гирлянды от размера картинки ёлки
  const BULB_STEP = 40;          // расстояние между лампочками, пикселей картинки
  const BULB_R = 5;              // радиус лампочки
  const GLOW_R = 24;             // радиус свечения
  const DARK_DELAY = 0;          // мс: когда начинает темнеть
  const BULBS_START = 900;       // мс: первая лампочка
  const BULBS_DURATION = 3200;   // мс: за сколько загораются все лампочки
  const STAR_AFTER = 400;        // мс после последней лампочки — звезда
  const STAR_SIZE = 64;          // радиус звезды, пикселей картинки
  const SNOW_LIT = 120;          // снежинок, когда ёлка горит
  const COLORS = ["255,214,140", "255,236,190", "255,200,120"]; // тёплый свет

  const Lights = { on: false, onLightBulb: null, onStar: null, onToggle: null };
  let stage, night, overlay, glow, gCanvas, gCtx, starEl, starCtx;
  let box, bulbs = [], wires = [], t0 = 0, tOff = 0, running = false, last = 0;
  let glowSprite;

  function el(tag, cls) { const e = document.createElement(tag); if (cls) e.className = cls; return e; }

  Lights.init = function () {
    stage = Scene.stage;
    const W = Scene.width, H = Scene.height, T = Slots.tree;

    // тёмное небо за краями картинки (на очень широких/узких экранах)
    night = el("div", "night-sky");
    document.body.insertBefore(night, stage);

    // затемнение: всё темнеет, ёлка — меньше (низкое разрешение, оно размыто)
    overlay = el("canvas", "lit-layer lit-overlay");
    overlay.width = Math.round(W / 4); overlay.height = Math.round(H / 4);
    drawOverlay(overlay.getContext("2d"), overlay.width / W);
    // тёплое сияние вокруг ёлки (режим «экран»)
    glow = el("canvas", "lit-layer lit-glow");
    glow.width = overlay.width; glow.height = overlay.height;
    drawGlow(glow.getContext("2d"), glow.width / W);
    stage.append(overlay, glow);

    // холст гирлянды — только область ёлки
    box = { x: Math.round(W * (T.axis - 0.2)), y: Math.round(H * 0.03), w: Math.round(W * 0.4), h: Math.round(H * 0.86) };
    gCanvas = el("canvas", "garland");
    gCanvas.width = Math.round(box.w * RES); gCanvas.height = Math.round(box.h * RES);
    Object.assign(gCanvas.style, { left: box.x + "px", top: box.y + "px", width: box.w + "px", height: box.h + "px" });
    gCtx = gCanvas.getContext("2d");
    stage.appendChild(gCanvas);

    // звезда
    const S = STAR_SIZE * 6.6;          // с запасом под свечение
    starEl = el("canvas", "star");
    starEl.width = starEl.height = Math.round(S * 1.2);
    Object.assign(starEl.style, {
      width: S + "px", height: S + "px",
      left: Slots.star.x * W - S / 2 + "px", top: Slots.star.y * H - S / 2 + "px",
    });
    starCtx = starEl.getContext("2d");
    stage.appendChild(starEl);

    glowSprite = makeGlowSprite();
    buildGarland();
  };

  /* Затемнение с «просветом» на месте ёлки. */
  function drawOverlay(g, k) {
    const W = Scene.width * k, H = Scene.height * k, T = Slots.tree;
    g.fillStyle = "rgba(4, 10, 30, 0.66)";
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = "destination-out";
    g.filter = `blur(${Math.round(30 * k * 4)}px)`;
    g.fillStyle = "rgba(0,0,0,0.5)";
    treePath(g, k, 1.05); g.fill();
    g.filter = "none";
    g.globalCompositeOperation = "source-over";
  }

  function drawGlow(g, k) {
    const W = Scene.width * k, H = Scene.height * k, T = Slots.tree;
    const cx = T.axis * W, cy = (T.top + T.bottom) / 2 * H, r = (T.bottom - T.top) * H * 0.75;
    const gr = g.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    gr.addColorStop(0, "rgba(255, 190, 110, 0.32)");
    gr.addColorStop(0.5, "rgba(255, 170, 90, 0.12)");
    gr.addColorStop(1, "rgba(255, 170, 90, 0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
  }

  /* Контур ёлки (треугольник по кончикам веток). */
  function treePath(g, k, grow) {
    const W = Scene.width * k, H = Scene.height * k, T = Slots.tree;
    const ax = T.axis * W, top = (T.top - 0.01) * H, bot = (T.bottom + 0.02) * H;
    const hw = (bot - top) * 0.39 * grow;
    g.beginPath();
    g.moveTo(ax, top);
    g.lineTo(ax + hw, bot);
    g.quadraticCurveTo(ax, bot + hw * 0.12, ax - hw, bot);
    g.closePath();
  }

  function makeGlowSprite() {
    const c = document.createElement("canvas"), s = 64;
    c.width = c.height = s;
    const g = c.getContext("2d");
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.12, "rgba(255,240,200,0.95)");
    gr.addColorStop(0.35, "rgba(255,200,120,0.35)");
    gr.addColorStop(1, "rgba(255,180,90,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, s, s);
    return c;
  }

  /* Точки провода и лампочек по дорожкам гирлянды. */
  function buildGarland() {
    const W = Scene.width, H = Scene.height;
    bulbs = []; wires = [];
    // лампочки не ставим туда, где висят шарики (их всё равно не видно)
    const balls = Slots.points.map((p) => ({ x: p.x * W, y: p.y * H, r: Slots.diameterAt(p.y, H) * 0.42 }));
    Slots.garland.forEach((strand, si) => {
      const A = strand.anchors.map((a) => ({ x: a.x * W, y: a.y * H }));
      const sag = strand.sag * H;
      const pts = [];
      for (let i = 1; i < A.length; i++) {
        const a = A[i - 1], b = A[i];
        const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + sag * 2 };
        for (let k = 0; k <= 40; k++) {
          const t = k / 40, u = 1 - t;
          pts.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y });
        }
      }
      wires.push(pts);
      // лампочки через равные промежутки; нити идут «змейкой» сверху вниз
      let acc = BULB_STEP / 2;
      const strandBulbs = [];
      for (let i = 1; i < pts.length; i++) {
        const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        acc += d;
        if (acc >= BULB_STEP) {
          acc = 0;
          const p = pts[i];
          if (balls.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < b.r)) continue;
          strandBulbs.push({
            x: p.x, y: p.y + 3,
            color: COLORS[(strandBulbs.length + si) % COLORS.length],
            phase: Math.random() * 6.28, speed: 1.2 + Math.random() * 1.6,
          });
        }
      }
      if (si % 2) strandBulbs.reverse();
      bulbs.push(...strandBulbs);
    });
    bulbs.forEach((b, i) => (b.order = i / Math.max(1, bulbs.length - 1)));
  }

  // ── Включение / выключение ──────────────────────────────────────
  Lights.toggle = function () { Lights.set(!Lights.on); };

  Lights.set = function (on) {
    if (on === Lights.on) return;
    Lights.on = on;
    document.body.classList.toggle("lit", on);
    const snow = Scene.snow;
    if (on) {
      t0 = performance.now();
      snow.intensity = 1.7;
      snow.setCount(SNOW_LIT);
      bulbs.forEach((b) => (b.lit = false));
      starState.shown = false;
    } else {
      tOff = performance.now();
      snow.intensity = 1;
      snow.setCount(window.YOLKA_CONFIG ? window.YOLKA_CONFIG.snowCount : 100);
    }
    if (!running) { running = true; requestAnimationFrame(frame); }
    if (Lights.onToggle) Lights.onToggle(on);
  };

  const starState = { shown: false, t: 0 };

  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    if (now - last < 1000 / FPS) return;
    last = now;
    let fade = 1;                       // общая яркость (гаснет при выключении)
    if (!Lights.on) {
      fade = 1 - (now - tOff) / 1500;
      if (fade <= 0) {
        gCtx.clearRect(0, 0, gCanvas.width, gCanvas.height);
        starCtx.clearRect(0, 0, starEl.width, starEl.height);
        running = false;
        return;
      }
    }
    const t = now - t0;
    drawGarland(gCtx, RES, box.x, box.y, t, now, fade, true);
    // звезда
    const starAt = BULBS_START + BULBS_DURATION + STAR_AFTER;
    if (Lights.on && t >= starAt && !starState.shown) {
      starState.shown = true; starState.t = now;
      if (Lights.onStar) Lights.onStar();
    }
    drawStarFrame(now, fade);
  }

  /* Рисует провод и лампочки. Используется и для экрана, и для сохранения PNG. */
  function drawGarland(g, k, ox, oy, t, now, fade, clear) {
    if (clear) g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    const wireA = Math.min(1, Math.max(0, (t - BULBS_START * 0.5) / 600)) * fade;
    if (wireA > 0) {
      g.save();
      g.globalAlpha = wireA * 0.7;
      g.strokeStyle = "#3a2a14";
      g.lineWidth = 1.6 * k;
      g.lineJoin = "round";
      for (const w of wires) {
        g.beginPath();
        w.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, (p.x - ox) * k, (p.y - oy) * k));
        g.stroke();
      }
      g.restore();
    }
    const prog = (t - BULBS_START) / BULBS_DURATION;
    g.save();
    g.globalCompositeOperation = "lighter";
    for (const b of bulbs) {
      if (prog < b.order) continue;
      if (!b.lit) { b.lit = true; b.litAt = now; if (Lights.onLightBulb && Lights.on) Lights.onLightBulb(b); }
      const pop = Math.min(1, (now - b.litAt) / 250);                    // мягкое включение
      const tw = 0.78 + 0.22 * Math.sin(now / 1000 * b.speed + b.phase); // мерцание
      const a = pop * tw * fade;
      const x = (b.x - ox) * k, y = (b.y - oy) * k;
      const R = GLOW_R * k * (0.9 + 0.2 * tw);
      g.globalAlpha = a * 0.9;
      g.drawImage(glowSprite, x - R, y - R, R * 2, R * 2);
      g.globalAlpha = a;
      g.fillStyle = `rgb(${b.color})`;
      g.beginPath(); g.arc(x, y, BULB_R * k, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  function starPath(g, cx, cy, R, r) {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r : R;
      g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    g.closePath();
  }

  /* Звезда: k — масштаб, appear 0..1 — появление, pulse — дыхание свечения. */
  function drawStar(g, cx, cy, k, appear, pulse, alpha) {
    if (appear <= 0 || alpha <= 0) return;
    const R = STAR_SIZE * k * (appear < 1 ? 0.6 + 0.5 * Math.sin(appear * Math.PI * 0.85) : 1);
    g.save();
    g.globalAlpha = alpha;
    // свечение
    g.globalCompositeOperation = "lighter";
    const G = R * (2.6 + 0.25 * pulse);
    g.globalAlpha = alpha * Math.min(1, appear * 1.5) * 0.85;
    g.drawImage(glowSprite, cx - G, cy - G, G * 2, G * 2);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = alpha * Math.min(1, appear * 2);
    // сама звезда
    starPath(g, cx, cy, R, R * 0.45);
    const gr = g.createRadialGradient(cx - R * 0.2, cy - R * 0.3, R * 0.05, cx, cy, R);
    gr.addColorStop(0, "#fffbe6"); gr.addColorStop(0.45, "#ffd75e"); gr.addColorStop(1, "#d99a1e");
    g.fillStyle = gr; g.fill();
    g.lineWidth = Math.max(1, R * 0.05);
    g.strokeStyle = "rgba(255, 245, 200, 0.9)";
    g.stroke();
    // грани
    g.globalAlpha *= 0.35;
    g.strokeStyle = "#b9801a";
    g.lineWidth = Math.max(0.8, R * 0.025);
    g.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    }
    g.stroke();
    g.restore();
  }

  function drawStarFrame(now, fade) {
    const c = starCtx, s = starEl.width;
    c.clearRect(0, 0, s, s);
    if (!starState.shown) return;
    const appear = Math.min(1, (now - starState.t) / 900);
    const pulse = Math.sin(now / 900);
    const k = s / parseFloat(starEl.style.width);
    drawStar(c, s / 2, s / 2, k, appear, pulse, fade);
  }

  // ── Для сохранения картинки ─────────────────────────────────────
  Scene.drawExtrasBelow = function (g) {
    if (!Lights.on) return;
    const W = Scene.width, H = Scene.height;
    g.drawImage(overlay, 0, 0, W, H);
    g.save(); g.globalCompositeOperation = "screen"; g.drawImage(glow, 0, 0, W, H); g.restore();
    const now = performance.now();
    drawGarland(g, 1, 0, 0, now - t0, now, 1, false);
  };
  Scene.drawExtrasAbove = function (g) {
    if (!Lights.on || !starState.shown) return;
    drawStar(g, Slots.star.x * Scene.width, Slots.star.y * Scene.height, 1, 1, 0, 1);
  };

  window.Lights = Lights;
})();
