/* Шарики на ёлке: отрисовка «стеклянного» шарика вокруг детского рисунка,
   появление, покачивание, касание, блёстки. */
(function () {
  "use strict";

  // ── Параметры ───────────────────────────────────────────────────
  const RES = 1.5;               // запас разрешения шарика (для больших досок)
  const STRING_LEN = 0.32;       // длина ниточки, доля диаметра
  const CAP_H = 0.13;            // высота металлической шапочки, доля диаметра
  const DROP_MS = 750;           // падение сверху
  const BOUNCE_MS = 350;         // подпрыгивание
  const SWING_START_DEG = 13;    // начальный размах качания после появления
  const SWING_PERIOD = 0.8;      // период качания, сек
  const SWING_DECAY = 1.1;       // затухание (чем больше, тем дольше качается), сек
  const IDLE_EVERY = [2500, 5000];// как часто кто-то слегка качнётся, мс
  const IDLE_DEG = 2.5;
  const TAP_DEG = 11;
  const MAX_SPARKS = 20;

  const Ornaments = {
    list: [],          // [{el, slot, art, ...}] в порядке появления
    queue: [],         // рисунки, которым не хватило места
    hints: [],         // точки свободных мест
    showHints: true,
    onTap: null,       // звук касания (подключается в audio.js)
    onLand: null,      // звук появления
    onFull: null,      // «ёлка наряжена»
  };

  let stage, fx, fxCtx, sparks = [];

  // ── Отрисовка одного шарика ─────────────────────────────────────
  /* Рисует шарик диаметра D (в пикселях картинки ёлки) с рисунком art
     (квадратная картинка с прозрачностью, круг по центру).
     Возвращает canvas и положение точки подвеса внутри него. */
  Ornaments.render = function (art, D) {
    const pad = D * 0.16;                       // место под тень
    const capH = D * CAP_H, strL = D * STRING_LEN, loop = D * 0.07;
    const w = D + pad * 2;
    const h = strL + loop + capH + D + pad * 1.4;
    const c = document.createElement("canvas");
    c.width = Math.ceil(w * RES); c.height = Math.ceil(h * RES);
    const g = c.getContext("2d");
    g.scale(RES, RES);
    const cx = w / 2;
    const capTop = strL + loop;
    const cy = capTop + capH * 0.75 + D / 2;    // центр шара
    const r = D / 2;

    // мягкая тень под шариком
    g.save();
    g.filter = `blur(${Math.max(2, D * 0.06)}px)`;
    g.fillStyle = "rgba(10, 25, 20, 0.35)";
    g.beginPath();
    g.ellipse(cx + D * 0.07, cy + D * 0.1, r * 0.95, r * 0.9, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();

    // ниточка
    g.strokeStyle = "rgba(235, 220, 170, 0.9)";
    g.lineWidth = Math.max(1, D * 0.012);
    g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, strL + loop * 0.5); g.stroke();
    // петелька
    g.strokeStyle = "#b9a25c";
    g.lineWidth = Math.max(1.2, D * 0.018);
    g.beginPath(); g.ellipse(cx, strL + loop * 0.5, loop * 0.55, loop * 0.6, 0, 0, Math.PI * 2); g.stroke();

    // стекло шара: еле заметная голубовато-белая заливка
    g.save();
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.closePath();
    let gr = g.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r);
    gr.addColorStop(0, "rgba(255,255,255,0.30)");
    gr.addColorStop(0.7, "rgba(225,238,250,0.22)");
    gr.addColorStop(1, "rgba(200,220,240,0.42)");
    g.fillStyle = gr; g.fill();
    g.clip();
    // детский рисунок — без изменения цвета
    if (art) g.drawImage(art, cx - r, cy - r, D, D);
    // лёгкое затемнение к краю для объёма
    gr = g.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.5, cx, cy, r * 1.02);
    gr.addColorStop(0, "rgba(0,0,0,0)");
    gr.addColorStop(1, "rgba(10,20,40,0.28)");
    g.fillStyle = gr; g.fillRect(cx - r, cy - r, D, D);
    // глянцевый блик
    gr = g.createRadialGradient(cx - r * 0.38, cy - r * 0.42, 0, cx - r * 0.38, cy - r * 0.42, r * 0.5);
    gr.addColorStop(0, "rgba(255,255,255,0.75)");
    gr.addColorStop(0.35, "rgba(255,255,255,0.25)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(cx - r, cy - r, D, D);
    g.restore();
    // тонкий ободок стекла
    g.strokeStyle = "rgba(255,255,255,0.45)";
    g.lineWidth = Math.max(1, D * 0.012);
    g.beginPath(); g.arc(cx, cy, r - g.lineWidth / 2, 0, Math.PI * 2); g.stroke();

    // металлическая шапочка
    const capW = D * 0.26;
    gr = g.createLinearGradient(cx - capW / 2, 0, cx + capW / 2, 0);
    gr.addColorStop(0, "#7a6a3a"); gr.addColorStop(0.3, "#f3e3a6");
    gr.addColorStop(0.55, "#c8ac5e"); gr.addColorStop(1, "#6b5a2c");
    g.fillStyle = gr;
    roundRect(g, cx - capW / 2, capTop, capW, capH, capH * 0.25);
    g.fill();
    // рифлёные полоски
    g.strokeStyle = "rgba(80,60,20,0.35)";
    g.lineWidth = Math.max(0.6, D * 0.006);
    for (let i = 1; i < 6; i++) {
      const x = cx - capW / 2 + (capW * i) / 6;
      g.beginPath(); g.moveTo(x, capTop + 1); g.lineTo(x, capTop + capH - 1); g.stroke();
    }

    return { canvas: c, w, h, hangX: cx, hangY: 0, centerY: cy };
  };

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  // ── Места и подсказки ───────────────────────────────────────────
  Ornaments.init = function (stageEl, cfg) {
    stage = stageEl;
    Ornaments.showHints = cfg.showEmptySlotHints !== false;
    fx = document.getElementById("fx");
    fxCtx = fx.getContext("2d");
    const resizeFx = () => {
      fx.width = window.innerWidth; fx.height = window.innerHeight;
    };
    resizeFx();
    window.addEventListener("resize", resizeFx);
    Ornaments.buildHints();
    stage.addEventListener("pointerdown", onPointer);
    requestAnimationFrame(tick);
    scheduleIdle();
  };

  Ornaments.buildHints = function () {
    Ornaments.hints.forEach((h) => h.remove());
    Ornaments.hints = Slots.points.map((p, i) => {
      const d = document.createElement("div");
      d.className = "slot-hint";
      d.style.left = p.x * Scene.width + "px";
      d.style.top = p.y * Scene.height + "px";
      stage.appendChild(d);
      return d;
    });
    Ornaments.updateHints();
  };

  Ornaments.updateHints = function () {
    const busy = new Set(Ornaments.list.map((o) => o.slot));
    Ornaments.hints.forEach((h, i) => {
      h.style.display = Ornaments.showHints && !busy.has(i) ? "" : "none";
    });
  };

  Ornaments.freeSlots = function () {
    const busy = new Set(Ornaments.list.map((o) => o.slot));
    const out = [];
    for (let i = 0; i < Slots.points.length; i++) if (!busy.has(i)) out.push(i);
    return out;
  };

  // ── Добавление ──────────────────────────────────────────────────
  /* Вешает рисунок на случайное свободное место.
     Если мест нет — ставит в очередь (ничего не теряется). */
  Ornaments.add = function (art, opts) {
    opts = opts || {};
    const free = Ornaments.freeSlots();
    if (!free.length) {
      Ornaments.queue.push(art);
      if (Ornaments.onFull) Ornaments.onFull(Ornaments.queue.length);
      return null;
    }
    const slot = pickEvenSlot(free);
    const o = place(art, slot, opts.instant);
    if (Ornaments.freeSlots().length === 0 && Ornaments.onFull) Ornaments.onFull(0);
    return o;
  };

  /* Выбор места так, чтобы ёлка была наряжена равномерно при любом
     количестве шариков (20, 25, 30…): берём свободное место, вокруг
     которого больше всего пустоты (дальше всего от занятых), а среди
     почти одинаково хороших мест выбираем случайно — порядок каждый
     раз немного разный, но без кучек и дыр. */
  const EVEN_TOLERANCE = 0.85;   // «почти одинаково хорошие» — не хуже 85% от лучшего

  function pickEvenSlot(free) {
    const W = Scene.width, H = Scene.height;
    const busy = Ornaments.list.map((o) => Slots.points[o.slot]);
    if (!busy.length) {
      // первый шарик — в среднюю часть ёлки
      const mid = free.filter((i) => Slots.points[i].y > 0.4 && Slots.points[i].y < 0.7);
      const pool = mid.length ? mid : free;
      return pool[Math.floor(Math.random() * pool.length)];
    }
    const score = free.map((i) => {
      const p = Slots.points[i];
      let m = Infinity;
      for (const q of busy) m = Math.min(m, Math.hypot((p.x - q.x) * W, (p.y - q.y) * H));
      return m;
    });
    const best = Math.max(...score);
    const good = free.filter((_, k) => score[k] >= best * EVEN_TOLERANCE);
    return good[Math.floor(Math.random() * good.length)];
  }

  function place(art, slot, instant) {
    const p = Slots.points[slot];
    const cxPx = p.x * Scene.width, cyPx = p.y * Scene.height;
    const D = Slots.diameterAt(p.y, Scene.height);
    const r = Ornaments.render(art, D);
    const el = document.createElement("div");
    el.className = "ornament";
    r.canvas.style.width = r.w + "px";
    r.canvas.style.height = r.h + "px";
    el.appendChild(r.canvas);
    // точка подвеса: над центром шара
    const hangX = cxPx, hangY = cyPx - (r.centerY - r.hangY);
    el.style.left = hangX - r.hangX + "px";
    el.style.top = hangY + "px";
    el.style.width = r.w + "px";
    el.style.height = r.h + "px";
    el.style.transformOrigin = `${r.hangX}px 0px`;
    el.style.zIndex = String(10 + Math.round(p.y * 1000));
    stage.appendChild(el);

    const o = {
      el, slot, art, D, cx: cxPx, cy: cyPx,
      born: performance.now(),
      phase: instant ? "idle" : "drop",
      dropFrom: -(hangY + r.h + 40),       // стартует выше верхнего края картинки
      angle: 0, swingAmp: 0, swingT0: 0,
      landed: !!instant,
    };
    el._orn = o;
    Ornaments.list.push(o);
    Ornaments.updateHints();
    if (instant) { el.style.transform = "none"; }
    return o;
  }

  Ornaments.remove = function (o) {
    const i = Ornaments.list.indexOf(o);
    if (i < 0) return;
    Ornaments.list.splice(i, 1);
    o.el.remove();
    // если есть очередь — сразу вешаем следующий рисунок
    if (Ornaments.queue.length) place(Ornaments.queue.shift(), o.slot, false);
    Ornaments.updateHints();
  };

  Ornaments.removeLast = function () {
    const o = Ornaments.list[Ornaments.list.length - 1];
    if (o) Ornaments.remove(o);
    return !!o;
  };

  /* После смены мест: перевешиваем шарики на те же номера мест
     (если места не стало — шарик ждёт в очереди). */
  Ornaments.relayout = function () {
    const items = Ornaments.list.map((o) => ({ art: o.art, slot: o.slot }));
    Ornaments.list.forEach((o) => o.el.remove());
    Ornaments.list = [];
    const extra = [];
    items.forEach((it) => { if (it.slot < Slots.points.length) place(it.art, it.slot, true); else extra.push(it.art); });
    Ornaments.queue = extra.concat(Ornaments.queue);
    Ornaments.buildHints();
    // свободные места занимаем из очереди
    while (Ornaments.queue.length && Ornaments.freeSlots().length) place(Ornaments.queue.shift(), pickEvenSlot(Ornaments.freeSlots()), true);
  };

  Ornaments.clear = function () {
    Ornaments.list.forEach((o) => o.el.remove());
    Ornaments.list = [];
    Ornaments.queue = [];
    Ornaments.updateHints();
  };

  // ── Касание ─────────────────────────────────────────────────────
  function onPointer(e) {
    const el = e.target.closest && e.target.closest(".ornament");
    if (!el || !el._orn) return;
    const o = el._orn;
    if (o.phase !== "idle") return;
    kick(o, TAP_DEG * (Math.random() < 0.5 ? -1 : 1));
    if (Ornaments.onTap) Ornaments.onTap(o);
  }

  function kick(o, deg) {
    // складываем с текущим качанием, чтобы не было рывка
    o.swingAmp = deg;
    o.swingT0 = performance.now();
  }

  function scheduleIdle() {
    const ms = IDLE_EVERY[0] + Math.random() * (IDLE_EVERY[1] - IDLE_EVERY[0]);
    setTimeout(() => {
      const idle = Ornaments.list.filter((o) => o.phase === "idle");
      if (idle.length) {
        const o = idle[Math.floor(Math.random() * idle.length)];
        if (Math.abs(currentSwing(o, performance.now())) < 1) kick(o, IDLE_DEG * (Math.random() < 0.5 ? -1 : 1));
      }
      scheduleIdle();
    }, ms);
  }

  function currentSwing(o, now) {
    if (!o.swingAmp) return 0;
    const t = (now - o.swingT0) / 1000;
    const a = o.swingAmp * Math.exp(-t / SWING_DECAY);
    if (Math.abs(a) < 0.05) { o.swingAmp = 0; return 0; }
    return a * Math.sin((2 * Math.PI * t) / SWING_PERIOD);
  }

  // ── Анимация ────────────────────────────────────────────────────
  const easeIn = (t) => t * t * t;

  function tick(now) {
    requestAnimationFrame(tick);
    for (const o of Ornaments.list) {
      let y = 0, sc = 1, ang = 0;
      if (o.phase === "drop") {
        const t = Math.min(1, (now - o.born) / DROP_MS);
        y = o.dropFrom * (1 - easeIn(t));
        ang = (1 - t) * 6 * Math.sin(t * 9);
        if (t >= 1) {
          o.phase = "bounce"; o.bounceT0 = now;
          burst(o);
          if (Ornaments.onLand) Ornaments.onLand(o);
        }
      } else if (o.phase === "bounce") {
        const t = Math.min(1, (now - o.bounceT0) / BOUNCE_MS);
        y = -Math.sin(t * Math.PI) * o.D * 0.1 * (1 - t * 0.4);
        sc = 1 + Math.sin(t * Math.PI) * 0.03;
        if (t >= 1) {
          o.phase = "idle";
          kick(o, SWING_START_DEG * (Math.random() < 0.5 ? -1 : 1));
        }
      }
      if (o.phase === "idle") ang = currentSwing(o, now);
      const key = `${y.toFixed(1)}|${ang.toFixed(2)}|${sc.toFixed(3)}`;
      if (key !== o._key) {
        o._key = key;
        o.el.style.transform = `translateY(${y}px) rotate(${ang}deg) scale(${sc})`;
      }
    }
    drawSparks(now);
  }

  // ── Блёстки ─────────────────────────────────────────────────────
  function burst(o) {
    const s = Scene.scale;
    const x = Scene.offsetX + o.cx * s, y = Scene.offsetY + o.cy * s;
    const n = Math.min(MAX_SPARKS, MAX_SPARKS - sparks.length + 10);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (40 + Math.random() * 90) * s * 2;
      sparks.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 30,
        r: (1.5 + Math.random() * 2.5) * Math.max(0.6, s * 1.6),
        born: performance.now(), life: 600 + Math.random() * 500,
        hue: Math.random() < 0.5 ? "255,240,190" : "255,255,255",
      });
    }
    if (sparks.length > 120) sparks.splice(0, sparks.length - 120);
  }

  let lastSpark = 0;
  function drawSparks(now) {
    if (!sparks.length) {
      if (lastSpark) { fxCtx.clearRect(0, 0, fx.width, fx.height); lastSpark = 0; }
      return;
    }
    const dt = Math.min(0.05, (now - (lastSpark || now)) / 1000);
    lastSpark = now;
    fxCtx.clearRect(0, 0, fx.width, fx.height);
    sparks = sparks.filter((p) => now - p.born < p.life);
    for (const p of sparks) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 120 * dt;
      p.vx *= 0.96; p.vy *= 0.96;
      const k = 1 - (now - p.born) / p.life;
      fxCtx.globalAlpha = k;
      if (p.flake) { drawFlake(p, k); continue; }
      fxCtx.fillStyle = `rgb(${p.hue})`;
      // звёздочка-крестик
      fxCtx.beginPath();
      const r = p.r * (0.6 + 0.4 * k);
      fxCtx.moveTo(p.x, p.y - r * 2); fxCtx.lineTo(p.x + r * 0.5, p.y - r * 0.5);
      fxCtx.lineTo(p.x + r * 2, p.y); fxCtx.lineTo(p.x + r * 0.5, p.y + r * 0.5);
      fxCtx.lineTo(p.x, p.y + r * 2); fxCtx.lineTo(p.x - r * 0.5, p.y + r * 0.5);
      fxCtx.lineTo(p.x - r * 2, p.y); fxCtx.lineTo(p.x - r * 0.5, p.y - r * 0.5);
      fxCtx.closePath(); fxCtx.fill();
    }
    fxCtx.globalAlpha = 1;
  }

  function drawFlake(p, k) {
    const r = p.r;
    p.rot += 0.02;
    fxCtx.strokeStyle = `rgb(${p.hue})`;
    fxCtx.lineWidth = Math.max(1.2, r * 0.18);
    fxCtx.lineCap = "round";
    fxCtx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = p.rot + (i * Math.PI) / 3, ca = Math.cos(a), sa = Math.sin(a);
      fxCtx.moveTo(p.x, p.y); fxCtx.lineTo(p.x + ca * r, p.y + sa * r);
      // веточки
      const bx = p.x + ca * r * 0.6, by = p.y + sa * r * 0.6;
      for (const s of [-1, 1]) {
        const b = a + s * 0.7;
        fxCtx.moveTo(bx, by); fxCtx.lineTo(bx + Math.cos(b) * r * 0.3, by + Math.sin(b) * r * 0.3);
      }
    }
    fxCtx.stroke();
  }

  /* Праздничный салют из снежинок («Ёлка полностью наряжена!»). */
  Ornaments.celebrate = function () {
    const s = Scene.scale, t = Slots.tree;
    const W = Scene.width, H = Scene.height;
    const centers = [
      [t.axis * W - H * 0.22, H * 0.3], [t.axis * W + H * 0.22, H * 0.25], [t.axis * W, H * 0.12],
    ];
    centers.forEach(([cx, cy], k) => {
      setTimeout(() => {
        const x = Scene.offsetX + cx * s, y = Scene.offsetY + cy * s;
        for (let i = 0; i < 22; i++) {
          const a = (i / 22) * Math.PI * 2 + Math.random() * 0.2;
          const v = (160 + Math.random() * 120) * s * 2;
          sparks.push({
            flake: true, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
            r: (7 + Math.random() * 7) * Math.max(0.7, s * 1.6), rot: Math.random() * 3,
            born: performance.now(), life: 1600 + Math.random() * 900,
            hue: Math.random() < 0.35 ? "255,226,150" : "255,255,255",
          });
        }
      }, k * 450);
    });
  };

  /* Рисует все шарики на холсте размером с картинку ёлки (для сохранения PNG). */
  Ornaments.drawTo = function (g) {
    const list = Ornaments.list.slice().sort((a, b) => a.cy - b.cy);
    for (const o of list) {
      const cv = o.el.firstChild;
      g.drawImage(cv, parseFloat(o.el.style.left), parseFloat(o.el.style.top),
        parseFloat(o.el.style.width), parseFloat(o.el.style.height));
    }
  };

  // ── Демо-рисунки (?demo=1) ──────────────────────────────────────
  /* «Детский» рисунок кодом: каракули, полоски, точки, звёздочки. */
  Ornaments.demoArt = function (seed) {
    const S = 512, c = document.createElement("canvas");
    c.width = c.height = S;
    const g = c.getContext("2d");
    let s = seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const palette = ["#e53935", "#fb8c00", "#fdd835", "#43a047", "#1e88e5", "#8e24aa", "#ec407a", "#00acc1", "#6d4c41"];
    const pick = () => palette[Math.floor(rnd() * palette.length)];
    g.save();
    g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); g.clip();
    g.lineCap = "round"; g.lineJoin = "round";
    const kind = seed % 4;
    if (kind === 0) {           // полоски
      for (let y = 40; y < S; y += 70 + rnd() * 30) {
        g.strokeStyle = pick(); g.lineWidth = 28 + rnd() * 20;
        g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= S; x += 40) g.lineTo(x, y + Math.sin(x / 50 + rnd()) * 12);
        g.stroke();
      }
    } else if (kind === 1) {    // горошек на фоне
      g.fillStyle = pick(); g.globalAlpha = 0.85; g.fillRect(0, 0, S, S); g.globalAlpha = 1;
      for (let i = 0; i < 22; i++) {
        g.fillStyle = pick();
        g.beginPath(); g.arc(rnd() * S, rnd() * S, 18 + rnd() * 26, 0, Math.PI * 2); g.fill();
      }
    } else if (kind === 2) {    // звезда и снежинки
      g.fillStyle = pick(); g.globalAlpha = 0.6; g.fillRect(0, 0, S, S); g.globalAlpha = 1;
      star(g, S / 2, S / 2, S * 0.3, S * 0.13, pick());
      for (let i = 0; i < 6; i++) star(g, rnd() * S, rnd() * S, 30, 12, pick());
    } else {                    // каракули
      for (let k = 0; k < 7; k++) {
        g.strokeStyle = pick(); g.lineWidth = 10 + rnd() * 16;
        g.beginPath();
        let x = rnd() * S, y = rnd() * S; g.moveTo(x, y);
        for (let i = 0; i < 14; i++) { x += (rnd() - 0.5) * 160; y += (rnd() - 0.5) * 160; g.lineTo(x, y); }
        g.stroke();
      }
    }
    g.restore();
    return c;
  };

  function star(g, x, y, R, r, color) {
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r : R;
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.closePath(); g.fill();
  }

  window.Ornaments = Ornaments;
})();
