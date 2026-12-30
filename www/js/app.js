/* PhysicsBox — التطبيق: عرض، أدوات، تجارب، إعدادات، تحديث */
(function () {
  'use strict';
  const PB = window.PBPhysics;
  const BUILD = window.PB_BUILD || { version: '0.0.0', repo: '' };
  const $ = (s) => document.querySelector(s);
  const DT = 1 / 60, PPM = 100, MAX_BODIES = 350;
  const PALETTE = ['#22D3EE', '#A78BFA', '#F472B6', '#FBBF24', '#34D399', '#FB7185', '#60A5FA', '#F97316'];
  const Cap = window.Capacitor;
  const NATIVE = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  /* ---------- الحالة ---------- */
  const settings = Object.assign({
    gravity: 9.8, rest: 0.3, friction: 0.4, size: 18, time: 1,
    trails: false, grid: true, sound: true, haptics: true, walls: true
  }, loadJSON('pb.settings.v1', {}));
  const state = {
    tool: 'drag', paused: false, stepOnce: false,
    cam: { x: 0, y: 0 }, zoom: 1,
    arena: { w: 360, h: 640 },
    preset: 'ballpit', lastScene: null,
    springSel: null, grab: null, aim: null, pan: null, pinch: null,
    pointers: new Map(), lastSpawn: 0, lastSpawnPos: null, gestured: false,
    particles: [], rings: [], fps: 60, acc: 0, lastT: 0, frame: 0,
    update: null, modalStack: [], colorIdx: 0
  };
  let world = new World();
  function World(opts) { return new PB.World(Object.assign({ gravity: settings.gravity * PPM, restThreshold: 60 }, opts)); }

  const canvas = $('#canvas'), ctx = canvas.getContext('2d');
  const stage = $('#stage');
  let W = 360, H = 640, DPR = 1;

  function loadJSON(k, fallback) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; } catch (e) { return fallback; } }
  function saveJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  function saveSettings() { saveJSON('pb.settings.v1', settings); }

  /* ---------- الألوان والرسوم ---------- */
  function hexRGB(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function mix(h, t, p) { const a = hexRGB(h), b = hexRGB(t); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * p)).join(',')})`; }
  const sprites = new Map();
  function bodySprite(b) {
    const col = PALETTE[b.color % PALETTE.length];
    const key = b.shape === 'circle' ? `c${Math.round(b.r)}:${b.color}` : `p${Math.round(b.aabb.maxX - b.aabb.minX)}x${Math.round(b.aabb.maxY - b.aabb.minY)}:${b.color}:${b.verts.length}`;
    let s = sprites.get(key);
    if (s) return s;
    const SS = 2, pad = 10;
    let w, h;
    if (b.shape === 'circle') { w = h = (b.r + pad) * 2; }
    else {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const v of b.verts) { minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y); }
      w = (maxX - minX) + pad * 2; h = (maxY - minY) + pad * 2;
    }
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(w * SS); cv.height = Math.ceil(h * SS);
    const c = cv.getContext('2d');
    c.scale(SS, SS); c.translate(w / 2, h / 2);
    c.shadowColor = col; c.shadowBlur = 9;
    if (b.shape === 'circle') {
      const g = c.createRadialGradient(-b.r * .35, -b.r * .4, b.r * .1, 0, 0, b.r);
      g.addColorStop(0, mix(col, '#FFFFFF', .55)); g.addColorStop(.55, col); g.addColorStop(1, mix(col, '#000000', .38));
      c.fillStyle = g; c.beginPath(); c.arc(0, 0, b.r, 0, 7); c.fill();
      c.shadowBlur = 0; c.strokeStyle = 'rgba(255,255,255,.28)'; c.lineWidth = 1.4;
      c.beginPath(); c.arc(0, 0, b.r - .7, 0, 7); c.stroke();
    } else {
      const hw = w / 2 - pad, hh = h / 2 - pad, rr = Math.min(6, hw * .4, hh * .4);
      const g = c.createLinearGradient(0, -hh, 0, hh);
      g.addColorStop(0, mix(col, '#FFFFFF', .3)); g.addColorStop(.5, col); g.addColorStop(1, mix(col, '#000000', .4));
      c.fillStyle = g;
      c.beginPath();
      if (c.roundRect) c.roundRect(-hw, -hh, hw * 2, hh * 2, rr); else c.rect(-hw, -hh, hw * 2, hh * 2);
      c.fill();
      c.shadowBlur = 0; c.strokeStyle = 'rgba(255,255,255,.25)'; c.lineWidth = 1.4; c.stroke();
    }
    s = { cv, w, h };
    if (sprites.size > 260) sprites.clear();
    sprites.set(key, s);
    return s;
  }

  /* ---------- العالم والجدران ---------- */
  function buildWalls() {
    world.bodies = world.bodies.filter(b => !b.isWall);
    if (!settings.walls) return;
    const { w, h } = state.arena, T = 90, o = { isStatic: true, isWall: true, friction: 0.6, restitution: 0 };
    world.add(PB.Body.box(w / 2, h + T / 2, w + 2 * T, T, o));
    world.add(PB.Body.box(w / 2, -T / 2, w + 2 * T, T, o));
    world.add(PB.Body.box(-T / 2, h / 2, T, h + 2 * T, o));
    world.add(PB.Body.box(w + T / 2, h / 2, T, h + 2 * T, o));
  }
  function applySettings() {
    world.gravity.y = settings.gravity * PPM;
    world.cullRadius = settings.walls ? 0 : Math.max(state.arena.w, state.arena.h) * 6;
    buildWalls();
    if (!settings.trails) for (const b of world.bodies) b.trail = [];
    saveSettings();
  }
  function resize() {
    const nw = stage.clientWidth, nh = stage.clientHeight;
    if (!nw || !nh) return;
    const old = state.arena;
    if (world.bodies.length && (old.w !== nw || old.h !== nh)) {
      const sx = nw / old.w, sy = nh / old.h;
      for (const b of world.bodies) if (!b.isWall) { b.pos.x *= sx; b.pos.y *= sy; b.updateTransform(); }
    }
    state.arena = { w: nw, h: nh };
    W = nw; H = nh; DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    buildWalls();
    fitView();
  }
  function fitView() {
    state.cam = { x: state.arena.w / 2, y: state.arena.h / 2 };
    state.zoom = clamp(Math.min(W / state.arena.w, H / state.arena.h), 0.3, 3.2);
  }
  function screenToWorld(p) {
    return { x: state.cam.x + (p.x - W / 2) / state.zoom, y: state.cam.y + (p.y - H / 2) / state.zoom };
  }
  function eventPos(e) { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  /* ---------- المؤثرات ---------- */
  let audioCtx = null, lastSound = 0, lastHaptic = 0;
  function ensureAudio() {
    if (!settings.sound) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { }
  }
  function thump(strength, size) {
    if (!settings.sound || !audioCtx || audioCtx.state !== 'running') return;
    const now = performance.now();
    if (now - lastSound < 45) return;
    lastSound = now;
    try {
      const t = audioCtx.currentTime;
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine';
      const f = clamp(220 - size * 2.2, 60, 200);
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(40, f * .4), t + .1);
      const vol = clamp(strength, .04, .4);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(.001, t + .12);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t); o.stop(t + .13);
    } catch (e) { }
  }
  function haptic(light) {
    if (!settings.haptics || !state.gestured) return;
    const now = performance.now();
    if (now - lastHaptic < 140) return;
    lastHaptic = now;
    try {
      if (NATIVE && Cap.Plugins.Haptics) Cap.Plugins.Haptics.impact({ style: light ? 'LIGHT' : 'MEDIUM' });
      else if (navigator.vibrate) navigator.vibrate(light ? 8 : 18);
    } catch (e) { }
  }
  function sparks(x, y, color, n, power) {
    for (let i = 0; i < n && state.particles.length < 240; i++) {
      const a = Math.random() * Math.PI * 2, v = (0.3 + Math.random() * 0.7) * power;
      state.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - power * .2, life: .5 + Math.random() * .35, max: .85, color, size: 1.5 + Math.random() * 2.2 });
    }
  }
  function ring(x, y, maxR, color) { state.rings.push({ x, y, r: 8, maxR, color, life: 1 }); }

  world.onImpact = null;
  function attachImpact(w) {
    w.onImpact = (ev) => {
      if (ev.impulse < 130) return;
      const size = Math.max(ev.a.r || 20, ev.b.r || 20);
      const col = PALETTE[(ev.a.isWall ? ev.b : ev.a).color % PALETTE.length];
      if (ev.impulse > 220) sparks(ev.x, ev.y, col, Math.min(6, 2 + (ev.impulse / 400 | 0)), clamp(ev.speed * .35, 60, 320));
      thump(ev.impulse / 2600, size);
      if (ev.impulse > 900) haptic(true);
    };
  }

  /* ---------- الإنشاء ---------- */
  function dynCount() { return world.bodies.reduce((n, b) => n + (b.isWall ? 0 : 1), 0); }
  let capToastAt = 0;
  function canSpawn() {
    if (dynCount() >= MAX_BODIES) {
      if (performance.now() - capToastAt > 2500) { toast(`الحد الأقصى ${MAX_BODIES} جسم — احذف بعض الأجسام`, 'err'); capToastAt = performance.now(); }
      return false;
    }
    return true;
  }
  function nextColor() { return (state.colorIdx++) % PALETTE.length; }
  function spawnBall(x, y, r, o = {}) {
    if (!canSpawn()) return null;
    const b = world.add(PB.Body.circle(x, y, r, Object.assign({ restitution: settings.rest, friction: settings.friction, color: nextColor(), w: (Math.random() - .5) * 3 }, o)));
    sparks(x, y, PALETTE[b.color % PALETTE.length], 5, 120);
    return b;
  }
  function spawnBox(x, y, s, o = {}) {
    if (!canSpawn()) return null;
    const b = world.add(PB.Body.box(x, y, s * 1.8, s * 1.8, Object.assign({ restitution: settings.rest, friction: settings.friction, color: nextColor(), angle: (Math.random() - .5) * .4 }, o)));
    sparks(x, y, PALETTE[b.color % PALETTE.length], 5, 120);
    return b;
  }

  /* ---------- التجارب الجاهزة ---------- */
  const PRESETS = [
    { id: 'ballpit', emoji: '🎱', name: 'صندوق الكرات', desc: 'كرات ملونة تتساقط وتتصادم بارتداد حيوي', set: { gravity: 9.8, rest: .45, trails: false, walls: true } },
    { id: 'tower', emoji: '🧱', name: 'برج المكعبات', desc: 'هرم صناديق مستقر… جرّب أداة الانفجار!', set: { gravity: 9.8, rest: .05, friction: .6, trails: false, walls: true } },
    { id: 'domino', emoji: '🎳', name: 'الدومينو', desc: 'صف قطع تتساقط بتأثير متسلسل', set: { gravity: 9.8, rest: .05, friction: .5, trails: false, walls: true } },
    { id: 'cradle', emoji: '🕰️', name: 'مهد نيوتن', desc: 'كرات معلقة تنقل الزخم عبر التصادم', set: { gravity: 9.8, rest: .98, friction: 0, trails: false, walls: true } },
    { id: 'dpendulum', emoji: '🪀', name: 'البندول المزدوج', desc: 'حركة فوضوية شديدة الحساسية للبدايات', set: { gravity: 9.8, rest: 0, trails: true, walls: true } },
    { id: 'orbits', emoji: '🌌', name: 'المدارات', desc: 'أقمار تدور حول نجم بجاذبية مركزية', set: { gravity: 0, rest: .3, trails: true, walls: true } },
    { id: 'cloth', emoji: '🕸️', name: 'القماش', desc: 'شبكة مترابطة تتموج عند سحبها', set: { gravity: 9.8, rest: 0, trails: false, walls: true } },
    { id: 'projectile', emoji: '🎯', name: 'المقذوفات', desc: 'صوّب بالقذف وأسقط برج الأهداف', set: { gravity: 9.8, rest: .2, friction: .5, trails: false, walls: true }, tool: 'launch' },
    { id: 'zerog', emoji: '☄️', name: 'انعدام الجاذبية', desc: 'بلياردو فضائي بلا جاذبية وبلا فقد طاقة', set: { gravity: 0, rest: 1, friction: 0, trails: false, walls: true } }
  ];
  function freshWorld() {
    world = new World();
    attachImpact(world);
    state.particles = []; state.rings = []; state.springSel = null; state.grab = null; state.aim = null;
    sprites.clear();
  }
  function applyPreset(id, silent) {
    const p = PRESETS.find(x => x.id === id) || PRESETS[0];
    state.preset = p.id; state.lastScene = null;
    Object.assign(settings, p.set);
    freshWorld();
    world.attractor = null;
    const { w, h } = state.arena;
    const R = Math.min(w, h);
    if (p.id === 'ballpit') {
      const n = clamp(Math.floor(w / 16), 24, 46);
      for (let i = 0; i < n; i++) spawnBall(30 + Math.random() * (w - 60), 20 + Math.random() * h * .55, 9 + Math.random() * 12, { restitution: settings.rest });
    } else if (p.id === 'tower') {
      const rows = 7, bw = clamp(w / 11, 34, 54), bh = bw * .62;
      for (let i = 0; i < rows; i++) {
        const cnt = rows - i;
        for (let j = 0; j < cnt; j++) {
          const x = w / 2 + (j - (cnt - 1) / 2) * (bw + 2);
          world.add(PB.Body.box(x, h - bh / 2 - i * bh, bw, bh, { restitution: .05, friction: .6, color: (i + j) % PALETTE.length }));
        }
      }
    } else if (p.id === 'domino') {
      const cnt = clamp(Math.floor((w - 150) / 44), 7, 16), dh = clamp(h * .14, 50, 76);
      for (let i = 0; i < cnt; i++) world.add(PB.Body.box(95 + i * 44, h - dh / 2, 12, dh, { restitution: .05, friction: .5, color: i % PALETTE.length }));
      world.add(PB.Body.circle(28, h - 17, 16, { vx: 640, restitution: .1, friction: .4, color: 3 }));
    } else if (p.id === 'cradle') {
      const n = 5, r = clamp(w / 17, 14, 23), L = h * .45, ay = h * .15, x0 = w / 2 - (n - 1) * r;
      for (let i = 0; i < n; i++) {
        const ax = x0 + i * 2 * r;
        let bx = ax, by = ay + L;
        if (i === 0) { const a = Math.asin(clamp((ax - r - 6) / L, 0.15, 0.95)); bx = ax - L * Math.sin(a); by = ay + L * Math.cos(a); }
        const ball = world.add(PB.Body.circle(bx, by, r, { restitution: .98, friction: 0, damping: 0, angDamping: 0, color: i % PALETTE.length }));
        world.addJoint(new PB.DistanceJoint(null, ball, { x: ax, y: ay }, { x: bx, y: by }, { rest: L }));
      }
    } else if (p.id === 'dpendulum') {
      const ax = w / 2, ay = h * .2, L = clamp(h * .22, 80, 130);
      const b1 = world.add(PB.Body.circle(ax + L, ay, 13, { damping: 0, angDamping: 0, restitution: 0, color: 0 }));
      world.addJoint(new PB.DistanceJoint(null, b1, { x: ax, y: ay }, b1.pos, { rest: L }));
      const b2 = world.add(PB.Body.circle(ax + 2 * L, ay, 13, { damping: 0, angDamping: 0, restitution: 0, color: 2 }));
      world.addJoint(new PB.DistanceJoint(b1, b2, b1.pos, b2.pos, { rest: L }));
    } else if (p.id === 'orbits') {
      const cx = w / 2, cy = h / 2, mu = 980 * Math.pow(R * .32, 2);
      world.attractor = { x: cx, y: cy, mu, soft: R * .02 };
      world.add(PB.Body.circle(cx, cy, R * .055, { isStatic: true, color: 3, label: 'نجم' }));
      for (let i = 0; i < 5; i++) {
        const ri = R * (.16 + i * .055), a = i * 1.35, v = Math.sqrt(mu / ri);
        world.add(PB.Body.circle(cx + ri * Math.cos(a), cy + ri * Math.sin(a), 5 + i * 1.6, {
          vx: -v * Math.sin(a), vy: v * Math.cos(a), damping: 0, angDamping: 0, restitution: .3, color: i % PALETTE.length
        }));
      }
    } else if (p.id === 'cloth') {
      const cols = 8, rows = 6, sp = clamp(w / 12, 24, 36), x0 = w / 2 - (cols - 1) * sp / 2, y0 = h * .13;
      const grid = [];
      for (let r = 0; r < rows; r++) {
        grid[r] = [];
        for (let c = 0; c < cols; c++) {
          const b = world.add(PB.Body.circle(x0 + c * sp, y0 + r * sp, 4.5, { damping: .06, restitution: 0, friction: .3, color: c % PALETTE.length }));
          grid[r][c] = b;
          if (c > 0) world.addJoint(new PB.DistanceJoint(grid[r][c - 1], b, grid[r][c - 1].pos, b.pos, { rest: sp, beta: .25 }));
          if (r > 0) world.addJoint(new PB.DistanceJoint(grid[r - 1][c], b, grid[r - 1][c].pos, b.pos, { rest: sp, beta: .25 }));
          if (r === 0 && (c % 2 === 0 || c === cols - 1)) world.addJoint(new PB.PinJoint(null, b, b.pos));
        }
      }
    } else if (p.id === 'projectile') {
      const bw = 40, bh = 26, cx = w * .78;
      for (let i = 0; i < 4; i++) {
        const cnt = 4 - i;
        for (let j = 0; j < cnt; j++) world.add(PB.Body.box(cx + (j - (cnt - 1) / 2) * (bw + 2), h - bh / 2 - i * bh, bw, bh, { restitution: .2, friction: .5, color: (i + j) % PALETTE.length }));
      }
    } else if (p.id === 'zerog') {
      for (let i = 0; i < 22; i++) {
        const a = Math.random() * Math.PI * 2, v = 200 + Math.random() * 220;
        spawnBall(40 + Math.random() * (w - 80), 40 + Math.random() * (h - 80), 10 + Math.random() * 9, {
          vx: Math.cos(a) * v, vy: Math.sin(a) * v, restitution: 1, friction: 0, damping: 0, angDamping: 0
        });
      }
    }
    applySettings();
    syncSettingsUI();
    setTool(p.tool || 'drag');
    fitView();
    if (!silent) toast(`${p.emoji} ${p.name}`, 'ok');
  }

  /* ---------- الأدوات والإدخال ---------- */
  const HINTS = {
    drag: 'اسحب جسمًا لتحريكه • بإصبعين تكبّر وتحرّك المشهد',
    ball: 'انقر لإضافة كرة • اسحب لرشّ الكرات',
    box: 'انقر لإضافة صندوق • اسحب لرشّ الصناديق',
    launch: 'اسحب للخلف كالمقلاع ثم أفلت للقذف',
    spring: 'انقر جسمًا ثم جسمًا آخر لربط نابض بينهما',
    pin: 'انقر جسمًا لتثبيته في مكانه بمفصل',
    blast: 'انقر لإحداث انفجار يدفع الأجسام',
    erase: 'انقر جسمًا أو رابطًا لحذفه'
  };
  let hintTimer = 0;
  function setTool(t) {
    state.tool = t; state.springSel = null;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
    const hint = $('#toolHint');
    hint.textContent = HINTS[t]; hint.classList.add('show');
    clearTimeout(hintTimer); hintTimer = setTimeout(() => hint.classList.remove('show'), 3200);
  }
  function removeJointNear(p) {
    let best = null, bestD = 16 / state.zoom;
    for (const j of world.joints) {
      if (!j.anchors) continue;
      const [a, b] = j.anchors();
      const d = pointSegDist(p, a, b);
      if (d < bestD) { bestD = d; best = j; }
    }
    if (best) { world.removeJoint(best); sparks(p.x, p.y, '#FB7185', 6, 140); return true; }
    return false;
  }
  function pointSegDist(p, a, b) {
    const abx = b.x - a.x, aby = b.y - a.y;
    const l2 = abx * abx + aby * aby;
    const t = l2 ? clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / l2, 0, 1) : 0;
    return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
  }
  function launchVelocity(start, cur) {
    let vx = (start.x - cur.x) * 4.2, vy = (start.y - cur.y) * 4.2;
    const sp = Math.hypot(vx, vy);
    if (sp > 1700) { vx *= 1700 / sp; vy *= 1700 / sp; }
    return { x: vx, y: vy };
  }

  document.addEventListener('pointerdown', () => { state.gestured = true; }, { once: true, capture: true });
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    canvas.setPointerCapture(e.pointerId);
    const sp = eventPos(e), wp = screenToWorld(sp);
    state.pointers.set(e.pointerId, sp);
    if (state.pointers.size === 2) {
      cancelSingle();
      const pts = [...state.pointers.values()];
      state.pinch = {
        d0: dist(pts[0], pts[1]), z0: state.zoom,
        mid0: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
        cam0: Object.assign({}, state.cam)
      };
      return;
    }
    if (state.pointers.size > 2) return;
    const body = world.queryPoint(wp);
    switch (state.tool) {
      case 'drag':
        if (body && !body.isStatic) {
          state.grab = { id: e.pointerId, joint: world.addJoint(new PB.MouseJoint(body, wp, wp)) };
          haptic(true);
        } else if (body && body.isStatic) { toast('هذا جسم ثابت — لا يمكن سحبه'); state.pan = { id: e.pointerId, last: sp }; }
        else state.pan = { id: e.pointerId, last: sp };
        break;
      case 'ball': spawnBall(wp.x, wp.y, settings.size * (0.8 + Math.random() * .4)); state.lastSpawn = performance.now(); state.lastSpawnPos = wp; state.spawnId = e.pointerId; break;
      case 'box': spawnBox(wp.x, wp.y, settings.size * (0.8 + Math.random() * .4)); state.lastSpawn = performance.now(); state.lastSpawnPos = wp; state.spawnId = e.pointerId; break;
      case 'launch': state.aim = { id: e.pointerId, start: wp, cur: wp }; break;
      case 'spring':
        if (body && !body.isWall) {
          if (!state.springSel) { state.springSel = { body, anchor: wp }; haptic(true); }
          else if (state.springSel.body !== body) {
            const s = state.springSel;
            world.addJoint(new PB.SpringJoint(s.body, body, s.anchor, wp, { k: 60, c: 3 }));
            sparks(wp.x, wp.y, '#A78BFA', 8, 150);
            state.springSel = null; haptic(true);
          } else state.springSel = null;
        } else state.springSel = null;
        break;
      case 'pin':
        if (body && !body.isStatic && !body.isWall) {
          world.addJoint(new PB.PinJoint(null, body, wp));
          sparks(wp.x, wp.y, '#FBBF24', 8, 150); haptic(true);
        } else if (body && body.isStatic) toast('الجسم ثابت أصلًا');
        break;
      case 'blast':
        world.explode(wp.x, wp.y, 230, 950);
        ring(wp.x, wp.y, 230, '#FBBF24');
        sparks(wp.x, wp.y, '#FBBF24', 22, 380);
        thump(.4, 10); haptic(false);
        break;
      case 'erase':
        if (body && !body.isWall) {
          sparks(body.pos.x, body.pos.y, PALETTE[body.color % PALETTE.length], 10, 200);
          world.remove(body); haptic(true);
        } else removeJointNear(wp);
        break;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.pointers.has(e.pointerId)) return;
    const sp = eventPos(e);
    state.pointers.set(e.pointerId, sp);
    if (state.pinch && state.pointers.size >= 2) {
      const pts = [...state.pointers.values()];
      const d = dist(pts[0], pts[1]), mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const pz = state.pinch;
      const nz = clamp(pz.z0 * d / Math.max(pz.d0, 1), .3, 3.2);
      const wm = { x: pz.cam0.x + (pz.mid0.x - W / 2) / pz.z0, y: pz.cam0.y + (pz.mid0.y - H / 2) / pz.z0 };
      state.zoom = nz;
      state.cam = { x: wm.x - (mid.x - W / 2) / nz, y: wm.y - (mid.y - H / 2) / nz };
      return;
    }
    const wp = screenToWorld(sp);
    if (state.grab && state.grab.id === e.pointerId) { state.grab.joint.target = wp; return; }
    if (state.pan && state.pan.id === e.pointerId) {
      state.cam.x -= (sp.x - state.pan.last.x) / state.zoom;
      state.cam.y -= (sp.y - state.pan.last.y) / state.zoom;
      state.pan.last = sp; return;
    }
    if (state.aim && state.aim.id === e.pointerId) { state.aim.cur = wp; return; }
    if ((state.tool === 'ball' || state.tool === 'box') && state.spawnId === e.pointerId) {
      const now = performance.now();
      if (now - state.lastSpawn > 110 && (!state.lastSpawnPos || dist(wp, state.lastSpawnPos) > settings.size * 1.5)) {
        if (state.tool === 'ball') spawnBall(wp.x, wp.y, settings.size * (0.8 + Math.random() * .4));
        else spawnBox(wp.x, wp.y, settings.size * (0.8 + Math.random() * .4));
        state.lastSpawn = now; state.lastSpawnPos = wp;
      }
    }
  });
  function endPointer(e) {
    state.pointers.delete(e.pointerId);
    if (state.pointers.size < 2) state.pinch = null;
    if (state.grab && state.grab.id === e.pointerId) { world.removeJoint(state.grab.joint); state.grab = null; }
    if (state.pan && state.pan.id === e.pointerId) state.pan = null;
    if (state.spawnId === e.pointerId) state.spawnId = null;
    if (state.aim && state.aim.id === e.pointerId) {
      const a = state.aim; state.aim = null;
      const v = launchVelocity(a.start, a.cur);
      if (Math.hypot(v.x, v.y) > 60) {
        spawnBall(a.start.x, a.start.y, settings.size, { vx: v.x, vy: v.y, restitution: settings.rest });
        haptic(true);
      } else spawnBall(a.start.x, a.start.y, settings.size);
    }
  }
  function cancelSingle() {
    if (state.grab) { world.removeJoint(state.grab.joint); state.grab = null; }
    state.pan = null; state.aim = null; state.spawnId = null;
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const sp = eventPos(e), before = screenToWorld(sp);
    state.zoom = clamp(state.zoom * Math.exp(-e.deltaY * .0012), .3, 3.2);
    const after = screenToWorld(sp);
    state.cam.x += before.x - after.x; state.cam.y += before.y - after.y;
  }, { passive: false });
  document.addEventListener('gesturestart', e => e.preventDefault());
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); togglePause(); }
    else if (e.key === 'r') applyPreset(state.preset);
    else if (e.key >= '1' && e.key <= '8') setTool(['drag', 'ball', 'box', 'launch', 'spring', 'pin', 'blast', 'erase'][+e.key - 1]);
  });

  /* ---------- العرض ---------- */
  function render() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#0A0E1A';
    ctx.fillRect(0, 0, W, H);
    const z = state.zoom;
    ctx.setTransform(DPR * z, 0, 0, DPR * z, DPR * (W / 2 - state.cam.x * z), DPR * (H / 2 - state.cam.y * z));
    const viewMinX = state.cam.x - W / 2 / z, viewMaxX = state.cam.x + W / 2 / z;
    const viewMinY = state.cam.y - H / 2 / z, viewMaxY = state.cam.y + H / 2 / z;
    if (settings.grid) {
      ctx.lineWidth = 1 / z;
      const step = 50;
      ctx.strokeStyle = 'rgba(120,150,255,.055)';
      ctx.beginPath();
      for (let x = Math.floor(viewMinX / step) * step; x <= viewMaxX; x += step) { ctx.moveTo(x, viewMinY); ctx.lineTo(x, viewMaxY); }
      for (let y = Math.floor(viewMinY / step) * step; y <= viewMaxY; y += step) { ctx.moveTo(viewMinX, y); ctx.lineTo(viewMaxX, y); }
      ctx.stroke();
    }
    // حدود الساحة
    if (settings.walls) {
      ctx.strokeStyle = 'rgba(34,211,238,.22)'; ctx.lineWidth = 2.5 / z;
      ctx.strokeRect(0, 0, state.arena.w, state.arena.h);
    }
    // المسارات
    if (settings.trails) {
      ctx.lineWidth = 2.2 / z; ctx.globalAlpha = .3; ctx.lineCap = 'round';
      for (const b of world.bodies) {
        if (b.isStatic || !b.trail || b.trail.length < 2) continue;
        ctx.strokeStyle = PALETTE[b.color % PALETTE.length];
        ctx.beginPath();
        ctx.moveTo(b.trail[0].x, b.trail[0].y);
        for (let i = 1; i < b.trail.length; i++) ctx.lineTo(b.trail[i].x, b.trail[i].y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // الروابط
    for (const j of world.joints) {
      if (j.type === 'mouse') {
        const pa = j.body.anchorWorld(j.local);
        ctx.strokeStyle = 'rgba(34,211,238,.7)'; ctx.lineWidth = 2 / z;
        ctx.setLineDash([6 / z, 5 / z]);
        ctx.beginPath(); ctx.moveTo(j.target.x, j.target.y); ctx.lineTo(pa.x, pa.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#22D3EE'; ctx.beginPath(); ctx.arc(j.target.x, j.target.y, 5 / z, 0, 7); ctx.fill();
      } else if (j.type === 'distance') {
        const [a, b] = j.anchors();
        ctx.strokeStyle = 'rgba(232,237,251,.5)'; ctx.lineWidth = 2.6 / z;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.fillStyle = 'rgba(232,237,251,.75)';
        ctx.beginPath(); ctx.arc(a.x, a.y, 3.4 / z, 0, 7); ctx.fill();
      } else if (j.type === 'spring') {
        const [a, b] = j.anchors();
        drawSpring(a, b);
      } else if (j.type === 'pin') {
        const [a] = j.anchors();
        ctx.strokeStyle = '#FBBF24'; ctx.lineWidth = 2 / z;
        ctx.beginPath(); ctx.arc(a.x, a.y, 6 / z, 0, 7); ctx.stroke();
        ctx.fillStyle = '#FBBF24'; ctx.beginPath(); ctx.arc(a.x, a.y, 2.4 / z, 0, 7); ctx.fill();
      }
    }
    // الأجسام
    for (const b of world.bodies) {
      if (b.isWall) continue;
      if (b.aabb.maxX < viewMinX || b.aabb.minX > viewMaxX || b.aabb.maxY < viewMinY || b.aabb.minY > viewMaxY) continue;
      const s = bodySprite(b);
      ctx.save();
      ctx.translate(b.pos.x, b.pos.y);
      if (b.shape !== 'circle') ctx.rotate(b.angle);
      ctx.drawImage(s.cv, -s.w / 2, -s.h / 2, s.w, s.h);
      ctx.restore();
    }
    // تحديد النابض
    if (state.springSel) {
      const b = state.springSel.body;
      const rr = (b.shape === 'circle' ? b.r : Math.max(b.aabb.maxX - b.pos.x, b.aabb.maxY - b.pos.y)) + 7;
      ctx.strokeStyle = '#22D3EE'; ctx.lineWidth = 2 / z;
      ctx.setLineDash([5 / z, 4 / z]);
      ctx.beginPath(); ctx.arc(b.pos.x, b.pos.y, rr, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
    }
    // التصويب
    if (state.aim) {
      const a = state.aim, v = launchVelocity(a.start, a.cur);
      ctx.strokeStyle = 'rgba(251,191,36,.8)'; ctx.lineWidth = 2.4 / z;
      ctx.beginPath(); ctx.moveTo(a.cur.x, a.cur.y); ctx.lineTo(a.start.x, a.start.y); ctx.stroke();
      ctx.fillStyle = 'rgba(251,191,36,.9)';
      let px = a.start.x, py = a.start.y, vx = v.x, vy = v.y;
      const g = world.gravity.y, h = 1 / 30;
      for (let i = 0; i < 36; i++) {
        vy += g * h; px += vx * h; py += vy * h;
        ctx.globalAlpha = .85 * (1 - i / 36);
        ctx.beginPath(); ctx.arc(px, py, 3 / z, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(251,191,36,.6)';
      ctx.beginPath(); ctx.arc(a.start.x, a.start.y, settings.size, 0, 7); ctx.stroke();
    }
    // الجسيمات والحلقات
    for (const p of state.particles) {
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const r of state.rings) {
      ctx.globalAlpha = r.life * .7;
      ctx.strokeStyle = r.color; ctx.lineWidth = 3 / z;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, 7); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  function drawSpring(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    const nx = dx / l, ny = dy / l, px = -ny, py = nx;
    const coils = 10, amp = 6;
    ctx.strokeStyle = '#A78BFA'; ctx.lineWidth = 2 / state.zoom;
    ctx.beginPath(); ctx.moveTo(a.x, a.y);
    for (let i = 1; i < coils; i++) {
      const t = i / coils, s = (i % 2 ? 1 : -1) * amp;
      ctx.lineTo(a.x + dx * t + px * s, a.y + dy * t + py * s);
    }
    ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  /* ---------- الحلقة الرئيسية ---------- */
  function loop(t) {
    requestAnimationFrame(loop);
    if (!state.lastT) { state.lastT = t; return; }
    let dt = (t - state.lastT) / 1000;
    state.lastT = t;
    if (dt > .05) dt = .05;
    if (dt > 0) state.fps = state.fps * .92 + (1 / dt) * .08;
    if (!state.paused) {
      state.acc += dt * settings.time;
      let n = 0;
      while (state.acc >= DT && n < 4) { world.step(DT); state.acc -= DT; n++; }
      if (n === 4) state.acc = 0;
    } else if (state.stepOnce) { world.step(DT); state.stepOnce = false; }
    // مؤثرات بصرية
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.life -= dt; if (p.life <= 0) { state.particles.splice(i, 1); continue; }
      p.vy += 300 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
    }
    for (let i = state.rings.length - 1; i >= 0; i--) {
      const r = state.rings[i];
      r.r += (r.maxR - r.r) * 6 * dt; r.life -= 2.2 * dt;
      if (r.life <= 0) state.rings.splice(i, 1);
    }
    state.frame++;
    if (settings.trails && state.frame % 2 === 0) {
      for (const b of world.bodies) {
        if (b.isStatic) continue;
        if (!b.trail) b.trail = [];
        b.trail.push({ x: b.pos.x, y: b.pos.y });
        if (b.trail.length > 22) b.trail.shift();
      }
    }
    render();
    if (state.frame % 15 === 0) updateHUD();
  }
  function fmtNum(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return Math.round(n);
  }
  function updateHUD() {
    $('#hudFps').textContent = Math.round(state.fps) + 'fps';
    $('#hudBodies').textContent = dynCount() + ' جسم';
    let e = 0;
    for (const b of world.bodies) if (!b.isStatic) e += .5 * b.mass * (b.vel.x * b.vel.x + b.vel.y * b.vel.y) + .5 * b.inertia * b.angVel * b.angVel;
    $('#hudEnergy').textContent = 'طاقة ' + fmtNum(e);
    $('#hudZoom').textContent = Math.round(state.zoom * 100) + '%';
  }

  /* ---------- واجهة المستخدم ---------- */
  function toast(msg, kind) {
    const box = $('#toasts');
    while (box.children.length >= 3) box.firstChild.remove();
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, 2600);
  }
  function openModal(id) {
    const m = $(id);
    m.classList.remove('hidden');
    state.modalStack.push(id);
  }
  function closeModal(id) {
    $(id).classList.add('hidden');
    state.modalStack = state.modalStack.filter(x => x !== id);
  }
  function topModal() { return state.modalStack[state.modalStack.length - 1]; }
  document.querySelectorAll('.modal').forEach(m => {
    m.addEventListener('pointerdown', (e) => { if (e.target === m && m.id !== 'onboard') closeModal('#' + m.id); });
  });
  document.querySelectorAll('.close-modal').forEach(b => b.addEventListener('click', () => closeModal('#' + b.closest('.modal').id)));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && topModal() && topModal() !== '#onboard') closeModal(topModal()); });

  function togglePause() {
    state.paused = !state.paused;
    $('#btnPlay use').setAttribute('href', state.paused ? '#i-play' : '#i-pause');
    $('#btnStep').disabled = !state.paused;
    $('#pausedTag').classList.toggle('hidden', !state.paused);
  }
  $('#btnPlay').addEventListener('click', togglePause);
  $('#btnStep').addEventListener('click', () => { state.stepOnce = true; });
  $('#btnReset').addEventListener('click', () => {
    if (state.lastScene) loadSceneData(state.lastScene, true);
    else applyPreset(state.preset);
  });
  $('#btnPresets').addEventListener('click', () => openModal('#presetsModal'));
  $('#btnSettings').addEventListener('click', () => { syncSettingsUI(); openModal('#settingsModal'); });
  document.querySelectorAll('.tool-btn').forEach(b => b.addEventListener('click', () => { setTool(b.dataset.tool); haptic(true); }));
  $('#btnZoomIn').addEventListener('click', () => { state.zoom = clamp(state.zoom * 1.3, .3, 3.2); });
  $('#btnZoomOut').addEventListener('click', () => { state.zoom = clamp(state.zoom / 1.3, .3, 3.2); });
  $('#btnFit').addEventListener('click', fitView);

  // بطاقات التجارب
  const grid = $('#presetGrid');
  for (const p of PRESETS) {
    const b = document.createElement('button');
    b.className = 'preset-card';
    b.innerHTML = `<span class="emoji">${p.emoji}</span><b>${p.name}</b><small>${p.desc}</small>`;
    b.addEventListener('click', () => { applyPreset(p.id); closeModal('#presetsModal'); });
    grid.appendChild(b);
  }

  // الإعدادات
  function bindSlider(id, out, key, fmt, after) {
    const el = $(id);
    el.addEventListener('input', () => {
      settings[key] = parseFloat(el.value);
      $(out).textContent = fmt(settings[key]);
      if (after) after();
      saveSettings();
    });
  }
  bindSlider('#setGravity', '#outGravity', 'gravity', v => v.toFixed(1), () => { world.gravity.y = settings.gravity * PPM; });
  bindSlider('#setRest', '#outRest', 'rest', v => v.toFixed(2));
  bindSlider('#setFriction', '#outFriction', 'friction', v => v.toFixed(2));
  bindSlider('#setSize', '#outSize', 'size', v => Math.round(v));
  bindSlider('#setTime', '#outTime', 'time', v => v.toFixed(2) + '×');
  document.querySelectorAll('[data-gravity]').forEach(c => c.addEventListener('click', () => {
    settings.gravity = parseFloat(c.dataset.gravity);
    world.gravity.y = settings.gravity * PPM;
    syncSettingsUI(); saveSettings(); haptic(true);
  }));
  document.querySelectorAll('[data-time]').forEach(c => c.addEventListener('click', () => {
    settings.time = parseFloat(c.dataset.time);
    syncSettingsUI(); saveSettings(); haptic(true);
  }));
  $('#btnApplyAll').addEventListener('click', () => {
    for (const b of world.bodies) if (!b.isStatic) { b.restitution = settings.rest; b.friction = settings.friction; }
    toast('تم التطبيق على جميع الأجسام', 'ok');
  });
  function bindSwitch(id, key, after) {
    const el = $(id);
    el.addEventListener('click', () => {
      settings[key] = !settings[key];
      el.classList.toggle('on', settings[key]);
      if (after) after();
      saveSettings(); haptic(true);
    });
  }
  bindSwitch('#tglTrails', 'trails', () => { if (!settings.trails) for (const b of world.bodies) b.trail = []; });
  bindSwitch('#tglGrid', 'grid');
  bindSwitch('#tglSound', 'sound', ensureAudio);
  bindSwitch('#tglHaptics', 'haptics');
  bindSwitch('#tglWalls', 'walls', applySettings);
  function syncSettingsUI() {
    $('#setGravity').value = settings.gravity; $('#outGravity').textContent = settings.gravity.toFixed(1);
    $('#setRest').value = settings.rest; $('#outRest').textContent = settings.rest.toFixed(2);
    $('#setFriction').value = settings.friction; $('#outFriction').textContent = settings.friction.toFixed(2);
    $('#setSize').value = settings.size; $('#outSize').textContent = Math.round(settings.size);
    $('#setTime').value = settings.time; $('#outTime').textContent = settings.time.toFixed(2) + '×';
    $('#tglTrails').classList.toggle('on', settings.trails);
    $('#tglGrid').classList.toggle('on', settings.grid);
    $('#tglSound').classList.toggle('on', settings.sound);
    $('#tglHaptics').classList.toggle('on', settings.haptics);
    $('#tglWalls').classList.toggle('on', settings.walls);
    document.querySelectorAll('[data-gravity]').forEach(c => c.classList.toggle('on', parseFloat(c.dataset.gravity) === settings.gravity));
    document.querySelectorAll('[data-time]').forEach(c => c.classList.toggle('on', parseFloat(c.dataset.time) === settings.time));
  }

  /* ---------- حفظ التجارب ---------- */
  function getScenes() { return loadJSON('pb.scenes.v1', []); }
  function currentSceneData(name) {
    return {
      name, date: Date.now(), arena: Object.assign({}, state.arena),
      settings: Object.assign({}, settings), attractor: world.attractor,
      preset: state.preset, world: world.toJSON()
    };
  }
  function loadSceneData(data, silent) {
    Object.assign(settings, data.settings || {});
    freshWorld();
    world.attractor = data.attractor || null;
    world.loadJSON(data.world);
    const sx = state.arena.w / (data.arena ? data.arena.w : state.arena.w);
    const sy = state.arena.h / (data.arena ? data.arena.h : state.arena.h);
    if (sx !== 1 || sy !== 1) for (const b of world.bodies) if (!b.isWall) { b.pos.x *= sx; b.pos.y *= sy; b.updateTransform(); }
    state.preset = data.preset || 'ballpit';
    state.lastScene = data;
    applySettings(); syncSettingsUI(); fitView();
    if (!silent) toast(`تم تحميل «${data.name}»`, 'ok');
  }
  function renderScenes() {
    const list = $('#sceneList'), scenes = getScenes();
    list.innerHTML = '';
    $('#noScenes').classList.toggle('hidden', scenes.length > 0);
    scenes.forEach((s, i) => {
      const row = document.createElement('div');
      row.className = 'scene-item';
      const d = new Date(s.date);
      row.innerHTML = `<div class="meta"><b></b><small>${d.toLocaleDateString('ar')} ${d.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })} • ${(s.world.bodies || []).length} جسم</small></div>`;
      row.querySelector('b').textContent = s.name;
      const load = document.createElement('button');
      load.className = 'btn small primary'; load.textContent = 'تحميل';
      load.addEventListener('click', () => { loadSceneData(s); closeModal('#scenesModal'); });
      const del = document.createElement('button');
      del.className = 'btn small danger'; del.textContent = 'حذف';
      del.addEventListener('click', () => { const arr = getScenes(); arr.splice(i, 1); saveJSON('pb.scenes.v1', arr); renderScenes(); });
      row.appendChild(load); row.appendChild(del);
      list.appendChild(row);
    });
  }
  $('#btnSaveScene').addEventListener('click', () => {
    closeModal('#settingsModal');
    $('#saveRow').classList.remove('hidden');
    $('#sceneName').value = '';
    renderScenes(); openModal('#scenesModal');
    setTimeout(() => $('#sceneName').focus(), 300);
  });
  $('#btnLoadScene').addEventListener('click', () => {
    closeModal('#settingsModal');
    $('#saveRow').classList.add('hidden');
    renderScenes(); openModal('#scenesModal');
  });
  $('#btnConfirmSave').addEventListener('click', () => {
    const name = $('#sceneName').value.trim() || `تجربة ${getScenes().length + 1}`;
    const arr = getScenes();
    arr.unshift(currentSceneData(name));
    while (arr.length > 12) arr.pop();
    saveJSON('pb.scenes.v1', arr);
    $('#saveRow').classList.add('hidden');
    renderScenes();
    toast(`تم حفظ «${name}»`, 'ok');
  });
  $('#btnClear').addEventListener('click', () => {
    showConfirm('مسح الكل', 'سيتم حذف جميع الأجسام والروابط من المشهد. هل أنت متأكد؟', () => {
      world.bodies = world.bodies.filter(b => b.isWall);
      world.joints = [];
      state.springSel = null; state.grab = null;
      closeModal('#settingsModal');
      toast('تم مسح المشهد');
    });
  });
  function showConfirm(title, text, onYes) {
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    openModal('#confirmModal');
    $('#btnConfirmYes').onclick = () => { closeModal('#confirmModal'); onYes(); };
    $('#btnConfirmNo').onclick = () => closeModal('#confirmModal');
  }
  $('#confirmModal').classList.add('center');

  /* ---------- التحديث ---------- */
  function cmpVer(a, b) {
    const pa = String(a).replace(/^v/, '').split('.').map(x => parseInt(x, 10) || 0);
    const pb = String(b).replace(/^v/, '').split('.').map(x => parseInt(x, 10) || 0);
    for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
    return 0;
  }
  function openExternal(url) {
    try {
      if (NATIVE && Cap.Plugins.Browser) { Cap.Plugins.Browser.open({ url }); return; }
    } catch (e) { }
    window.open(url, '_blank', 'noopener');
  }
  async function checkUpdate(manual) {
    if (!BUILD.repo) { if (manual) toast('مستودع التحديثات غير مضبوط', 'err'); return; }
    if (!navigator.onLine) { if (manual) toast('لا يوجد اتصال بالإنترنت', 'err'); return; }
    if (manual) toast('جارٍ التحقق من التحديثات…');
    try {
      const res = await fetch(`https://api.github.com/repos/${BUILD.repo}/releases/latest`, {
        headers: { 'Accept': 'application/vnd.github+json' }, cache: 'no-store'
      });
      if (res.status === 404) { if (manual) toast('لا توجد إصدارات منشورة بعد'); return; }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rel = await res.json();
      const tag = rel.tag_name || '';
      const apk = (rel.assets || []).find(a => /\.apk$/i.test(a.name || ''));
      if (cmpVer(tag, BUILD.version) > 0) {
        state.update = { tag, apk: apk ? apk.browser_download_url : null, page: rel.html_url };
        $('#updateText').textContent = `إصدار جديد ${tag} متاح — نزّله وثبّته فوق التطبيق`;
        $('#updateBanner').classList.remove('hidden');
        $('#btnUpdate').classList.remove('hidden');
        if (manual) toast(`إصدار جديد ${tag} متاح!`, 'ok');
      } else if (manual) toast(`أنت على أحدث إصدار (v${BUILD.version})`, 'ok');
    } catch (e) {
      if (manual) toast('تعذر التحقق من التحديثات — حاول لاحقًا', 'err');
    }
  }
  $('#btnCheckUpdate').addEventListener('click', () => checkUpdate(true));
  function downloadUpdate() {
    if (!state.update) { checkUpdate(true); return; }
    openExternal(state.update.apk || state.update.page);
    toast('جارٍ تنزيل التحديث… ثبّته فوق التطبيق الحالي', 'ok');
  }
  $('#btnDownloadUpdate').addEventListener('click', downloadUpdate);
  $('#btnUpdate').addEventListener('click', downloadUpdate);
  $('#btnDismissUpdate').addEventListener('click', () => $('#updateBanner').classList.add('hidden'));
  $('#btnWebsite').addEventListener('click', () => {
    const [owner, repo] = BUILD.repo.split('/');
    openExternal(`https://${owner}.github.io/${repo}/`);
  });
  $('#btnRepo').addEventListener('click', () => openExternal(`https://github.com/${BUILD.repo}`));

  /* ---------- الترحيب ---------- */
  $('#btnStart').addEventListener('click', () => {
    saveJSON('pb.onboarded', 1);
    closeModal('#onboard');
    ensureAudio();
  });

  /* ---------- التكامل الأصلي (Capacitor) ---------- */
  function initNative() {
    if (!NATIVE) return;
    try {
      const SB = Cap.Plugins.StatusBar;
      if (SB) { SB.setStyle({ style: 'DARK' }); SB.setBackgroundColor({ color: '#0A0E1A' }); }
    } catch (e) { }
    try {
      const App = Cap.Plugins.App;
      if (App) App.addListener('backButton', () => {
        const m = topModal();
        if (m && m !== '#onboard') closeModal(m);
        else if (m === '#onboard') { saveJSON('pb.onboarded', 1); closeModal('#onboard'); }
        else App.exitApp();
      });
    } catch (e) { }
  }

  /* ---------- الإقلاع ---------- */
  function init() {
    $('#versionChip').textContent = 'v' + BUILD.version;
    $('#aboutVersion').textContent = 'v' + BUILD.version;
    resize();
    applyPreset('ballpit', true);
    syncSettingsUI();
    setTool('drag');
    initNative();
    if (!loadJSON('pb.onboarded', 0)) openModal('#onboard');
    if (!NATIVE && 'serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      navigator.serviceWorker.register('sw.js').catch(() => { });
    }
    setTimeout(() => checkUpdate(false), 2200);
    requestAnimationFrame(loop);
  }
  let resizeTimer = 0;
  const ro = new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 150); });
  ro.observe(stage);
  window.addEventListener('orientationchange', () => setTimeout(resize, 250));
  document.addEventListener('visibilitychange', () => { state.lastT = 0; state.acc = 0; });
  init();
})();
