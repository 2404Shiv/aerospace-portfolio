import { naca4412, panelSolver, inside, navier, navierTerms, plateStress, plate, wingSection, wingDrop, wingLoads, booms, panels, laminate, diffuse, balance } from './physics.js?v=dev';
import { cfd, upper, lower } from './data.js?v=dev';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let paused = calm.matches;

/* ---------- shared drawing loop: only visible canvases run ---------- */
const scenes = [];
function scene(el, { size, draw, always }) {
  const s = { el, draw, size, on: false, dirty: true, always, w: 0, h: 0 };
  s.ctx = el.getContext('2d');
  new ResizeObserver(() => {
    if (!size) return;
    const d = Math.min(devicePixelRatio || 1, 2), r = el.getBoundingClientRect();
    if (!r.width) return;
    s.w = el.clientWidth; s.h = el.clientHeight; el.width = s.w * d; el.height = s.h * d;
    s.ctx.setTransform(d, 0, 0, d, 0, 0); size(s); s.dirty = true;
  }).observe(el);
  new IntersectionObserver(([e]) => { s.on = e.isIntersecting; s.dirty = true; }).observe(el);
  scenes.push(s);
  return s;
}
let lastFrame = 0;
function loop(t) {
  requestAnimationFrame(loop);
  if (t - lastFrame < 14) return; // about 60 steps a second, whatever the display's refresh rate
  lastFrame = t;
  for (const s of scenes) if (s.on && (s.dirty || (s.always && !paused))) { s.dirty = false; s.draw(s, t); }
}
const motion = $('#motion');
const setPaused = (v) => { paused = v; motion.textContent = v ? 'Play motion' : 'Pause motion'; };
motion.onclick = () => setPaused(!paused);
setPaused(paused);
calm.addEventListener('change', () => setPaused(calm.matches));

const minus = (v) => String(v).replace('-', '−');
/* axis text and lines shared by the plots */
const label = (g, t, x, y, align = 'center', size = 14) => { g.font = `600 ${size}px Archivo, sans-serif`; g.textAlign = align; g.fillText(t, x, y); };
const line = (g, ...q) => { g.beginPath(); q.forEach(([x, y]) => g.lineTo(x, y)); g.stroke(); };
const arrow = (g, x0, y0, x1, y1, head = 6) => {
  const a = Math.atan2(y1 - y0, x1 - x0);
  line(g, [x0, y0], [x1, y1]);
  line(g, [x1 - head * Math.cos(a - 0.5), y1 - head * Math.sin(a - 0.5)], [x1, y1], [x1 - head * Math.cos(a + 0.5), y1 - head * Math.sin(a + 0.5)]);
};

/* contour colours, slow to fast */
const ramp = (stops) => (v) => {
  v = Math.max(0, Math.min(0.9999, v)) * (stops.length - 1);
  const i = v | 0, f = v - i, a = stops[i], b = stops[i + 1];
  return `rgb(${a.map((c, k) => Math.round(c + (b[k] - c) * f)).join()})`;
};
const jet = ramp([[24, 62, 190], [10, 140, 190], [30, 158, 96], [226, 160, 0], [214, 44, 14]]);
const jetLight = ramp([[40, 80, 235], [30, 185, 225], [70, 205, 110], [250, 205, 40], [240, 60, 30]]);

/* ---------- hero: live flow over the NACA 4412 ---------- */
{
  const foil = panelSolver(), pts = naca4412(90);
  const G = { x0: -2.6, y0: -1.9, h: 0.032, nx: 200, ny: 120 }, F = new Float32Array(G.nx * G.ny * 4);
  let ready = false, alpha = 0, mode = 'flow';
  const build = () => {
    for (let j = 0, k = 0; j < G.ny; j++) for (let i = 0; i < G.nx; i++, k += 4) {
      let x = G.x0 + i * G.h, y = G.y0 + j * G.h;
      if (x > -0.03 && x < 1.03 && Math.abs(y) < 0.14 && inside(pts, x, y)) { // nodes inside the body take the value just outside the nearest surface
        let d = 9, n = 1;
        for (let q = 1; q < pts.length - 1; q++) { const e = Math.hypot(pts[q][0] - x, pts[q][1] - y); if (e < d) { d = e; n = q; } }
        const tx = pts[n + 1][0] - pts[n - 1][0], ty = pts[n + 1][1] - pts[n - 1][1], l = Math.hypot(tx, ty);
        x = pts[n][0] - (ty / l) * 0.012; y = pts[n][1] + (tx / l) * 0.012;
      }
      F.set(foil.basisAt(x, y), k);
    }
    ready = true;
  };
  const vel = (X, Y, c, s) => { // wind axes in, wind axes out
    const bx = 0.4 + X * c - Y * s, by = X * s + Y * c;
    const gx = (bx - G.x0) / G.h, gy = (by - G.y0) / G.h, i = gx | 0, j = gy | 0;
    if (gx < 0 || gy < 0 || i >= G.nx - 1 || j >= G.ny - 1) return [1, 0];
    const a = gx - i, b = gy - j, k = (j * G.nx + i) * 4, r = G.nx * 4;
    const at = (q) => (F[k + q] * (1 - a) + F[k + 4 + q] * a) * (1 - b) + (F[k + r + q] * (1 - a) + F[k + r + 4 + q] * a) * b;
    const u = at(0) * c + at(2) * s, v = at(1) * c + at(3) * s;
    return [u * c + v * s, -u * s + v * c];
  };
  const P = [], BINS = 20;
  const spawn = (s, p, any) => {
    p.x = any ? -s.cx / s.k + (Math.random() * s.w) / s.k : -s.cx / s.k - Math.random() * 0.15;
    p.y = (s.cy - Math.random() * s.h) / s.k; p.life = 400 + Math.random() * 500;
  };
  const step = (s, dt) => {
    const c = Math.cos(alpha), n = Math.sin(alpha), g = s.ctx, bins = Array.from({ length: BINS }, () => new Path2D());
    for (const p of P) {
      const [u, v] = vel(p.x, p.y, c, n), ox = p.x, oy = p.y;
      p.x += u * dt; p.y += v * dt;
      const bx = 0.4 + p.x * c - p.y * n, by = p.x * n + p.y * c;
      if (--p.life < 0 || p.x * s.k > s.w - s.cx || (bx > -0.02 && bx < 1.02 && Math.abs(by) < 0.13 && inside(pts, bx, by))) { spawn(s, p, p.life < 0); continue; }
      const q = Math.max(0, Math.min(BINS - 1, ((Math.hypot(u, v) - 0.45) / 1.35) * BINS | 0)), b = bins[q];
      b.moveTo(s.cx + ox * s.k, s.cy - oy * s.k); b.lineTo(s.cx + p.x * s.k, s.cy - p.y * s.k);
    }
    g.lineWidth = 1.5;
    bins.forEach((b, q) => { g.strokeStyle = mode === 'flow' ? jet(q / (BINS - 1)) : 'rgba(12,28,43,.5)'; g.stroke(b); });
  };
  const body = (s, erase) => { // erase clears last frame's position so the pitching aerofoil leaves no smear
    const g = s.ctx, c = Math.cos(alpha), n = Math.sin(alpha);
    g.beginPath();
    for (const [x, y] of pts) { const X = x - 0.4; g.lineTo(s.cx + (X * c + y * n) * s.k, s.cy - (-X * n + y * c) * s.k); }
    g.closePath(); g.fillStyle = '#0c1c2b'; g.fill();
    if (erase) { g.lineWidth = 4; g.stroke(); }
  };
  const slider = $('#alpha'), target = () => (+slider.value * Math.PI) / 180;
  const still = (s) => { s.ctx.clearRect(0, 0, s.w, s.h); for (let i = 0; i < 70; i++) step(s, 0.012); body(s); };
  const hero = scene($('#flow'), {
    always: true,
    size(s) {
      s.k = Math.min(s.w * (s.w < 800 ? 0.74 : 0.46), 760); s.cx = s.w * 0.47;
      const a = $('.hero-top').getBoundingClientRect(), b = $('.tunnel').getBoundingClientRect(), t = s.el.getBoundingClientRect();
      s.cy = (a.bottom + b.top) / 2 - t.top;
      P.length = 0; const n = Math.min(1700, (s.w * s.h) / 620);
      for (let i = 0; i < n; i++) { const p = {}; spawn(s, p, true); P.push(p); }
    },
    draw(s) {
      if (!ready) build();
      if (paused) { alpha = target(); return still(s); }
      const g = s.ctx;
      g.globalCompositeOperation = 'destination-out'; g.strokeStyle = '#000'; body(s, true);
      alpha += (target() - alpha) * 0.055; g.fillStyle = 'rgba(0,0,0,.055)'; g.fillRect(0, 0, s.w, s.h);
      g.globalCompositeOperation = 'source-over';
      step(s, 0.0085); body(s);
    },
  });
  /* pressure field: Cp = 1 - V^2 in bands, strongest near the surface and clear in the far field */
  const buf = document.createElement('canvas'), bg = buf.getContext('2d'), CELL = 4;
  let key = '';
  const field = scene($('#press'), {
    always: true, size() { key = ''; },
    draw(s) {
      const k = mode + alpha.toFixed(4), h = hero;
      if (k === key || !ready || !h.k) return;
      key = k; s.ctx.clearRect(0, 0, s.w, s.h);
      if (mode !== 'press') return;
      const W = buf.width = Math.ceil(s.w / CELL), H = buf.height = Math.ceil(s.h / CELL), im = bg.createImageData(W, H), c = Math.cos(alpha), n = Math.sin(alpha);
      for (let j = 0, q = 0; j < H; j++) for (let i = 0; i < W; i++, q += 4) {
        const [u, v] = vel((i * CELL - h.cx) / h.k, (h.cy - j * CELL) / h.k, c, n), cp = 1 - u * u - v * v;
        const b = Math.round(cp * 8) / 8, a = Math.min(1, Math.abs(b) * 1.15), t = Math.min(1, Math.abs(b) / 1.8);
        im.data[q] = b < 0 ? 60 + 60 * t : 255; im.data[q + 1] = b < 0 ? 130 - 100 * t : 100; im.data[q + 2] = b < 0 ? 235 - 55 * t : 40; im.data[q + 3] = a * 235;
      }
      bg.putImageData(im, 0, 0); s.ctx.imageSmoothingQuality = 'high'; s.ctx.drawImage(buf, 0, 0, W * CELL, H * CELL);
    },
  });
  /* overlay: incidence, chord line and surface pressure vectors from the exact panel solution */
  const probes = [];
  for (let i = 3; i < pts.length - 3; i += 4) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i + 1], d = Math.hypot(x1 - x0, y1 - y0), nx = -(y1 - y0) / d, ny = (x1 - x0) / d;
    probes.push({ x: pts[i][0], y: pts[i][1], nx, ny });
  }
  const over = scene($('#foil'), {
    always: true, size() {},
    draw(s) {
      const g = s.ctx, h = hero, c = Math.cos(alpha), n = Math.sin(alpha);
      if (!h.k) return;
      const at = (x, y) => [h.cx + ((x - 0.4) * c + y * n) * h.k, h.cy - (-(x - 0.4) * n + y * c) * h.k];
      g.clearRect(0, 0, s.w, s.h); g.strokeStyle = g.fillStyle = '#0c1c2b';
      const [tx, ty] = at(1, 0), R = 0.42 * h.k;
      g.lineWidth = 1.25; g.setLineDash([6, 6]);
      line(g, at(1, 0), at(-0.18, 0)); line(g, [tx, ty], [tx - 1.18 * h.k, ty]); g.setLineDash([]);
      g.beginPath(); g.arc(tx, ty, R * 1.9, Math.PI, Math.PI + alpha, alpha < 0); g.stroke();
      label(g, 'α', tx - R * 1.9 - 12, ty - (R * 1.9 * alpha) / 2 + 5, 'center', 18);
      if (mode !== 'press') return;
      g.lineWidth = 1.5;
      for (const p of probes) {
        p.b ||= foil.basisAt(p.x + p.nx * 0.006, p.y + p.ny * 0.006);
        const u = p.b[0] * c + p.b[2] * n, v = p.b[1] * c + p.b[3] * n, cp = 1 - u * u - v * v, l = Math.min(0.34, Math.abs(cp) * 0.052);
        if (l < 0.012) continue;
        const a = at(p.x, p.y), b = at(p.x + p.nx * l, p.y + p.ny * l);
        g.strokeStyle = cp < 0 ? '#3b1fa8' : '#b33205';
        cp < 0 ? arrow(g, ...a, ...b) : arrow(g, ...b, ...a);
      }
    },
  });
  $$('[data-mode]').forEach((b) => (b.onclick = () => {
    mode = b.dataset.mode; $$('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    hero.ctx.clearRect(0, 0, hero.w, hero.h); hero.dirty = field.dirty = over.dirty = true;
  }));
  slider.oninput = () => {
    $('#alpha-out').textContent = (+slider.value).toFixed(slider.value % 1 ? 2 : 0) + '°';
    $('#cl-out').textContent = foil.cl(target()).toFixed(2); hero.dirty = field.dirty = over.dirty = true;
  };
  slider.oninput();
}

/* ---------- pressure chart ---------- */
{
  const W = 720, H = 520, L = 46, R = 14, T = 16, B = 46, NS = 'http://www.w3.org/2000/svg';
  const X = (v) => L + v * (W - L - R), Y = (c) => T + ((c + 7.2) / 8.6) * (H - T - B);
  const cut = cfd.findIndex((d, i) => i > 5 && d[0] === 1) + 1, low = cfd.slice(0, cut), top = cfd.slice(cut);
  const path = (d) => 'M' + d.map(([x, c]) => `${X(x).toFixed(1)} ${Y(c).toFixed(1)}`).join('L');
  const sorted = (d) => d.filter((q) => q[0] >= 0).sort((a, b) => a[0] - b[0]);
  const ticks = [-6, -4, -2, 0].map((c) => `<path class="grid" d="M${L} ${Y(c)}H${W - R}"/><text x="${L - 10}" y="${Y(c) + 5}" text-anchor="end">${String(c).replace('-', '−')}</text>`).join('')
    + [0, 0.25, 0.5, 0.75, 1].map((x) => `<text x="${X(x)}" y="${H - 20}" text-anchor="middle">${x}</text>`).join('');
  const box = $('#cp');
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Pressure coefficient against chord position. The simulation follows the measured points, with a suction peak near minus 6.9 at the nose.">
    <path class="area" d="${path([...sorted(top), ...sorted(low).reverse()])}Z"/>${ticks}<text x="${X(0.5)}" y="${H - 1}" text-anchor="middle">Position along chord, x/c</text>
    <path class="cfd" d="${path(sorted(top))}"/><path class="cfd" d="${path(sorted(low))}"/>
    ${upper.map(([x, c]) => `<circle class="up" cx="${X(x)}" cy="${Y(c)}" r="4.5"/>`).join('')}${lower.map(([x, c]) => `<circle class="lo" cx="${X(x)}" cy="${Y(c)}" r="4.5"/>`).join('')}
    <g transform="translate(${X(0.42)} ${Y(-6.6)})"><path class="cfd" d="M0 0H30"/><text x="42" y="5">My CFD, medium mesh</text><circle class="up" cx="15" cy="28" r="4.5"/><text x="42" y="33">Measured, upper surface</text><circle class="lo" cx="15" cy="56" r="4.5"/><text x="42" y="61">Measured, lower surface</text></g>
    <path class="cur" d="" /></svg><div class="tip"></div>`;
  const svg = box.firstChild, tip = $('.tip'), cur = svg.querySelector('.cur'), f = (v) => v.toFixed(2).replace('-', '−');
  const near = (d, x) => d.reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a));
  svg.onpointermove = (e) => {
    const r = svg.getBoundingClientRect(), x = Math.max(0, Math.min(1, (((e.clientX - r.left) / r.width) * W - L) / (W - L - R)));
    const u = near(upper, x), l = near(lower, u[0]);
    cur.setAttribute('d', `M${X(u[0])} ${T}V${H - B}`);
    tip.innerHTML = `Upper surface, x/c ${u[0].toFixed(2)}<br>CFD <b>${f(near(top, u[0])[1])}</b>, measured <b>${f(u[1])}</b><br>Lower surface, x/c ${l[0].toFixed(2)}<br>CFD <b>${f(near(low, l[0])[1])}</b>, measured <b>${f(l[1])}</b>`;
    tip.style.opacity = 1;
    const px = (X(u[0]) / W) * r.width;
    tip.style.left = Math.min(r.width - tip.offsetWidth, px + 14 + tip.offsetWidth > r.width ? px - tip.offsetWidth - 14 : px + 14) + 'px';
    tip.style.top = r.height * 0.36 + 'px';
  };
  svg.onpointerleave = () => { tip.style.opacity = 0; cur.setAttribute('d', ''); };
}

/* ---------- wing box in 3D ---------- */
{
  const { skin, webs } = wingSection(), NZ = 36, L = 1500, EX = 15, MAX = 17.6879;
  let yaw = -0.75, pitch = 0.42, load = 1, shown = 0, spin = true, xray = false;
  const s = scene($('#wing3d'), {
    always: true, size() {},
    draw(s) {
      if (spin && !paused) yaw += 0.0022;
      shown += paused ? load - shown : (load - shown) * 0.08;
      const g = s.ctx, k = Math.min(s.w / 1750, s.h / 1200), cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      g.clearRect(0, 0, s.w, s.h);
      const proj = (x, y, z) => {
        const X = x - 160, Y = y - wingDrop(z) * EX * shown + 70, Z = z - L / 2;
        const a = X * cy + Z * sy, b = -X * sy + Z * cy, d = Y * sp + b * cp, q = 3600 / (3600 - d);
        return [s.w / 2 + a * k * q, s.h / 2 - (Y * cp - b * sp) * k * q, d];
      };
      const Q = [];
      const strip = (line, inner) => {
        const rows = [];
        for (let i = 0; i <= NZ; i++) rows.push(line.map(([x, y]) => proj(x, y, (i * L) / NZ)));
        for (let i = 0; i < NZ; i++) for (let j = 0; j < line.length - 1; j++) {
          const p = [rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]];
          Q.push([(p[0][2] + p[1][2] + p[2][2] + p[3][2]) / 4, p, (wingDrop(((i + 0.5) * L) / NZ) * shown) / MAX, inner]);
        }
      };
      strip(skin); webs.forEach((w) => strip([w[0], [w[0][0], 0], w[1]], true));
      Q.sort((a, b) => a[0] - b[0]);
      g.lineWidth = 0.6; g.lineJoin = 'round';
      for (const [, p, v, inner] of Q) {
        g.beginPath(); p.forEach(([x, y]) => g.lineTo(x, y)); g.closePath();
        g.globalAlpha = xray && !inner ? 0.13 : 1; g.fillStyle = jetLight(v); g.fill();
        if (inner && !xray) { g.fillStyle = 'rgba(10,20,40,.35)'; g.fill(); }
        g.globalAlpha = xray && !inner ? 0.35 : 1; g.strokeStyle = xray && !inner ? '#9fc4ea' : 'rgba(10,20,40,.55)'; g.stroke();
      }
      g.globalAlpha = 1;
      // pressure on the flat upper skin
      g.strokeStyle = '#fff'; g.lineWidth = 1.5;
      if (shown > 0.03) for (let i = 0; i <= 6; i++) for (const x of [40, 150, 260]) {
        const z = 60 + i * 230, a = proj(x, 60 + 130 * shown + 14, z), b = proj(x, 66, z);
        arrow(g, a[0], a[1], b[0], b[1], 5);
      }
      // clamped root
      g.beginPath(); skin.forEach(([x, y]) => { const p = proj(x, y, 0); g.lineTo(p[0], p[1]); }); g.closePath();
      g.strokeStyle = '#ff5a1f'; g.lineWidth = 3; g.stroke();
      if (Math.abs(load - shown) > 0.002) s.dirty = true;
    },
  });
  let drag = null;
  s.el.onpointerdown = (e) => { drag = [e.clientX, e.clientY, yaw, pitch]; spin = false; s.el.setPointerCapture(e.pointerId); };
  s.el.onpointermove = (e) => {
    if (!drag) return;
    yaw = drag[2] + (e.clientX - drag[0]) * 0.008; pitch = Math.max(-0.2, Math.min(1.3, drag[3] + (e.clientY - drag[1]) * 0.006)); s.dirty = true;
  };
  s.el.onpointerup = s.el.onpointercancel = () => { drag = null; };
  $('#xray').onclick = (e) => { xray = !xray; e.currentTarget.setAttribute('aria-pressed', xray); s.dirty = true; };
  $('#load').oninput = (e) => {
    load = e.target.value / 100; s.dirty = true;
    $('#load-out').textContent = (22.5 * load).toFixed(1) + ' kN'; $('#tip-out').textContent = (17.69 * load).toFixed(2) + ' mm';
  };
}

/* ---------- shear flow round the section, with shear force and bending moment diagrams ---------- */
{
  const inp = $('#station');
  const s = scene($('#shear'), {
    always: true, size() {},
    draw(s, t) {
      const g = s.ctx, z = +inp.value, F = wingLoads(z), top = s.h * 0.52, k = Math.min((s.w - 40) / 470, (top - 40) / 150);
      const ox = s.w / 2 - 160 * k, oy = top / 2 + 6, at = (i) => [ox + booms[i - 1][0] * k, oy - booms[i - 1][1] * k];
      g.clearRect(0, 0, s.w, s.h); g.lineCap = 'butt';
      for (const [a, b, q] of panels) {
        const w = Math.abs(q) * F.q, p = new Path2D(), [x0, y0] = at(a), [x1, y1] = at(b);
        if (a === 12) p.arc(ox, oy, 60 * k, Math.PI / 2, Math.PI * 1.5); else { p.moveTo(x0, y0); p.lineTo(x1, y1); }
        g.setLineDash([]); g.lineWidth = 1.5; g.strokeStyle = '#eef4fa66'; g.stroke(p);
        if (w < 0.5) continue;
        g.lineWidth = 2 + w / 7; g.strokeStyle = jetLight(w / 73); g.setLineDash([14, 9]);
        g.lineDashOffset = -Math.sign(q) * (paused ? 0 : (t * (0.012 + w * 0.0006)) % 23); g.stroke(p);
      }
      g.setLineDash([]); g.fillStyle = '#fff';
      booms.forEach(([, , B], i) => { g.beginPath(); g.arc(...at(i + 1), Math.sqrt(B) * 0.32, 0, 7); g.fill(); });
      // diagrams, each scaled to its root value
      const gap = 26, W = (s.w - gap) / 2, y1 = s.h - 26, y0 = top + 34, root = wingLoads(0);
      [['Shear force', 'V'], ['Bending moment', 'M']].forEach(([name, f], i) => {
        const x = i * (W + gap), X = (v) => x + (v / 1500) * W, Y = (v) => y1 - (v / root[f]) * (y1 - y0);
        g.beginPath(); g.moveTo(x, y1); for (let v = 0; v <= 1500; v += 30) g.lineTo(X(v), Y(wingLoads(v)[f])); g.closePath();
        g.fillStyle = '#ff5a1f40'; g.fill(); g.strokeStyle = '#ff8a5c'; g.lineWidth = 2; g.stroke();
        g.strokeStyle = '#fff'; g.lineWidth = 1.5; line(g, [X(z), y1], [X(z), y0 - 4]);
        g.fillStyle = '#fff'; g.beginPath(); g.arc(X(z), Y(F[f]), 5, 0, 7); g.fill();
        label(g, name, x, y0 - 14, 'left'); label(g, 'Root', x, y1 + 20, 'left', 13); label(g, 'Tip', x + W, y1 + 20, 'right', 13);
      });
    },
  });
  inp.oninput = () => {
    const F = wingLoads(+inp.value); s.dirty = true;
    $('#z-out').textContent = `${inp.value} mm`; $('#V-out').textContent = `${(F.V / 1e3).toFixed(1)} kN`; $('#M-out').textContent = `${(F.M / 1e6).toFixed(2)} kN m`;
    $('#S-out').textContent = `${F.sigma.toFixed(1)} MPa`; $('#q-out').textContent = `${(48.5355 * F.q).toFixed(1)} N/mm`;
  };
  inp.oninput();
}

/* ---------- plate: live Navier series ---------- */
{
  const NX = 46, NY = 28, tone = ramp([[255, 236, 224], [255, 178, 140], [190, 70, 60], [60, 40, 90], [12, 28, 43]]);
  const sgrid = (m) => { const f = plateStress(m), o = []; for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) o.push(Math.abs(f((i * plate.a) / NX, (j * plate.b) / NY)[1])); return o; };
  let view = 'w', stress = null, peak = 1;
  const grid = (m) => { const w = navier(m), o = []; for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) o.push(w((i * plate.a) / NX, (j * plate.b) / NY)); return o; };
  let goal = grid(1), now = goal.map(() => 0);
  const s = scene($('#plate3d'), {
    always: true, size() {},
    draw(s, t) {
      let gap = 0;
      now = now.map((v, i) => { const d = goal[i] - v; gap = Math.max(gap, Math.abs(d)); return paused ? goal[i] : v + d * 0.07; });
      const g = s.ctx, yaw = paused ? -0.5 : -0.5 + Math.sin(t / 5200) * 0.28, c = Math.cos(yaw), n = Math.sin(yaw), tilt = 0.5, k = Math.min(s.w / 900, s.h / 520);
      g.clearRect(0, 0, s.w, s.h);
      const P = now.map((w, i) => {
        const x = ((i % (NX + 1)) / NX - 0.5) * plate.a, y = (((i / (NX + 1)) | 0) / NY - 0.5) * plate.b;
        const a = x * c - y * n, b = x * n + y * c;
        return [s.w / 2 + a * k, s.h * 0.42 + (b * tilt + w * 7 * 0.86) * k, b];
      });
      const Q = [];
      for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const q = j * (NX + 1) + i; Q.push([P[q][2], q]); }
      Q.sort((a, b) => a[0] - b[0]);
      g.lineWidth = 0.7; g.strokeStyle = 'rgba(12,28,43,.55)';
      for (const [, q] of Q) {
        g.beginPath(); for (const r of [q, q + 1, q + NX + 2, q + NX + 1]) g.lineTo(P[r][0], P[r][1]);
        g.closePath(); g.fillStyle = tone(view === 'w' ? now[q] / 25.6 : stress[q] / peak); g.fill(); g.stroke();
      }
    },
  });
  const inp = $('#modes');
  /* coefficient map */
  const M = 8, terms = navierTerms(2 * M - 1), big = Math.log10(Math.abs(terms[0][2])), small = Math.min(...terms.map((q) => Math.log10(Math.abs(q[2]))));
  const map = scene($('#modes-map'), {
    size() {},
    draw(s) {
      const g = s.ctx, m0 = 2 * inp.value + 1, o = 34, c = (Math.min(s.w, s.h) - o) / M;
      g.clearRect(0, 0, s.w, s.h);
      for (const [m, n, w] of terms) {
        const v = (Math.log10(Math.abs(w)) - small) / (big - small), x = o + ((m - 1) / 2) * c, y = ((n - 1) / 2) * c, on = m <= m0 && n <= m0;
        g.fillStyle = on ? tone(0.25 + v * 0.75) : '#0c1c2b1c'; g.fillRect(x + 1.5, y + 1.5, c - 3, c - 3);
        if (on) { g.fillStyle = v < 0.3 ? '#0c1c2b' : '#fff'; if (c > 34) label(g, minus(Math.floor(Math.log10(Math.abs(w)))), x + c / 2, y + c / 2 + 5, 'center', 13); }
      }
      g.fillStyle = '#0c1c2b';
      for (let i = 0; i < M; i++) { label(g, 2 * i + 1, o + (i + 0.5) * c, M * c + 20); label(g, 2 * i + 1, o - 12, (i + 0.5) * c + 5); }
    },
  });
  $$('[data-tone]').forEach((b) => (b.onclick = () => { view = b.dataset.tone; $$('[data-tone]').forEach((x) => x.setAttribute('aria-pressed', x === b)); s.dirty = true; }));
  inp.oninput = () => {
    const m = 2 * inp.value + 1, w = navier(m)(plate.a / 2, plate.b / 2);
    goal = grid(m); stress = sgrid(m); peak = Math.max(...stress); s.dirty = map.dirty = true;
    $('#s-out').textContent = minus(plateStress(m)(plate.a / 2, plate.b / 2)[1].toFixed(1)) + ' MPa';
    $('#modes-out').textContent = m; $('#w-out').textContent = w.toFixed(2) + ' mm'; $('#e-out').textContent = (Math.abs(w - 25.11) / 25.11 * 100).toFixed(2) + '%';
  };
  inp.oninput();
}

/* ---------- laminate ---------- */
{
  const R = {
    1: ['0.315', 'Removing a 60° ply makes it weaker than the original.'],
    2: ['0.295', 'The obvious choice is the worst one. Without the 0° ply the laminate is at its weakest.'],
    3: ['0.386', 'Removing the 90° ply also loses strength.'],
    4: ['0.503', 'The best option: a third lighter, with a 7.66% higher factor of safety.'],
    0: ['0.468', 'All four plies in place. The 0° ply governs, and the laminate fails at 47% of the load.'],
  };
  const LOAD = [350, 0, 250], A = 180, base = laminate(), ang = Array.from({ length: A + 1 }, (_, i) => (i / A) * Math.PI * 2);
  const shape = (k) => {
    const L = laminate(k), ply = L.plies.map((p) => [p.id, []]), env = [];
    ang.forEach((a) => { const f = L.fail([400 * Math.cos(a), 0, 400 * Math.sin(a)]); f.forEach((q, i) => ply[i][1].push(400 * q.fos)); env.push(400 * Math.min(...f.map((q) => q.fos))); });
    return { ply, env, E: ang.map((a) => L.modulus(a) / 1000) };
  };
  let goal = shape(0), env = goal.env.slice(), E = goal.E.slice();
  const E0 = goal.E, ease = (a, b) => { let gap = 0; b.forEach((v, i) => { gap = Math.max(gap, Math.abs(v - a[i])); a[i] += calm.matches || paused ? v - a[i] : (v - a[i]) * 0.12; }); return gap > 0.05 && !paused && !calm.matches; };
  const loopPath = (g, r, f) => { g.beginPath(); r.forEach((v, i) => g.lineTo(...f(v, ang[i]))); g.closePath(); };
  const envS = scene($('#env'), {
    size() {},
    draw(s) {
      const g = s.ctx, k = Math.min(s.w / 980, s.h / 700), cx = s.w / 2, cy = s.h / 2, at = (r, a) => [cx + r * Math.cos(a) * k, cy - r * Math.sin(a) * k];
      if (ease(env, goal.env)) s.dirty = true;
      g.clearRect(0, 0, s.w, s.h); g.strokeStyle = '#f1f2f340'; g.lineWidth = 1; line(g, [0, cy], [s.w, cy]); line(g, [cx, 0], [cx, s.h]);
      g.lineWidth = 1.25; g.strokeStyle = '#a9b4bf99';
      for (const [, r] of goal.ply) { loopPath(g, r, at); g.stroke(); }
      loopPath(g, env, at); g.fillStyle = '#ff5a1f55'; g.fill(); g.strokeStyle = '#ff7a48'; g.lineWidth = 3; g.stroke();
      const lx = cx + LOAD[0] * k, ly = cy - LOAD[2] * k;
      g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 2; g.setLineDash([5, 5]); line(g, [cx, cy], [lx, ly]); g.setLineDash([]);
      g.beginPath(); g.arc(lx, ly, 6, 0, 7); g.fill(); label(g, 'Applied load', lx, ly - 14, 'center');
      g.fillStyle = '#f1f2f3'; label(g, 'Tension σx, MPa', s.w - 4, cy + 20, 'right', 13); label(g, 'Shear τxy, MPa', cx - 8, 14, 'right', 13);
      for (const v of [-400, -200, 200, 400]) label(g, minus(v), cx + v * k, cy - 7, 'center', 12);
    },
  });
  const polar = scene($('#polar'), {
    size() {},
    draw(s) {
      const g = s.ctx, max = 125, k = (Math.min(s.w, s.h) / 2 - 24) / max, cx = s.w / 2, cy = s.h / 2, at = (r, a) => [cx + r * Math.cos(a) * k, cy - r * Math.sin(a) * k];
      if (ease(E, goal.E)) s.dirty = true;
      g.clearRect(0, 0, s.w, s.h); g.lineWidth = 1; g.strokeStyle = '#f1f2f333';
      for (const r of [40, 80, 120]) { g.beginPath(); g.arc(cx, cy, r * k, 0, 7); g.stroke(); }
      for (let a = 0; a < 6; a++) line(g, at(120, (a * Math.PI) / 6), at(-120, (a * Math.PI) / 6));
      loopPath(g, E, at); g.fillStyle = '#ff5a1f55'; g.fill(); g.strokeStyle = '#ff7a48'; g.lineWidth = 3; g.stroke();
      loopPath(g, E0, at); g.setLineDash([5, 5]); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke(); g.setLineDash([]);
      g.fillStyle = '#f1f2f3'; for (const r of [40, 80, 120]) label(g, `${r}${r === 120 ? ' GPa' : ''}`, ...at(r, 1.309), 'center', 12);
      label(g, '0°', cx + 120 * k + 5, cy + 5, 'left', 13); label(g, '90°', cx, cy - 120 * k - 7, 'center', 13);
    },
  });
  const btns = $$('.plies button');
  btns.forEach((b) => (b.onclick = () => {
    const on = b.getAttribute('aria-pressed') !== 'true', k = on ? b.dataset.ply : 0;
    btns.forEach((x) => x.setAttribute('aria-pressed', on && x === b));
    $$('#stack i').forEach((i) => i.classList.toggle('out', i.dataset.ply === k));
    goal = shape(+k); envS.dirty = polar.dirty = true;
    $('#fos-out').textContent = R[k][0]; $('#fos-note').textContent = R[k][1]; $('#fos-bar').style.scale = `${R[k][0]} 1`;
  }));
}

/* ---------- diffusion ---------- */
{
  const N = 96, heatRamp = [[20, 44, 92], [40, 84, 150], [214, 70, 50], [255, 150, 40], [255, 246, 214]];
  const lut = Array.from({ length: 256 }, (_, i) => ramp(heatRamp)(i / 255).match(/\d+/g).map(Number));
  let u = new Float32Array(N * N), v = new Float32Array(N * N), last = 0;
  const blob = (x, y, r, a) => {
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) { const d = ((i - x) ** 2 + (j - y) ** 2) / (r * r); if (d < 6) u[j * N + i] = Math.min(1, u[j * N + i] + a * Math.exp(-d)); }
  };
  const spark = () => blob(16 + Math.random() * 64, 16 + Math.random() * 64, 9, 1);
  blob(34, 38, 12, 1); blob(66, 62, 9, 1);
  let r = 0.2, blown = 0;
  const seed = () => { u.fill(0); v.fill(0); blob(34, 38, 12, 1); blob(66, 62, 9, 1); };
  const s = scene($('#heat'), {
    always: true,
    draw(s, t) {
      if (!paused) {
        if (blown) { if (t - blown > 1400) { blown = 0; seed(); } }
        else {
          for (let q = 0; q < (r > 0.25 ? 2 : 4); q++) { diffuse(u, v, N, r); [u, v] = [v, u]; }
          if (r > 0.25 && u.some((q) => Math.abs(q) > 40)) blown = t;
        }
        if (r <= 0.25 && t - last > 3200) { last = t; spark(); }
      }
      const im = s.ctx.createImageData(N, N);
      for (let i = 0; i < N * N; i++) { const c = lut[Math.max(0, Math.min(255, (u[i] * 255) | 0))]; im.data.set([c[0], c[1], c[2], 255], i * 4); }
      s.ctx.putImageData(im, 0, 0);
    },
  });
  const paint = (e) => { const r = s.el.getBoundingClientRect(); blob(((e.clientX - r.left) / r.width) * N, ((e.clientY - r.top) / r.height) * N, 4, 0.6); s.dirty = true; last = performance.now(); };
  s.el.onpointerdown = (e) => { s.el.setPointerCapture(e.pointerId); paint(e); };
  s.el.onpointermove = (e) => { if (e.buttons) paint(e); };
  $('#step').oninput = (e) => {
    r = +e.target.value; const G = Math.abs(1 - 8 * r);
    if (r <= 0.25 && u.some((q) => Math.abs(q) > 1.2)) { blown = 0; seed(); }
    $('#r-out').textContent = r.toFixed(2);
    $('#r-note').textContent = r > 0.25 ? `Unstable. The shortest wave grows ${G.toFixed(2)} times every step.` : r === 0.25 ? 'Right on the limit. The shortest wave never dies away.' : `Stable. The shortest wave shrinks to ${G.toFixed(2)} of its size every step.`;
    s.dirty = true;
  };
  $('#step').dispatchEvent(new Event('input'));
  $('#spark').onclick = () => { spark(); s.dirty = true; };
  $('#cool').onclick = () => { u.fill(0); v.fill(0); last = performance.now(); s.dirty = true; };
  $('#tex').onclick = (e) => {
    const on = $('#tex-src').hidden;
    $('#tex-src').hidden = !on; $('#tex-math').hidden = on;
    e.target.textContent = on ? 'Show equation' : 'Show source';
  };
}

/* ---------- balance platform ---------- */
{
  const at = [[110, 100], [410, 100], [110, 340], [410, 340]], W = 75 * 9.81, cop = $('#cop'), svg = $('#rig');
  $('#cells').innerHTML = at.map(([x, y], i) => `<circle class="cell" cx="${x}" cy="${y}"/><text x="${x}" y="${i < 2 ? 40 : 415}" text-anchor="middle"></text>`).join('');
  const C = $$('.cell'), T = $$('#cells text');
  let x = 0.2, y = -0.15;
  const show = () => {
    const f = at.map((_, i) => (W * (1 + (i % 2 ? x : -x)) * (1 + (i > 1 ? y : -y))) / 4);
    f.forEach((v, i) => { C[i].setAttribute('r', 8 + v / 16); T[i].textContent = Math.round(v) + ' N'; });
    // recover position from the four forces only, platform cells 600 x 480 mm apart
    const S = f[0] + f[1] + f[2] + f[3], px = Math.round((300 * (f[1] + f[3] - f[0] - f[2])) / S), py = Math.round((240 * (f[0] + f[1] - f[2] - f[3])) / S);
    cop.setAttribute('cx', 260 + 150 * x); cop.setAttribute('cy', 220 + 120 * y);
    const m = `x ${px} mm, y ${py} mm`.replace(/-/g, '−');
    $('#cop-out').textContent = m; cop.setAttribute('aria-valuetext', m); cop.setAttribute('aria-valuenow', Math.round(x * 100));
  };
  const lim = (v) => Math.max(-0.95, Math.min(0.95, v));
  let held = false;
  cop.onpointerdown = (e) => { held = true; cop.setPointerCapture(e.pointerId); };
  cop.onpointermove = (e) => {
    if (!held) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    x = lim((p.x - 260) / 150); y = lim((p.y - 220) / 120); show();
  };
  cop.onpointerup = cop.onpointercancel = () => { held = false; };
  cop.onkeydown = (e) => {
    const d = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[e.key];
    if (d) { e.preventDefault(); x = lim(x + d[0]); y = lim(y + d[1]); show(); }
  };
  const K = { x: ['translate(0px)', 'translate(34px)', 'translate(-20px)', 'translate(8px)', 'translate(0px)'], y: ['translate(0,0px)', 'translate(0,28px)', 'translate(0,-16px)', 'translate(0,7px)', 'translate(0,0px)'], yaw: ['rotate(0deg)', 'rotate(9deg)', 'rotate(-6deg)', 'rotate(2deg)', 'rotate(0deg)'] };
  $$('[data-kick]').forEach((b) => (b.onclick = () => {
    if (!calm.matches) $('#rig-body').animate({ transform: K[b.dataset.kick] }, { duration: 1300, easing: 'ease-in-out' });
  }));
  show();
}

/* ---------- inverted pendulum with a late correction ---------- */
{
  const inp = $('#delay'), DEG = 180 / Math.PI;
  let body, trail, still, rest, fell;
  const push = () => { if (fell) start(); else { body.push(0.25); rest = 0; } s.dirty = true; };
  const start = () => {
    body = balance(+inp.value); trail = []; rest = 0; fell = 0; body.push(0.25);
    const b = balance(+inp.value); b.push(0.25); still = []; // whole motion at once, for when animation is off
    for (let i = 0; i < 1200; i++) { const q = b.step(); if (Math.abs(q[0]) > 0.6) break; still.push(q); }
  };
  const s = scene($('#pend'), {
    always: true, size() {},
    draw(s) {
      let q = paused ? still[Math.min(still.length - 1, 60)] : trail.at(-1) || [0, 0];
      if (!paused) {
        if (fell) { if (++fell > 80) start(); }
        else {
          for (let i = 0; i < 3; i++) { q = body.step(); trail.push(q); }
          if (Math.abs(q[0]) > 0.6) fell = 1;
          rest = Math.abs(q[0]) < 0.003 && Math.abs(q[1]) < 0.01 ? rest + 1 : 0;
          if (rest > 70) { trail = []; body.push(Math.random() < 0.5 ? 0.25 : -0.25); rest = 0; }
          if (trail.length > 1400) trail.splice(0, trail.length - 1400);
        }
      }
      const g = s.ctx, path = paused ? still : trail, wide = s.w > 520, W = wide ? s.w * 0.42 : s.w, H = wide ? s.h : s.h * 0.48;
      g.clearRect(0, 0, s.w, s.h); g.lineCap = g.lineJoin = 'round';
      // figure
      const len = H * 0.72, fx = W / 2, fy = H - 22, a = Math.max(-1.4, Math.min(1.4, q[0] * 4)), at = (r, off = 0) => [fx + r * len * Math.sin(a) + off * Math.cos(a), fy - r * len * Math.cos(a) + off * Math.sin(a)];
      g.strokeStyle = '#eefaf7'; g.lineWidth = 3; line(g, [fx - len * 0.42, fy + 6], [fx + len * 0.42, fy + 6]);
      g.setLineDash([4, 7]); g.lineWidth = 1.5; line(g, [fx, fy], [fx, fy - len * 1.12]); g.setLineDash([]);
      g.lineWidth = len * 0.055; line(g, at(0), at(0.78)); line(g, at(0.72), at(0.42, len * 0.13)); line(g, at(0.72), at(0.42, -len * 0.13));
      g.fillStyle = '#eefaf7'; g.beginPath(); g.arc(...at(0.92), len * 0.085, 0, 7); g.fill();
      g.fillStyle = '#ff5a1f'; g.beginPath(); g.arc(...at(0.52), len * 0.045, 0, 7); g.fill();
      // phase portrait
      const x0 = wide ? W + 16 : 0, y0 = wide ? 0 : H + 14, w = s.w - x0, h = s.h - y0, cx = x0 + w / 2, cy = y0 + h / 2;
      const X = (v) => cx + ((v * DEG) / 8) * (w / 2), Y = (v) => cy - ((v * DEG) / 32) * (h / 2);
      g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip(); g.fillStyle = '#ffffff12'; g.fillRect(x0, y0, w, h);
      g.strokeStyle = '#eefaf74d'; g.lineWidth = 1; line(g, [x0, cy], [x0 + w, cy]); line(g, [cx, y0], [cx, y0 + h]);
      g.lineWidth = 2;
      const n = path.length, seg = Math.max(1, Math.ceil(n / 24));
      for (let i = 0; i < n - 1; i += seg) { g.strokeStyle = `rgba(255,${150 - (60 * i) / n},${110 - (79 * i) / n},${paused ? 1 : 0.15 + (0.85 * i) / n})`; line(g, ...path.slice(i, i + seg + 1).map(([p, v]) => [X(p), Y(v)])); }
      g.fillStyle = '#fff'; g.beginPath(); g.arc(X(q[0]), Y(q[1]), 5, 0, 7); g.fill(); g.restore();
      g.fillStyle = '#eefaf7'; label(g, 'Angle, ±8°', x0 + w - 8, cy + 18, 'right', 13); label(g, 'Speed, ±32°/s', cx + 8, y0 + 18, 'left', 13);
      if (fell) label(g, 'Balance lost', cx, y0 + h - 14, 'center', 16);
    },
  });
  inp.oninput = () => { $('#d-out').textContent = (+inp.value).toFixed(2) + ' s'; start(); s.dirty = true; };
  $('#shove').onclick = push; inp.oninput();
}

/* ---------- typeset equations and their LaTeX source ---------- */
$$('.maths').forEach((m) => {
  const b = m.querySelector('.tex-btn');
  b.onclick = () => {
    const src = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', src);
    m.querySelectorAll('.eq-m').forEach((e) => (e.hidden = src)); m.querySelectorAll('pre').forEach((e) => (e.hidden = !src));
  };
});
// only equations that actually scroll need a keyboard stop
const stops = () => $$('.eq-m').forEach((e) => (e.scrollWidth > e.clientWidth + 1 ? (e.tabIndex = 0) : e.removeAttribute('tabindex')));
document.fonts.ready.then(stops); addEventListener('resize', stops);

/* ---------- figures: morph between results and to full size ---------- */
const morph = (fn) => (document.startViewTransition && !calm.matches ? document.startViewTransition(fn) : (fn(), { finished: Promise.resolve() }));
{
  const img = $('#wing-img'), tabs = $$('[data-src]');
  tabs.forEach((b) => (b.onclick = async () => {
    const next = new Image(); next.src = `img/${b.dataset.src}.webp`;
    try { await next.decode(); } catch { /* the swap below still works */ }
    img.style.viewTransitionName = 'fig';
    morph(() => {
      img.src = next.src; img.alt = b.dataset.alt; $('#wing-cap').textContent = b.dataset.cap;
      tabs.forEach((x) => x.setAttribute('aria-pressed', x === b));
    }).finished.finally(() => (img.style.viewTransitionName = ''));
  }));
  const box = $('#box'), big = box.querySelector('img');
  let from = null;
  $$('.zoom').forEach((z) => (z.onclick = () => {
    from = z.querySelector('img'); from.style.viewTransitionName = 'fig'; big.src = from.src; big.alt = from.alt;
    morph(() => { from.style.viewTransitionName = ''; big.style.viewTransitionName = 'fig'; box.showModal(); });
  }));
  const close = () => {
    if (!box.open) return;
    morph(() => { big.style.viewTransitionName = ''; from.style.viewTransitionName = 'fig'; box.close(); }).finished.finally(() => { from.style.viewTransitionName = ''; from.closest('button').focus({ preventScroll: true }); });
  };
  box.querySelector('button').onclick = close;
  box.onclick = (e) => { if (e.target === box) close(); };
  box.oncancel = (e) => { e.preventDefault(); close(); };
}

/* ---------- navigation ---------- */
$$('#menu a').forEach((a) => a.addEventListener('click', () => $('#menu').hidePopover()));
const links = $$('.bar-links a');
const spy = new IntersectionObserver((es) => es.forEach((e) => {
  const l = links.find((a) => a.hash === '#' + e.target.id);
  if (l) e.isIntersecting ? l.setAttribute('aria-current', 'true') : l.removeAttribute('aria-current');
}), { rootMargin: '-45% 0px -54% 0px' });
$$('.chapter').forEach((c) => spy.observe(c));

requestAnimationFrame(loop);
