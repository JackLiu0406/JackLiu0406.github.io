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

// A robot arm drawn as a point cloud. Inverse kinematics keeps the gripper on the cursor.
// Drag an object and the arm picks it up, carries it and sets it down, on the floor or on another
// object. Clicking works too: click the object, then the spot. Objects are rigid bodies: swipe the
// gripper through them and they fall over. Left alone, the arm stacks, knocks over and tidies by itself.
{
  const cv = document.getElementById('arm'), g = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const STEP = .034;
  // Colours and placement come from the stylesheet (--arm-*), so a theme can restyle the robot.
  let C = {};
  const paint = () => {
    const s = getComputedStyle(cv), v = (n, d) => s.getPropertyValue('--arm-' + n).trim() || d;
    const field = v('field', '#fff'), ink = v('ink', '#111'), pad = v('pad', field);
    const stops = v('depth', '').split(',').filter(Boolean).map(h => [1, 3, 5].map(i => parseInt(h.trim().slice(i, i + 2), 16)));
    C = { field, hot: v('hot', '#fff'), floor: v('floor', ink), lit: +v('lit', 0), x: +v('x', .74), y: +v('y', 0), size: +v('size', 1),
      arm: [pad, ink], joint: [v('joint-pad', pad), v('joint', ink)], tool: [v('tool-pad', pad), v('tool', ink)], object: [v('object-pad', field), v('object', ink)],
      ramp: stops.length ? Array.from({ length: 40 }, (_, i) => {
        const f = i / 39 * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(f)), m = f - k;
        return `rgb(${[0, 1, 2].map(j => Math.round(stops[k][j] + (stops[k + 1][j] - stops[k][j]) * m))})`;
      }) : null };
  };
  paint();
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
    tool: [...cyl(.075, .16), ...box(.47, .1, .13, 0, .2)], finger: box(.045, .22, .09, 0, .35),
    cubeA: box(.26, .26, .26, 0, .13), cubeB: box(.2, .2, .2, 0, .1), can: cyl(.1, .3)
  };
  const floor = [];
  for (let x = -1.5; x <= 1.501; x += .12) for (let z = -1.5; z <= 1.501; z += .12) if (x * x + z * z < 2.2) floor.push([x, 0, z]);

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const dir = a => [Math.cos(a), 0, Math.sin(a)], wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), PI2 = Math.PI / 2;
  const OPEN = .2, REST = .17, FIST = .06;       // half the gap between the fingers
  let W = 0, H = 0, U = 1, cx = 0, cy = 0, psi = .5, t = 0, on = true, last = 0, pointer = null, lastInput = -9, quick = 0;
  const PITCH = .24, FAR = 7, CP = Math.cos(PITCH), SP = Math.sin(PITCH);
  // The gripper in polar form (angle, radius, height), so it swings around the base, not through it.
  let th = .46, rad = 1.34, hy = .7, phi = .46, gap = REST, goal = [1.2, .7, .6];

  // ---- Physics (cannon-es). The gripper, forearm and carried object push whatever they touch. ----
  const { World, Body, Box, Cylinder, Plane, Vec3, Quaternion } = CANNON;
  const FIXED = 1, OBJ = 2, GRIP = 4, TAKEN = 8;  // a TAKEN object is being gripped: the gripper no longer pushes it
  const world = new World({ gravity: new Vec3(0, -11, 0) });
  world.allowSleep = true; world.solver.iterations = 25;
  world.defaultContactMaterial.friction = .8; world.defaultContactMaterial.restitution = .08;
  const solid = (shape, pos, quat) => {
    const b = new Body({ mass: 0, shape, collisionFilterGroup: FIXED, collisionFilterMask: OBJ | TAKEN });
    b.position.set(...pos); if (quat) b.quaternion.copy(quat); world.addBody(b);
  };
  const face = v => { const q = new Quaternion(); q.setFromVectors(new Vec3(0, 0, 1), new Vec3(...v)); return q; };
  solid(new Plane(), [0, 0, 0], face([0, 1, 0]));
  for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8 + .1, d = dir(a); solid(new Plane(), [d[0] * 1.52, 0, d[2] * 1.52], face([-d[0], 0, -d[2]])); }
  solid(new Cylinder(.2, .32, .9, 16), [0, .45, 0]);

  const things = [                               // w = half width, h = height
    { pts: M.cubeA, w: .13, h: .26, at: [-.75, .95], mass: 1.2 },
    { pts: M.cubeB, w: .1, h: .2, at: [.95, -.75], mass: .8 },
    { pts: M.can, w: .1, h: .3, at: [.35, 1.15], mass: .7, round: true }
  ];
  for (const o of things) {
    const shape = o.round ? new Cylinder(o.w, o.w, o.h, 20) : new Box(new Vec3(o.w, o.h / 2, o.w));
    const b = o.body = new Body({ mass: o.mass, shape, collisionFilterGroup: OBJ, collisionFilterMask: -1,
      linearDamping: .08, angularDamping: .45, sleepSpeedLimit: .15, sleepTimeLimit: .4 });
    b.position.set(o.at[0], o.h / 2, o.at[1]); b.quaternion.setFromAxisAngle(new Vec3(0, 1, 0), o.round ? 0 : PI2); world.addBody(b);
  }
  const grip = new Body({ mass: 5, collisionFilterGroup: GRIP, collisionFilterMask: OBJ, fixedRotation: true, linearDamping: 0, allowSleep: false });
  grip.addShape(new Box(new Vec3(.0225, .11, .045)), new Vec3(-REST, .11, 0));
  grip.addShape(new Box(new Vec3(.0225, .11, .045)), new Vec3(REST, .11, 0));
  grip.addShape(new Box(new Vec3(.235, .05, .065)), new Vec3(0, .26, 0));
  grip.addShape(new Box(new Vec3(.075, .1, .075)), new Vec3(0, .4, 0));
  grip.position.set(rad * Math.cos(th), hy, rad * Math.sin(th)); world.addBody(grip);
  const fore = new Body({ mass: 0, type: Body.KINEMATIC, shape: new Box(new Vec3(.09, L2 / 2, .09)), collisionFilterGroup: GRIP, collisionFilterMask: OBJ });
  fore.position.set(0, 3, 0); world.addBody(fore);

  // Read each object's pose: x, z = centre, y = lowest point, H = height as it lies, flat = standing on a face.
  const sync = () => {
    for (const o of things) {
      const b = o.body;
      if (!(b.position.y > -.5 && Math.hypot(b.position.x, b.position.z) < 2)) {   // lost: drop it back in
        b.position.set(o.at[0], .9, o.at[1]); b.velocity.setZero(); b.angularVelocity.setZero(); b.quaternion.set(0, 0, 0, 1); b.wakeUp();
      }
      const ax = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(v => { const r = b.quaternion.vmult(new Vec3(...v)); return [r.x, r.y, r.z]; });
      const ext = [0, 1, 2].map(i => o.round ? o.h / 2 * Math.abs(ax[1][i]) + o.w * Math.sqrt(Math.max(0, 1 - ax[1][i] ** 2))
        : o.w * (Math.abs(ax[0][i]) + Math.abs(ax[2][i])) + o.h / 2 * Math.abs(ax[1][i]));
      o.ax = ax; o.ext = ext; o.x = b.position.x; o.z = b.position.z; o.H = 2 * ext[1]; o.y = b.position.y - ext[1];
      const side = o.round ? ax[1] : ax.reduce((m, v) => Math.abs(v[1]) < Math.abs(m[1]) ? v : m);
      const up = Math.max(...(o.round ? [ax[1]] : ax).map(v => Math.abs(v[1])));
      o.flat = up > .96; o.lying = o.round && up < .7;
      o.yaw = Math.atan2(side[2], side[0]); o.turn = !o.round ? PI2 : o.lying ? Math.PI : 0;
      o.calm = b.velocity.length() < .25 && b.angularVelocity.length() < 1;
    }
  };
  sync();

  const size = () => {
    const d = Math.min(devicePixelRatio || 1, 2);
    W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0);
    const wide = W > 1000;
    U = wide ? (Math.min(H * .33, W * .175)) * C.size : Math.min(H * .36, W * .24 * C.size);
    cx = wide ? W * C.x : W * .5; cy = H - (wide ? C.y ? H * C.y : U * .62 : U * .5 + 30);
  };
  const view = p => {
    const c = Math.cos(psi), s = Math.sin(psi), x = p[0] * c - p[2] * s, z0 = p[0] * s + p[2] * c;
    return [x, p[1] * CP - z0 * SP, p[1] * SP + z0 * CP];
  };
  const screen = p => { const q = view(p), k = FAR / (FAR - q[2]); return [cx + q[0] * U * k, cy - q[1] * U * k]; };
  const LIGHT = [-.45, .8, .4];
  const prep = (pts, O, v, n, mid = .2, skin = C.arm, hi = false) => {   // part's y axis -> v, z axis -> n
    const w = cross(v, n), out = [];
    for (const p of pts) {
      const nr = [0, 1, 2].map(i => p[3] * w[i] + p[4] * v[i] + p[5] * n[i]), vn = view(nr);
      if (vn[2] < -.06) continue;
      const wp = [0, 1, 2].map(i => O[i] + p[0] * w[i] + p[1] * v[i] + p[2] * n[i]), q = view(wp), k = FAR / (FAR - q[2]);
      const lit = Math.max(0, vn[0] * LIGHT[0] + vn[1] * LIGHT[1] + vn[2] * LIGHT[2]);
      out.push([cx + q[0] * U * k, cy - q[1] * U * k, (.0052 + .0125 * (C.lit ? lit : 1 - lit)) * k, C.ramp && C.ramp[clamp(Math.round((q[2] + 1.15) / 2.4 * 39), 0, 39)]]);
    }
    const m = view(add(O, v, mid));
    return { z: m[2], out, fill: hi ? C.hot : skin[0], ink: skin[1] };
  };
  const solve = () => {                          // gripper pose -> every joint
    const u = dir(th), n = [-u[2], 0, u[0]], wy = hy + TOOL - SH, f = Math.atan2(wy, rad);
    const d = clamp(Math.hypot(rad, wy), .5, L1 + L2 - .03);
    const a1 = f + Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const S = [0, SH, 0], v1 = add([0, Math.sin(a1), 0], u, Math.cos(a1)), E = add(S, v1, L1);
    const Wr = add(add(S, u, d * Math.cos(f)), [0, 1, 0], d * Math.sin(f)), v2 = [0, 1, 2].map(i => (Wr[i] - E[i]) / L2);
    return { u, n, S, v1, E, Wr, v2 };
  };
  const dots = (x, y, z, r) => {                 // a dotted ring that marks where an object will land
    for (let k = 0; k < 28; k++) {
      const q = screen([x + r * Math.cos(k * .2244), y, z + r * Math.sin(k * .2244)]);
      g.fillRect(q[0] - 1.5, q[1] - 1.5, 3, 3);
    }
  };
  const draw = () => {
    g.clearRect(0, 0, W, H);
    g.fillStyle = C.floor; g.globalAlpha = .8;
    for (const p of floor) { const q = screen(p); g.fillRect(q[0], q[1], 1.6, 1.6); }
    g.globalAlpha = 1;

    const a = solve(), up = [0, 1, 0], down = [0, -1, 0], Z = [0, 0, 1], n = dir(phi), w = cross(down, n);
    g.fillStyle = C.arm[1]; if (mark) dots(mark.x, mark.y, mark.z, .2);
    const parts = [
      ...things.map(o => prep(o.pts, add([o.x, o.body.position.y, o.z], o.ax[1], -o.h / 2), o.ax[1], o.ax[2], o.h / 2, C.object, o === hot || o === held)),
      prep(M.base, [0, 0, 0], up, Z, .2, C.joint), prep(M.j1, add(a.S, a.n, -.21), a.n, a.u, .2, C.joint), prep(M.l1, a.S, a.v1, a.n, .5),
      prep(M.j2, add(a.E, a.n, -.17), a.n, a.v1, .2, C.joint), prep(M.l2, a.E, a.v2, a.n, .5), prep(M.j3, add(a.Wr, a.n, -.14), a.n, a.v2, .2, C.joint),
      prep(M.tool, a.Wr, down, n, .2, C.tool), prep(M.finger, add(a.Wr, w, -gap), down, n, .35, C.tool), prep(M.finger, add(a.Wr, w, gap), down, n, .35, C.tool)
    ].sort((a, b) => a.z - b.z);
    for (const part of parts) {
      const pad = STEP * U * 1.5;
      g.fillStyle = part.fill; for (const p of part.out) g.fillRect(p[0] - pad / 2, p[1] - pad / 2, pad, pad);
      g.fillStyle = part.ink; for (const p of part.out) { if (p[3]) g.fillStyle = p[3]; const s = Math.max(1, p[2] * U * 1.5); g.fillRect(p[0] - s / 2, p[1] - s / 2, s, s); }
    }
  };

  // ---- Grabbing ----
  // A job is { o: object, to: {x, z} or null, auto } or, for a knock, { o, hit: +1 or -1, auto }.
  let job = null, queued = null, user = null, drag = null, step = '', since = 0;
  let held = null, heldAt = 0, rel = null, relTo = null, off0 = null, hot = null, mark = null, trail = null, wait = 1.2, lastThing = null, knocked = true;
  const top = o => o.y + o.H, near = (o, x, z, r) => Math.hypot(o.x - x, o.z - z) < r;
  const gripH = H => Math.max(.04, H - .19);     // fingertip height above the underside of something H tall
  const on_ = o => things.find(b => b !== o && b !== held && b.y > o.y + .6 * o.H - .05 && near(b, o.x, o.z, .16));
  const topmost = o => { for (let k = 0; k < 4; k++) { const b = on_(o); if (!b) break; o = b; } return o; };
  const high = (...skip) => Math.max(0, ...things.filter(b => b !== held && !skip.includes(b)).map(top));
  const reachable = o => { const r = Math.hypot(o.x, o.z); return r > .42 && r < 1.62; };

  const hit = (p, skip, pad = 10) => {
    let best = null, bz = -9;
    for (const o of things) {
      if (o === skip) continue;
      const xs = [], ys = [];
      for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [0, o.H]) {
        const q = screen([o.x + a * o.ext[0] * .9, o.y + c, o.z + b * o.ext[2] * .9]); xs.push(q[0]); ys.push(q[1]);
      }
      const z = view([o.x, o.y, o.z])[2];
      if (p[0] > Math.min(...xs) - pad && p[0] < Math.max(...xs) + pad && p[1] > Math.min(...ys) - pad && p[1] < Math.max(...ys) + pad && z > bz) { best = o; bz = z; }
    }
    return best;
  };
  // Where an object dropped at x, z comes to rest: on top of what is there, or beside it.
  const landing = (x, z, o) => {
    let under = null;
    for (const b of things) if (b !== o && b.flat && near(b, x, z, .2) && top(b) < .6 && (!under || top(b) > top(under))) under = b;
    if (under) return { x: under.x, z: under.z, y: top(under), under };
    for (let k = 0; k < 3; k++) for (const b of things) if (b !== o && near(b, x, z, .42)) {
      const d = Math.hypot(x - b.x, z - b.z) || .01; x = b.x + (x - b.x) / d * .42; z = b.z + (z - b.z) / d * .42;
    }
    return { x, z, y: 0, under: null };
  };
  // The floor spot under a screen point, kept within reach; lift = how far the point is above the floor.
  const spot = (p, o) => {
    const over = hit(p, o, 4);
    if (over && over.flat) return { x: over.x, z: over.z, lift: 0 };
    const X = (p[0] - cx) / U, Y = (cy - p[1]) / U, c = Math.cos(psi), s = Math.sin(psi);
    const edge = z => -z * SP * FAR / (FAR - z * CP), ax = Math.abs(X);
    const back = ax < .7 ? Math.sqrt(.49 - ax * ax) : -Math.min(.4, (ax - .7) * 1.5);   // stay in front of the base
    const y = clamp(Y, edge(1.3), edge(back));
    let z = y * FAR / (y * CP - FAR * SP), x = clamp(X * (FAR - z * CP) / FAR, -1.25, 1.25);
    const r = Math.hypot(x, z) || .01, m = clamp(r, .6, 1.36) / r; x *= m; z *= m;
    return { x: x * c + z * s, z: -x * s + z * c, lift: clamp(Y - y, 0, .9) };
  };
  // The gripper angle that lines up with an object and leaves room for both fingers.
  const align = (o, to) => {
    let best = to, cost = 1e9;
    const base = o.turn ? o.yaw + Math.round(wrap(to - o.yaw) / o.turn) * o.turn : to;
    for (const k of o.turn === PI2 ? [0, 1, -1] : o.turn ? [0] : [0, .6, -.6, 1.2, -1.2]) {
      const a = base + k * (o.turn || 1), w = [-Math.sin(a), Math.cos(a)];
      let c = Math.abs(wrap(a - to));
      for (const s of [-1, 1]) if (things.some(b => b !== o && top(b) > o.y + .06 && near(b, o.x + s * OPEN * w[0], o.z + s * OPEN * w[1], b.w + .09))) c += 4;
      if (c < cost) { cost = c; best = a; }
    }
    return best;
  };

  const go = s => { step = s; since = 0; };
  const loose = () => { if (job && job.o) { job.o.body.collisionFilterGroup = OBJ; job.o.body.wakeUp(); } held = null; };
  const end = () => { loose(); if (user === job) user = null; job = null; wait = 1.3; go(''); };
  const begin = j => { if (!j.hit) j.o = topmost(j.o); job = j; go(j.hit ? 'windup' : 'reach'); };
  const order = o => {                           // a visitor's request
    const j = user = { o, to: null, auto: false };
    if (job && job.auto && !held) end();
    if (job) queued = j; else begin(j);
    const h = document.getElementById('hint'); if (h) h.classList.add('used');
    return j;
  };
  const any = list => list[Math.floor(Math.random() * list.length)];
  const tidy = () => {                           // a job the arm gives itself
    if (!things.every(o => o.calm)) return;
    const tops = things.filter(o => topmost(o) === o && reachable(o)), tall = tops.filter(o => o.y > .15);
    if (tall.length && !knocked && (tall[0].y > .4 || Math.random() < .4)) { knocked = true; begin({ o: any(tall), hit: Math.random() < .5 ? 1 : -1, auto: true }); return; }
    const jam = things.find(b => b.stuck);
    if (jam) { jam.stuck = false; begin({ o: jam, hit: Math.random() < .5 ? 1 : -1, auto: true }); return; }
    const o = any(tops.filter(b => b.lying || !b.flat)) || any(tops.filter(b => b !== lastThing));
    if (!o) return;
    const under = tops.filter(b => b !== o && b.flat && top(b) < .5);
    let to = null;
    if (under.length && Math.random() < .65) to = any(under);
    else for (let k = 0; k < 40 && !to; k++) {
      const a = Math.random() * 6.283, r = .8 + Math.random() * .5, x = r * Math.cos(a), z = r * Math.sin(a), q = view([x, 0, z]);
      if (q[2] > (Math.abs(q[0]) < .75 ? .5 : -.3) && Math.abs(q[0]) < 1.2 && things.every(b => !near(b, x, z, .5))) to = { x, z };
    }
    lastThing = o; knocked = false;
    if (to) begin({ o, to: { x: to.x, z: to.z }, auto: true });
  };

  const off = () => Math.hypot(grip.position.x - goal[0], grip.position.z - goal[2]);
  // Head for a point, rising first if something stands between here and there.
  const steer = (x, y, z, skip) => {
    const turn = wrap(Math.atan2(z, x) - th), hang = held ? gripH(held.h) : 0, far = Math.hypot(grip.position.x - x, grip.position.z - z) > .2;
    let need = 0;
    if (far) for (const b of things) {
      if (b === held || b === skip) continue;
      const d = wrap(Math.atan2(b.z, b.x) - th) * Math.sign(turn || 1);
      if (d > -.35 && d < Math.abs(turn) + .35) need = Math.max(need, top(b) + .07 + hang);
    }
    if (far && hy < need - .04) goal = [grip.position.x, need + .03, grip.position.z];
    else goal = [x, Math.max(y, need), z];
    return !far;
  };

  // Runs every frame: sets the goal pose and opening, and moves the job along.
  const work = dt => {
    since += dt; mark = null;
    let wantGap = REST, wantPhi = th, fast = false, follow = false;
    const idle = !drag && t - lastInput > 4;
    if (!job) {
      if (queued) { const q = queued; queued = null; begin(q); }
      else if (idle && (wait -= dt) < 0) { wait = .8; tidy(); }
    }
    if (job && job.auto && !held && !idle && step !== 'release' && step !== 'up') end();   // the visitor is back
    if (!job) {
      if (hot) { steer(hot.x, top(hot) + .08, hot.z); wantGap = OPEN; wantPhi = align(hot, th); } else { aim(dt); follow = true; }
    } else if (job.hit) {                        // knock a stack over, just because
      const o = job.o, a = Math.atan2(o.z, o.x), r = Math.hypot(o.x, o.z), s = job.hit, y = Math.max(.05, o.y + o.H * .5 - .06);
      wantGap = FIST;
      if (step === 'windup') {
        job.from = a - s * .6; job.y = y; job.r = r;
        if (steer(r * Math.cos(job.from), y, r * Math.sin(job.from)) && off() < .05 && Math.abs(hy - y) < .05 || since > 3) { job.past = a + s * .5; go('swing'); }
      } else {
        goal = [job.r * Math.cos(job.past), job.y, job.r * Math.sin(job.past)]; fast = true;
        if (off() < .08 || since > 1) end();
      }
      if (since > 5) end();
    } else {
      const o = job.o;
      if (step === 'reach' || step === 'grasp' || step === 'close') {
        wantPhi = align(o, Math.atan2(o.z, o.x)); wantGap = step === 'close' ? o.w + .024 : OPEN;
        if (step === 'reach') {
          const there = steer(o.x, top(o) + .07, o.z, o);
          if (there && off() < .03 && Math.abs(wrap(wantPhi - phi)) < .08 && gap > OPEN - .02 && o.calm) { o.body.collisionFilterGroup = TAKEN; go('grasp'); }
          else if (since > 6) end();
        } else {
          goal = [o.x, o.y + gripH(o.H), o.z];
          if (step === 'grasp' && off() < .02 && hy - goal[1] < .02) go('close');
          else if (step === 'close' && gap < o.w + .032) grab(o);
          else if (since > 1.6) { o.stuck = job.auto; go('up'); }
        }
      }
      if (held) {
        wantGap = o.w + .024; wantPhi = step === 'carry' ? th : phi;
        const p = job.to || (pointer ? spot(pointer, o) : landing(o.x, o.z, o)), l = step === 'carry' ? landing(p.x, p.z, o) : job.at;
        mark = l; if (l.under && l.under.turn && !o.round) wantPhi = phi + wrap((l.under.yaw - o.yaw) * 4) / 4;
        if (step === 'carry') {
          const y = gripH(o.h) + l.y + .1 + (job.to ? 0 : p.lift || 0);
          if (!job.to && !pointer) goal = [grip.position.x, Math.max(y, .4), grip.position.z];
          else if (since < .25) goal = [grip.position.x, hy + .3, grip.position.z];
          else steer(l.x, Math.max(y, job.to ? 0 : gripH(o.h) + .25), l.z);
          if (!job.to && idle) job.to = { x: o.x, z: o.z };
          if (job.to && since > .6 && (Math.hypot(grip.position.x - l.x, grip.position.z - l.z) < .025 || since > 8)) { job.at = l; go('lower'); }
        } else if (step === 'lower') {
          goal = [l.x, l.y + gripH(o.h) + .004, l.z];
          if (hy - goal[1] < .016 || since > 1.8) { held = null; job.at = null; o.body.velocity.setZero(); o.body.angularVelocity.setZero(); go('release'); }
        }
      }
      if (step === 'release' || step === 'up') {
        wantGap = OPEN; wantPhi = phi;
        goal = step === 'up' ? [grip.position.x, top(o) + .14, grip.position.z] : [grip.position.x, hy, grip.position.z];
        if (step === 'release' && (gap > OPEN - .015 || since > 1)) go('up');
        else if (step === 'up' && (hy > goal[1] - .04 || since > 1.5)) end();
      }
    }
    if (!follow || !pointer) trail = null;
    move(dt, wantGap, wantPhi, fast ? 1 : 1 - Math.exp(-dt * (follow && pointer ? 14 : 5.5)), fast || follow ? 3.8 : 3.2);
  };

  // Take hold: remember how the object sits in the gripper, and turn it upright as it is carried.
  const grab = o => {
    held = o; heldAt = t; o.body.wakeUp();
    const turn = new Quaternion(); turn.setFromAxisAngle(new Vec3(0, 1, 0), PI2 - phi);
    rel = turn.inverse().mult(o.body.quaternion); off0 = o.body.position.vsub(grip.position);
    const ax = (o.round ? [1] : [0, 1, 2]).map(i => rel.vmult(new Vec3(+(i === 0), +(i === 1), +(i === 2)))).reduce((m, v) => Math.abs(v.y) > Math.abs(m.y) ? v : m);
    const fix = new Quaternion(); fix.setFromVectors(ax, new Vec3(0, ax.y < -.01 ? -1 : 1, 0)); relTo = fix.mult(rel);
    go('carry');
  };

  const move = (dt, wantGap, wantPhi, e, swing) => {
    if (!dt) return;
    const lim = (v, m) => clamp(v, -m * dt, m * dt);
    const ty = clamp(goal[1], .03, 1.75), far = Math.sqrt(1.94 ** 2 - (ty + TOOL - SH) ** 2), gr = clamp(Math.hypot(goal[0], goal[2]), .45, far);
    const a = th + lim(wrap(Math.atan2(goal[2], goal[0]) - th) * e, swing), r = rad + lim((gr - rad) * e, 2.8), y = Math.max(.03, hy + lim((ty - hy) * e, 2.6));
    const dphi = lim(wrap(wantPhi - phi) * Math.min(1, e * 1.5), 5), gap1 = gap + lim((wantGap - gap) * Math.min(1, e * 2), .9);
    const v = new Vec3(r * Math.cos(a) - grip.position.x, y - grip.position.y, r * Math.sin(a) - grip.position.z).scale(1 / dt);
    gap = gap1; grip.shapeOffsets[0].x = -gap; grip.shapeOffsets[1].x = gap;
    const arm = solve(), mid = [0, 1, 2].map(i => (arm.E[i] + arm.Wr[i]) / 2);
    if (fore.ready) fore.velocity.set(...mid.map((m, i) => clamp((m - fore.at[i]) / dt, -4, 4)));
    fore.position.set(...mid); fore.quaternion.setFromVectors(new Vec3(0, 1, 0), new Vec3(...arm.v2)); fore.at = mid; fore.ready = true;

    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n, turn = new Quaternion(), want = new Vec3();
    for (let k = 0; k < n; k++) {
      phi += dphi / n;
      turn.setFromAxisAngle(new Vec3(0, 1, 0), PI2 - phi);
      grip.quaternion.copy(turn); grip.velocity.copy(v); grip.angularVelocity.set(0, 0, 0); grip.force.set(0, 11 * grip.mass, 0); grip.aabbNeedsUpdate = true;
      if (held) {                                // the carried object follows the gripper, but still hits things
        const f = clamp((t - heldAt - .15) / .4, 0, 1), b = held.body, c = held.h / 2 - gripH(held.h);
        want.set(off0.x * (1 - f), off0.y + (c - off0.y) * f, off0.z * (1 - f)).vadd(grip.position, want);
        const q = turn.mult(f < 1 ? rel.slerp(relTo, f) : relTo), d = q.mult(b.quaternion.inverse()), s = d.w < 0 ? -50 : 50;
        const pull = want.vsub(b.position);
        if (pull.length() > .3) { end(); } else { pull.scale(Math.min(40, .6 / h), b.velocity); b.velocity.vadd(v, b.velocity); b.angularVelocity.set(d.x * s, d.y * s, d.z * s); }
      }
      world.step(h);
    }
    const p = grip.position;
    th = Math.atan2(p.z, p.x); rad = Math.hypot(p.x, p.z); hy = p.y;
    sync();
  };

  // With nothing to carry, the gripper follows the cursor at the depth of the nearest object, so a swipe hits it.
  const aim = dt => {
    const c = Math.cos(psi), s = Math.sin(psi);
    let X, Y, z = 0, sum = 0;
    if (pointer) {
      if (!trail) trail = screen([grip.position.x, hy, grip.position.z]);
      const dx = pointer[0] - trail[0], dy = pointer[1] - trail[1], m = Math.min(1 - Math.exp(-dt * 9), 5 * U * dt / (Math.hypot(dx, dy) || 1));
      trail = [trail[0] + dx * m, trail[1] + dy * m];
      X = clamp((trail[0] - cx) / U, -1.9, 1.9); Y = (cy - trail[1]) / U;
      for (const b of things) {
        const q = screen([b.x, b.y + b.H / 2, b.z]), k = 1 / (((trail[0] - q[0]) / U) ** 2 + .3 * ((trail[1] - q[1]) / U) ** 2 + .01) ** 2;
        z += k * (b.x * s + b.z * c); sum += k;
      }
      z = clamp(z / sum, -.4, 1.3); if (Math.abs(X) < .7) z = Math.max(z, Math.sqrt(.49 - X * X));
    } else { X = -1.0 + .5 * Math.sin(t * .7); Y = .75 + .4 * Math.sin(t * 1.1); z = .55; }
    let h = (Y * (FAR - z * CP) + FAR * z * SP) / (FAR * CP + Y * SP);
    const x = X * (FAR - h * SP - z * CP) / FAR;
    h = clamp(h, pointer ? .1 : high() + .15, 1.75);
    goal = [x * c + z * s, h, -x * s + z * c];
  };
  const frame = now => {
    if (!on) return;
    const dt = Math.min(.05, (now - last) / 1000 || 0); last = now; t += dt;
    psi = .5 + .12 * Math.sin(t * .25); quick *= Math.exp(-dt * 7);
    const over = pointer && !held && hit(pointer, null); hot = over ? topmost(over) : null;
    cv.parentElement.style.cursor = held && !job.auto || drag ? 'grabbing' : hot ? 'grab' : '';
    if (quick > 1.2) hot = null;                 // a swipe is meant to hit, not to pick up
    work(dt); draw(); requestAnimationFrame(frame);
  };
  const at = ev => { const b = cv.getBoundingClientRect(); return [ev.clientX - b.left, ev.clientY - b.top]; };
  const track = ev => {
    const p = at(ev), ms = ev.timeStamp - (track.ms || 0);
    if (pointer && ms > 0 && ms < 200) quick += (Math.min(12, Math.hypot(p[0] - pointer[0], p[1] - pointer[1]) / U / ms * 1000) - quick) * Math.min(1, ms / 60);
    track.ms = ev.timeStamp; pointer = p; lastInput = t;
  };
  document.addEventListener('lookchange', () => { paint(); size(); draw(); });
  const ro = new ResizeObserver(() => {
    size(); if (still) { aim(0); th = phi = Math.atan2(goal[2], goal[0]); rad = Math.hypot(goal[0], goal[2]); hy = goal[1]; } draw();
  }); ro.observe(cv);
  if (!still) {
    const hero = cv.parentElement, hint = document.getElementById('hint');
    if (hint) hint.hidden = false;
    hero.addEventListener('pointermove', track);
    hero.addEventListener('pointerdown', ev => {
      track(ev);
      if (ev.button || ev.target.closest('a')) return;
      if (user && !user.to) { user.to = spot(pointer, user.o); return; }   // second click: put it here
      const o = hit(pointer, held, ev.pointerType === 'mouse' ? 10 : 16);
      if (o) { drag = { job: order(topmost(o)), x: ev.clientX, y: ev.clientY }; cv.setPointerCapture(ev.pointerId); }
    });
    hero.addEventListener('pointerup', ev => {
      if (drag && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 12) drag.job.to = spot(at(ev), drag.job.o);
      drag = null;
    });
    hero.addEventListener('pointercancel', () => { drag = null; pointer = null; });
    hero.addEventListener('pointerleave', () => { if (!drag) pointer = null; });
    // A press on an object must not select text or scroll the page.
    hero.addEventListener('mousedown', ev => { if (drag) ev.preventDefault(); });
    cv.addEventListener('touchstart', ev => {
      if (ev.touches.length === 1 && (hit(at(ev.touches[0]), held, 16))) ev.preventDefault();
    }, { passive: false });
    const io = new IntersectionObserver(es => { const was = on; on = es[0].isIntersecting; if (on && !was) { last = performance.now(); requestAnimationFrame(frame); } });
    io.observe(cv); requestAnimationFrame(frame);
  }
}
