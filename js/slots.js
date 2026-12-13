/* Места на ёлке.
   Ёлка постоянная (assets/tree-plain.jpg), поэтому 35 мест, дорожки
   гирлянды и место звезды расставлены вручную именно под неё:
   шарики не перекрывают друг друга, а между рядами оставлено место
   для гирлянды. Координаты — доли от размера картинки (0..1),
   поэтому работают при любом разрешении доски.

   Приоритет: места из редактора (на время урока) → файл slots.json
   рядом с index.html → встроенная раскладка ниже. */
(function () {
  "use strict";

  // Форма ёлки: ось, макушка и низ хвои (для размера шариков)
  const TREE = { axis: 0.5, top: 0.0759, bottom: 0.8627 };

  // 35 мест: 7 рядов (2, 3, 4, 5, 6, 7, 8 шариков), лёгкий зигзаг
  const POINTS = [
    {x:0.476,y:0.2287}, {x:0.5239,y:0.2444}, {x:0.4596,y:0.3408}, {x:0.4966,y:0.3175},
    {x:0.5371,y:0.3416}, {x:0.4373,y:0.4178}, {x:0.4796,y:0.437}, {x:0.5169,y:0.4138},
    {x:0.5604,y:0.4439}, {x:0.4225,y:0.5344}, {x:0.4646,y:0.5098}, {x:0.5028,y:0.5249},
    {x:0.5363,y:0.5106}, {x:0.5766,y:0.539}, {x:0.4007,y:0.6165}, {x:0.443,y:0.6274},
    {x:0.481,y:0.6041}, {x:0.5159,y:0.6223}, {x:0.5595,y:0.6115}, {x:0.5954,y:0.6331},
    {x:0.3841,y:0.7266}, {x:0.4253,y:0.7117}, {x:0.4595,y:0.7241}, {x:0.5002,y:0.7081},
    {x:0.5403,y:0.7209}, {x:0.5807,y:0.7052}, {x:0.6149,y:0.7316}, {x:0.3638,y:0.8053},
    {x:0.401,y:0.8214}, {x:0.4448,y:0.8015}, {x:0.4838,y:0.8128}, {x:0.5206,y:0.7993},
    {x:0.5578,y:0.8167}, {x:0.598,y:0.8079}, {x:0.6333,y:0.8238}
  ];

  // Нити гирлянды: опорные точки и провисание между ними (этап «Зажечь ёлку»)
  const GARLAND = [
    {sag:0.0069, anchors:[{x:0.4768,y:0.1767}, {x:0.5232,y:0.185}]},
    {sag:0.0097, anchors:[{x:0.4535,y:0.293}, {x:0.5,y:0.2805}, {x:0.5465,y:0.2681}]},
    {sag:0.0117, anchors:[{x:0.4326,y:0.363}, {x:0.5,y:0.3754}, {x:0.5674,y:0.3879}]},
    {sag:0.0138, anchors:[{x:0.4113,y:0.4845}, {x:0.4704,y:0.4762}, {x:0.5296,y:0.4679}, {x:0.5887,y:0.4596}]},
    {sag:0.0159, anchors:[{x:0.39,y:0.5562}, {x:0.4633,y:0.5645}, {x:0.5367,y:0.5728}, {x:0.61,y:0.5811}]},
    {sag:0.0179, anchors:[{x:0.3687,y:0.6777}, {x:0.4562,y:0.6694}, {x:0.5438,y:0.6611}, {x:0.6313,y:0.6529}]},
    {sag:0.02, anchors:[{x:0.3478,y:0.7478}, {x:0.4493,y:0.756}, {x:0.5507,y:0.7643}, {x:0.6522,y:0.7726}]}
  ];

  // Звезда на макушке
  const STAR = { x: 0.5, y: 0.0635 };

  const Slots = {
    points: POINTS.slice(),
    tree: TREE,
    garland: GARLAND,
    star: STAR,
    source: "builtin",
    sizePercent: 6.5,       // диаметр шарика, % высоты ёлки (раскладка рассчитана на 6.5)
    editorPoints: null,
  };

  /* Относительный масштаб шарика: выше на ёлке — меньше (0.8..1.15). */
  Slots.scaleAt = function (yFrac) {
    const k = (yFrac - TREE.top) / (TREE.bottom - TREE.top);
    return 0.8 + 0.35 * Math.max(0, Math.min(1, k));
  };

  /* Диаметр шарика в пикселях картинки ёлки. */
  Slots.diameterAt = function (yFrac, imgH) {
    return (TREE.bottom - TREE.top) * imgH * (Slots.sizePercent / 100) * Slots.scaleAt(yFrac);
  };

  async function loadSlotsFile() {
    if (location.protocol === "file:") return null;   // с диска файл не прочитать
    try {
      const r = await fetch("slots.json", { cache: "no-store" });
      if (!r.ok) return null;
      const j = await r.json();
      if (Array.isArray(j.points) && j.points.length) return j.points;
    } catch (e) { /* файла нет — используем встроенные места */ }
    return null;
  }

  Slots.init = async function (cfg) {
    if (cfg.ornamentSizePercent) Slots.sizePercent = cfg.ornamentSizePercent;
    const count = cfg.slotsCount || POINTS.length;
    if (Slots.editorPoints && Slots.editorPoints.length) {
      Slots.points = Slots.editorPoints; Slots.source = "editor";
    } else {
      const file = await loadSlotsFile();
      if (file) { Slots.points = file; Slots.source = "slots.json"; }
      else { Slots.points = POINTS.slice(0, count); Slots.source = "builtin"; }
    }
    return Slots.points;
  };

  Slots.BUILTIN = POINTS;
  window.Slots = Slots;
})();
