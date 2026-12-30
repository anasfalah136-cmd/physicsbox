import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const PB = require('../www/js/physics.js');
const { Body, World, PinJoint, DistanceJoint, SpringJoint } = PB;

const DT = 1 / 60;
function run(world, seconds) { const n = Math.round(seconds / DT); for (let i = 0; i < n; i++) world.step(DT); }
function finite(w) { return w.bodies.every(b => isFinite(b.pos.x) && isFinite(b.pos.y) && isFinite(b.angle) && isFinite(b.vel.x) && isFinite(b.vel.y)); }
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('السقوط الحر: السرعة والمسافة بعد ثانية', () => {
  const w = new World({ gravity: 1000 });
  const b = w.add(Body.circle(0, 0, 10, { damping: 0, angDamping: 0 }));
  run(w, 1);
  assert.ok(Math.abs(b.vel.y - 1000) < 20, `vel=${b.vel.y}`);
  assert.ok(b.pos.y > 495 && b.pos.y < 515, `pos=${b.pos.y}`);
});

test('الارتداد: ارتفاع العودة ≈ e² × ارتفاع السقوط', () => {
  const w = new World({ gravity: 1000, restThreshold: 10 });
  w.add(Body.box(0, 410, 2000, 20, { isStatic: true, restitution: 0, friction: 0 }));
  const b = w.add(Body.circle(0, 100, 10, { restitution: 0.8, friction: 0, damping: 0, angDamping: 0 }));
  let bounced = false, minY = Infinity;
  for (let i = 0; i < 240; i++) {
    w.step(DT);
    if (b.vel.y < -50) bounced = true;
    if (bounced && b.pos.y < minY) minY = b.pos.y;
  }
  const apex = 390 - minY;
  assert.ok(apex > 145 && apex < 230, `apex=${apex} expected≈185.6`);
});

test('تصادم مرن: تبادل السرعات وحفظ الزخم', () => {
  const w = new World({ gravity: 0, restThreshold: 10 });
  const o = { restitution: 1, friction: 0, damping: 0, angDamping: 0 };
  const a = w.add(Body.circle(100, 0, 20, Object.assign({ vx: 200 }, o)));
  const b = w.add(Body.circle(200, 0, 20, Object.assign({ vx: -200 }, o)));
  const p0 = a.vel.x + b.vel.x;
  run(w, 1.5);
  assert.ok(Math.abs(a.vel.x + 200) < 30, `a.vx=${a.vel.x}`);
  assert.ok(Math.abs(b.vel.x - 200) < 30, `b.vx=${b.vel.y}`);
  assert.ok(Math.abs(a.vel.x + b.vel.x - p0) < 1e-6);
  assert.ok(b.pos.x > a.pos.x);
});

test('تكديس الصناديق: استقرار بلا غوص ولا اهتزاز', () => {
  const w = new World({ gravity: 1000 });
  w.add(Body.box(400, 520, 900, 40, { isStatic: true, friction: 0.8 }));
  const boxes = [];
  for (let i = 0; i < 6; i++) boxes.push(w.add(Body.box(400, 480 - i * 40, 80, 40, { restitution: 0, friction: 0.6 })));
  run(w, 4);
  assert.ok(finite(w));
  for (const b of boxes) assert.ok(Math.hypot(b.vel.x, b.vel.y) < 10, `speed=${Math.hypot(b.vel.x, b.vel.y)}`);
  assert.ok(Math.abs(boxes[0].pos.y - 480) < 3, `bottom=${boxes[0].pos.y}`);
  assert.ok(Math.abs(boxes[5].pos.y - 280) < 6, `top=${boxes[5].pos.y}`);
  for (let i = 1; i < boxes.length; i++) {
    const gap = boxes[i - 1].aabb.minY - boxes[i].aabb.maxY;
    assert.ok(gap > -2.5, `overlap=${-gap}`);
  }
});

test('SAT: صناديق مدورة تتصادم بعمودي صحيح', () => {
  const a = Body.box(0, 0, 100, 20, { isStatic: true });
  const b = Body.box(0, -25, 40, 40, { angle: Math.PI / 4 });
  const m = PB.collide(a, b);
  assert.ok(m, 'يجب أن يتصادما');
  assert.ok(m.normal.y < -0.9, `normal=${JSON.stringify(m.normal)}`);
  assert.ok(m.points[0].pen > 0);
  const far = Body.box(0, -200, 40, 40, { angle: 0.7 });
  assert.equal(PB.collide(a, far), null);
});

test('دائرة-مضلع: زوايا وحواف وحالة الداخل', () => {
  const box = Body.box(0, 0, 100, 100, { isStatic: true });
  const corner = Body.circle(56, 56, 10);
  const m = PB.collide(box, corner);
  assert.ok(m && m.normal.x > 0.5 && m.normal.y > 0.5, 'عمودي قطري عند الزاوية');
  const edge = Body.circle(0, 55, 10);
  const m2 = PB.collide(box, edge);
  assert.ok(m2 && m2.normal.y > 0.99);
  const inside = Body.circle(0, 40, 10);
  const m3 = PB.collide(box, inside);
  assert.ok(m3 && m3.points[0].pen > 10, 'اختراق عند وجود المركز داخل المضلع');
  assert.equal(PB.collide(box, Body.circle(300, 300, 10)), null);
});

test('مفصل تثبيت: بندول يحافظ على طول القضيب', () => {
  const w = new World({ gravity: 1000 });
  const bob = w.add(Body.circle(100, 0, 10, { damping: 0, angDamping: 0 }));
  w.addJoint(new PinJoint(null, bob, { x: 0, y: 0 }));
  for (let i = 0; i < 180; i++) {
    w.step(DT);
    const d = Math.hypot(bob.pos.x, bob.pos.y);
    assert.ok(Math.abs(d - 100) < 2.5, `drift=${d - 100}`);
  }
  assert.ok(finite(w));
});

test('قضيب مسافة وحبل: الحبل يقاوم الشد فقط', () => {
  const w = new World({ gravity: 1000 });
  const bob = w.add(Body.circle(0, 100, 10, { damping: 0 }));
  w.addJoint(new DistanceJoint(null, bob, { x: 0, y: 0 }, { x: 0, y: 100 }, { rest: 100 }));
  run(w, 2);
  assert.ok(Math.abs(Math.hypot(bob.pos.x, bob.pos.y) - 100) < 2.5);

  const w2 = new World({ gravity: 1000 });
  const b2 = w2.add(Body.circle(0, 50, 10, { damping: 0 }));
  w2.addJoint(new DistanceJoint(null, b2, { x: 0, y: 0 }, { x: 0, y: 50 }, { rest: 100, rope: true }));
  w2.step(DT);
  assert.ok(b2.vel.y > 0, 'الحبل المرتخي لا يمنع السقوط');
  run(w2, 2);
  assert.ok(Math.hypot(b2.pos.x, b2.pos.y) < 103, 'الحبل مشدود أخيرًا');
});

test('نابض: استطالة التوازن = mg/k', () => {
  const w = new World({ gravity: 1000 });
  const bob = w.add(Body.circle(0, 100, 20, { damping: 0, angDamping: 0 }));
  w.addJoint(new SpringJoint(null, bob, { x: 0, y: 0 }, { x: 0, y: 100 }, { rest: 100, k: 100, c: 5 }));
  run(w, 8);
  const ext = bob.pos.y - 100;
  const expected = bob.mass * 1000 / 100;
  assert.ok(Math.abs(ext - expected) < 2, `ext=${ext} expected=${expected}`);
});

test('المدارات: جاذبية مركزية تحافظ على نصف القطر', () => {
  const w = new World({ gravity: 0, attractor: { x: 0, y: 0, mu: 2e7, soft: 100 } });
  const v = Math.sqrt(2e7 / 200);
  const sat = w.add(Body.circle(200, 0, 8, { vy: -v, damping: 0, angDamping: 0 }));
  for (let i = 0; i < 480; i++) {
    w.step(DT);
    const r = Math.hypot(sat.pos.x, sat.pos.y);
    assert.ok(r > 165 && r < 235, `r=${r}`);
  }
});

test('ضغط: 180 جسمًا لعشر ثوانٍ بلا NaN وبسرعات محدودة', () => {
  const rnd = mulberry32(42);
  const w = new World({ gravity: 1000 });
  w.add(Body.box(400, 620, 900, 40, { isStatic: true, isWall: true }));
  w.add(Body.box(-20, 300, 40, 700, { isStatic: true, isWall: true }));
  w.add(Body.box(820, 300, 40, 700, { isStatic: true, isWall: true }));
  for (let i = 0; i < 150; i++) w.add(Body.circle(60 + rnd() * 680, 40 + rnd() * 400, 8 + rnd() * 14, { vx: (rnd() - 0.5) * 600, vy: (rnd() - 0.5) * 600, restitution: 0.5 }));
  for (let i = 0; i < 30; i++) w.add(Body.box(60 + rnd() * 680, 40 + rnd() * 300, 20 + rnd() * 30, 20 + rnd() * 30, { angle: rnd() * 3, restitution: 0.2 }));
  run(w, 10);
  assert.ok(finite(w));
  assert.equal(w.bodies.length, 183);
  for (const b of w.bodies) if (!b.isStatic) assert.ok(Math.hypot(b.vel.x, b.vel.y) <= w.maxSpeed + 1);
});

test('التسلسل: حفظ واستعادة مشهد كامل بالمفاصل', () => {
  const w = new World({ gravity: 1000 });
  const a = w.add(Body.circle(100, 100, 15, {}));
  const b = w.add(Body.box(200, 100, 40, 40, {}));
  w.addJoint(new PinJoint(null, a, { x: 100, y: 0 }));
  w.addJoint(new DistanceJoint(a, b, a.pos, b.pos, { rest: 100 }));
  w.addJoint(new SpringJoint(null, b, { x: 200, y: 0 }, b.pos, { rest: 100, k: 80, c: 4 }));
  run(w, 1);
  const data = JSON.parse(JSON.stringify(w.toJSON()));
  const w2 = new World({ gravity: 1000 });
  w2.loadJSON(data);
  assert.equal(w2.bodies.length, 2);
  assert.equal(w2.joints.length, 3);
  run(w2, 1);
  assert.ok(finite(w2));
  assert.ok(Math.abs(w2.bodies[0].pos.x - w.bodies[0].pos.x) < 30);
});

test('الانفجار ونقطة الاستعلام', () => {
  const w = new World({ gravity: 0 });
  const near = w.add(Body.circle(50, 0, 10, { damping: 0 }));
  const far = w.add(Body.circle(500, 0, 10, { damping: 0 }));
  w.explode(0, 0, 200, 800);
  assert.ok(near.vel.x > 400, `near.vx=${near.vel.x}`);
  assert.equal(far.vel.x, 0);
  const top = w.add(Body.circle(50, 0, 12, {}));
  assert.equal(w.queryPoint({ x: 50, y: 0 }), top);
  assert.equal(w.queryPoint({ x: 900, y: 900 }), null);
});
