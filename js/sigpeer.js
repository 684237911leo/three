/* Связь телефона с доской без сервера PeerJS.
   Доске и телефону нужно только «познакомиться»: обменяться короткими
   служебными записками (SDP и ICE). Для этого используются сразу несколько
   общедоступных серверов (MQTT emqx, MQTT hivemq, ntfy.sh): записка уходит во
   все, хватает любого работающего. Записки зашифрованы (AES-GCM) ключом из
   кода ёлки, адрес «комнаты» на серверах — хеш, а не сам код.
   Само фото идёт НАПРЯМУЮ с телефона на доску (WebRTC, шифрование DTLS)
   и нигде не сохраняется.
   Снаружи этот файл выглядит как маленькая часть PeerJS: new Peer(id),
   peer.on("open"|"connection"|"error"), peer.connect(id), conn.send(obj),
   conn.on("open"|"data"|"close"|"error") — поэтому link.js и phone.js
   почти не поменялись. */
(function () {
  "use strict";

  let CHANNELS = [
    { kind: "mqtt", url: "wss://broker.emqx.io:8084/mqtt" },
    { kind: "mqtt", url: "wss://broker.hivemq.com:8884/mqtt" },
    { kind: "ntfy", url: "https://ntfy.sh" },
  ];
  try { const t = JSON.parse(localStorage.getItem("yolka-sig-test") || "null"); if (Array.isArray(t)) CHANNELS = t; } catch (e) { /* нет */ }
  const ICE = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "turn:eu-0.turn.peerjs.com:3478", username: "peerjs", credential: "peerjsp" },
  ];
  const OPEN_TIMEOUT_MS = 12000;   // ни один сервер не ответил — «нет связи»
  const PROBE_MS = 2500;           // ждём, не занят ли код другой вкладкой
  const ANSWER_TIMEOUT_MS = 15000; // доска не ответила — «ёлка не найдена»
  const GATHER_MS = 2500;          // сколько ждать сбора сетевых адресов
  const CHUNK = 16384;             // кусок фото в канале WebRTC
  const NTFY_MAX = 3800;           // ntfy принимает записки до ~4 КБ
  const DBG = (() => { try { return localStorage.getItem("yolka-debug") === "1"; } catch (e) { return false; } })();
  const log = (...a) => { if (DBG) console.log("[sig]", ...a); };

  // ── Мелочи ──────────────────────────────────────────────────────
  function rid(n) {
    const abc = "abcdefghijkmnpqrstuvwxyz23456789", a = new Uint32Array(n);
    crypto.getRandomValues(a);
    return [...a].map((x) => abc[x % abc.length]).join("");
  }
  class Emitter {
    constructor() { this._h = {}; }
    on(e, f) { (this._h[e] = this._h[e] || []).push(f); return this; }
    emit(e, ...a) { (this._h[e] || []).slice().forEach((f) => { try { f(...a); } catch (x) { console.error(x); } }); }
  }
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");

  async function roomSecrets(room) {
    const t = await crypto.subtle.digest("SHA-256", enc.encode("yolka-sig-topic:" + room));
    const k = await crypto.subtle.digest("SHA-256", enc.encode("yolka-sig-key:" + room));
    const key = await crypto.subtle.importKey("raw", k, "AES-GCM", false, ["encrypt", "decrypt"]);
    return { topic: "yolka_" + hex(t).slice(0, 32), key };
  }
  async function seal(key, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    return "Y1" + b64(out);
  }
  async function open(key, text) {
    if (typeof text !== "string" || text.slice(0, 2) !== "Y1") return null;
    try {
      const raw = unb64(text.slice(2));
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(0, 12) }, key, raw.subarray(12));
      return JSON.parse(dec.decode(pt));
    } catch (e) { return null; }   // чужое или испорченное — молча пропускаем
  }

  // ── MQTT 3.1.1 поверх WebSocket (только то, что нужно: QoS 0) ──────
  function mqttStr(s) { const b = enc.encode(s); const o = new Uint8Array(2 + b.length); o[0] = b.length >> 8; o[1] = b.length & 255; o.set(b, 2); return o; }
  function mqttPacket(type, parts) {
    const len = parts.reduce((n, p) => n + p.length, 0), hdr = [type];
    let x = len; do { let d = x % 128; x = Math.floor(x / 128); if (x > 0) d |= 128; hdr.push(d); } while (x > 0);
    const out = new Uint8Array(hdr.length + len); out.set(hdr); let o = hdr.length;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  class MqttChannel extends Emitter {
    constructor(url, topic) { super(); this.url = url; this.topic = topic; this.ok = false; this.dead = false; this.delay = 2000; this.connect(); }
    connect() {
      if (this.dead) return;
      let ws;
      try { ws = new WebSocket(this.url, "mqtt"); } catch (e) { return this.retry(); }
      this.ws = ws; ws.binaryType = "arraybuffer"; this.buf = new Uint8Array(0);
      ws.onopen = () => {
        const id = "y" + rid(16);
        ws.send(mqttPacket(0x10, [mqttStr("MQTT"), new Uint8Array([4, 2, 0, 60]), mqttStr(id)]));
      };
      ws.onmessage = (e) => this.feed(new Uint8Array(e.data));
      ws.onclose = ws.onerror = () => { if (this.ws !== ws) return; this.ws = null; this.down(); this.retry(); };
    }
    feed(chunk) {
      const b = new Uint8Array(this.buf.length + chunk.length); b.set(this.buf); b.set(chunk, this.buf.length);
      let i = 0;
      while (i + 2 <= b.length) {
        let len = 0, mul = 1, j = i + 1, d;
        do { if (j >= b.length) { this.buf = b.slice(i); return; } d = b[j++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
        if (j + len > b.length) break;
        this.packet(b[i] >> 4, b.subarray(j, j + len));
        i = j + len;
      }
      this.buf = b.slice(i);
    }
    packet(type, body) {
      if (type === 2) {                                   // CONNACK
        if (body[1] !== 0) { try { this.ws.close(); } catch (e) {} return; }
        this.ws.send(mqttPacket(0x82, [new Uint8Array([0, 1]), mqttStr(this.topic), new Uint8Array([0])]));
      } else if (type === 9) {                            // SUBACK
        this.ok = true; this.delay = 2000;
        clearInterval(this.ping);
        this.ping = setInterval(() => { try { this.ws.send(new Uint8Array([0xc0, 0])); } catch (e) {} }, 30000);
        this.emit("up");
      } else if (type === 3) {                            // PUBLISH
        const tl = (body[0] << 8) | body[1];
        this.emit("msg", dec.decode(body.subarray(2 + tl)));
      }
    }
    send(text) {
      if (!this.ok || !this.ws) return;
      try { this.ws.send(mqttPacket(0x30, [mqttStr(this.topic), enc.encode(text)])); } catch (e) {}
    }
    down() { clearInterval(this.ping); if (this.ok) { this.ok = false; this.emit("down"); } }
    retry() { if (this.dead) return; clearTimeout(this.rt); this.rt = setTimeout(() => this.connect(), this.delay); this.delay = Math.min(20000, this.delay * 1.7); }
    close() { this.dead = true; clearTimeout(this.rt); this.down(); try { this.ws && this.ws.close(); } catch (e) {} this.ws = null; }
  }

  // ── ntfy.sh: подписка через WebSocket, отправка обычным POST ──────
  class NtfyChannel extends Emitter {
    constructor(url, topic) { super(); this.base = url; this.topic = topic; this.ok = false; this.dead = false; this.delay = 2000; this.connect(); }
    connect() {
      if (this.dead) return;
      let ws;
      try { ws = new WebSocket(this.base.replace(/^http/, "ws") + "/" + this.topic + "/ws"); } catch (e) { return this.retry(); }
      this.ws = ws;
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch (x) { return; }
        if (m.event === "open") { this.ok = true; this.delay = 2000; this.emit("up"); }
        else if (m.event === "message" && typeof m.message === "string") this.emit("msg", m.message);
      };
      ws.onclose = ws.onerror = () => { if (this.ws !== ws) return; this.ws = null; this.down(); this.retry(); };
    }
    send(text) {
      if (!this.ok || text.length > NTFY_MAX) return;
      fetch(this.base + "/" + this.topic + "?cache=no", { method: "POST", body: text }).catch(() => {});
    }
    down() { if (this.ok) { this.ok = false; this.emit("down"); } }
    retry() { if (this.dead) return; clearTimeout(this.rt); this.rt = setTimeout(() => this.connect(), this.delay); this.delay = Math.min(20000, this.delay * 1.7); }
    close() { this.dead = true; clearTimeout(this.rt); this.down(); try { this.ws && this.ws.close(); } catch (e) {} this.ws = null; }
  }

  /* Общая «доска объявлений» комнаты: пишет во все серверы, читает из всех,
     повторы (одна записка пришла с двух серверов) отбрасывает. */
  class Signal extends Emitter {
    constructor(room, channels) {
      super(); this.room = room; this.seen = new Set(); this.chans = []; this.ready = false; this.dead = false;
      roomSecrets(room).then((s) => {
        if (this.dead) return;
        this.key = s.key;
        for (const c of channels || CHANNELS) {
          const ch = c.kind === "mqtt" ? new MqttChannel(c.url, s.topic) : new NtfyChannel(c.url, s.topic);
          ch.on("up", () => { log("up", c.url); if (!this.ready) { this.ready = true; this.emit("up"); } });
          ch.on("down", () => { if (this.ready && !this.chans.some((x) => x.ok)) { this.ready = false; this.emit("down"); } });
          ch.on("msg", (t) => this.receive(t));
          this.chans.push(ch);
        }
      }, (e) => this.emit("fail", e));
    }
    async receive(text) {
      const m = await open(this.key, text);
      if (!m || !m.n || this.seen.has(m.n)) return;
      log("recv", m.k, m.f, "→", m.to);
      this.seen.add(m.n);
      if (this.seen.size > 2000) this.seen = new Set([...this.seen].slice(-500));
      this.emit("msg", m);
    }
    async send(m) {
      if (!this.key) return;
      m.n = rid(12);
      this.seen.add(m.n);                    // своё эхо не обрабатываем
      const text = await seal(this.key, m);
      log("send", m.k, m.f, "→", m.to, text.length, this.chans.filter((c) => c.ok).length);
      this.chans.forEach((c) => c.send(text));
    }
    close() { this.dead = true; this.chans.forEach((c) => c.close()); }
  }

  // ── Соединение WebRTC с упаковкой объектов (как serialization:"binary") ──
  class Conn extends Emitter {
    constructor(peer, remoteId, signal, initiator) {
      super();
      this.peer = remoteId; this.open = false; this.closed = false;
      this.sig = signal; this.me = peer.id; this.remoteSet = false; this.pending = [];
      this.out = []; this.sending = false; this.inMeta = null;
      const pc = this.pc = new RTCPeerConnection({ iceServers: ICE });
      // Адреса (ICE) собираем пару секунд и кладём прямо в SDP: так на одно
      // подключение уходит всего 2 записки. Опоздавшие адреса шлём отдельно.
      this.described = false;
      pc.onicecandidate = (e) => { if (e.candidate && this.described) this.signal({ k: "cand", c: e.candidate.toJSON() }); };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") this.fail();
      };
      if (initiator) this.setup(pc.createDataChannel("yolka", { ordered: true }));
      else pc.ondatachannel = (e) => this.setup(e.channel);
    }
    signal(m) { m.f = this.me; m.to = this.peer; this.sig.send(m); }
    setup(dc) {
      this.dc = dc; dc.binaryType = "arraybuffer"; dc.bufferedAmountLowThreshold = 256 * 1024;
      dc.onopen = () => { this.open = true; this.emit("open"); };
      dc.onclose = () => this.fail();
      dc.onerror = () => this.fail();
      dc.onmessage = (e) => this.receive(e.data);
      dc.onbufferedamountlow = () => this.pump();
    }
    /* Ждём, пока соберутся адреса (не дольше GATHER_MS), и отдаём SDP с ними. */
    gathered() {
      const pc = this.pc;
      return new Promise((res) => {
        const fin = () => { clearTimeout(t); pc.removeEventListener("icegatheringstatechange", chk); res(); };
        const chk = () => { if (pc.iceGatheringState === "complete") fin(); };
        const t = setTimeout(fin, GATHER_MS);
        pc.addEventListener("icegatheringstatechange", chk); chk();
      }).then(() => { this.described = true; return pc.localDescription.sdp; });
    }
    async offer() {
      await this.pc.setLocalDescription(await this.pc.createOffer());
      this.signal({ k: "offer", sdp: await this.gathered() });
    }
    async onSignal(m) {
      try {
        if (m.k === "offer") {
          await this.pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
          this.remoteSet = true; this.flush();
          await this.pc.setLocalDescription(await this.pc.createAnswer());
          this.signal({ k: "answer", sdp: await this.gathered() });
        } else if (m.k === "answer") {
          if (this.remoteSet) return;
          this.remoteSet = true;
          await this.pc.setRemoteDescription({ type: "answer", sdp: m.sdp });
          this.flush();
        } else if (m.k === "cand") {
          if (this.remoteSet) await this.pc.addIceCandidate(m.c).catch(() => {});
          else this.pending.push(m.c);
        } else if (m.k === "bye") this.fail();
      } catch (e) { this.fail(); }
    }
    flush() { const p = this.pending; this.pending = []; p.forEach((c) => this.pc.addIceCandidate(c).catch(() => {})); }

    /* Объект → строка JSON (без двоичных полей) + куски двоичных полей. */
    send(obj) {
      if (!this.open) throw new Error("not open");
      const meta = {}, bins = [];
      for (const [k, v] of Object.entries(obj)) {
        if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
          const u = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
          meta[k] = { __bin: bins.length, len: u.length }; bins.push(u);
        } else meta[k] = v;
      }
      this.out.push(JSON.stringify(meta));
      for (const u of bins) for (let i = 0; i < u.length; i += CHUNK) this.out.push(u.slice(i, i + CHUNK));
      this.pump();
    }
    pump() {
      const dc = this.dc;
      while (this.out.length && dc && dc.readyState === "open" && dc.bufferedAmount < 1024 * 1024) {
        try { dc.send(this.out.shift()); } catch (e) { this.fail(); return; }
      }
    }
    receive(d) {
      if (typeof d === "string") {
        let meta; try { meta = JSON.parse(d); } catch (e) { return; }
        const bins = Object.values(meta).filter((v) => v && typeof v === "object" && "__bin" in v);
        if (!bins.length) return this.emit("data", meta);
        this.inMeta = meta; this.inBins = bins.sort((a, b) => a.__bin - b.__bin).map((b) => ({ len: b.len, buf: new Uint8Array(b.len), got: 0 }));
        this.inIdx = 0; this.skipEmpty();
      } else if (this.inMeta) {
        const u = new Uint8Array(d), b = this.inBins[this.inIdx];
        if (!b || b.got + u.length > b.len) { this.inMeta = null; return; }
        b.buf.set(u, b.got); b.got += u.length;
        this.skipEmpty();
      }
    }
    skipEmpty() {
      while (this.inIdx < this.inBins.length && this.inBins[this.inIdx].got >= this.inBins[this.inIdx].len) this.inIdx++;
      if (this.inIdx < this.inBins.length) return;
      const meta = this.inMeta; this.inMeta = null;
      for (const [k, v] of Object.entries(meta)) if (v && typeof v === "object" && "__bin" in v) meta[k] = this.inBins[v.__bin].buf.buffer;
      this.emit("data", meta);
    }
    fail() {
      if (this.closed) return;
      this.closed = true; const wasOpen = this.open; this.open = false;
      try { this.pc.close(); } catch (e) {}
      this.emit("close");
      this.onGone && this.onGone();
      void wasOpen;
    }
    close() {
      if (this.closed) return;
      try { this.signal({ k: "bye" }); } catch (e) {}
      setTimeout(() => this.fail(), 200);
    }
  }

  // ── «Peer» ──────────────────────────────────────────────────────
  class Peer extends Emitter {
    /* new Peer(id) — доска с известным номером; new Peer() — телефон. */
    constructor(id, opts) {
      super();
      if (typeof id !== "string") { opts = id; id = null; }
      this.channels = opts && opts.channels;   // для проверки: только эти серверы
      this.board = !!id; this.id = id || "p-" + rid(14);
      this.destroyed = false; this.isOpen = false; this.conns = new Map(); this.sigs = new Map();
      if (!window.RTCPeerConnection || !window.crypto || !crypto.subtle) {
        setTimeout(() => this.emit("error", { type: "browser-incompatible" }));
        return;
      }
      this.openTimer = setTimeout(() => { if (!this.isOpen && !this.destroyed) this.emit("error", { type: "network" }); }, OPEN_TIMEOUT_MS);
      if (this.board) this.listen(); else setTimeout(() => this.opened());
    }
    opened() { if (this.destroyed || this.isOpen) return; this.isOpen = true; clearTimeout(this.openTimer); this.emit("open", this.id); }

    signalFor(room) {
      let s = this.sigs.get(room);
      if (!s) { s = new Signal(room, this.channels); this.sigs.set(room, s); }
      return s;
    }

    /* Доска: слушает комнату, отвечает на «тут кто-то есть?», принимает телефоны. */
    listen() {
      const s = this.signalFor(this.id), nonce = rid(10);
      let probing = true;
      s.on("up", () => {
        if (this.isOpen) return;
        s.send({ k: "probe", f: nonce, to: this.id });
        setTimeout(() => { if (probing && !this.destroyed) { probing = false; this.opened(); } }, PROBE_MS);
      });
      s.on("msg", (m) => {
        if (this.destroyed) return;
        if (m.k === "probe" && m.f !== nonce) {
          if (this.isOpen) s.send({ k: "here", f: this.id, to: m.f });
          else if (probing && m.f < nonce) {          // две вкладки проверяют одновременно — уступает одна
            probing = false; this.emit("error", { type: "unavailable-id" });
          }
          return;
        }
        if (m.k === "here" && m.to === nonce && probing) {
          probing = false;
          this.emit("error", { type: "unavailable-id" });
          return;
        }
        if (m.to !== this.id || !this.isOpen || !m.f) return;
        let c = this.conns.get(m.f);
        if (!c && m.k === "offer") {
          c = new Conn(this, m.f, s, false);
          c.onGone = () => this.conns.delete(m.f);
          this.conns.set(m.f, c);
          this.emit("connection", c);
        }
        if (c) c.onSignal(m);
      });
      s.on("fail", () => this.emit("error", { type: "browser-incompatible" }));
    }

    /* Телефон: подключиться к доске с номером room. */
    connect(room) {
      const s = this.signalFor(room), c = new Conn(this, room, s, true);
      this.conns.set(room, c);
      let answered = false;
      s.on("msg", (m) => {
        if (m.to !== this.id || m.f !== room || this.destroyed) return;
        answered = true; c.onSignal(m);
      });
      const go = () => { if (!c.closed && !this.destroyed) c.offer().catch(() => c.fail()); };
      if (s.ready) go(); else s.on("up", go);
      setTimeout(() => {
        if (this.destroyed || c.open || c.closed) return;
        if (!s.ready) this.emit("error", { type: "network" });
        else if (!answered) this.emit("error", { type: "peer-unavailable" });
        else c.fail();
      }, ANSWER_TIMEOUT_MS);
      return c;
    }

    reconnect() { /* серверы переподключаются сами */ }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true; clearTimeout(this.openTimer);
      this.conns.forEach((c) => { c._h = {}; c.close(); }); this.conns.clear();   // молча: это мы сами закрыли
      setTimeout(() => { this.sigs.forEach((s) => s.close()); this.sigs.clear(); }, 300);
    }
  }

  Peer.CHANNELS = CHANNELS;
  window.Peer = Peer;
})();
