/* Логика доски: запуск сцены, мест и шариков. Остальное добавляется по этапам. */
(async function () {
  "use strict";
  const cfg = await window.loadYolkaConfig();
  window.YOLKA_CONFIG = cfg;
  await Scene.init(cfg);
  await Slots.init(Scene.treeImg, cfg);
  Ornaments.init(Scene.stage, cfg);

  const params = new URLSearchParams(location.search);

  // ── Тест-режим ?demo=1: 8 цветных шариков, появляются по очереди ──
  if (params.get("demo") === "1") {
    for (let i = 0; i < 8; i++) {
      setTimeout(() => Ornaments.add(Ornaments.demoArt(i + 1)), 400 + i * 450);
    }
  }
  // ?demo=all — сразу все места (проверить раскладку)
  if (params.get("demo") === "all") {
    for (let i = 0; i < Slots.points.length; i++) {
      Ornaments.add(Ornaments.demoArt(i + 1), { instant: true });
    }
  }
})();
