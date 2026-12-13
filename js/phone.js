/* Страница телефона учителя: пароль → съёмка листа → проверка света
   и резкости → телефон сам вырезает шарик и показывает его на ёлке
   (с ползунком «Яркость рисунка») → отправка готового шарика на доску
   напрямую (WebRTC). */
(async function () {
  "use strict";

  // ── Параметры ───────────────────────────────────────────────────
  const SEND_TIMEOUT_MS = 40000;
  const DARK_LEVEL = 70;          // средняя яркость ниже — «темно»
  const BLUR_LEVEL = 14;          // резкость ниже — «размыто»

  const $ = (id) => document.getElementById(id);
  const steps = ["stepTake", "stepPreview", "stepSending", "stepDone", "stepNoRoom"];
  function show(id) { steps.forEach((s) => ($(s).hidden = s !== id)); window.scrollTo(0, 0); }
  function status(text, kind) {
    const el = $("status");
    el.textContent = text;
    el.className = "ph-status" + (kind ? " " + kind : "");
  }

  // ── Какая ёлка: из QR-кода, из памяти телефона или по коду ─────
  const ROOM_STORE = "yolka-room";   // телефон помнит только номер ёлки
  const validRoom = (r) => /^yolka-[a-z0-9]{6,24}$/.test(r || "");
  const remember = (r) => { try { localStorage.setItem(ROOM_STORE, r); } catch (e) { /* ignore */ } };
  const params = new URLSearchParams(location.search);
  let room = params.get("room");
  if (validRoom(room)) remember(room);
  else { try { room = localStorage.getItem(ROOM_STORE); } catch (e) { room = null; } }
  if (!validRoom(room)) room = null;

  const key = await Auth.require("phone", { subtitle: "Пароль для телефона учителя" });
  const cfg = await window.loadYolkaConfig();
  if (params.get("ps")) cfg.peerServer = params.get("ps");

  /* Форма «Код ёлки». Возвращает номер комнаты. */
  function askCode(prefill) {
    show("stepNoRoom");
    status("Нужен код ёлки", "warn");
    const input = $("codeInput"), err = $("codeErr");
    input.value = prefill || "";
    err.hidden = true;
    setTimeout(() => input.focus(), 50);
    return new Promise((resolve) => {
      const go = () => {
        const digits = input.value.replace(/\D/g, "");
        if (digits.length !== 8) {
          err.textContent = "Код — это 8 цифр. Он написан под QR-кодом на доске";
          err.hidden = false;
          input.focus();
          return;
        }
        $("codeGo").onclick = null; input.onkeydown = null;
        resolve("yolka-" + digits);
      };
      $("codeGo").onclick = go;
      input.onkeydown = (e) => { if (e.key === "Enter") go(); };
      input.oninput = () => {               // 1234 5678 — легче сверять с доской
        const d = input.value.replace(/\D/g, "").slice(0, 8);
        input.value = d.length > 4 ? d.slice(0, 4) + " " + d.slice(4) : d;
      };
    });
  }
  const codeOf = (r) => (/^yolka-(\d{8})$/.exec(r || "") || [])[1] || "";
  const fmtCode = (c) => (c ? c.slice(0, 4) + " " + c.slice(4) : "");

  if (!room) { room = await askCode(); remember(room); show("stepTake"); }

  // ── Связь с доской ──────────────────────────────────────────────
  let peer = null, conn = null, ready = false, backoff = 1500, retryTimer = 0;
  const waiting = new Map();   // id фото → обработчик ответа

  function peerOptions() {
    const o = { debug: 0 };
    const s = cfg.peerServer;
    if (s && s !== "default") {
      const m = /^(https?:\/\/)?([^:/]+)(?::(\d+))?(\/.*)?$/.exec(s);
      if (m) Object.assign(o, { host: m[2], port: +(m[3] || 443), path: m[4] || "/", secure: m[1] !== "http://" });
    }
    return o;
  }

  function connect() {
    clearTimeout(retryTimer);
    if (!window.Peer) { status("Нет связи. Проверьте интернет на телефоне", "warn"); return; }
    if (!navigator.onLine) { status("Нет интернета на телефоне", "warn"); scheduleRetry(); return; }
    status("Подключаюсь к ёлке…");
    try { if (peer) peer.destroy(); } catch (e) { /* ignore */ }
    ready = false;
    peer = new Peer(peerOptions());
    peer.on("open", () => {
      conn = peer.connect(room, { reliable: true, serialization: "binary" });
      conn.on("open", () => conn.send({ type: "hello", key }));
      conn.on("data", onData);
      conn.on("close", lost);
      conn.on("error", lost);
    });
    peer.on("error", (err) => {
      if (err && err.type === "peer-unavailable") {
        const c = codeOf(room);
        status(c ? `Ёлка с кодом ${fmtCode(c)} не найдена. Откройте ёлку на доске` : "Ёлка на доске не найдена. Проверьте, что ёлка открыта, или отсканируйте QR-код заново", "warn");
      } else {
        status("Связь с ёлкой потерялась. Подключаюсь снова…", "warn");
      }
      ready = false;
      scheduleRetry();
    });
    peer.on("disconnected", () => { if (!ready) scheduleRetry(); });
  }

  function lost() {
    if (!ready && conn && !conn.open) { /* ещё не подключились — ждём ошибку */ }
    ready = false;
    status("Связь с ёлкой потерялась. Подключаюсь снова…", "warn");
    // фото «в пути» считаем неотправленными
    waiting.forEach((fn) => fn({ ok: false, reason: "lost" }));
    waiting.clear();
    scheduleRetry();
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, backoff);
    backoff = Math.min(10000, backoff * 1.6);
  }

  function onData(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "welcome") {
      ready = true; backoff = 1500;
      status("Подключено к ёлке", "ok");
    } else if (msg.type === "denied") {
      ready = false;
      try { sessionStorage.removeItem("yolka-key-phone"); } catch (e) { /* ignore */ }
      status("Пароль не подошёл", "warn");
      setTimeout(() => location.reload(), 1500);
    } else if (msg.type === "done") {
      const fn = waiting.get(msg.id);
      if (fn) { waiting.delete(msg.id); fn(msg); }
    }
  }

  // другая ёлка (другая доска или код поменялся)
  $("otherTree").addEventListener("click", async () => {
    const r = await askCode(fmtCode(codeOf(room)));
    room = r; remember(room);
    show("stepTake");
    backoff = 1500;
    connect();
  });

  window.addEventListener("online", () => { if (!ready) connect(); });
  document.addEventListener("visibilitychange", () => {
    // телефон «просыпается» — проверяем связь
    if (!document.hidden && !ready) connect();
  });
  connect();

  // ── Фото → готовый шарик ────────────────────────────────────────
  /* Телефон сам вырезает шарик и показывает, каким он будет на ёлке.
     На доску уходит уже готовый рисунок — ровно то, что видно на экране. */
  let analysis = null, art = null, turn = 0, busy = false, again = false;
  let milky = null;   // фон шарика: null — как решила программа, true — белый, false — прозрачный

  // ветка ёлки для фона предпросмотра
  const treeImg = new Image();
  treeImg.src = cfg.treeImage || "assets/tree-plain.jpg";

  async function loadBitmap(file) {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch (e) {
      return await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = URL.createObjectURL(file);
      });
    }
  }

  /* Уменьшаем фото до photoMaxSidePx (быстрее) и оцениваем свет и резкость. */
  async function prepare(file) {
    const bmp = await loadBitmap(file);
    const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
    const k = Math.min(1, (cfg.photoMaxSidePx || 1600) / Math.max(w0, h0));
    const c = document.createElement("canvas");
    c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return { canvas: c, quality: measure(c) };
  }

  /* Яркость (среднее) и резкость (сильные перепады по Лапласу). */
  function measure(src) {
    const S = 360, k = S / Math.max(src.width, src.height);
    const w = Math.max(8, Math.round(src.width * k)), h = Math.max(8, Math.round(src.height * k));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(src, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const L = new Float32Array(w * h);
    let sum = 0;
    for (let i = 0; i < w * h; i++) { L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; sum += L[i]; }
    const lap = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      lap.push(Math.abs(4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w]));
    }
    lap.sort((a, b) => b - a);
    const top = lap.slice(0, Math.max(1, Math.floor(lap.length * 0.02)));
    const sharp = top.reduce((a, b) => a + b, 0) / top.length;
    return { bright: sum / (w * h), sharp };
  }

  const METHOD_NOTE = {
    "markers-noorient": "Не видно белого окошка в левом верхнем квадрате. Если рисунок лёг боком — нажмите «Повернуть».",
    circle: "Чёрные квадраты не найдены, шарик вырезан по кругу. Если вышло криво — переснимите так, чтобы все 4 квадрата были в кадре.",
    center: "Не нашёл ни квадратов, ни круга — вырезал середину фото. Лучше переснять так, чтобы все 4 квадрата были в кадре.",
  };

  async function onPicked(input) {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    show("stepSending");
    document.querySelector("#stepSending .ph-msg").textContent = "Вырезаю шарик…";
    try {
      const r = await prepare(file);
      analysis = await Cutout.analyze(r.canvas);
      turn = 0; milky = null;
      $("gain").value = analysis.autoGain;
      const q = $("quality");
      if (r.quality.bright < DARK_LEVEL) {
        q.textContent = "Темновато. Включите свет или сфотографируйте ещё раз";
        q.hidden = false;
      } else if (r.quality.sharp < BLUR_LEVEL) {
        q.textContent = "Фото размыто. Держите телефон ровно и сфотографируйте ещё раз";
        q.hidden = false;
      } else q.hidden = true;
      show("stepPreview");
      refresh();
    } catch (e) {
      console.warn(e);
      done(false, "Не получилось открыть фото. Попробуйте ещё раз");
    }
  }

  /* Пересчёт рисунка под текущую яркость (быстро) и перерисовка шарика. */
  function refresh() {
    if (!analysis) return;
    if (busy) { again = true; return; }
    busy = true;
    requestAnimationFrame(() => {
      try {
        const r = Cutout.finish(analysis, cfg, +$("gain").value, milky);
        $("bgMilk").setAttribute("aria-pressed", String(r.milky));
        $("bgClear").setAttribute("aria-pressed", String(!r.milky));
        art = rotated(r.canvas, turn);
        drawBall(art);
        const notes = [];
        if (r.empty) notes.push("Рисунок почти не виден. Сдвиньте ползунок «Яркость рисунка» вправо или переснимите при хорошем свете.");
        if (METHOD_NOTE[r.method]) notes.push(METHOD_NOTE[r.method]);
        $("cutInfo").textContent = notes.join(" ");
        $("cutInfo").hidden = !notes.length;
        $("send").textContent = r.empty ? "Всё равно отправить" : "Отправить на ёлку";
      } finally {
        busy = false;
        if (again) { again = false; refresh(); }
      }
    });
  }

  function rotated(src, quarter) {
    if (!quarter) return src;
    const c = document.createElement("canvas");
    c.width = src.height; c.height = src.width;
    const g = c.getContext("2d");
    g.translate(c.width / 2, c.height / 2);
    g.rotate(quarter * Math.PI / 2);
    g.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }

  /* Шарик на кусочке ёлки — как на доске. */
  function drawBall(artCanvas) {
    const cv = $("ball");
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.max(200, Math.round(cv.clientWidth * dpr)), H = Math.max(200, Math.round(cv.clientHeight * dpr));
    cv.width = W; cv.height = H;
    const g = cv.getContext("2d");
    const D = Math.min(W, H) * 0.52;
    if (treeImg.complete && treeImg.naturalWidth) {
      // участок середины ёлки; на нём шарик примерно в том же масштабе к веткам
      const iw = treeImg.naturalWidth, ih = treeImg.naturalHeight;
      const ballOnTree = ih * 0.79 * 0.065, crop = ballOnTree * (Math.min(W, H) / D);
      const cx = iw * 0.5, cy = ih * 0.52;
      g.save();
      g.filter = `blur(${Math.round(2 * dpr)}px)`;
      g.drawImage(treeImg, cx - crop * W / Math.min(W, H) / 2, cy - crop * H / Math.min(W, H) / 2,
        crop * W / Math.min(W, H), crop * H / Math.min(W, H), -8, -8, W + 16, H + 16);
      g.restore();
    } else {
      const gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
      gr.addColorStop(0, "#3b6a4a"); gr.addColorStop(1, "#1d3527");
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    const b = Ornaments.render(artCanvas, D);
    const top = H * 0.56 - b.centerY;
    g.drawImage(b.canvas, W / 2 - b.w / 2, top, b.w, b.h);
  }
  treeImg.onload = () => { if (art && !$("stepPreview").hidden) drawBall(art); };

  $("camera").addEventListener("change", (e) => onPicked(e.target));
  $("gallery").addEventListener("change", (e) => onPicked(e.target));
  $("retake").addEventListener("click", () => show("stepTake"));
  $("gain").addEventListener("input", refresh);
  $("rotate").addEventListener("click", () => { turn = (turn + 1) % 4; refresh(); });
  $("bgMilk").addEventListener("click", () => { milky = true; refresh(); });
  $("bgClear").addEventListener("click", () => { milky = false; refresh(); });
  window.addEventListener("resize", () => { if (art && !$("stepPreview").hidden) drawBall(art); });

  function toBlob(c) {
    return new Promise((res) => c.toBlob((b) => {
      if (b && b.type === "image/webp") res(b);
      else c.toBlob(res, "image/png");                   // Safari не умеет webp
    }, "image/webp", 0.92));
  }

  $("send").addEventListener("click", async () => {
    if (!art) return;
    if (!ready) {
      $("quality").textContent = "Нет связи с ёлкой. Подождите, подключаюсь…";
      $("quality").hidden = false;
      if (!retryTimer) connect();
      return;
    }
    show("stepSending");
    document.querySelector("#stepSending .ph-msg").textContent = "Отправляю на ёлку…";
    const id = Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const blob = await toBlob(art);
    const data = await blob.arrayBuffer();
    const answer = new Promise((resolve) => {
      waiting.set(id, resolve);
      setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); resolve({ ok: false, reason: "timeout" }); } }, SEND_TIMEOUT_MS);
    });
    try { conn.send({ type: "ball", id, mime: blob.type, data, method: analysis.method }); }
    catch (e) { waiting.delete(id); done(false, "Не получилось отправить. Попробуйте ещё раз", true); return; }
    const r = await answer;
    if (r.ok) done(true, "Готово! Смотрите на доску");
    else if (r.reason === "lost" || r.reason === "timeout") done(false, "Связь потерялась, шарик не дошёл. Отправьте ещё раз", true);
    else done(false, "Не получилось. Сфотографируйте лист ещё раз");
  });

  function done(ok, text, keepPhoto) {
    $("doneIcon").className = "ph-done-icon " + (ok ? "ok" : "bad");
    $("doneText").textContent = text;
    $("again").textContent = ok ? "Отправить ещё" : keepPhoto ? "Попробовать снова" : "Сфотографировать ещё раз";
    $("again").onclick = keepPhoto ? () => show("stepPreview") : () => show("stepTake");
    show("stepDone");
    if (ok && navigator.vibrate) navigator.vibrate(60);
  }
})();
