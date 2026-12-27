// Pure numerical models behind the visuals. No DOM access, so they can be checked on their own.

/* ---------- NACA 4-digit aerofoil: source panels + uniform vortex, Kutta condition ---------- */
export function naca4412(n = 60) {
  const m = 0.04, p = 0.4, t = 0.12, up = [], lo = [];
  for (let i = 0; i <= n; i++) {
    const x = 0.5 * (1 - Math.cos((Math.PI * i) / n));
    const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = x < p ? (m / p ** 2) * (2 * p * x - x * x) : (m / (1 - p) ** 2) * (1 - 2 * p + 2 * p * x - x * x);
    const d = x < p ? ((2 * m) / p ** 2) * (p - x) : ((2 * m) / (1 - p) ** 2) * (p - x);
    const th = Math.atan(d);
    up.push([x - yt * Math.sin(th), yc + yt * Math.cos(th)]);
    lo.push([x + yt * Math.sin(th), yc - yt * Math.cos(th)]);
  }
  // clockwise from trailing edge: lower surface, leading edge, upper surface
  return [...lo.reverse(), ...up.slice(1)];
}

function solve(A, rhs) {
  const n = A.length, k = rhs[0].length, M = A.map((r, i) => [...r, ...rhs[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (f) for (let j = c; j < n + k; j++) M[r][j] -= f * M[c][j];
    }
  }
  const X = Array.from({ length: n }, () => new Array(k).fill(0));
  for (let q = 0; q < k; q++)
    for (let i = n - 1; i >= 0; i--) {
      let s = M[i][n + q];
      for (let j = i + 1; j < n; j++) s -= M[i][j] * X[j][q];
      X[i][q] = s / M[i][i];
    }
  return X;
}

export function panelSolver(pts = naca4412()) {
  const N = pts.length - 1, P = [];
  let perim = 0;
  for (let i = 0; i < N; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], S = Math.hypot(x2 - x1, y2 - y1);
    perim += S;
    P.push({ x1, y1, S, c: (x2 - x1) / S, s: (y2 - y1) / S, xm: (x1 + x2) / 2, ym: (y1 + y2) / 2 });
  }
  // velocity at (x,y) from unit source (us,vs) and unit vortex (vs,-us) on panel j
  const infl = (j, x, y, self) => {
    const q = P[j], dx = x - q.x1, dy = y - q.y1;
    const X = dx * q.c + dy * q.s, Y = -dx * q.s + dy * q.c;
    const r1 = X * X + Y * Y + 1e-12, r2 = (X - q.S) ** 2 + Y * Y + 1e-12;
    const ul = Math.log(r1 / r2) / (4 * Math.PI);
    const vl = self ? 0.5 : (Math.atan2(Y, X - q.S) - Math.atan2(Y, X)) / (2 * Math.PI);
    return [ul * q.c - vl * q.s, ul * q.s + vl * q.c, vl * q.c + ul * q.s, vl * q.s - ul * q.c];
  };
  const A = [], R = [], T = [];
  for (let i = 0; i < N; i++) {
    const q = P[i], row = [], tr = [];
    let g = 0, tg = 0;
    for (let j = 0; j < N; j++) {
      const [a, b, c, d] = infl(j, q.xm, q.ym, i === j);
      row.push(-a * q.s + b * q.c); g += -c * q.s + d * q.c;
      tr.push(a * q.c + b * q.s); tg += c * q.c + d * q.s;
    }
    A.push([...row, g]); T.push([...tr, tg]); R.push([q.s, -q.c]);
  }
  A.push(T[0].map((v, j) => v + T[N - 1][j]));
  R.push([-(P[0].c + P[N - 1].c), -(P[0].s + P[N - 1].s)]);
  // two basis solutions: onset flow along x, and along y. Any incidence is a blend of them.
  const X = solve(A, R);
  const cl = (a) => 2 * perim * Math.abs(X[N][0] * Math.cos(a) + X[N][1] * Math.sin(a));
  const basisAt = (x, y) => {
    let u0 = 1, v0 = 0, u1 = 0, v1 = 1;
    for (let j = 0; j < N; j++) {
      const [a, b, c, d] = infl(j, x, y, false);
      u0 += a * X[j][0] + c * X[N][0]; v0 += b * X[j][0] + d * X[N][0];
      u1 += a * X[j][1] + c * X[N][1]; v1 += b * X[j][1] + d * X[N][1];
    }
    return [u0, v0, u1, v1];
  };
  return { pts, cl, basisAt };
}

export function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/* ---------- Navier double sine series for the simply supported plate (values from the report) ---------- */
export const plate = { a: 790, b: 485, t: 2.5, c: 197.5, d: 121, E: 70000, nu: 0.3, p: 0.01 };
export function navier(maxOdd) {
  const { a, b, t, c, d, E, nu, p } = plate, D = (E * t ** 3) / (12 * (1 - nu * nu)), W = [];
  for (let m = 1; m <= maxOdd; m += 2)
    for (let n = 1; n <= maxOdd; n += 2) {
      const pmn = ((16 * p) / (Math.PI ** 2 * m * n)) * Math.sin((m * Math.PI) / 2) * Math.sin((n * Math.PI) / 2)
        * Math.sin((m * Math.PI * c) / a) * Math.sin((n * Math.PI * d) / b);
      W.push([m, n, pmn / (D * Math.PI ** 4 * ((m / a) ** 2 + (n / b) ** 2) ** 2)]);
    }
  return (x, y) => W.reduce((s, [m, n, w]) => s + w * Math.sin((m * Math.PI * x) / a) * Math.sin((n * Math.PI * y) / b), 0);
}

/* ---------- Wing box: cross-section and rib displacements from the structural report ---------- */
export function wingSection() {
  const skin = [], arc = 14;
  for (let i = 0; i <= 10; i++) skin.push([(300 * (10 - i)) / 10, 60]);
  for (let i = 1; i < arc; i++) { const q = Math.PI / 2 + (Math.PI * i) / arc; skin.push([60 * Math.cos(q), 60 * Math.sin(q)]); }
  for (let i = 0; i <= 10; i++) skin.push([(300 * i) / 10, -60]);
  skin.push([340, -42.5], [380, -25], [380, 0], [380, 25], [340, 42.5], [300, 60]);
  return { skin, webs: [[[0, 60], [0, -60]], [[280, 60], [280, -60]]] };
}
const RIBS = [[0, 0], [500, 3.41645], [1000, 10.152], [1500, 17.6879]];
export function wingDrop(z) { // Lagrange cubic through the root and the three fine-mesh rib values
  return RIBS.reduce((s, [zi, wi], i) => s + RIBS.reduce((q, [zj], j) => (i === j ? q : (q * (z - zj)) / (zi - zj)), wi), 0);
}

/* ---------- Explicit five-point diffusion step, same scheme as the MATLAB solver ---------- */
export function diffuse(u, v, n, r) {
  for (let j = 1; j < n - 1; j++)
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      v[k] = u[k] + r * (u[k - 1] + u[k + 1] + u[k - n] + u[k + n] - 4 * u[k]);
    }
}
