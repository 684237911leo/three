/* Логика доски: запуск сцены, мест и шариков, приём фото. */
(async function () {
  "use strict";
  await Auth.require("board");          // пароль учителя (до закрытия вкладки)
  const cfg = await window.loadYolkaConfig();
  window.YOLKA_CONFIG = cfg;
  await Scene.init(cfg);
  Slots.editorPoints = Editor.loadSaved();   // места, расставленные учителем раньше
  await Slots.init(cfg);
  Ornaments.init(Scene.stage, cfg);
  Lights.init();
  Sound.init(cfg);
  Ornaments.onLand = () => Sound.land();
  Ornaments.onTap = () => Sound.tap();
  Lights.onStar = () => Sound.star();

  // ── Сообщения ───────────────────────────────────────────────────
  const toastEl = document.getElementById("toast");
  const toastQueue = [];
  let toastBusy = false;
  /* Сообщения показываются по очереди, чтобы ни одно не потерялось. */
  function toast(text, ms) {
    if (toastQueue.some((t) => t.text === text)) return;
    toastQueue.push({ text, ms: ms || 4000 });
    if (!toastBusy) nextToast();
  }
  function nextToast() {
    const t = toastQueue.shift();
    if (!t) { toastBusy = false; return; }
    toastBusy = true;
    toastEl.textContent = t.text;
    toastEl.classList.add("show");
    setTimeout(() => {
      toastEl.classList.remove("show");
      setTimeout(nextToast, 350);
    }, toastQueue.length ? Math.min(t.ms, 2500) : t.ms);
  }

  // Журнал для учителя (как было вырезано каждое фото)
  const log = [];
  const METHOD_TEXT = {
    markers: "по четырём квадратам",
    "markers-noorient": "по квадратам (верх листа не найден)",
    circle: "по кругу",
    center: "по центру фото",
    phone: "на телефоне",
  };

  // ── Приём фото: обработка по очереди, чтобы не перегружать ноутбук ──
  let chain = Promise.resolve();
  function addPhoto(blob, source) {
    chain = chain.then(async () => {
      try {
        const r = await Cutout.process(blob, cfg);
        log.push({ time: new Date(), source, method: r.method, ms: r.ms, empty: r.empty });
        Menu.setLog(log, METHOD_TEXT);
        if (r.empty) {
          toast("Шарик получился слишком светлым. Попробуйте нарисовать ярче");
          return { ok: false, reason: "empty" };
        }
        Ornaments.add(r.canvas);
        updateMenu();
        return { ok: true, method: r.method };
      } catch (e) {
        console.warn(e);
        toast("Не получилось открыть фото. Попробуйте другое");
        return { ok: false, reason: "error" };
      }
    });
    return chain;
  }

  /* Готовый шарик с телефона (картинка с прозрачностью): только повесить. */
  function addBall(blob, source, method) {
    chain = chain.then(async () => {
      try {
        const bmp = await createImageBitmap(blob);
        const w = bmp.width, h = bmp.height;
        if (w < 64 || h < 64 || w > 2048 || h > 2048) { bmp.close(); throw new Error("bad size"); }
        const c = document.createElement("canvas");
        c.width = c.height = Cutout.OUT;
        c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
        bmp.close();
        log.push({ time: new Date(), source, method: METHOD_TEXT[method] ? method : "phone", ms: 0, empty: false });
        Menu.setLog(log, METHOD_TEXT);
        Ornaments.add(c);
        updateMenu();
        return { ok: true };
      } catch (e) {
        console.warn(e);
        toast("Шарик с телефона не открылся. Отправьте ещё раз");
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

  // ── Ёлка заполнена ──────────────────────────────────────────────
  Ornaments.onFull = (queued) => {
    if (queued === 0) {
      toast("Ёлка полностью наряжена!", 5000);
      Ornaments.celebrate();
      Sound.fanfare();
    } else {
      toast(`Ёлка наряжена. Рисунок ждёт свободного места (в очереди: ${queued})`, 5000);
    }
    updateMenu();
  };

  // ── Меню учителя ────────────────────────────────────────────────
  Menu.init();
  const fileInput = document.getElementById("fileInput");
  fileInput.addEventListener("change", () => { if (fileInput.files.length) addFiles(fileInput.files); fileInput.value = ""; });

  Menu.add("light", "light", "Зажечь ёлку", () => {
    Lights.toggle();
    if (Lights.on) Sound.lightUp(3.2); else Sound.lightOff();
  }, { gold: true });
  Menu.add("file", "photo", "Добавить фото из файла", () => fileInput.click(), { primary: true });
  Menu.add("print", "print", "Распечатать лист с шариком", () => window.open("print.html", "_blank"));
  Menu.add("undo", "undo", "Убрать последнюю игрушку", () => {
    if (!Ornaments.removeLast()) toast("На ёлке пока нет игрушек");
    updateMenu();
  });
  Menu.add("save", "save", "Сохранить ёлку как картинку", saveTree);
  Menu.add("clear", "trash", "Очистить ёлку", async () => {
    if (!Ornaments.list.length && !Ornaments.queue.length) { toast("Ёлка и так пустая"); return; }
    const yes = await Dialog.ask({
      title: "Очистить ёлку?",
      text: "Все игрушки исчезнут с ёлки. Вернуть их будет нельзя.",
      ok: "Да, очистить", cancel: "Отмена", danger: true,
    });
    if (yes) { Ornaments.clear(); updateMenu(); }
  }, { danger: true });
  Menu.add("qr", "qr", "Скрыть QR-код", () => Link.toggleQr(), { section: "more" });
  Menu.add("music", "music", "Музыка", () => { Sound.setMusicOn(!Sound.musicOn); updateMenu(); }, { section: "more", keepOpen: true });
  Menu.addSlider("musicVol", "Громкость музыки", Sound.musicVol, (v) => Sound.setMusicVolume(v), { section: "more" });
  Menu.addSlider("sfxVol", "Громкость звонов", Sound.sfxVol, (v) => Sound.setSfxVolume(v), { section: "more" });
  Menu.add("mute", "volume", "Выключить звук", () => { Sound.setMuted(!Sound.muted); updateMenu(); }, { section: "more", keepOpen: true });
  Menu.add("full", "fullscreen", "Полный экран", toggleFullscreen, { section: "more" });
  Menu.add("slots", "slots", "Настроить места на ёлке", () => Editor.open(), { section: "more" });
  document.addEventListener("fullscreenchange", updateMenu);

  function updateMenu() {
    const n = Ornaments.list.length, q = Ornaments.queue.length;
    Menu.setLabel("clear", null, n ? `${n}${q ? " + " + q + " ждут" : ""}` : "");
    Menu.setLabel("full", document.fullscreenElement ? "Выйти из полного экрана" : "Полный экран");
    Menu.setLabel("light", Lights.on ? "Погасить ёлку" : "Зажечь ёлку");
    Menu.items.qr.hidden = !Link.online;
    Menu.setLabel("slots", null, Slots.source === "editor" ? `свои: ${Slots.points.length}` : `${Slots.points.length}`);
    Menu.setLabel("music", Sound.musicOn ? "Музыка: включена" : "Музыка: выключена");
    Menu.setLabel("mute", Sound.muted ? "Включить звук" : "Выключить весь звук");
    Menu.setLabel("qr", Link.qrVisible ? "Скрыть QR-код" : "Показать QR-код",
      Link.phones.size ? `телефонов: ${Link.phones.size}` : "");
  }
  Menu.onOpen = updateMenu;

  // Телефон учителя по QR-коду (если есть интернет)
  Link.onChange = updateMenu;
  Link.init(cfg);

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else (document.documentElement.requestFullscreen || (() => Promise.reject()))
      .call(document.documentElement).catch(() => toast("Полный экран: нажмите клавишу F11"));
  }

  /* Сохранение ёлки картинкой: ёлка + шарики (+ гирлянда и звезда, если горят). */
  async function saveTree() {
    try {
      const c = document.createElement("canvas");
      c.width = Scene.width; c.height = Scene.height;
      const g = c.getContext("2d");
      g.drawImage(Scene.treeImg, 0, 0, c.width, c.height);
      if (Scene.drawExtrasBelow) Scene.drawExtrasBelow(g);
      Ornaments.drawTo(g);
      if (Scene.drawExtrasAbove) Scene.drawExtrasAbove(g);
      const blob = await new Promise((res) => c.toBlob(res, "image/png"));
      if (!blob) throw new Error("no blob");
      const a = document.createElement("a");
      const d = new Date();
      a.download = `yolka-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.png`;
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      toast("Картинка ёлки сохранена в «Загрузки»");
    } catch (e) {
      console.warn(e);
      toast("Не получилось сохранить картинку. Попробуйте открыть игру через сайт");
    }
  }

  // ── Ёлка живёт только на время урока: спросить перед уходом ─────
  window.addEventListener("beforeunload", (e) => {
    if (Ornaments.list.length || Ornaments.queue.length) { e.preventDefault(); e.returnValue = ""; }
  });

  // Доступ для других частей (телефон, зажигание ёлки, музыка)
  window.Board = { cfg, toast, addPhoto, addBall, addFiles, log, METHOD_TEXT, updateMenu };

  const params = new URLSearchParams(location.search);

  // ── Тест-режим ?demo=1: 8 цветных шариков, появляются по очереди ──
  if (params.get("demo") === "1") {
    for (let i = 0; i < 8; i++) {
      setTimeout(() => Ornaments.add(Ornaments.demoArt(i + 1)), 400 + i * 450);
    }
  }
  // ?lit=1 — сразу зажечь ёлку (для проверки)
  if (params.get("lit") === "1") setTimeout(() => Lights.set(true), 300);

  // ?demo=all — сразу все места; ?demo=25 — сразу 25 шариков (проверить равномерность)
  const demoN = params.get("demo") === "all" ? Slots.points.length : parseInt(params.get("demo"), 10);
  if (demoN > 1) {
    for (let i = 0; i < demoN; i++) {
      Ornaments.add(Ornaments.demoArt(i + 1), { instant: true });
    }
  }
})();
