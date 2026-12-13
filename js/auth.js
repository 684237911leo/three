/* Пароли: вход на доске и на телефоне.

   В коде нет самих паролей — только «проверочные отпечатки» (хеши SHA-256).
   Как поменять пароль: откройте pass.html, введите новый пароль —
   страница покажет строку, которую нужно вставить сюда вместо старой.

   Как устроено:
     ключ    K = SHA-256("yolka2-<доска|телефон>:" + пароль)
     отпечаток V = SHA-256("verify:" + K)   ← хранится здесь
   Телефон после ввода пароля отправляет доске свой ключ K по защищённому
   соединению, доска проверяет его по отпечатку V. Без пароля K не получить.

   Пароль запоминается только до закрытия вкладки (sessionStorage). */
(function () {
  "use strict";

  // ── Проверочные отпечатки паролей ───────────────────────────────
  const VERIFY = {
    board: "cfeef948f8450b3075e8acf155f538a8719ae2938d95d83b8795c11ee6b0f976",
    phone: "6f1dc48ff8f1c89ef2f6953052e5f9f07c4d66a2ca200087d10b03f945dfc4ae",
  };
  const MAX_TRIES = 5;          // после 5 ошибок — пауза
  const PAUSE_SEC = 30;

  // ── SHA-256 (свой — работает и без защищённого соединения) ──────
  const Kc = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function sha256(text) {
    const msg = new TextEncoder().encode(text);
    const len = msg.length, bitLen = len * 8;
    const n = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(n);
    buf.set(msg); buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(n - 8, Math.floor(bitLen / 0x100000000)); dv.setUint32(n - 4, bitLen >>> 0);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    const rotr = (x, r) => (x >>> r) | (x << (32 - r));
    for (let off = 0; off < n; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + Kc[i] + W[i]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const mj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return [...H].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
  }

  const keyFor = (kind, pw) => sha256(`yolka2-${kind}:${pw}`);
  const verifyKey = (kind, key) => typeof key === "string" && sha256("verify:" + key) === VERIFY[kind];

  function store(name, value) {
    try { if (value == null) sessionStorage.removeItem(name); else sessionStorage.setItem(name, value); }
    catch (e) { /* хранилище недоступно — просто спросим пароль снова */ }
  }
  function load(name) { try { return sessionStorage.getItem(name); } catch (e) { return null; } }

  const Auth = { keys: {} };

  /* Показывает экран пароля и ждёт верного ввода.
     kind: "board" — доска (экранные кнопки с цифрами), "phone" — телефон. */
  Auth.require = function (kind, opts) {
    opts = opts || {};
    const saved = load("yolka-key-" + kind);
    if (verifyKey(kind, saved)) { Auth.keys[kind] = saved; return Promise.resolve(saved); }

    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "lock lock-" + kind;
      wrap.innerHTML = `
        <form class="lock-card" autocomplete="off">
          <div class="lock-tree" aria-hidden="true"></div>
          <h1>${opts.title || "Ёлка из детских рисунков"}</h1>
          <p class="lock-sub">${opts.subtitle || "Введите пароль учителя"}</p>
          <input class="lock-input" type="password" inputmode="numeric" autocomplete="off"
                 aria-label="Пароль" maxlength="40" autofocus>
          <p class="lock-error" role="alert"></p>
          ${kind === "board" ? `<div class="keypad">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<button type="button" data-k="${d}">${d}</button>`).join("")}
            <button type="button" data-k="del" aria-label="Стереть"><svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 5H9l-6 7 6 7h12z"/><path d="M17 9l-6 6M11 9l6 6"/></svg></button>
            <button type="button" data-k="0">0</button>
            <button type="submit" class="keypad-ok">Войти</button>
          </div>` : `<button type="submit" class="btn btn-primary lock-go">Войти</button>`}
        </form>`;
      document.body.appendChild(wrap);
      const form = wrap.querySelector("form");
      const input = wrap.querySelector(".lock-input");
      const err = wrap.querySelector(".lock-error");
      let tries = 0, pausedUntil = 0;
      setTimeout(() => input.focus(), 50);

      wrap.querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => {
        if (b.dataset.k === "del") input.value = input.value.slice(0, -1);
        else input.value += b.dataset.k;
        err.textContent = "";
      }));
      input.addEventListener("input", () => (err.textContent = ""));

      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const now = Date.now();
        if (now < pausedUntil) {
          err.textContent = `Подождите ${Math.ceil((pausedUntil - now) / 1000)} сек. и попробуйте снова`;
          return;
        }
        const pw = input.value.trim();
        if (!pw) { err.textContent = "Введите пароль"; return; }
        const key = keyFor(kind, pw);
        if (verifyKey(kind, key)) {
          store("yolka-key-" + kind, key);
          Auth.keys[kind] = key;
          wrap.classList.add("lock-done");
          setTimeout(() => wrap.remove(), 400);
          resolve(key);
          return;
        }
        tries++;
        input.value = "";
        input.focus();
        form.classList.remove("shake"); void form.offsetWidth; form.classList.add("shake");
        if (tries >= MAX_TRIES) {
          tries = 0;
          pausedUntil = now + PAUSE_SEC * 1000;
          err.textContent = `Пароль не подошёл. Подождите ${PAUSE_SEC} секунд`;
        } else {
          err.textContent = "Пароль не подошёл. Попробуйте ещё раз";
        }
      });
    });
  };

  /* Проверка ключа телефона на доске. */
  Auth.checkPhoneKey = (key) => verifyKey("phone", key);

  /* Для pass.html: строка с отпечатком нового пароля. */
  Auth.makeVerify = (kind, pw) => sha256("verify:" + keyFor(kind, pw));
  Auth.sha256 = sha256;

  window.Auth = Auth;
})();
