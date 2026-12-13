/* Меню учителя и окна подтверждения (без alert/confirm). */
(function () {
  "use strict";

  // ── Иконки (простые линии, одинаковый стиль) ────────────────────
  const ICONS = {
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    photo: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 8"/><path d="M17 2v6M14 5h6"/>',
    print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    save: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',
    fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    light: '<path d="M12 2l2.6 6.2L21 9l-5 4.3L17.5 20 12 16.6 6.5 20 8 13.3 3 9l6.4-.8z"/>',
    qr: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 20h2M20 14v2"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    volume: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9a4 4 0 010 6M19.5 6.5a8 8 0 010 11"/>',
    slots: '<circle cx="12" cy="5" r="2"/><circle cx="7" cy="13" r="2"/><circle cx="17" cy="13" r="2"/><circle cx="12" cy="20" r="2"/>',
  };
  function icon(name) {
    return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  }

  // ── Окно подтверждения ──────────────────────────────────────────
  /* Dialog.ask({title, text, ok, cancel, danger}) → Promise<boolean> */
  const Dialog = {
    ask(opts) {
      return new Promise((resolve) => {
        const wrap = document.createElement("div");
        wrap.className = "modal-wrap";
        wrap.innerHTML = `
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="mdTitle">
            <h2 id="mdTitle"></h2>
            <p class="modal-text"></p>
            <div class="modal-actions">
              <button class="btn" data-a="0"></button>
              <button class="btn ${opts.danger ? "btn-danger" : "btn-primary"}" data-a="1"></button>
            </div>
          </div>`;
        wrap.querySelector("h2").textContent = opts.title || "";
        wrap.querySelector(".modal-text").textContent = opts.text || "";
        wrap.querySelector('[data-a="0"]').textContent = opts.cancel || "Отмена";
        wrap.querySelector('[data-a="1"]').textContent = opts.ok || "Да";
        const done = (v) => { wrap.remove(); document.removeEventListener("keydown", onKey); resolve(v); };
        const onKey = (e) => { if (e.key === "Escape") done(false); };
        wrap.addEventListener("click", (e) => {
          const b = e.target.closest("[data-a]");
          if (b) done(b.dataset.a === "1");
          else if (e.target === wrap) done(false);
        });
        document.addEventListener("keydown", onKey);
        document.body.appendChild(wrap);
        wrap.querySelector('[data-a="0"]').focus();
      });
    },
  };

  // ── Меню ────────────────────────────────────────────────────────
  const Menu = { items: {}, el: null, open: false };

  /* Пункт меню. section: "main" (вверху) или "more". */
  Menu.add = function (id, iconName, label, onClick, opts) {
    opts = opts || {};
    const b = document.createElement("button");
    b.className = "menu-item" + (opts.primary ? " menu-item-primary" : "") + (opts.danger ? " menu-item-danger" : "") + (opts.gold ? " menu-item-gold" : "");
    b.innerHTML = icon(iconName) + '<span class="menu-label"></span><span class="menu-note"></span>';
    b.querySelector(".menu-label").textContent = label;
    b.addEventListener("click", () => {
      if (opts.keepOpen !== true) Menu.close();
      onClick();
    });
    const list = Menu.el.querySelector(opts.section === "more" ? ".menu-more" : ".menu-main");
    if (opts.before && Menu.items[opts.before]) list.insertBefore(b, Menu.items[opts.before]);
    else list.appendChild(b);
    Menu.items[id] = b;
    return b;
  };

  /* Ползунок громкости (0..1). */
  Menu.addSlider = function (id, label, value, onInput, opts) {
    opts = opts || {};
    const row = document.createElement("label");
    row.className = "menu-slider";
    row.innerHTML = `<span></span><input type="range" min="0" max="100" step="5">`;
    row.querySelector("span").textContent = label;
    const input = row.querySelector("input");
    input.value = Math.round(value * 100);
    input.setAttribute("aria-label", label);
    input.addEventListener("input", () => onInput(input.value / 100));
    Menu.el.querySelector(opts.section === "more" ? ".menu-more" : ".menu-main").appendChild(row);
    Menu.items[id] = row;
    return row;
  };

  Menu.setLabel = function (id, label, note) {
    const b = Menu.items[id];
    if (!b) return;
    if (label != null) b.querySelector(".menu-label").textContent = label;
    if (note != null) b.querySelector(".menu-note").textContent = note;
  };

  Menu.show = function () {
    Menu.open = true;
    Menu.el.classList.add("open");
    Menu.btn.setAttribute("aria-expanded", "true");
    if (Menu.onOpen) Menu.onOpen();
  };
  Menu.close = function () {
    Menu.open = false;
    Menu.el.classList.remove("open");
    Menu.btn.setAttribute("aria-expanded", "false");
  };

  Menu.init = function () {
    Menu.btn = document.createElement("button");
    Menu.btn.className = "menu-btn";
    Menu.btn.setAttribute("aria-label", "Меню");
    Menu.btn.setAttribute("aria-expanded", "false");
    Menu.btn.innerHTML = icon("menu");
    Menu.btn.addEventListener("click", () => (Menu.open ? Menu.close() : Menu.show()));

    Menu.el = document.createElement("aside");
    Menu.el.className = "menu";
    Menu.el.innerHTML = `
      <div class="menu-head">
        <span>Меню</span>
        <button class="menu-close" aria-label="Закрыть меню">${icon("close")}</button>
      </div>
      <div class="menu-scroll">
        <div class="menu-main"></div>
        <div class="menu-more"></div>
        <p class="menu-hint" hidden></p>
        <details class="menu-log">
          <summary>Как вырезаны фото</summary>
          <ol></ol>
        </details>
      </div>`;
    Menu.el.querySelector(".menu-close").addEventListener("click", Menu.close);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && Menu.open) Menu.close(); });
    // клик мимо меню закрывает его
    document.addEventListener("pointerdown", (e) => {
      if (Menu.open && !Menu.el.contains(e.target) && !Menu.btn.contains(e.target) && !e.target.closest(".modal-wrap")) Menu.close();
    });
    document.body.append(Menu.btn, Menu.el);
  };

  /* Мягкая подсказка внизу меню (например, «нет интернета»). */
  Menu.hint = function (text) {
    const p = Menu.el.querySelector(".menu-hint");
    p.textContent = text || "";
    p.hidden = !text;
  };

  /* Журнал: как вырезано каждое фото (видит только учитель). */
  Menu.setLog = function (entries, names) {
    const ol = Menu.el.querySelector(".menu-log ol");
    ol.innerHTML = "";
    entries.slice(-12).reverse().forEach((e) => {
      const li = document.createElement("li");
      const t = e.time.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
      li.textContent = `${t} — ${names[e.method] || e.method}${e.empty ? " (слишком светлый)" : ""}`;
      if (e.method === "center" || e.method === "circle") li.className = "warn";
      ol.appendChild(li);
    });
    Menu.el.querySelector(".menu-log").hidden = !entries.length;
  };

  window.Menu = Menu;
  window.Dialog = Dialog;
  window.uiIcon = icon;
})();
