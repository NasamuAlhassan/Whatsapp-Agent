/* Wallpaper: an art-directed coastal scene, rendered once per theme to a bitmap.
   Layered sea swells and a sunlit copper ridge under a hazy sky, lit from the upper
   left (the same light source the glass highlights use), finished with film grain so
   it reads as a photograph rather than a vector gradient. Deterministic: the same
   picture every visit. */
(function () {
  const SCENES = {
    light: {
      sky: [[0, '#4f7d86'], [0.16, '#7fa2a3'], [0.27, '#d8cbb0'], [0.335, '#efc393']],
      sun: { x: 0.24, y: 0.31, r: 0.5, c: 'rgba(255,224,176,0.8)' },
      haze: 'rgba(255,244,228,0.45)', hazeAt: [0.2, 0.4],
      bands: [
        { y: 0.345, amp: 0.012, f: 1.3, ph: 0.4, a: '#93b6ad', b: '#b9cbbb' },
        { y: 0.375, amp: 0.018, f: 0.9, ph: 2.1, a: '#6a998f', b: '#8cb0a2' },
        { y: 0.415, amp: 0.012, f: 1.6, ph: 1.2, a: '#c98d5e', b: '#e2b385', ridge: 'rgba(255,236,205,0.8)' },
        { y: 0.445, amp: 0.026, f: 0.75, ph: 0.2, a: '#386a66', b: '#52827b' },
        { y: 0.53, amp: 0.026, f: 1.1, ph: 2.8, a: '#24504f', b: '#33605e' },
        { y: 0.66, amp: 0.02, f: 0.8, ph: 1.6, a: '#183839', b: '#21464a' },
      ],
      vignette: 'rgba(10,30,32,0.22)', grain: 7,
      glint: { c: '255,242,220', a: 0.6 },
    },
    dark: {
      sky: [[0, '#040a10'], [0.15, '#0a1b23'], [0.25, '#17323a'], [0.31, '#4a4030'], [0.35, '#ad6539']],
      sun: { x: 0.24, y: 0.34, r: 0.45, c: 'rgba(232,140,74,0.5)' },
      haze: 'rgba(255,170,110,0.1)', hazeAt: [0.22, 0.42],
      bands: [
        { y: 0.355, amp: 0.011, f: 1.3, ph: 0.4, a: '#1c3c40', b: '#26494a' },
        { y: 0.385, amp: 0.017, f: 0.9, ph: 2.1, a: '#12303a', b: '#1a3d42' },
        { y: 0.425, amp: 0.011, f: 1.6, ph: 1.2, a: '#86472a', b: '#b06438', ridge: 'rgba(255,170,100,0.65)' },
        { y: 0.455, amp: 0.024, f: 0.75, ph: 0.2, a: '#0c232a', b: '#123139' },
        { y: 0.54, amp: 0.024, f: 1.1, ph: 2.8, a: '#081a20', b: '#0c242b' },
        { y: 0.67, amp: 0.018, f: 0.8, ph: 1.6, a: '#050f13', b: '#08171c' },
      ],
      vignette: 'rgba(0,0,0,0.38)', grain: 6,
      glint: { c: '255,176,112', a: 0.5 },
    },
  };

  function seeded(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }

  function swell(ctx, w, h, s) {
    // A smooth swell line from summed sines, drawn with quadratic midpoints.
    const pts = [];
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * w;
      const u = i / steps;
      const y = h * (s.y + s.amp * (Math.sin(u * Math.PI * 2 * s.f + s.ph) * 0.65 + Math.sin(u * Math.PI * 2 * s.f * 2.3 + s.ph * 1.7) * 0.35));
      pts.push([x, y]);
    }
    ctx.beginPath();
    ctx.moveTo(-10, h + 10);
    ctx.lineTo(-10, pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i]; const [x1, y1] = pts[i + 1];
      ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    ctx.lineTo(w + 10, pts[pts.length - 1][1]);
    ctx.lineTo(w + 10, h + 10);
    ctx.closePath();
    return pts;
  }

  function render(theme) {
    const S = SCENES[theme] || SCENES.light;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(Math.min(2200, Math.max(900, innerWidth * dpr)));
    const h = Math.round(w * Math.max(0.62, Math.min(1.9, innerHeight / Math.max(innerWidth, 1))));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');

    // Sky
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    S.sky.forEach(([o, col]) => sky.addColorStop(o, col));
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);

    // Low sun, upper-left of centre: the scene's single light source
    const sun = ctx.createRadialGradient(S.sun.x * w, S.sun.y * h, 0, S.sun.x * w, S.sun.y * h, S.sun.r * Math.max(w, h));
    sun.addColorStop(0, S.sun.c); sun.addColorStop(0.35, S.sun.c.replace(/[\d.]+\)$/, '0.25)')); sun.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sun; ctx.fillRect(0, 0, w, h);

    // Swells, back to front, each lit from the left
    S.bands.forEach((b, i) => {
      if (ctx.filter !== undefined) ctx.filter = `blur(${Math.max(0.6, (S.bands.length - i) * 0.5) * (w / 1400)}px)`;
      const pts = swell(ctx, w, h, b);
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, b.b); g.addColorStop(0.45, b.a); g.addColorStop(1, b.a);
      ctx.fillStyle = g; ctx.fill();
      // depth: each swell darkens slightly toward its base
      const d = ctx.createLinearGradient(0, h * b.y, 0, h);
      d.addColorStop(0, 'rgba(0,0,0,0)'); d.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = d; ctx.fill();
      if (b.ridge) {
        ctx.filter = 'none';
        ctx.beginPath();
        pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        const rg = ctx.createLinearGradient(0, 0, w, 0);
        rg.addColorStop(0, b.ridge); rg.addColorStop(0.55, b.ridge.replace(/[\d.]+\)$/, '0.15)')); rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.strokeStyle = rg; ctx.lineWidth = Math.max(1.5, w / 900); ctx.stroke();
      }
    });
    ctx.filter = 'none';

    // Sun glitter: the low sun's reflection breaking into short glints on the swell,
    // a narrow column at the horizon that widens toward the viewer. Besides being
    // what a sea at dusk looks like, it gives the glass above something to bend.
    if (S.glint) {
      // Drawn unfiltered on their own layer, then softened once: filtering 2,200
      // separate draws is slow enough to lose the canvas on a low-memory device.
      const g = document.createElement('canvas');
      g.width = w; g.height = h;
      const gx = g.getContext('2d');
      const rnd = seeded(4242), k = w / 1400;
      const x0 = S.sun.x * w, top = h * (S.bands[0].y + 0.006);
      for (let i = 0; i < 2200; i++) {
        const t = Math.pow(rnd(), 1.5);                     // denser near the horizon
        const y = top + t * (h - top);
        const spread = (0.012 + t * 0.2) * w;               // perspective widening
        const x = x0 + ((rnd() + rnd() + rnd() - 1.5) / 1.5) * spread;
        const len = (3 + t * 34) * k * (0.35 + rnd());
        const th = Math.max(0.7, (0.7 + t * 2.4) * k);
        const a = (1 - t * 0.8) * S.glint.a * (0.25 + rnd() * 0.75);
        gx.fillStyle = `rgba(${S.glint.c},${a.toFixed(3)})`;
        gx.fillRect(x - len / 2, y, len, th);
      }
      if (ctx.filter !== undefined) ctx.filter = `blur(${(0.5 * k).toFixed(2)}px)`;
      ctx.drawImage(g, 0, 0);
      ctx.filter = 'none';
      g.width = g.height = 0; // free it now
    }

    // Atmospheric haze sitting on the horizon
    const hz = ctx.createLinearGradient(0, h * S.hazeAt[0], 0, h * S.hazeAt[1]);
    hz.addColorStop(0, 'rgba(0,0,0,0)'); hz.addColorStop(0.55, S.haze); hz.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hz; ctx.fillRect(0, 0, w, h);

    // Gentle vignette
    const v = ctx.createRadialGradient(w * 0.4, h * 0.45, Math.min(w, h) * 0.35, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, S.vignette);
    ctx.fillStyle = v; ctx.fillRect(0, 0, w, h);

    // Film grain (deterministic)
    const img = ctx.getImageData(0, 0, w, h);
    const px = img.data, rnd = seeded(7331), k = S.grain;
    for (let i = 0; i < px.length; i += 4) {
      const n = (rnd() + rnd() - 1) * k;
      px[i] += n; px[i + 1] += n; px[i + 2] += n;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  const cache = {};
  function apply(theme) {
    const set = (url) => document.documentElement.style.setProperty('--wall', `url("${url}")`);
    if (cache[theme]) return set(cache[theme]);
    // Render off the critical path so first paint isn't delayed.
    const attempt = (n) => (window.requestIdleCallback || ((f) => setTimeout(f, 1)))(() => {
      let c;
      try { c = render(theme); } catch { c = null; }
      // A canvas the browser had to drop under memory pressure comes back blank:
      // try again a little later rather than show an empty picture.
      const blank = !c || c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3] === 0;
      if (blank) { if (n < 3) setTimeout(() => attempt(n + 1), 1500 * (n + 1)); return; }
      c.toBlob((blob) => {
        if (!blob) return;
        cache[theme] = URL.createObjectURL(blob);
        if (document.documentElement.dataset.theme === theme) set(cache[theme]);
      }, 'image/webp', 0.9);
    });
    attempt(0);
  }
  window.Wallpaper = { apply };
})();
