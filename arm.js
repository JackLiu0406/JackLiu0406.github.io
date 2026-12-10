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
// object. Clicking works too: click the object, then the spot. Left alone, the arm tidies up by itself.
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
    tool: [...cyl(.075, .16), ...box(.47, .1, .13, 0, .2)], finger: box(.045, .22, .09, 0, .35),
    cubeA: box(.26, .26, .26, 0, .13), cubeB: box(.2, .2, .2, 0, .1), can: cyl(.1, .3)
  };
  const things = [                              // x, y, z = centre of the underside; w = half width
    { pts: M.cubeA, w: .13, h: .26, x: -.75, y: 0, z: .95, yaw: 0 },
    { pts: M.cubeB, w: .1, h: .2, x: .95, y: 0, z: -.75, yaw: 0 },
    { pts: M.can, w: .1, h: .3, x: .35, y: 0, z: 1.15, yaw: 0, round: true }
  ];
  const floor = [];
  for (let x = -1.5; x <= 1.501; x += .12) for (let z = -1.5; z <= 1.501; z += .12) if (x * x + z * z < 2.2) floor.push([x, 0, z]);

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  let W = 0, H = 0, U = 1, cx = 0, cy = 0, psi = .5, t = 0, on = true, last = 0, pointer = null, lastInput = -9;
  const PITCH = .24, FAR = 7;
  // The gripper in polar form (angle, radius, height), so it swings around the base, not through it.
  let th = .46, rad = 1.34, hy = .7, phi = .46, gap = .17, goal = [1.2, .7, .6];
  const dir = a => [Math.cos(a), 0, Math.sin(a)], wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

  const size = () => {
    const d = Math.min(devicePixelRatio || 1, 2);
    W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0);
    const wide = W > 1000;
    U = wide ? Math.min(H * .33, W * .175) : Math.min(H * .36, W * .24);
    cx = wide ? W * .74 : W * .5; cy = H - (wide ? U * .62 : U * .5 + 30);
  };
  const view = p => {
    const c = Math.cos(psi), s = Math.sin(psi), x = p[0] * c - p[2] * s, z0 = p[0] * s + p[2] * c;
    const y = p[1] * Math.cos(PITCH) - z0 * Math.sin(PITCH), z = p[1] * Math.sin(PITCH) + z0 * Math.cos(PITCH);
    return [x, y, z];
  };
  const LIGHT = [-.45, .8, .4];
  const prep = (pts, O, v, n, mid = .2, fill = FIELD) => {   // part's y axis -> v, z axis -> n
    const w = cross(v, n), out = [];
    for (const p of pts) {
      const nr = [0, 1, 2].map(i => p[3] * w[i] + p[4] * v[i] + p[5] * n[i]), vn = view(nr);
      if (vn[2] < -.06) continue;
      const wp = [0, 1, 2].map(i => O[i] + p[0] * w[i] + p[1] * v[i] + p[2] * n[i]), q = view(wp), k = FAR / (FAR - q[2]);
      const lit = Math.max(0, vn[0] * LIGHT[0] + vn[1] * LIGHT[1] + vn[2] * LIGHT[2]);
      out.push([cx + q[0] * U * k, cy - q[1] * U * k, (.0052 + .0125 * (1 - lit)) * k]);
    }
    const m = view(add(O, v, mid));
    return { z: m[2], out, fill };
  };
  const solve = () => {                          // gripper pose -> every joint
    const u = dir(th), n = [-u[2], 0, u[0]], wy = hy + TOOL - SH, f = Math.atan2(wy, rad);
    const d = Math.min(Math.max(Math.hypot(rad, wy), .5), L1 + L2 - .03);
    const a1 = f + Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
    const S = [0, SH, 0], v1 = add([0, Math.sin(a1), 0], u, Math.cos(a1)), E = add(S, v1, L1);
    const Wr = add(add(S, u, d * Math.cos(f)), [0, 1, 0], d * Math.sin(f)), v2 = [0, 1, 2].map(i => (Wr[i] - E[i]) / L2);
    return { u, n, S, v1, E, Wr, v2, tip: add(Wr, [0, -1, 0], TOOL) };
  };
  const dots = (x, y, z, r) => {                 // a dotted ring that marks where an object will land
    for (let k = 0; k < 28; k++) {
      const q = view([x + r * Math.cos(k * .2244), y, z + r * Math.sin(k * .2244)]), s = FAR / (FAR - q[2]);
      g.fillRect(cx + q[0] * U * s - 1.5, cy - q[1] * U * s - 1.5, 3, 3);
    }
  };
  const draw = () => {
    g.clearRect(0, 0, W, H);
    g.fillStyle = INK; g.globalAlpha = .5;
    for (const p of floor) { const q = view(p), k = FAR / (FAR - q[2]); g.fillRect(cx + q[0] * U * k, cy - q[1] * U * k, 1.6, 1.6); }
    g.globalAlpha = 1;

    const a = solve(), up = [0, 1, 0], down = [0, -1, 0], Z = [0, 0, 1], n = dir(phi), w = cross(down, n);
    if (held) { held.x = a.tip[0]; held.y = a.tip[1] - gripH(held); held.z = a.tip[2]; held.yaw = phi + twist; }
    if (mark) dots(mark.x, mark.y, mark.z, .2);
    const parts = [
      ...things.map(o => prep(o.pts, [o.x, o.y, o.z], up, dir(o.yaw), o.h / 2, o === hot || o === held ? '#fff' : FIELD)),
      prep(M.base, [0, 0, 0], up, Z), prep(M.j1, add(a.S, a.n, -.21), a.n, a.u), prep(M.l1, a.S, a.v1, a.n, .5),
      prep(M.j2, add(a.E, a.n, -.17), a.n, a.v1), prep(M.l2, a.E, a.v2, a.n, .5), prep(M.j3, add(a.Wr, a.n, -.14), a.n, a.v2),
      prep(M.tool, a.Wr, down, n), prep(M.finger, add(a.Wr, w, -gap), down, n, .35), prep(M.finger, add(a.Wr, w, gap), down, n, .35)
    ].sort((a, b) => a.z - b.z);
    for (const part of parts) {
      const pad = STEP * U * 1.5;
      g.fillStyle = part.fill; for (const p of part.out) g.fillRect(p[0] - pad / 2, p[1] - pad / 2, pad, pad);
      g.fillStyle = INK; for (const p of part.out) { const s = Math.max(1, p[2] * U * 1.5); g.fillRect(p[0] - s / 2, p[1] - s / 2, s, s); }
    }
  };

  // ---- Grabbing ----
  const OPEN = .2, REST = .17, PI2 = Math.PI / 2;
  let job = null, queued = null, user = null, drag = null;   // a job = { o: object, to: {x, z} or null, auto }
  let step = '', held = null, twist = 0, hot = null, mark = null, wait = 1.2, since = 0, lastThing = null;
  const gripH = o => Math.max(.04, o.h - .19);   // fingertip height above an object's underside
  const top = o => o.y + o.h;
  const near = (o, x, z, r) => Math.hypot(o.x - x, o.z - z) < r;
  const topmost = o => { for (;;) { const b = things.find(b => b !== o && b !== held && b.y > o.y + .05 && near(b, o.x, o.z, .06)); if (!b) return o; o = b; } };
  const clear = o => Math.max(.2, ...things.filter(b => b !== o && b !== held).map(top)) + .1;
  const square = (yaw, to) => yaw + Math.round(wrap(to - yaw) / PI2) * PI2;   // same cube face, nearest turn

  const hit = (p, skip, pad = 10) => {
    let best = null, bz = -9;
    for (const o of things) {
      if (o === skip) continue;
      const xs = [], ys = [];
      for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [0, o.h]) {
        const q = view([o.x + a * o.w, o.y + c, o.z + b * o.w]), k = FAR / (FAR - q[2]);
        xs.push(cx + q[0] * U * k); ys.push(cy - q[1] * U * k);
      }
      const z = view([o.x, o.y, o.z])[2];
      if (p[0] > Math.min(...xs) - pad && p[0] < Math.max(...xs) + pad && p[1] > Math.min(...ys) - pad && p[1] < Math.max(...ys) + pad && z > bz) { best = o; bz = z; }
    }
    return best;
  };
  // Where an object dropped at x, z comes to rest: on top of what is there, or beside it.
  const landing = (x, z, o) => {
    let on = null;
    for (const b of things) if (b !== o && near(b, x, z, .2) && top(b) < .6 && (!on || top(b) > top(on))) on = b;
    if (on) return { x: on.x, z: on.z, y: top(on), on };
    for (let k = 0; k < 3; k++) for (const b of things) if (b !== o && near(b, x, z, .42)) {
      const d = Math.hypot(x - b.x, z - b.z) || .01; x = b.x + (x - b.x) / d * .42; z = b.z + (z - b.z) / d * .42;
    }
    return { x, z, y: 0, on: null };
  };
  // The floor spot under a screen point, kept within reach; lift = how far the point is above the floor.
  const spot = (p, o) => {
    const over = hit(p, o, 4);
    if (over) return { x: over.x, z: over.z, lift: 0 };
    const X = (p[0] - cx) / U, Y = (cy - p[1]) / U, cp = Math.cos(PITCH), sp = Math.sin(PITCH), c = Math.cos(psi), s = Math.sin(psi);
    const edge = z => -z * sp * FAR / (FAR - z * cp), ax = Math.abs(X);
    const back = ax < .7 ? Math.sqrt(.49 - ax * ax) : -Math.min(.4, (ax - .7) * 1.5);   // stay in front of the base
    const y = Math.max(edge(1.3), Math.min(edge(back), Y));
    let z = y * FAR / (y * cp - FAR * sp), x = Math.max(-1.25, Math.min(1.25, X * (FAR - z * cp) / FAR));
    const r = Math.hypot(x, z) || .01, m = Math.max(.6, Math.min(1.45, r)) / r; x *= m; z *= m;
    return { x: x * c + z * s, z: -x * s + z * c, lift: Math.max(0, Math.min(.9, Y - y)) };
  };
  const begin = j => { j.o = topmost(j.o); job = j; step = 'reach'; since = 0; };
  const order = o => {                           // a visitor's request
    const j = user = { o, to: null, auto: false };
    if (job && job.auto && !held) job = null;
    if (job) queued = j; else begin(j);
    const h = document.getElementById('hint'); if (h) h.classList.add('used');
    return j;
  };
  const tidy = () => {                           // a job the arm gives itself
    const free = things.filter(o => topmost(o) === o && o !== lastThing), o = free[Math.floor(Math.random() * free.length)];
    const under = things.filter(b => b !== o && topmost(b) === b && top(b) < .5 && !(near(b, o.x, o.z, .06)));
    let to = null;
    if (under.length && Math.random() < .55) to = under[Math.floor(Math.random() * under.length)];
    else for (let k = 0; k < 40 && !to; k++) {
      const a = Math.random() * 6.283, r = .8 + Math.random() * .5, x = r * Math.cos(a), z = r * Math.sin(a), q = view([x, 0, z]);
      if (q[2] > (Math.abs(q[0]) < .75 ? .5 : -.3) && Math.abs(q[0]) < 1.2 && things.every(b => !near(b, x, z, .5))) to = { x, z };
    }
    lastThing = o;
    if (to) begin({ o, to: { x: to.x, z: to.z }, auto: true });
  };
  const above = (x, z, y) => { goal = [x, y, z]; };
  const off = () => Math.hypot(rad * Math.cos(th) - goal[0], rad * Math.sin(th) - goal[2]);
  const go = s => { step = s; since = 0; };

  // Runs every frame: sets the goal pose and opening, and moves the job along.
  const work = dt => {
    since += dt; mark = null;
    let wantGap = REST, wantPhi = th;
    const idle = !drag && t - lastInput > 4;
    if (!job) {
      if (queued) { const q = queued; queued = null; begin(q); }
      else if (idle && (wait -= dt) < 0) { wait = 1.4; tidy(); }
    }
    if (!job) {
      aim();
      if (hot) { above(hot.x, hot.z, top(hot) + .08); wantGap = OPEN; if (!hot.round) wantPhi = square(hot.yaw, th); }
    } else {
      const o = job.o;
      if (step === 'reach' || step === 'grasp' || step === 'close') {
        wantGap = step === 'close' ? o.w + .024 : OPEN; if (!o.round) wantPhi = square(o.yaw, Math.atan2(o.z, o.x));
        above(o.x, o.z, step === 'reach' ? Math.max(top(o) + .06, clear(o)) : o.y + gripH(o));
        if (step === 'reach' && off() < .035) go('grasp');
        else if (step === 'grasp' && off() < .02 && hy - goal[1] < .02) go('close');
        else if (step === 'close' && gap < o.w + .032) { held = o; twist = o.yaw - phi; go('carry'); }
      }
      if (held) {
        wantGap = o.w + .024;
        const p = job.to || (pointer ? spot(pointer, o) : landing(o.x, o.z, o)), l = landing(p.x, p.z, o);
        if (job.to || pointer || step !== 'carry') {
          mark = l; if (l.on && !l.on.round && !o.round) wantPhi = square(l.on.yaw - twist, th);
          above(l.x, l.z, gripH(o) + (step === 'carry' ? Math.max(clear(o), l.y + .1) + (job.to ? 0 : p.lift || 0) : l.y));
        } else above(goal[0], goal[2], gripH(o) + clear(o));
        if (!job.to && idle) job.to = { x: o.x, z: o.z };
        if (step === 'carry' && job.to && since > .3 && off() < .03) go('lower');
        else if (step === 'lower' && off() < .02 && hy - goal[1] < .012) {
          held = null; o.x = l.x; o.y = l.y; o.z = l.z; if (l.on && !o.round && !l.on.round) o.yaw = square(l.on.yaw, o.yaw); go('release');
        }
      }
      if (step === 'release' || step === 'up') {
        mark = null; wantGap = OPEN; wantPhi = phi; above(o.x, o.z, step === 'up' ? top(o) + .14 : o.y + gripH(o));
        if (step === 'release' && gap > OPEN - .015) go('up');
        else if (step === 'up' && hy > goal[1] - .03) { if (user === job) user = null; job = null; wait = 1.4; step = ''; }
      }
    }
    const e = 1 - Math.exp(-dt * 5.5), lim = (v, m) => Math.max(-m * dt, Math.min(m * dt, v));
    const gr = Math.max(.45, Math.hypot(goal[0], goal[2]));
    th += lim(wrap(Math.atan2(goal[2], goal[0]) - th) * e, 3.2); rad += lim((gr - rad) * e, 2.6); hy += lim((goal[1] - hy) * e, 2.6);
    phi += lim(wrap(wantPhi - phi) * e * 1.2, 4); gap += lim((wantGap - gap) * e * 2, .9);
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
    psi = .5 + .12 * Math.sin(t * .25);
    const over = pointer && !held && hit(pointer, null); hot = over ? topmost(over) : null;
    cv.parentElement.style.cursor = held && !job.auto || drag ? 'grabbing' : hot ? 'grab' : '';
    work(dt); draw(); requestAnimationFrame(frame);
  };
  const at = ev => { const b = cv.getBoundingClientRect(); return [ev.clientX - b.left, ev.clientY - b.top]; };
  const track = ev => { pointer = at(ev); lastInput = t; };
  const ro = new ResizeObserver(() => {
    size(); if (still) { aim(); th = phi = Math.atan2(goal[2], goal[0]); rad = Math.hypot(goal[0], goal[2]); hy = goal[1]; } draw();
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
