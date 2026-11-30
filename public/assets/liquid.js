/* Liquid Glass engine.
   For every .glass element it builds an SVG filter whose displacement map is computed
   from that element's exact size and corner radius. Near the rim the backdrop is bent
   inward along the surface normal (a convex bevel, strongest at the very edge), so
   whatever sits behind appears to curve around the glass; the centre stays optically
   clean. The filter is used as the element's backdrop-filter (Chromium). Other engines
   keep the CSS material (blur + saturation + specular rim) as a graceful fallback.
   Also: a pointer-tracked specular sheen and a physical press response. */
(function () {
  const root = document.documentElement;
  const chromium = !!(navigator.userAgentData && navigator.userAgentData.brands || []).some((b) => /Chromium/i.test(b.brand));
  const reduceTransparency = matchMedia('(prefers-reduced-transparency: reduce)').matches;
  const canRefract = chromium && !reduceTransparency;
  const hover = matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (canRefract) root.classList.add('lg-on');

  const NS = 'http://www.w3.org/2000/svg';
  let defs = null;
  function ensureDefs() {
    if (defs) return defs;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    defs = document.createElementNS(NS, 'defs');
    svg.appendChild(defs);
    document.body.appendChild(svg);
    return defs;
  }

  /* Displacement map for a rounded rectangle.
     R/G encode the x/y sampling offset (128 = none). Inside the bevel we sample
     toward the centre, scaled by a convex profile: 1 - sqrt(1 - t^2). */
  const mapCache = new Map();
  function displacementMap(w, h, r, bezel) {
    const key = `${w}x${h}r${r}b${bezel}`;
    if (mapCache.has(key)) return mapCache.get(key);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const hw = w / 2, hh = h / 2;
    const ix = hw - r, iy = hh - r;
    for (let y = 0; y < h; y++) {
      const py = y + 0.5 - hh;
      const ay = Math.abs(py);
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - hw;
        const ax = Math.abs(px);
        const qx = ax - ix, qy = ay - iy;
        // signed distance to the rounded rect (negative inside)
        const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
        const sd = Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
        const inside = -sd;
        let R = 128, G = 128;
        if (inside >= 0 && inside < bezel) {
          // outward normal of the nearest edge
          let nx, ny;
          if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; nx = (qx / l) * Math.sign(px); ny = (qy / l) * Math.sign(py); }
          else if (qx > qy) { nx = Math.sign(px); ny = 0; }
          else { nx = 0; ny = Math.sign(py); }
          const t = 1 - inside / bezel;           // 0 at bevel start, 1 at the rim
          const m = 1 - Math.sqrt(1 - t * t);      // convex bevel profile
          R = 128 - nx * m * 127;                  // sample inward: rim magnifies
          G = 128 - ny * m * 127;
        }
        const i = (y * w + x) * 4;
        d[i] = R; d[i + 1] = G; d[i + 2] = 128; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const url = c.toDataURL('image/png');
    if (mapCache.size > 40) mapCache.clear();
    mapCache.set(key, url);
    return url;
  }

  let seq = 0;
  function build(el) {
    if (!canRefract) return;
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    if (w < 8 || h < 8) return;
    const cs = getComputedStyle(el);
    const r = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, w / 2, h / 2);
    const bezel = Math.max(6, Math.min(parseFloat(el.dataset.bezel || '') || Math.min(24, r * 0.9), Math.min(w, h) / 2 - 1));
    const frost = parseFloat(el.dataset.frost || '') || (el.classList.contains('clear') ? 2.2 : 5);
    const strength = parseFloat(el.dataset.refraction || '') || bezel * 1.6;
    const key = `${w}|${h}|${r}|${bezel}|${frost}|${strength}`;
    if (el._lgKey === key) return;
    el._lgKey = key;
    const id = el._lgId || (el._lgId = `lg-${++seq}`);
    const old = document.getElementById(id);
    if (old) old.remove();
    const f = document.createElementNS(NS, 'filter');
    f.setAttribute('id', id);
    f.setAttribute('x', '0'); f.setAttribute('y', '0');
    f.setAttribute('width', w); f.setAttribute('height', h);
    f.setAttribute('filterUnits', 'userSpaceOnUse');
    f.setAttribute('primitiveUnits', 'userSpaceOnUse');
    f.setAttribute('color-interpolation-filters', 'sRGB');
    f.innerHTML =
      `<feGaussianBlur in="SourceGraphic" stdDeviation="${frost}" result="frost"/>` +
      `<feImage href="${displacementMap(w, h, Math.round(r), Math.round(bezel))}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>` +
      `<feDisplacementMap in="frost" in2="map" scale="${strength}" xChannelSelector="R" yChannelSelector="G" result="bent"/>` +
      `<feColorMatrix in="bent" type="saturate" values="${el.classList.contains('clear') ? 1.35 : 1.7}"/>`;
    ensureDefs().appendChild(f);
    el.style.backdropFilter = `url(#${id})`;
    el.style.webkitBackdropFilter = `url(#${id})`;
  }

  const ro = 'ResizeObserver' in window ? new ResizeObserver((entries) => {
    requestAnimationFrame(() => entries.forEach((e) => build(e.target)));
  }) : null;

  function onMove(e) {
    const el = e.currentTarget, r = el.getBoundingClientRect();
    el.style.setProperty('--lx', `${((e.clientX - r.left) / r.width) * 100}%`);
    el.style.setProperty('--ly', `${((e.clientY - r.top) / r.height) * 100 - 40}%`);
  }
  function onLeave(e) { e.currentTarget.style.removeProperty('--lx'); e.currentTarget.style.removeProperty('--ly'); }
  function press(e) { e.currentTarget.classList.add('pressed'); }
  function release(e) { e.currentTarget.classList.remove('pressed'); }

  function register(el) {
    if (el._lg) { build(el); return; }
    el._lg = true;
    build(el);
    if (ro) ro.observe(el);
    if (hover) { el.addEventListener('pointermove', onMove); el.addEventListener('pointerleave', onLeave); }
    if (el.classList.contains('pressable')) {
      el.addEventListener('pointerdown', press);
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => el.addEventListener(t, release));
    }
  }
  function scan(scope) { (scope || document).querySelectorAll('.glass').forEach(register); }

  window.LiquidGlass = { scan, register, refresh: (el) => { if (el) { el._lgKey = null; build(el); } }, canRefract };
})();
