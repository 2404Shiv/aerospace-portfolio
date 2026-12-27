import { naca4412, panelSolver, inside, navier, plate, wingSection, wingDrop, diffuse } from './physics.js';
import { cfd, upper, lower } from './data.js';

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
  let ready = false, alpha = 0;
  const build = () => {
    for (let j = 0, k = 0; j < G.ny; j++) for (let i = 0; i < G.nx; i++, k += 4) {
      const x = G.x0 + i * G.h, y = G.y0 + j * G.h;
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
    bins.forEach((b, q) => { g.strokeStyle = jet(q / (BINS - 1)); g.stroke(b); });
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
  slider.oninput = () => {
    $('#alpha-out').textContent = (+slider.value).toFixed(slider.value % 1 ? 2 : 0) + '°';
    $('#cl-out').textContent = foil.cl(target()).toFixed(2); hero.dirty = true;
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
    ${ticks}<text x="${X(0.5)}" y="${H - 1}" text-anchor="middle">Position along chord, x/c</text>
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
  let yaw = -0.75, pitch = 0.42, load = 1, shown = 0, spin = true;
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
        g.fillStyle = jetLight(v); g.fill();
        if (inner) { g.fillStyle = 'rgba(10,20,40,.35)'; g.fill(); }
        g.strokeStyle = 'rgba(10,20,40,.55)'; g.stroke();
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
  $('#load').oninput = (e) => {
    load = e.target.value / 100; s.dirty = true;
    $('#load-out').textContent = (22.5 * load).toFixed(1) + ' kN'; $('#tip-out').textContent = (17.69 * load).toFixed(2) + ' mm';
  };
}

/* ---------- plate: live Navier series ---------- */
{
  const NX = 46, NY = 28, tone = ramp([[255, 236, 224], [255, 178, 140], [190, 70, 60], [60, 40, 90], [12, 28, 43]]);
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
        g.closePath(); g.fillStyle = tone(now[q] / 25.6); g.fill(); g.stroke();
      }
    },
  });
  const inp = $('#modes');
  inp.oninput = () => {
    const m = 2 * inp.value + 1, w = navier(m)(plate.a / 2, plate.b / 2);
    goal = grid(m); s.dirty = true;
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
  const btns = $$('.plies button');
  btns.forEach((b) => (b.onclick = () => {
    const on = b.getAttribute('aria-pressed') !== 'true', k = on ? b.dataset.ply : 0;
    btns.forEach((x) => x.setAttribute('aria-pressed', on && x === b));
    $$('#stack i').forEach((i) => i.classList.toggle('out', i.dataset.ply === k));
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
  const s = scene($('#heat'), {
    always: true,
    draw(s, t) {
      if (!paused) {
        for (let q = 0; q < 4; q++) { diffuse(u, v, N, 0.2); [u, v] = [v, u]; }
        if (t - last > 3200) { last = t; spark(); }
      }
      const im = s.ctx.createImageData(N, N);
      for (let i = 0; i < N * N; i++) { const c = lut[Math.min(255, (u[i] * 255) | 0)]; im.data.set([c[0], c[1], c[2], 255], i * 4); }
      s.ctx.putImageData(im, 0, 0);
    },
  });
  const paint = (e) => { const r = s.el.getBoundingClientRect(); blob(((e.clientX - r.left) / r.width) * N, ((e.clientY - r.top) / r.height) * N, 4, 0.6); s.dirty = true; last = performance.now(); };
  s.el.onpointerdown = (e) => { s.el.setPointerCapture(e.pointerId); paint(e); };
  s.el.onpointermove = (e) => { if (e.buttons) paint(e); };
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
