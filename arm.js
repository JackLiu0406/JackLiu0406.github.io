// Videos play only while they are on screen.
{
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const vids = document.querySelectorAll('video');
  if (still) vids.forEach(v => { v.controls = true; });
  else {
    const seen = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) e.target.play().catch(() => { e.target.controls = true; });
      else e.target.pause();
    }), { threshold: .15 });
    vids.forEach(v => seen.observe(v));
  }
}

// A 6-DoF-style arm drawn as a point cloud. Inverse kinematics keeps the gripper on the cursor.
{
  const cv = document.getElementById('arm'), g = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const INK = '#16140d', FIELD = '#ffd01f', STEP = .034;
  const L1 = 1.06, L2 = .94, SH = .62, TOOL = .46;

  // Surface points: [x, y, z, nx, ny, nz], with y along the part.
  const cyl = (r0, len, r1 = r0) => {
    const out = [], rows = Math.round(len / STEP);
    for (let i = 0; i <= rows; i++) {
      const r = r0 + (r1 - r0) * i / rows, n = Math.max(6, Math.round(6.283 * r / STEP));
      for (let k = 0; k < n; k++) {
        const a = (k + (i % 2) / 2) / n * 6.283, c = Math.cos(a), s = Math.sin(a);
        out.push([r * c, i / rows * len, r * s, c, 0, s]);
      }
    }
    for (const [y, r, ny] of [[0, r0, -1], [len, r1, 1]])
      for (let q = r - STEP; q > 0; q -= STEP) {
        const n = Math.max(4, Math.round(6.283 * q / STEP));
        for (let k = 0; k < n; k++) out.push([q * Math.cos(k / n * 6.283), y, q * Math.sin(k / n * 6.283), 0, ny, 0]);
      }
    return out;
  };
  const box = (w, h, d, ox = 0, oy = 0, oz = 0) => {
    const out = [], size = [w, h, d], o = [ox, oy, oz];
    for (let ax = 0; ax < 3; ax++) {
      const u = (ax + 1) % 3, v = (ax + 2) % 3, nu = Math.max(1, Math.round(size[u] / STEP)), nv = Math.max(1, Math.round(size[v] / STEP));
      for (const sg of [-1, 1]) for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
        const p = [0, 0, 0], n = [0, 0, 0];
        p[ax] = sg * size[ax] / 2; p[u] = (i / nu - .5) * size[u]; p[v] = (j / nv - .5) * size[v]; n[ax] = sg;
        out.push([p[0] + o[0], p[1] + o[1], p[2] + o[2], ...n]);
      }
    }
    return out;
  };

  const M = {
    base: [...cyl(.3, .07), ...cyl(.2, SH - .13, .17).map(p => [p[0], p[1] + .07, p[2], p[3], p[4], p[5]])],
    j1: cyl(.17, .42), j2: cyl(.135, .34), j3: cyl(.105, .28),
    l1: cyl(.125, L1, .105), l2: cyl(.1, L2, .08),
    tool: [...cyl(.075, .16), ...box(.3, .1, .13, 0, .2), ...box(.045, .22, .09, -.11, .35), ...box(.045, .22, .09, .11, .35)],
    cubeA: box(.26, .26, .26, 0, .13), cubeB: box(.2, .2, .2, 0, .1), can: cyl(.1, .3)
  };
  const floor = [];
  for (let x = -1.5; x <= 1.501; x += .12) for (let z = -1.5; z <= 1.501; z += .12) if (x * x + z * z < 2.2) floor.push([x, 0, z]);

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  let W = 0, H = 0, U = 1, cx = 0, cy = 0, psi = .5, t = 0, on = true, last = 0, pointer = null;
  const PITCH = .24, FAR = 7;
  let tip = [1.2, .7, .6], goal = [...tip];

  const size = () => {
    const d = Math.min(devicePixelRatio || 1, 2);
    W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0);
    const wide = W > 1000;
    U = wide ? Math.min(H * .33, W * .175) : Math.min(H * .36, W * .24);
    cx = wide ? W * .74 : W * .5; cy = H - U * (wide ? .62 : .5);
  };
  const view = p => {
    const c = Math.cos(psi), s = Math.sin(psi), x = p[0] * c - p[2] * s, z0 = p[0] * s + p[2] * c;
    const y = p[1] * Math.cos(PITCH) - z0 * Math.sin(PITCH), z = p[1] * Math.sin(PITCH) + z0 * Math.cos(PITCH);
    return [x, y, z];
  };
  const LIGHT = [-.45, .8, .4];
  const prep = (pts, O, v, n) => {               // part's y axis -> v, z axis -> n
    const w = cross(v, n), out = [];
    for (const p of pts) {
      const nr = [0, 1, 2].map(i => p[3] * w[i] + p[4] * v[i] + p[5] * n[i]), vn = view(nr);
      if (vn[2] < -.06) continue;
      const wp = [0, 1, 2].map(i => O[i] + p[0] * w[i] + p[1] * v[i] + p[2] * n[i]), q = view(wp), k = FAR / (FAR - q[2]);
      const lit = Math.max(0, vn[0] * LIGHT[0] + vn[1] * LIGHT[1] + vn[2] * LIGHT[2]);
      out.push([cx + q[0] * U * k, cy - q[1] * U * k, (.0052 + .0125 * (1 - lit)) * k]);
    }
    const m = view(add(O, v, .2));
    return { z: m[2], out };
  };
  const draw = () => {
    g.clearRect(0, 0, W, H);
    g.fillStyle = INK; g.globalAlpha = .5;
    for (const p of floor) { const q = view(p), k = FAR / (FAR - q[2]); g.fillRect(cx + q[0] * U * k, cy - q[1] * U * k, 1.6, 1.6); }
    g.globalAlpha = 1;

    const r0 = Math.hypot(tip[0], tip[2]), u = [tip[0] / r0, 0, tip[2] / r0], n = [-u[2], 0, u[0]], up = [0, 1, 0];
    const wy = tip[1] + TOOL - SH, d = Math.min(Math.max(Math.hypot(r0, wy), .5), L1 + L2 - .03), f = Math.atan2(wy, r0);
    const a1 = f + Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
    const S = [0, SH, 0], v1 = add([0, Math.sin(a1), 0], u, Math.cos(a1)), E = add(S, v1, L1);
    const Wr = add(add(S, u, d * Math.cos(f)), up, d * Math.sin(f)), v2 = [0, 1, 2].map(i => (Wr[i] - E[i]) / L2);
    const X = [1, 0, 0], Z = [0, 0, 1], parts = [
      prep(M.cubeA, [-.75, 0, .95], up, Z), prep(M.cubeB, [.95, 0, -.75], up, X), prep(M.can, [.35, 0, 1.15], up, Z),
      prep(M.base, [0, 0, 0], up, Z), prep(M.j1, add(S, n, -.21), n, u), prep(M.l1, S, v1, n),
      prep(M.j2, add(E, n, -.17), n, v1), prep(M.l2, E, v2, n), prep(M.j3, add(Wr, n, -.14), n, v2),
      prep(M.tool, Wr, [0, -1, 0], u)
    ].sort((a, b) => a.z - b.z);
    for (const part of parts) {
      const pad = STEP * U * 1.5;
      g.fillStyle = FIELD; for (const p of part.out) g.fillRect(p[0] - pad / 2, p[1] - pad / 2, pad, pad);
      g.fillStyle = INK; for (const p of part.out) { const s = Math.max(1, p[2] * U * 1.5); g.fillRect(p[0] - s / 2, p[1] - s / 2, s, s); }
    }
  };
  const aim = () => {
    let X, Y;
    if (pointer) { X = (pointer[0] - cx) / U; Y = (cy - pointer[1]) / U; }
    else { X = -1.0 + .5 * Math.sin(t * .7); Y = .75 + .4 * Math.sin(t * 1.1); }
    const z = .55, c = Math.cos(psi), s = Math.sin(psi);
    X = Math.max(-1.9, Math.min(1.9, X)); if (Math.abs(X) < .3) X = X < 0 ? -.3 : .3;
    goal = [X * c + z * s, Math.max(.06, Math.min(1.75, Y)), -X * s + z * c];
  };
  const frame = now => {
    if (!on) return;
    const dt = Math.min(.05, (now - last) / 1000 || 0); last = now; t += dt;
    psi = .5 + .12 * Math.sin(t * .25); aim();
    const e = 1 - Math.exp(-dt * 5); tip = tip.map((v, i) => v + (goal[i] - v) * e);
    draw(); requestAnimationFrame(frame);
  };
  const track = ev => { const b = cv.getBoundingClientRect(); pointer = [ev.clientX - b.left, ev.clientY - b.top]; };
  const ro = new ResizeObserver(() => { size(); if (still) { aim(); tip = goal; } draw(); }); ro.observe(cv);
  if (!still) {
    const hero = cv.parentElement;
    hero.addEventListener('pointermove', track); hero.addEventListener('pointerdown', track);
    hero.addEventListener('pointerleave', () => { pointer = null; });
    const io = new IntersectionObserver(es => { const was = on; on = es[0].isIntersecting; if (on && !was) { last = performance.now(); requestAnimationFrame(frame); } });
    io.observe(cv); requestAnimationFrame(frame);
  }
}
