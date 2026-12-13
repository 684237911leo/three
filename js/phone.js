/* Страница телефона учителя: пароль → съёмка листа → проверка света
   и резкости → сжатие → отправка на доску напрямую (WebRTC). */
(async function () {
  "use strict";

  // ── Параметры ───────────────────────────────────────────────────
  const JPEG_QUALITY = 0.85;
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

  const params = new URLSearchParams(location.search);
  const room = params.get("room");
  if (!room) { show("stepNoRoom"); status("Нет QR-кода", "warn"); return; }

  const key = await Auth.require("phone", { subtitle: "Пароль для телефона учителя" });
  const cfg = await window.loadYolkaConfig();
  if (params.get("ps")) cfg.peerServer = params.get("ps");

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
        status("Ёлка на доске не найдена. Проверьте, что ёлка открыта, или отсканируйте QR-код заново", "warn");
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

  window.addEventListener("online", () => { if (!ready) connect(); });
  document.addEventListener("visibilitychange", () => {
    // телефон «просыпается» — проверяем связь
    if (!document.hidden && !ready) connect();
  });
  connect();

  // ── Фото ────────────────────────────────────────────────────────
  let photoBlob = null;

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

  /* Сжатие до photoMaxSidePx и JPEG 0.85, плюс оценка света и резкости. */
  async function prepare(file) {
    const bmp = await loadBitmap(file);
    const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
    const k = Math.min(1, (cfg.photoMaxSidePx || 1600) / Math.max(w0, h0));
    const c = document.createElement("canvas");
    c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    const g = c.getContext("2d");
    g.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", JPEG_QUALITY));
    return { blob, quality: measure(c) };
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

  async function onPicked(input) {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    show("stepSending");
    document.querySelector("#stepSending .ph-msg").textContent = "Готовлю фото…";
    try {
      const r = await prepare(file);
      photoBlob = r.blob;
      $("preview").src = URL.createObjectURL(photoBlob);
      const q = $("quality");
      if (r.quality.bright < DARK_LEVEL) {
        q.textContent = "Темновато. Включите свет или сфотографируйте ещё раз";
        q.hidden = false;
      } else if (r.quality.sharp < BLUR_LEVEL) {
        q.textContent = "Фото размыто. Держите телефон ровно и сфотографируйте ещё раз";
        q.hidden = false;
      } else q.hidden = true;
      $("send").textContent = q.hidden ? "Отправить на ёлку" : "Всё равно отправить";
      show("stepPreview");
    } catch (e) {
      done(false, "Не получилось открыть фото. Попробуйте ещё раз");
    }
  }
  $("camera").addEventListener("change", (e) => onPicked(e.target));
  $("gallery").addEventListener("change", (e) => onPicked(e.target));
  $("retake").addEventListener("click", () => show("stepTake"));

  $("send").addEventListener("click", async () => {
    if (!photoBlob) return;
    if (!ready) {
      $("quality").textContent = "Нет связи с ёлкой. Подождите, подключаюсь…";
      $("quality").hidden = false;
      if (!retryTimer) connect();
      return;
    }
    show("stepSending");
    document.querySelector("#stepSending .ph-msg").textContent = "Отправляю на ёлку…";
    const id = Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const data = await photoBlob.arrayBuffer();
    const answer = new Promise((resolve) => {
      waiting.set(id, resolve);
      setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); resolve({ ok: false, reason: "timeout" }); } }, SEND_TIMEOUT_MS);
    });
    try { conn.send({ type: "photo", id, mime: "image/jpeg", data }); }
    catch (e) { waiting.delete(id); done(false, "Не получилось отправить. Попробуйте ещё раз"); return; }
    const r = await answer;
    if (r.ok) done(true, "Готово! Смотрите на доску");
    else if (r.reason === "empty") done(false, "Шарик получился слишком светлым. Попробуйте нарисовать ярче");
    else if (r.reason === "lost" || r.reason === "timeout") done(false, "Связь потерялась, фото не дошло. Отправьте ещё раз", true);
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
