/* Логика доски: запуск сцены, мест и шариков, приём фото. */
(async function () {
  "use strict";
  const cfg = await window.loadYolkaConfig();
  window.YOLKA_CONFIG = cfg;
  await Scene.init(cfg);
  await Slots.init(cfg);
  Ornaments.init(Scene.stage, cfg);

  // ── Сообщения ───────────────────────────────────────────────────
  const toastEl = document.getElementById("toast");
  let toastTimer = 0;
  function toast(text, ms) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), ms || 4000);
  }

  // Журнал для учителя (как было вырезано каждое фото)
  const log = [];
  const METHOD_TEXT = {
    markers: "по четырём квадратам",
    "markers-noorient": "по квадратам (верх листа не найден)",
    circle: "по кругу",
    center: "по центру фото",
  };

  // ── Приём фото: обработка по очереди, чтобы не перегружать ноутбук ──
  let chain = Promise.resolve();
  function addPhoto(blob, source) {
    chain = chain.then(async () => {
      try {
        const r = await Cutout.process(blob, cfg);
        log.push({ time: new Date(), source, method: r.method, ms: r.ms });
        if (r.empty) {
          toast("Шарик получился слишком светлым. Попробуйте нарисовать ярче");
          return { ok: false, reason: "empty" };
        }
        Ornaments.add(r.canvas);
        return { ok: true, method: r.method };
      } catch (e) {
        console.warn(e);
        toast("Не получилось открыть фото. Попробуйте другое");
        return { ok: false, reason: "error" };
      }
    });
    return chain;
  }

  function addFiles(files) {
    const list = [...files].filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(f.name || ""));
    if (!list.length) { toast("Это не фото. Выберите картинку"); return; }
    list.forEach((f) => addPhoto(f, "file"));
  }

  // Перетаскивание файлов на доску
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; document.body.classList.add("dragging"); });
  window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging");
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });
  // Вставка из буфера обмена (Ctrl+V)
  window.addEventListener("paste", (e) => {
    const items = e.clipboardData ? [...e.clipboardData.items] : [];
    const files = items.filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter(Boolean);
    if (files.length) addFiles(files);
  });

  // Доступ для других частей (меню, телефон)
  window.Board = { cfg, toast, addPhoto, addFiles, log, METHOD_TEXT };

  const params = new URLSearchParams(location.search);

  // ── Тест-режим ?demo=1: 8 цветных шариков, появляются по очереди ──
  if (params.get("demo") === "1") {
    for (let i = 0; i < 8; i++) {
      setTimeout(() => Ornaments.add(Ornaments.demoArt(i + 1)), 400 + i * 450);
    }
  }
  // ?demo=all — сразу все места; ?demo=25 — сразу 25 шариков (проверить равномерность)
  const demoN = params.get("demo") === "all" ? Slots.points.length : parseInt(params.get("demo"), 10);
  if (demoN > 1) {
    for (let i = 0; i < demoN; i++) {
      Ornaments.add(Ornaments.demoArt(i + 1), { instant: true });
    }
  }
})();
