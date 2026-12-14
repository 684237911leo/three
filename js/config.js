/* Настройки игры.
   Значения по умолчанию лежат здесь, чтобы всё работало даже при открытии
   index.html двойным кликом (тогда браузер не даёт прочитать config.json).
   Если страница открыта с сервера (GitHub Pages), значения из config.json
   заменяют эти. */
window.YOLKA_DEFAULTS = {
  slotsCount: 35,              // сколько мест на ёлке
  ornamentSizePercent: 6.5,    // диаметр шарика, % от высоты ёлки
  showEmptySlotHints: true,    // еле заметные точки на свободных местах
  snow: true,                  // падающий снег
  snowCount: 100,              // сколько снежинок (не больше 120)
  music: true,                 // фоновая музыка
  musicVolume: 0.3,            // громкость музыки 0..1
  sfxVolume: 0.6,              // громкость звонов 0..1
  paperRemovalSensitivity: 0.5,// насколько смело убирать бумагу 0..1
  photoMaxSidePx: 1600,        // до какого размера телефон сжимает фото
  peerServer: "default",       // не используется (была настройка PeerJS)
  publicUrl: "https://684237911leo.github.io/three/", // адрес сайта (для QR, если доска открыта с диска)
  treeImage: "assets/tree-plain.jpg"
};

/* Загружает config.json, если получится. Никогда не падает. */
window.loadYolkaConfig = async function () {
  const cfg = Object.assign({}, window.YOLKA_DEFAULTS);
  try {
    if (location.protocol === "file:") throw 0; // с диска fetch не работает
    const r = await fetch("config.json", { cache: "no-store" });
    if (r.ok) Object.assign(cfg, await r.json());
  } catch (e) {
    // файл открыт с диска — работаем на значениях по умолчанию
  }
  cfg.snowCount = Math.min(120, Math.max(0, cfg.snowCount | 0));
  return cfg;
};
