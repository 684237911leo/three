/* Логика доски: запуск сцены. Остальное добавляется по этапам. */
(async function () {
  "use strict";
  const cfg = await window.loadYolkaConfig();
  window.YOLKA_CONFIG = cfg;
  await Scene.init(cfg);
})();
