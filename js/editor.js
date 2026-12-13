/* Редактор мест на ёлке (меню → «Настроить места на ёлке»).
   Нажать на ёлку — новое место; перетащить кружок — передвинуть;
   выбрать кружок и «Удалить место». Красный кружок — задевает соседа.
   «Сохранить» запоминает места на этом компьютере (только координаты точек,
   никаких рисунков) и позволяет скачать slots.json для другого компьютера. */
(function () {
  "use strict";

  const STORE = "yolka-slots";
  const Editor = { active: false };
  let pts = [], sel = -1, layer = null, bar = null, drag = null;

  /* Места, сохранённые раньше на этом компьютере (или null). */
  Editor.loadSaved = function () {
    try {
      const j = JSON.parse(localStorage.getItem(STORE) || "null");
      if (j && Array.isArray(j.points) && j.points.length) return j.points;
    } catch (e) { /* хранилище недоступно */ }
    return null;
  };

  Editor.open = function () {
    if (Editor.active) return;
    Editor.active = true;
    Menu.close();
    pts = Slots.points.map((p) => ({ x: p.x, y: p.y }));
    sel = -1;
    document.body.classList.add("editing");

    layer = document.createElement("div");
    layer.className = "edit-layer";
    Scene.stage.appendChild(layer);

    bar = document.createElement("div");
    bar.className = "edit-bar";
    bar.innerHTML = `
      <div class="edit-title">Места на ёлке: <b class="edit-count"></b></div>
      <p class="edit-help">Нажмите на ёлку — новое место. Перетащите кружок — передвинуть.
        Красный кружок задевает соседний.</p>
      <div class="edit-btns">
        <button class="btn btn-primary" data-a="save">Сохранить</button>
        <button class="btn" data-a="cancel">Отмена</button>
        <button class="btn" data-a="del" disabled>Удалить место</button>
        <button class="btn" data-a="reset">Стандартные места</button>
        <button class="btn" data-a="file">Скачать slots.json</button>
      </div>`;
    bar.addEventListener("click", onBar);
    document.body.appendChild(bar);

    Scene.stage.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    render();
  };

  function close() {
    Editor.active = false;
    document.body.classList.remove("editing");
    layer.remove(); bar.remove();
    Scene.stage.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
  }

  async function onBar(e) {
    const b = e.target.closest("[data-a]");
    if (!b) return;
    const a = b.dataset.a;
    if (a === "cancel") close();
    else if (a === "del" && sel >= 0) { pts.splice(sel, 1); sel = -1; render(); }
    else if (a === "reset") {
      const yes = await Dialog.ask({ title: "Вернуть стандартные места?", text: "Ваши изменения мест пропадут.", ok: "Да, вернуть" });
      if (yes) { pts = Slots.BUILTIN.map((p) => ({ x: p.x, y: p.y })); sel = -1; render(); }
    } else if (a === "file") download();
    else if (a === "save") save();
  }

  function save() {
    const isBuiltin = pts.length === Slots.BUILTIN.length &&
      pts.every((p, i) => p.x === Slots.BUILTIN[i].x && p.y === Slots.BUILTIN[i].y);
    try {
      if (isBuiltin) localStorage.removeItem(STORE);
      else localStorage.setItem(STORE, JSON.stringify({ points: pts }));
    } catch (e) {
      Board.toast("Места применены, но запомнить их на этом компьютере не получилось");
    }
    Slots.points = pts.map((p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) }));
    Slots.source = isBuiltin ? "builtin" : "editor";
    Ornaments.relayout();
    close();
    Board.toast(`Места сохранены: ${pts.length}`);
    Board.updateMenu();
  }

  function download() {
    const data = JSON.stringify({ points: pts.map((p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) })) }, null, 1);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    a.download = "slots.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ── Мышь и касание ──────────────────────────────────────────────
  function hit(x, y) {
    const W = Scene.width, H = Scene.height;
    for (let i = pts.length - 1; i >= 0; i--) {
      const r = Slots.diameterAt(pts[i].y, H) / 2;
      if (Math.hypot(pts[i].x * W - x, pts[i].y * H - y) <= r) return i;
    }
    return -1;
  }

  function onDown(e) {
    if (!Editor.active) return;
    e.preventDefault();
    const p = Scene.toStage(e.clientX, e.clientY);
    let i = hit(p.x, p.y);
    if (i < 0) {
      pts.push({ x: p.x / Scene.width, y: p.y / Scene.height });
      i = pts.length - 1;
    }
    sel = i;
    drag = { id: e.pointerId };
    render();
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id || sel < 0) return;
    const p = Scene.toStage(e.clientX, e.clientY);
    pts[sel].x = Math.max(0, Math.min(1, p.x / Scene.width));
    pts[sel].y = Math.max(0, Math.min(1, p.y / Scene.height));
    render();
  }
  function onUp() { drag = null; }

  function render() {
    const W = Scene.width, H = Scene.height;
    layer.innerHTML = "";
    pts.forEach((p, i) => {
      const D = Slots.diameterAt(p.y, H);
      const bad = pts.some((q, j) => j !== i &&
        Math.hypot((p.x - q.x) * W, (p.y - q.y) * H) < (D + Slots.diameterAt(q.y, H)) / 2 * 1.05);
      const d = document.createElement("div");
      d.className = "edit-pt" + (i === sel ? " sel" : "") + (bad ? " bad" : "");
      Object.assign(d.style, { left: p.x * W - D / 2 + "px", top: p.y * H - D / 2 + "px", width: D + "px", height: D + "px", fontSize: D * 0.38 + "px" });
      d.textContent = i + 1;
      layer.appendChild(d);
    });
    bar.querySelector(".edit-count").textContent = pts.length;
    bar.querySelector('[data-a="del"]').disabled = sel < 0;
  }

  window.Editor = Editor;
})();
