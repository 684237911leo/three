/* Геометрия печатного листа А4 (в миллиметрах).
   Её используют и страница печати (print.html), и распознавание фото
   (cutout.js) — поэтому она описана в одном месте. */
(function () {
  "use strict";

  const SHEET = {
    w: 210, h: 297,                          // А4, мм
    marker: { size: 14, inset: 12, hole: 6 },// чёрные квадраты по углам; у левого верхнего — белое окошко
    circle: { cx: 105, cy: 140, r: 85, stroke: 2 }, // круг Ø170 мм, линия 2 мм
    caption: { y: 250, size: 5.2, text: "Нарисуй свою ёлочную игрушку внутри круга" },
  };

  /* Центры квадратов: левый верхний, правый верхний, правый нижний, левый нижний. */
  SHEET.markerCenters = (function () {
    const m = SHEET.marker, c = m.inset + m.size / 2;
    return [
      { x: c, y: c },
      { x: SHEET.w - c, y: c },
      { x: SHEET.w - c, y: SHEET.h - c },
      { x: c, y: SHEET.h - c },
    ];
  })();

  /* Лист в виде SVG (единицы — миллиметры). */
  SHEET.svg = function () {
    const m = SHEET.marker, c = SHEET.circle, cap = SHEET.caption;
    const sq = SHEET.markerCenters.map((p, i) => {
      const x = p.x - m.size / 2, y = p.y - m.size / 2;
      let s = `<rect x="${x}" y="${y}" width="${m.size}" height="${m.size}" fill="#000"/>`;
      if (i === 0) {
        const hx = p.x - m.hole / 2, hy = p.y - m.hole / 2;
        s += `<rect x="${hx}" y="${hy}" width="${m.hole}" height="${m.hole}" fill="#fff"/>`;
      }
      return s;
    }).join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET.w} ${SHEET.h}" width="${SHEET.w}mm" height="${SHEET.h}mm">` +
      `<rect width="${SHEET.w}" height="${SHEET.h}" fill="#fff"/>` +
      sq +
      `<circle cx="${c.cx}" cy="${c.cy}" r="${c.r}" fill="#fff" stroke="#000" stroke-width="${c.stroke}"/>` +
      `<text x="${SHEET.w / 2}" y="${cap.y}" text-anchor="middle" font-size="${cap.size}" fill="#8a8a8a" ` +
      `font-family="Segoe UI, Trebuchet MS, Arial, sans-serif">${cap.text}</text>` +
      `</svg>`;
  };

  /* Лист в виде картинки PNG (по умолчанию 150 точек на дюйм). */
  SHEET.toPNG = function (dpi) {
    dpi = dpi || 150;
    const k = dpi / 25.4;
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const cv = document.createElement("canvas");
        cv.width = Math.round(SHEET.w * k);
        cv.height = Math.round(SHEET.h * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        cv.toBlob(resolve, "image/png");
      };
      img.onerror = reject;
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(SHEET.svg());
    });
  };

  window.SHEET = SHEET;
})();
