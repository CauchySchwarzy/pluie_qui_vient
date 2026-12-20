/*
 * Prévision radar par extrapolation (« nowcasting »).
 * 1. Chaque image RainViewer (palette Universal Blue) est convertie en grille de niveaux 0..76.
 * 2. Le déplacement de la pluie est mesuré entre deux images par corrélation (recherche du décalage
 *    qui superpose le mieux l'ancienne image sur la récente), autour de la position.
 * 3. La pluie actuelle est « poussée » le long de ce déplacement : pour une échéance L, on regarde ce
 *    qu'il y a aujourd'hui à l'endroit d'où viendra l'air dans L minutes. La zone regardée s'élargit
 *    avec L pour traduire l'incertitude ; la part de pixels pluvieux donne une probabilité.
 * Utilisable dans la page (window.Nowcast) et dans Node (module.exports) pour les tests.
 */
(function (root) {
  // Palette Universal Blue relevée sur les tuiles (option 0_0 : sans lissage, sans neige), du plus faible au plus fort.
  const T = [[99,97,89],[102,99,90],[105,102,92],[108,104,93],[111,107,95],[114,110,97],[117,112,98],[120,115,100],[124,117,101],[127,120,103],[130,123,105],[133,125,106],[136,128,108],[139,130,109],[142,133,111],[146,136,113],[158,147,117],[170,158,121],[182,169,126],[194,180,130],[206,192,135],[210,196,139],[214,200,143],[218,204,147],[222,208,151]];
  const O = [[136,221,238],[108,209,235],[81,197,232],[54,186,229],[27,174,226],[0,163,224],[0,154,213],[0,145,202],[0,136,191],[0,127,180],[0,119,170],[0,112,163],[0,105,156],[0,98,149],[0,91,142],[0,85,136],[0,81,128],[0,78,120],[0,74,112],[0,71,104],
    [255,238,0],[255,224,0],[255,210,0],[255,197,0],[255,183,0],[255,170,0],[255,159,0],[255,149,0],[255,139,0],[255,129,0],
    [255,68,0],[242,54,0],[230,40,0],[217,27,0],[205,13,0],[193,0,0],[168,0,0],[143,0,0],[118,0,0],[93,0,0],
    [255,170,255],[255,159,255],[255,149,255],[255,139,255],[255,129,255],[255,119,255],[255,108,255],[255,98,255],[255,88,255],[255,78,255],[255,255,255]];
  const RAIN = T.length + 1;          // premier niveau opaque (bleu clair) = pluie qui atteint le sol
  const LEVELS = T.length + O.length; // 76
  const cache = new Map();

  function level(r, g, b, a) {
    if (a === 0) return 0;
    const key = (r << 24) | (g << 16) | (b << 8) | (a === 255 ? 1 : 0);
    let v = cache.get(key);
    if (v !== undefined) return v;
    const pal = a === 255 ? O : T, off = a === 255 ? RAIN : 1;
    let best = 0, bd = 1e9;
    for (let i = 0; i < pal.length; i++) {
      const p = pal[i], d = (p[0]-r)**2 + (p[1]-g)**2 + (p[2]-b)**2;
      if (d < bd) { bd = d; best = i; }
    }
    v = best + off;
    cache.set(key, v);
    return v;
  }

  // Données RGBA -> grille de niveaux
  function grid(rgba, w, h) {
    const out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = level(rgba[i*4], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3]);
    return out;
  }

  // Classes lisibles
  function label(lv) {
    if (lv < RAIN) return 'bruine ou trace';
    if (lv < RAIN + 10) return 'faible';
    if (lv < RAIN + 20) return 'modérée';
    if (lv < RAIN + 30) return 'forte';
    if (lv < RAIN + 40) return 'très forte';
    return 'orageuse';
  }

  // Réduction ×f (moyenne du « signal pluie » : niveaux au-dessus des échos faibles)
  function shrink(g, w, h, f) {
    const W = Math.floor(w / f), H = Math.floor(h / f), out = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let s = 0;
      for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
        const v = g[(y*f + j) * w + x*f + i] - (RAIN - 6);
        if (v > 0) s += v;
      }
      out[y * W + x] = s / (f * f);
    }
    return { d: out, W, H };
  }

  /*
   * Déplacement (en pixels de la grille d'origine) de l'image a (ancienne) vers b (récente),
   * dans une fenêtre de demi-côté `half` px autour de (cx, cy), décalage maximal `maxS` px.
   * Renvoie {dx, dy, score} ; score = corrélation normalisée (0..1), faible = mouvement peu fiable.
   */
  function motion(a, b, w, h, cx, cy, half, maxS) {
    const f = 2, A = shrink(a, w, h, f), B = shrink(b, w, h, f);
    const W = A.W, H = A.H, c0 = Math.round(cx / f), r0 = Math.round(cy / f), hh = Math.round(half / f), ms = Math.ceil(maxS / f);
    const x0 = Math.max(0, c0 - hh), x1 = Math.min(W, c0 + hh), y0 = Math.max(0, r0 - hh), y1 = Math.min(H, r0 + hh);
    let nb = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = B.d[y*W+x]; nb += v*v; }
    if (nb === 0) return { dx: 0, dy: 0, score: 0 };
    const corr = (dx, dy) => {
      let s = 0, na = 0;
      for (let y = y0; y < y1; y++) {
        const ys = y - dy; if (ys < 0 || ys >= H) continue;
        for (let x = x0; x < x1; x++) {
          const xs = x - dx; if (xs < 0 || xs >= W) continue;
          const va = A.d[ys*W+xs]; if (va === 0) continue;
          s += va * B.d[y*W+x]; na += va*va;
        }
      }
      return na ? s / Math.sqrt(na * nb) : 0;
    };
    // recherche grossière (pas de 2) puis affinage
    let best = { dx: 0, dy: 0, s: corr(0, 0) };
    for (let dy = -ms; dy <= ms; dy += 2) for (let dx = -ms; dx <= ms; dx += 2) {
      const s = corr(dx, dy); if (s > best.s) best = { dx, dy, s };
    }
    const c = best;
    for (let dy = c.dy - 1; dy <= c.dy + 1; dy++) for (let dx = c.dx - 1; dx <= c.dx + 1; dx++) {
      const s = corr(dx, dy); if (s > best.s) best = { dx, dy, s };
    }
    return { dx: best.dx * f, dy: best.dy * f, score: best.s };
  }

  /*
   * Prévision au point (cx, cy) de la grille g (image la plus récente), pour un déplacement
   * v = (vx, vy) en px/minute. km = taille d'un pixel en km.
   * Renvoie pour chaque échéance {min, p (0..1), lv (intensité typique)}.
   */
  function forecast(g, w, h, cx, cy, vx, vy, km, leads) {
    return leads.map(L => {
      const sx = cx - vx * L, sy = cy - vy * L;
      const rad = (3 + 0.12 * L) / km;            // 3 km au départ, +7 km par heure d'échéance
      let n = 0, wet = 0; const lv = [];
      for (let y = Math.floor(sy - rad); y <= Math.ceil(sy + rad); y++) {
        if (y < 0 || y >= h) continue;
        for (let x = Math.floor(sx - rad); x <= Math.ceil(sx + rad); x++) {
          if (x < 0 || x >= w || (x - sx)**2 + (y - sy)**2 > rad*rad) continue;
          n++;
          const v = g[y*w + x];
          if (v >= RAIN) { wet++; lv.push(v); }
        }
      }
      lv.sort((a, b) => a - b);
      return { min: L, p: n ? wet / n : 0, lv: lv.length ? lv[Math.floor(lv.length * 0.75)] : 0 };
    });
  }

  const api = { level, grid, label, motion, forecast, RAIN, LEVELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Nowcast = api;
})(typeof self !== 'undefined' ? self : this);
