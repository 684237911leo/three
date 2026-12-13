/* Музыка и звуки.
   Если рядом лежит assets/music.mp3 — играет он (по кругу).
   Иначе мелодия звучит из кода (Web Audio): собственный тихий вальс
   «музыкальная шкатулка» на колокольчиках — не чужая песня.
   Звуки: звон при появлении шарика, перезвон при касании,
   переливы при зажигании ёлки и звезды, салют при полной ёлке.
   Браузер разрешает звук только после первого касания экрана —
   ввод пароля учителем как раз и есть такое касание. */
(function () {
  "use strict";

  // ── Параметры ───────────────────────────────────────────────────
  const MUSIC_FILE = "assets/music.mp3";
  const BPM = 96;                 // темп вальса
  const LOOKAHEAD = 0.35;         // сек, на сколько вперёд планируем ноты

  // Мелодия: [нота MIDI или null (пауза), длительность в долях]. Размер 3/4.
  // Гармония по тактам: G G Em Em C C D D | G G Bm Bm C D G G
  const MELODY = [
    [71, 1], [74, 1], [79, 1],   [78, 2], [74, 1],
    [76, 1], [79, 1], [83, 1],   [81, 2], [79, 1],
    [76, 1], [72, 1], [76, 1],   [79, 1.5], [81, 0.5], [79, 1],
    [78, 1], [74, 1], [78, 1],   [81, 3],
    [83, 1], [81, 1], [79, 1],   [78, 1], [79, 1], [81, 1],
    [83, 2], [78, 1],            [74, 3],
    [76, 1], [79, 1], [84, 1],   [83, 1], [81, 1], [78, 1],
    [79, 3],                     [null, 3],
  ];
  // Аккорды по тактам (корень и звуки для «шкатулки» на 2-ю и 3-ю долю)
  const CHORDS = [
    [43, [59, 62]], [43, [59, 62]], [40, [55, 59]], [40, [55, 59]],
    [36, [55, 60]], [36, [55, 60]], [38, [57, 62]], [38, [54, 60]],
    [43, [59, 62]], [43, [59, 62]], [47, [54, 59]], [47, [54, 62]],
    [36, [55, 64]], [38, [54, 60]], [43, [59, 62]], [43, [55, 59]],
  ];

  const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

  const Audio2 = {
    ctx: null, musicGain: null, sfxGain: null, master: null,
    musicOn: true, muted: false, musicVol: 0.3, sfxVol: 0.6,
    file: null, usingFile: false, started: false,
  };
  let reverb = null, nextNoteTime = 0, noteIdx = 0, beatInLoop = 0, timer = 0;

  Audio2.init = function (cfg) {
    Audio2.musicOn = cfg.music !== false;
    Audio2.musicVol = cfg.musicVolume == null ? 0.3 : cfg.musicVolume;
    Audio2.sfxVol = cfg.sfxVolume == null ? 0.6 : cfg.sfxVolume;
    // пробуем файл музыки
    const a = new Audio();
    a.loop = true;
    a.preload = "auto";
    a.addEventListener("canplaythrough", () => { Audio2.file = a; }, { once: true });
    a.addEventListener("error", () => { Audio2.file = null; }, { once: true });
    a.src = MUSIC_FILE;
    // старт после касания (если браузер ещё не разрешил звук)
    const kick = () => { Audio2.start(); };
    window.addEventListener("pointerdown", kick, { capture: true });
    window.addEventListener("keydown", kick, { capture: true });
    setTimeout(kick, 400);   // если касание уже было (ввод пароля), звук начнётся сразу
  };

  Audio2.start = function () {
    try {
      if (!Audio2.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        Audio2.ctx = new AC();
        build();
      }
      if (Audio2.ctx.state === "suspended") Audio2.ctx.resume().catch(() => {});
      if (Audio2.ctx.state !== "running") {
        // браузер ждёт касания — попробуем при следующем
        Audio2.ctx.onstatechange = () => { if (Audio2.ctx.state === "running") startMusic(); };
        return;
      }
      startMusic();
    } catch (e) { /* без звука — не страшно */ }
  };

  function build() {
    const c = Audio2.ctx;
    Audio2.master = c.createGain();
    Audio2.master.gain.value = Audio2.muted ? 0 : 1;
    Audio2.master.connect(c.destination);
    // мягкая «комната»: искусственное эхо
    reverb = c.createConvolver();
    const len = Math.round(c.sampleRate * 2.2), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    reverb.buffer = ir;
    const wet = c.createGain(); wet.gain.value = 0.28;
    reverb.connect(wet); wet.connect(Audio2.master);
    Audio2.musicGain = c.createGain();
    Audio2.sfxGain = c.createGain();
    Audio2.musicGain.gain.value = Audio2.musicOn ? Audio2.musicVol : 0;
    Audio2.sfxGain.gain.value = Audio2.sfxVol;
    for (const g of [Audio2.musicGain, Audio2.sfxGain]) { g.connect(Audio2.master); g.connect(reverb); }
  }

  function startMusic() {
    if (Audio2.started) return;
    Audio2.started = true;
    if (Audio2.file) {
      Audio2.usingFile = true;
      const src = Audio2.ctx.createMediaElementSource(Audio2.file);
      src.connect(Audio2.musicGain);
      if (Audio2.musicOn) Audio2.file.play().catch(() => {});
      return;
    }
    nextNoteTime = Audio2.ctx.currentTime + 0.2;
    timer = setInterval(() => schedule(), 100);
  }

  // ── Колокольчик ─────────────────────────────────────────────────
  /* Нота колокольчика/челесты: несколько обертонов с затуханием. */
  function bell(dest, time, freq, vel, decay) {
    const c = Audio2.ctx;
    const partials = [[1, 1], [2, 0.32], [3.01, 0.12], [4.17, 0.05]];
    const out = c.createGain();
    out.gain.setValueAtTime(0.0001, time);
    out.gain.linearRampToValueAtTime(vel, time + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    out.connect(dest);
    for (const [m, g] of partials) {
      const o = c.createOscillator(), og = c.createGain();
      o.type = "sine";
      o.frequency.value = freq * m;
      og.gain.value = g;
      // верхние обертоны затухают быстрее — звук «стеклянный»
      if (m > 1) { og.gain.setValueAtTime(g, time); og.gain.exponentialRampToValueAtTime(0.0001, time + decay / (m * 0.8)); }
      o.connect(og); og.connect(out);
      o.start(time); o.stop(time + decay + 0.05);
    }
  }

  /* Тихий низкий тон (основа аккорда). */
  function pad(dest, time, freq, vel, dur) {
    const c = Audio2.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = "triangle"; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel, time + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    o.connect(g); g.connect(dest);
    o.start(time); o.stop(time + dur + 0.05);
  }

  // ── Планировщик мелодии ─────────────────────────────────────────
  const beatSec = 60 / BPM;
  const loopBeats = MELODY.reduce((s, n) => s + n[1], 0);

  function schedule(until) {
    const c = Audio2.ctx;
    if (!c || Audio2.usingFile) return;
    const horizon = until || c.currentTime + LOOKAHEAD;
    while (nextNoteTime < horizon) {
      const [note, beats] = MELODY[noteIdx];
      // аккомпанемент на каждую долю, попавшую в эту ноту
      for (let b = 0; b < beats; b += 0.5) {
        const beat = beatInLoop + b;
        if (beat % 1 !== 0) continue;
        const bar = Math.floor(beat / 3) % CHORDS.length, inBar = beat % 3;
        const [root, tones] = CHORDS[bar];
        const t = nextNoteTime + b * beatSec;
        if (inBar === 0) pad(Audio2.musicGain, t, midi(root), 0.07, beatSec * 2.8);
        else bell(Audio2.musicGain, t, midi(tones[inBar - 1] + 12), 0.035, 1.2);
      }
      if (note != null) bell(Audio2.musicGain, nextNoteTime, midi(note + 12), 0.12, Math.max(1.4, beats * beatSec * 1.6));
      nextNoteTime += beats * beatSec;
      beatInLoop += beats;
      noteIdx++;
      if (noteIdx >= MELODY.length) { noteIdx = 0; beatInLoop = 0; nextNoteTime += beatSec * 1.5; }
      if (beatInLoop >= loopBeats) beatInLoop = 0;
    }
  }

  // ── Звуки ───────────────────────────────────────────────────────
  function ready() { return Audio2.ctx && Audio2.ctx.state === "running"; }
  const PENTA = [84, 86, 88, 91, 93, 96];

  Audio2.land = function () {               // шарик повис
    if (!ready()) return;
    const t = Audio2.ctx.currentTime + 0.01;
    bell(Audio2.sfxGain, t, midi(88), 0.16, 1.6);
    bell(Audio2.sfxGain, t + 0.09, midi(95), 0.11, 1.8);
  };
  Audio2.tap = function () {                // касание шарика
    if (!ready()) return;
    const t = Audio2.ctx.currentTime + 0.01;
    const n = PENTA[Math.floor(Math.random() * PENTA.length)];
    bell(Audio2.sfxGain, t, midi(n), 0.12, 1.2);
    bell(Audio2.sfxGain, t + 0.07, midi(n + 7), 0.07, 1.0);
  };
  Audio2.lightUp = function (seconds) {     // гирлянда загорается: перелив вверх
    if (!ready()) return;
    const t0 = Audio2.ctx.currentTime + 0.9;
    const notes = [67, 71, 74, 79, 83, 86, 91, 95, 98, 103];
    notes.forEach((n, i) => bell(Audio2.sfxGain, t0 + (i / notes.length) * seconds, midi(n), 0.08, 1.6));
  };
  Audio2.star = function () {               // звезда: мерцающий аккорд
    if (!ready()) return;
    const t = Audio2.ctx.currentTime + 0.02;
    [79, 83, 86, 91, 95].forEach((n, i) => bell(Audio2.sfxGain, t + i * 0.05, midi(n), 0.09, 3.2));
  };
  Audio2.lightOff = function () {
    if (!ready()) return;
    const t = Audio2.ctx.currentTime + 0.02;
    [91, 86, 83, 79].forEach((n, i) => bell(Audio2.sfxGain, t + i * 0.12, midi(n), 0.06, 1.4));
  };
  Audio2.fanfare = function () {            // ёлка наряжена
    if (!ready()) return;
    const t = Audio2.ctx.currentTime + 0.02;
    [79, 83, 86, 91, 86, 91, 95].forEach((n, i) => bell(Audio2.sfxGain, t + i * 0.13, midi(n), 0.1, 1.8));
  };

  // ── Управление из меню ──────────────────────────────────────────
  Audio2.setMusicOn = function (on) {
    Audio2.musicOn = on;
    if (Audio2.file && Audio2.usingFile) { if (on) Audio2.file.play().catch(() => {}); else Audio2.file.pause(); }
    if (Audio2.musicGain) Audio2.musicGain.gain.setTargetAtTime(on ? Audio2.musicVol : 0, Audio2.ctx.currentTime, 0.3);
    if (on) Audio2.start();
  };
  Audio2.setMusicVolume = function (v) {
    Audio2.musicVol = v;
    if (Audio2.musicGain && Audio2.musicOn) Audio2.musicGain.gain.setTargetAtTime(v, Audio2.ctx.currentTime, 0.1);
  };
  Audio2.setSfxVolume = function (v) {
    Audio2.sfxVol = v;
    if (Audio2.sfxGain) Audio2.sfxGain.gain.setTargetAtTime(v, Audio2.ctx.currentTime, 0.1);
  };
  Audio2.setMuted = function (m) {
    Audio2.muted = m;
    if (Audio2.master) Audio2.master.gain.setTargetAtTime(m ? 0 : 1, Audio2.ctx.currentTime, 0.15);
    if (!m) Audio2.start();
  };

  /* Для проверки: записать мелодию в WAV (без вывода в динамики). */
  Audio2.renderWav = async function (seconds) {
    const saved = { ctx: Audio2.ctx, master: Audio2.master, musicGain: Audio2.musicGain, sfxGain: Audio2.sfxGain, reverb, nextNoteTime, noteIdx, beatInLoop };
    const off = new OfflineAudioContext(2, Math.round(44100 * seconds), 44100);
    Audio2.ctx = off; build();
    Audio2.musicGain.gain.value = Audio2.musicVol;
    nextNoteTime = 0.2; noteIdx = 0; beatInLoop = 0;
    schedule(seconds);
    const buf = await off.startRendering();
    ({ ctx: Audio2.ctx, master: Audio2.master, musicGain: Audio2.musicGain, sfxGain: Audio2.sfxGain } = saved);
    ({ reverb, nextNoteTime, noteIdx, beatInLoop } = saved);
    const n = buf.length, out = new DataView(new ArrayBuffer(44 + n * 4));
    const w = (o, str) => [...str].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)));
    w(0, "RIFF"); out.setUint32(4, 36 + n * 4, true); w(8, "WAVE"); w(12, "fmt ");
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
    out.setUint32(24, 44100, true); out.setUint32(28, 44100 * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true);
    w(36, "data"); out.setUint32(40, n * 4, true);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    for (let i = 0; i < n; i++) {
      out.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
      out.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
    }
    return new Blob([out.buffer], { type: "audio/wav" });
  };

  window.Sound = Audio2;
})();
