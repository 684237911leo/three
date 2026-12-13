/* Связь доски с телефоном учителя (нужен интернет).
   Доска создаёт «комнату» через публичный сервер PeerJS и показывает QR-код
   на phone.html?room=… и «код ёлки» из 8 цифр. Код постоянный для этого
   компьютера: телефон (или приложение на телефоне) вводит его один раз
   и дальше подключается сам. Фото идёт НАПРЯМУЮ с телефона на доску
   (WebRTC, шифрование DTLS) и нигде не сохраняется. Телефон сначала
   доказывает, что знает пароль, — без этого доска фото не принимает.
   Без интернета всё это тихо выключается, а в меню появляется подсказка. */
(function () {
  "use strict";

  const RETRY_OFFLINE_MS = 15000;   // как часто пробовать снова без интернета
  const CODE_STORE = "yolka-code";  // код ёлки этого компьютера (только номер, никаких рисунков)
  const ID_TRIES = 6;               // сколько раз ждать, пока сервер отпустит код после перезагрузки

  const Link = { online: false, phones: new Set(), qrVisible: true, url: "", code: "" };
  let peer = null, cfg = null, roomId = "", qrCard = null, retryTimer = 0, idTries = 0;

  function randomId(n) {
    const abc = "abcdefghijkmnpqrstuvwxyz23456789";
    const a = new Uint32Array(n);
    crypto.getRandomValues(a);
    return [...a].map((x) => abc[x % abc.length]).join("");
  }
  function ls(name, value) {
    try { if (value === undefined) return localStorage.getItem(name); localStorage.setItem(name, value); }
    catch (e) { return null; }
  }
  /* 8 случайных цифр, первая не ноль. */
  function newCode() {
    const a = new Uint32Array(8);
    crypto.getRandomValues(a);
    return [...a].map((x, i) => (i === 0 ? 1 + (x % 9) : x % 10)).join("");
  }

  /* Настройки сервера PeerJS: "default" — публичный, иначе "host:port/path". */
  function peerOptions() {
    const o = { debug: 0 };
    const s = cfg.peerServer;
    if (s && s !== "default") {
      const m = /^(https?:\/\/)?([^:/]+)(?::(\d+))?(\/.*)?$/.exec(s);
      if (m) Object.assign(o, { host: m[2], port: +(m[3] || 443), path: m[4] || "/", secure: m[1] !== "http://" });
    }
    return o;
  }

  /* Адрес страницы телефона. С диска (file://) — адрес сайта из настроек. */
  function phoneUrl() {
    const base = /^https?:$/.test(location.protocol) ? location.href : cfg.publicUrl;
    const u = new URL("phone.html", base);
    u.searchParams.set("room", roomId);
    if (cfg.peerServer && cfg.peerServer !== "default") u.searchParams.set("ps", cfg.peerServer);
    return u.toString();
  }

  Link.init = function (config) {
    cfg = config;
    if (!window.Peer) { setOffline("no-lib"); return; }
    let code = ls(CODE_STORE);
    if (!/^\d{8}$/.test(code || "")) { code = newCode(); ls(CODE_STORE, code); }
    Link.code = code;
    roomId = "yolka-" + code;
    buildQrCard();
    start();
    window.addEventListener("online", () => { if (!Link.online) restart(0); });
    window.addEventListener("offline", () => setOffline("offline"));
  };

  function start() {
    clearTimeout(retryTimer);
    try { peer = new Peer(roomId, peerOptions()); }
    catch (e) { setOffline("error"); retryLater(); return; }
    peer.on("open", () => {
      idTries = 0;
      Link.online = true;
      Link.url = phoneUrl();
      drawQr(Link.url);
      showQr(Link.qrVisible);
      Menu.hint(null);
      Link.onChange && Link.onChange();
    });
    peer.on("connection", handlePhone);
    peer.on("disconnected", () => {
      // связь с сервером пропала; уже подключённые телефоны продолжают работать
      if (!peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch (e) { restart(2000); } }, 2000);
    });
    peer.on("error", (err) => {
      const t = err && err.type;
      if (t === "unavailable-id") {
        // после обновления страницы код ещё «занят» несколько секунд; если занят
        // долго — ёлка открыта во второй вкладке: тогда эта вкладка берёт
        // временный номер (работает только по QR-коду)
        if (++idTries > ID_TRIES) { roomId = "yolka-t" + randomId(14); Link.code = ""; idTries = 0; }
        restart(3000);
      } else if (t === "peer-unavailable" || t === "webrtc") {
        // ошибка отдельного соединения — не страшно
      } else {
        setOffline(t || "error");
        retryLater();
      }
    });
  }

  function restart(ms) {
    try { if (peer) peer.destroy(); } catch (e) { /* ignore */ }
    peer = null;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(start, ms);
  }
  function retryLater() { restart(RETRY_OFFLINE_MS); }

  function setOffline(reason) {
    Link.online = false;
    showQr(false, true);
    const text = reason === "no-lib"
      ? "Передача фото с телефона не загрузилась. Добавляйте фото через «Добавить фото из файла»."
      : "Нет интернета — передача фото с телефона выключена. Добавляйте фото через «Добавить фото из файла». Как только интернет появится, QR-код вернётся сам.";
    if (window.Menu && Menu.el) Menu.hint(text);
    Link.onChange && Link.onChange();
  }

  // ── Телефоны ────────────────────────────────────────────────────
  function handlePhone(conn) {
    let authed = false;
    const send = (m) => { try { conn.send(m); } catch (e) { /* соединение закрылось */ } };
    conn.on("data", async (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "hello") {
        if (Auth.checkPhoneKey(msg.key)) {
          authed = true;
          Link.phones.add(conn);
          send({ type: "welcome" });
          Link.onChange && Link.onChange();
        } else {
          send({ type: "denied" });
          setTimeout(() => conn.close(), 500);
        }
        return;
      }
      if (msg.type === "photo") {
        if (!authed) { send({ type: "denied" }); return; }
        const data = msg.data;
        if (!data || !(data.byteLength > 0) || data.byteLength > 15e6) {
          send({ type: "done", id: msg.id, ok: false, reason: "error" });
          return;
        }
        const r = await Board.addPhoto(new Blob([data], { type: msg.mime || "image/jpeg" }), "phone");
        send({ type: "done", id: msg.id, ok: !!(r && r.ok), reason: r && r.reason });
        return;
      }
      // готовый шарик: телефон уже вырезал рисунок и показал его учителю
      if (msg.type === "ball") {
        if (!authed) { send({ type: "denied" }); return; }
        const data = msg.data;
        const mime = msg.mime === "image/webp" ? "image/webp" : "image/png";
        if (!data || !(data.byteLength > 0) || data.byteLength > 8e6) {
          send({ type: "done", id: msg.id, ok: false, reason: "error" });
          return;
        }
        const r = await Board.addBall(new Blob([data], { type: mime }), "phone", msg.method);
        send({ type: "done", id: msg.id, ok: !!(r && r.ok), reason: r && r.reason });
      }
    });
    const gone = () => { Link.phones.delete(conn); Link.onChange && Link.onChange(); };
    conn.on("close", gone);
    conn.on("error", gone);
  }

  // ── QR-код ──────────────────────────────────────────────────────
  function buildQrCard() {
    qrCard = document.createElement("div");
    qrCard.className = "qr-card";
    qrCard.hidden = true;
    qrCard.innerHTML = `
      <button class="qr-hide" aria-label="Скрыть QR-код">${uiIcon("close")}</button>
      <div class="qr-code"></div>
      <div class="qr-caption">Телефон учителя</div>
      <div class="qr-pin" title="Код ёлки — для приложения на телефоне"></div>`;
    qrCard.querySelector(".qr-hide").addEventListener("click", () => Link.toggleQr(false));
    document.body.appendChild(qrCard);
  }

  function drawQr(text) {
    const pin = qrCard.querySelector(".qr-pin");
    pin.textContent = Link.code ? "код " + Link.code.slice(0, 4) + " " + Link.code.slice(4) : "";
    pin.hidden = !Link.code;
    if (!window.qrcode) return;
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const n = q.getModuleCount(), pad = 2;
    let path = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) path += `M${c + pad} ${r + pad}h1v1h-1z`;
    qrCard.querySelector(".qr-code").innerHTML =
      `<svg viewBox="0 0 ${n + pad * 2} ${n + pad * 2}" shape-rendering="crispEdges" aria-label="QR-код для телефона">
        <rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#111"/></svg>`;
  }

  function showQr(show, force) {
    if (!qrCard) return;
    qrCard.hidden = !(show && Link.online);
    if (!force && Link.onChange) Link.onChange();
  }

  Link.toggleQr = function (show) {
    Link.qrVisible = show == null ? !Link.qrVisible : show;
    showQr(Link.qrVisible);
  };

  window.Link = Link;
})();
