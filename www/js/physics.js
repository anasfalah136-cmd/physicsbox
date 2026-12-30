/* PhysicsBox — محرك فيزياء ثنائي الأبعاد: أجسام صلبة، تصادمات SAT، مفاصل، نوابض.
   بدون أي اعتماديات. يعمل في المتصفح و Node (للاختبارات). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PBPhysics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const cross = (a, b) => a.x * b.y - a.y * b.x;
  const crossSV = (s, v) => ({ x: -s * v.y, y: s * v.x });
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const len = (a) => Math.hypot(a.x, a.y);
  const clamp = (v, lo, hi) => v < lo ? lo : (v > hi ? hi : v);

  let NEXT_ID = 1;

  function polyProps(verts, density) {
    let area = 0, cx = 0, cy = 0, io = 0;
    for (let i = 0; i < verts.length; i++) {
      const p1 = verts[i], p2 = verts[(i + 1) % verts.length];
      const cr = cross(p1, p2);
      area += cr / 2;
      cx += (p1.x + p2.x) * cr / 6;
      cy += (p1.y + p2.y) * cr / 6;
      io += cr * (dot(p1, p1) + dot(p1, p2) + dot(p2, p2)) / 12;
    }
    cx /= area; cy /= area;
    const centered = verts.map(v => ({ x: v.x - cx, y: v.y - cy }));
    const ic = io - area * (cx * cx + cy * cy);
    return { verts: centered, area, mass: density * area, inertia: density * ic, centroid: { x: cx, y: cy } };
  }

  class Body {
    constructor(o) {
      this.id = NEXT_ID++;
      this.shape = o.shape;
      this.r = o.r || 0;
      this.pos = { x: o.x || 0, y: o.y || 0 };
      this.vel = { x: o.vx || 0, y: o.vy || 0 };
      this.angle = o.angle || 0;
      this.angVel = o.w || 0;
      this.force = { x: 0, y: 0 };
      this.torque = 0;
      this.restitution = o.restitution !== undefined ? o.restitution : 0.2;
      this.friction = o.friction !== undefined ? o.friction : 0.4;
      this.damping = o.damping !== undefined ? o.damping : 0.02;
      this.angDamping = o.angDamping !== undefined ? o.angDamping : 0.05;
      this.gravityScale = o.gravityScale !== undefined ? o.gravityScale : 1;
      this.color = o.color !== undefined ? o.color : 0;
      this.isStatic = !!o.isStatic;
      this.isWall = !!o.isWall;
      this.label = o.label || '';
      const density = o.density !== undefined ? o.density : 0.001;
      if (this.shape === 'circle') {
        this.verts = null;
        this.mass = this.isStatic ? 0 : density * Math.PI * this.r * this.r;
        this.inertia = this.isStatic ? 0 : this.mass * this.r * this.r / 2;
      } else {
        const p = polyProps(o.verts, density);
        this.verts = p.verts;
        this.mass = this.isStatic ? 0 : p.mass;
        this.inertia = this.isStatic ? 0 : p.inertia;
        this.localNorms = this.verts.map((v, i) => {
          const n = this.verts[(i + 1) % this.verts.length];
          const e = sub(n, v); const l = len(e) || 1;
          return { x: e.y / l, y: -e.x / l };
        });
      }
      this.invMass = this.isStatic ? 0 : 1 / this.mass;
      this.invI = this.isStatic ? 0 : 1 / this.inertia;
      this.wverts = []; this.wnorms = [];
      this.aabb = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      this.updateTransform();
    }
    static circle(x, y, r, o = {}) { return new Body(Object.assign({ shape: 'circle', x, y, r }, o)); }
    static box(x, y, w, h, o = {}) {
      const hw = w / 2, hh = h / 2;
      return new Body(Object.assign({ shape: 'poly', x, y, verts: [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }] }, o));
    }
    static polygon(x, y, verts, o = {}) { return new Body(Object.assign({ shape: 'poly', x, y, verts: verts.map(v => ({ x: v.x, y: v.y })) }, o)); }
    updateTransform() {
      const c = Math.cos(this.angle), s = Math.sin(this.angle), p = this.pos;
      if (this.shape === 'circle') {
        this.aabb.minX = p.x - this.r; this.aabb.maxX = p.x + this.r;
        this.aabb.minY = p.y - this.r; this.aabb.maxY = p.y + this.r;
      } else {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        this.wverts = this.verts.map(v => {
          const w = { x: p.x + c * v.x - s * v.y, y: p.y + s * v.x + c * v.y };
          if (w.x < minX) minX = w.x; if (w.x > maxX) maxX = w.x;
          if (w.y < minY) minY = w.y; if (w.y > maxY) maxY = w.y;
          return w;
        });
        this.wnorms = this.localNorms.map(n => ({ x: c * n.x - s * n.y, y: s * n.x + c * n.y }));
        this.aabb.minX = minX; this.aabb.maxX = maxX; this.aabb.minY = minY; this.aabb.maxY = maxY;
      }
    }
    applyImpulse(ix, iy, px, py) {
      if (this.isStatic) return;
      this.vel.x += ix * this.invMass; this.vel.y += iy * this.invMass;
      if (px !== undefined) {
        const r = { x: px - this.pos.x, y: py - this.pos.y };
        this.angVel += this.invI * (r.x * iy - r.y * ix);
      }
    }
    containsPoint(p) {
      if (this.shape === 'circle') return len(sub(p, this.pos)) <= this.r;
      for (let i = 0; i < this.wverts.length; i++) {
        if (dot(this.wnorms[i], sub(p, this.wverts[i])) > 0) return false;
      }
      return true;
    }
    anchorWorld(local) {
      const c = Math.cos(this.angle), s = Math.sin(this.angle);
      return { x: this.pos.x + c * local.x - s * local.y, y: this.pos.y + s * local.x + c * local.y };
    }
    anchorLocal(world) {
      const c = Math.cos(this.angle), s = Math.sin(this.angle);
      const d = sub(world, this.pos);
      return { x: c * d.x + s * d.y, y: -s * d.x + c * d.y };
    }
  }

  /* ---- كشف التصادم ---- */
  function circleCircle(a, b) {
    const d = sub(b.pos, a.pos); const dist = len(d);
    const rr = a.r + b.r;
    if (dist >= rr) return null;
    const n = dist > 1e-9 ? { x: d.x / dist, y: d.y / dist } : { x: 0, y: -1 };
    const pen = rr - dist;
    return { normal: n, points: [{ p: { x: a.pos.x + n.x * (a.r - pen / 2), y: a.pos.y + n.y * (a.r - pen / 2) }, pen }] };
  }

  // يعيد العمودي من المضلع نحو الدائرة
  function polyCircle(poly, circ) {
    const c = circ.pos, verts = poly.wverts, norms = poly.wnorms, n = verts.length;
    let sep = -Infinity, idx = 0;
    for (let i = 0; i < n; i++) {
      const s = dot(norms[i], sub(c, verts[i]));
      if (s > circ.r) return null;
      if (s > sep) { sep = s; idx = i; }
    }
    const v1 = verts[idx], v2 = verts[(idx + 1) % n];
    if (sep < 1e-9) {
      const nn = { x: -norms[idx].x, y: -norms[idx].y };
      return { normal: nn, points: [{ p: { x: c.x - nn.x * circ.r, y: c.y - nn.y * circ.r }, pen: circ.r - sep }] };
    }
    const e = sub(v2, v1);
    const t1 = dot(sub(c, v1), e), t2 = dot(sub(c, v2), { x: -e.x, y: -e.y });
    let closest;
    if (t1 <= 0) closest = v1;
    else if (t2 <= 0) closest = v2;
    else { const el = dot(e, e); const t = t1 / el; closest = { x: v1.x + e.x * t, y: v1.y + e.y * t }; }
    const d = sub(c, closest); const dist = len(d);
    if (dist > circ.r) return null;
    const nn = dist > 1e-9 ? { x: d.x / dist, y: d.y / dist } : { x: -norms[idx].x, y: -norms[idx].y };
    return { normal: nn, points: [{ p: { x: closest.x, y: closest.y }, pen: circ.r - dist }] };
  }

  function maxSeparation(a, b) {
    let best = -Infinity, idx = 0;
    for (let i = 0; i < a.wverts.length; i++) {
      const n = a.wnorms[i], v = a.wverts[i];
      let minS = Infinity;
      for (let j = 0; j < b.wverts.length; j++) {
        const s = dot(n, sub(b.wverts[j], v));
        if (s < minS) minS = s;
      }
      if (minS > best) { best = minS; idx = i; }
    }
    return { sep: best, idx };
  }

  function clipSegment(pts, n, offset) {
    const out = [];
    const d0 = dot(n, pts[0]) - offset, d1 = dot(n, pts[1]) - offset;
    if (d0 <= 0) out.push(pts[0]);
    if (d1 <= 0) out.push(pts[1]);
    if (d0 * d1 < 0) {
      const t = d0 / (d0 - d1);
      out.push({ x: pts[0].x + t * (pts[1].x - pts[0].x), y: pts[0].y + t * (pts[1].y - pts[0].y) });
    }
    return out;
  }

  function polyPoly(a, b) {
    const sa = maxSeparation(a, b);
    if (sa.sep > 0) return null;
    const sb = maxSeparation(b, a);
    if (sb.sep > 0) return null;
    let ref, inc, refIdx, flip;
    if (sb.sep > sa.sep + 0.001) { ref = b; inc = a; refIdx = sb.idx; flip = true; }
    else { ref = a; inc = b; refIdx = sa.idx; flip = false; }
    const n = ref.wnorms[refIdx];
    const rv1 = ref.wverts[refIdx], rv2 = ref.wverts[(refIdx + 1) % ref.wverts.length];
    let incIdx = 0, minDot = Infinity;
    for (let i = 0; i < inc.wnorms.length; i++) {
      const d = dot(n, inc.wnorms[i]);
      if (d < minDot) { minDot = d; incIdx = i; }
    }
    let pts = [inc.wverts[incIdx], inc.wverts[(incIdx + 1) % inc.wverts.length]];
    const tangent = { x: rv2.x - rv1.x, y: rv2.y - rv1.y };
    const tl = len(tangent) || 1;
    tangent.x /= tl; tangent.y /= tl;
    pts = clipSegment(pts, { x: -tangent.x, y: -tangent.y }, -dot(tangent, rv1));
    if (pts.length < 2) return null;
    pts = clipSegment(pts, tangent, dot(tangent, rv2));
    if (pts.length < 2) return null;
    const out = [];
    for (const p of pts) {
      const s = dot(n, sub(p, rv1));
      if (s <= 0) out.push({ p, pen: -s });
    }
    if (!out.length) return null;
    return { normal: flip ? { x: -n.x, y: -n.y } : { x: n.x, y: n.y }, points: out };
  }

  function collide(a, b) {
    if (a.shape === 'circle' && b.shape === 'circle') return circleCircle(a, b);
    if (a.shape === 'poly' && b.shape === 'poly') return polyPoly(a, b);
    if (a.shape === 'circle') {
      const m = polyCircle(b, a);
      if (m) { m.normal.x *= -1; m.normal.y *= -1; }
      return m;
    }
    return polyCircle(a, b);
  }

  /* ---- المفاصل ---- */
  class PinJoint {
    constructor(a, b, worldAnchor, o = {}) {
      this.type = 'pin';
      this.a = a; this.b = b;
      this.localA = a ? a.anchorLocal(worldAnchor) : { x: 0, y: 0 };
      this.worldA = a ? null : { x: worldAnchor.x, y: worldAnchor.y };
      this.localB = b ? b.anchorLocal(worldAnchor) : { x: 0, y: 0 };
      this.worldB = b ? null : { x: worldAnchor.x, y: worldAnchor.y };
      this.beta = o.beta !== undefined ? o.beta : 0.2;
    }
    anchors() {
      const pa = this.a ? this.a.anchorWorld(this.localA) : this.worldA;
      const pb = this.b ? this.b.anchorWorld(this.localB) : this.worldB;
      return [pa, pb];
    }
    solve(h) {
      const a = this.a, b = this.b;
      const [pa, pb] = this.anchors();
      const ra = a ? sub(pa, a.pos) : { x: 0, y: 0 };
      const rb = b ? sub(pb, b.pos) : { x: 0, y: 0 };
      const iMa = a ? a.invMass : 0, iIa = a ? a.invI : 0;
      const iMb = b ? b.invMass : 0, iIb = b ? b.invI : 0;
      const k11 = iMa + iMb + iIa * ra.y * ra.y + iIb * rb.y * rb.y;
      const k12 = -iIa * ra.x * ra.y - iIb * rb.x * rb.y;
      const k22 = iMa + iMb + iIa * ra.x * ra.x + iIb * rb.x * rb.x;
      const det = k11 * k22 - k12 * k12;
      if (Math.abs(det) < 1e-12) return;
      const va = a ? { x: a.vel.x - a.angVel * ra.y, y: a.vel.y + a.angVel * ra.x } : { x: 0, y: 0 };
      const vb = b ? { x: b.vel.x - b.angVel * rb.y, y: b.vel.y + b.angVel * rb.x } : { x: 0, y: 0 };
      const cdot = { x: vb.x - va.x, y: vb.y - va.y };
      const cx = clamp(pb.x - pa.x, -20, 20), cy = clamp(pb.y - pa.y, -20, 20);
      const bx = -(this.beta / h) * cx - cdot.x, by = -(this.beta / h) * cy - cdot.y;
      const px = (k22 * bx - k12 * by) / det, py = (k11 * by - k12 * bx) / det;
      if (a && !a.isStatic) {
        a.vel.x -= px * iMa; a.vel.y -= py * iMa;
        a.angVel -= iIa * (ra.x * py - ra.y * px);
      }
      if (b && !b.isStatic) {
        b.vel.x += px * iMb; b.vel.y += py * iMb;
        b.angVel += iIb * (rb.x * py - rb.y * px);
      }
    }
  }

  class DistanceJoint {
    constructor(a, b, anchorA, anchorB, o = {}) {
      this.type = 'distance';
      this.a = a; this.b = b;
      this.localA = a ? a.anchorLocal(anchorA) : { x: 0, y: 0 };
      this.worldA = a ? null : { x: anchorA.x, y: anchorA.y };
      this.localB = b ? b.anchorLocal(anchorB) : { x: 0, y: 0 };
      this.worldB = b ? null : { x: anchorB.x, y: anchorB.y };
      this.rest = o.rest !== undefined ? o.rest : len(sub(anchorB, anchorA));
      this.rope = !!o.rope;
      this.beta = o.beta !== undefined ? o.beta : 0.2;
      this.impulse = 0;
    }
    anchors() {
      const pa = this.a ? this.a.anchorWorld(this.localA) : this.worldA;
      const pb = this.b ? this.b.anchorWorld(this.localB) : this.worldB;
      return [pa, pb];
    }
    solve(h) {
      const a = this.a, b = this.b;
      const [pa, pb] = this.anchors();
      const d = sub(pb, pa); const l = len(d);
      if (l < 1e-9) return;
      const n = { x: d.x / l, y: d.y / l };
      const c = l - this.rest;
      if (this.rope && c < 0) { this.impulse = 0; return; }
      const ra = a ? sub(pa, a.pos) : { x: 0, y: 0 };
      const rb = b ? sub(pb, b.pos) : { x: 0, y: 0 };
      const iMa = a ? a.invMass : 0, iIa = a ? a.invI : 0;
      const iMb = b ? b.invMass : 0, iIb = b ? b.invI : 0;
      const cra = cross(ra, n), crb = cross(rb, n);
      const k = iMa + iMb + iIa * cra * cra + iIb * crb * crb;
      if (k < 1e-12) return;
      const va = a ? { x: a.vel.x - a.angVel * ra.y, y: a.vel.y + a.angVel * ra.x } : { x: 0, y: 0 };
      const vb = b ? { x: b.vel.x - b.angVel * rb.y, y: b.vel.y + b.angVel * rb.x } : { x: 0, y: 0 };
      const vn = dot(sub(vb, va), n);
      const bias = clamp((this.beta / h) * c, -400, 400);
      let lam = -(vn + bias) / k;
      if (this.rope) {
        const old = this.impulse;
        this.impulse = Math.min(0, old + lam);
        lam = this.impulse - old;
      }
      const px = lam * n.x, py = lam * n.y;
      if (a && !a.isStatic) {
        a.vel.x -= px * iMa; a.vel.y -= py * iMa;
        a.angVel -= iIa * (ra.x * py - ra.y * px);
      }
      if (b && !b.isStatic) {
        b.vel.x += px * iMb; b.vel.y += py * iMb;
        b.angVel += iIb * (rb.x * py - rb.y * px);
      }
    }
  }

  class SpringJoint {
    constructor(a, b, anchorA, anchorB, o = {}) {
      this.type = 'spring';
      this.a = a; this.b = b;
      this.localA = a ? a.anchorLocal(anchorA) : { x: 0, y: 0 };
      this.worldA = a ? null : { x: anchorA.x, y: anchorA.y };
      this.localB = b ? b.anchorLocal(anchorB) : { x: 0, y: 0 };
      this.worldB = b ? null : { x: anchorB.x, y: anchorB.y };
      this.rest = o.rest !== undefined ? o.rest : len(sub(anchorB, anchorA));
      this.k = o.k !== undefined ? o.k : 60;
      this.c = o.c !== undefined ? o.c : 3;
    }
    anchors() {
      const pa = this.a ? this.a.anchorWorld(this.localA) : this.worldA;
      const pb = this.b ? this.b.anchorWorld(this.localB) : this.worldB;
      return [pa, pb];
    }
    applyForces() {
      const a = this.a, b = this.b;
      const [pa, pb] = this.anchors();
      const d = sub(pb, pa); const l = len(d);
      if (l < 1e-9) return;
      const n = { x: d.x / l, y: d.y / l };
      const ra = a ? sub(pa, a.pos) : { x: 0, y: 0 };
      const rb = b ? sub(pb, b.pos) : { x: 0, y: 0 };
      const va = a ? { x: a.vel.x - a.angVel * ra.y, y: a.vel.y + a.angVel * ra.x } : { x: 0, y: 0 };
      const vb = b ? { x: b.vel.x - b.angVel * rb.y, y: b.vel.y + b.angVel * rb.x } : { x: 0, y: 0 };
      const vn = dot(sub(vb, va), n);
      const f = this.k * (l - this.rest) + this.c * vn;
      const fx = f * n.x, fy = f * n.y;
      if (a && !a.isStatic) {
        a.force.x += fx; a.force.y += fy;
        a.torque += ra.x * fy - ra.y * fx;
      }
      if (b && !b.isStatic) {
        b.force.x -= fx; b.force.y -= fy;
        b.torque -= rb.x * fy - rb.y * fx;
      }
    }
  }

  class MouseJoint {
    constructor(body, target, anchorWorldPoint, o = {}) {
      this.type = 'mouse';
      this.body = body;
      this.local = body.anchorLocal(anchorWorldPoint);
      this.target = { x: target.x, y: target.y };
      this.omega = o.omega !== undefined ? o.omega : 16;
      this.maxAccel = o.maxAccel !== undefined ? o.maxAccel : 30000;
    }
    applyForces() {
      const b = this.body;
      if (b.isStatic) return;
      const pa = b.anchorWorld(this.local);
      const r = sub(pa, b.pos);
      const v = { x: b.vel.x - b.angVel * r.y, y: b.vel.y + b.angVel * r.x };
      const w = this.omega;
      let ax = w * w * (this.target.x - pa.x) - 2 * w * v.x;
      let ay = w * w * (this.target.y - pa.y) - 2 * w * v.y;
      const al = Math.hypot(ax, ay);
      if (al > this.maxAccel) { ax *= this.maxAccel / al; ay *= this.maxAccel / al; }
      const fx = ax * b.mass, fy = ay * b.mass;
      b.force.x += fx; b.force.y += fy;
      b.torque += r.x * fy - r.y * fx;
    }
  }

  /* ---- العالم ---- */
  class World {
    constructor(o = {}) {
      this.gravity = { x: 0, y: o.gravity !== undefined ? o.gravity : 980 };
      this.attractor = o.attractor || null; // {x,y,mu,soft}
      this.bodies = []; this.joints = [];
      this.substeps = o.substeps || 3;
      this.iterations = o.iterations || 8;
      this.beta = 0.2; this.slop = 0.5;
      this.restThreshold = o.restThreshold !== undefined ? o.restThreshold : 60;
      this.maxSpeed = 6000; this.maxAng = 40;
      this.cullRadius = o.cullRadius || 0;
      this.onImpact = null;
      this.time = 0;
      this._contacts = [];
    }
    add(b) { this.bodies.push(b); return b; }
    remove(b) {
      const i = this.bodies.indexOf(b);
      if (i >= 0) this.bodies.splice(i, 1);
      this.joints = this.joints.filter(j => j.a !== b && j.b !== b && j.body !== b);
    }
    addJoint(j) { this.joints.push(j); return j; }
    removeJoint(j) { const i = this.joints.indexOf(j); if (i >= 0) this.joints.splice(i, 1); }
    queryPoint(p) {
      for (let i = this.bodies.length - 1; i >= 0; i--) {
        const b = this.bodies[i];
        if (!b.isWall && b.containsPoint(p)) return b;
      }
      return null;
    }
    explode(x, y, radius, power) {
      for (const b of this.bodies) {
        if (b.isStatic) continue;
        const d = { x: b.pos.x - x, y: b.pos.y - y };
        const dist = len(d);
        if (dist > radius) continue;
        const fall = 1 - dist / radius;
        const n = dist > 1e-6 ? { x: d.x / dist, y: d.y / dist } : { x: 0, y: -1 };
        const dv = power * fall;
        b.vel.x += n.x * dv; b.vel.y += n.y * dv;
        b.angVel += (b.id % 2 ? 1 : -1) * fall * 4;
      }
    }
    step(dt) {
      const h = dt / this.substeps;
      for (let s = 0; s < this.substeps; s++) this._substep(h);
      this.time += dt;
    }
    _substep(h) {
      const bodies = this.bodies;
      for (const j of this.joints) if (j.applyForces) j.applyForces(h);
      for (const b of bodies) {
        if (b.isStatic) continue;
        let gx = this.gravity.x * b.gravityScale, gy = this.gravity.y * b.gravityScale;
        if (this.attractor) {
          const dx = this.attractor.x - b.pos.x, dy = this.attractor.y - b.pos.y;
          const d2 = dx * dx + dy * dy + (this.attractor.soft || 400);
          const d = Math.sqrt(d2);
          const a = this.attractor.mu / d2 * b.gravityScale;
          gx += a * dx / d; gy += a * dy / d;
        }
        b.vel.x += (gx + b.force.x * b.invMass) * h;
        b.vel.y += (gy + b.force.y * b.invMass) * h;
        b.angVel += b.torque * b.invI * h;
        const dl = 1 / (1 + b.damping * h), da = 1 / (1 + b.angDamping * h);
        b.vel.x *= dl; b.vel.y *= dl; b.angVel *= da;
        b.force.x = 0; b.force.y = 0; b.torque = 0;
      }
      // التقاط الأزواج (مسح على المحور السيني)
      const sorted = bodies.slice().sort((p, q) => p.aabb.minX - q.aabb.minX);
      const contacts = [];
      for (let i = 0; i < sorted.length; i++) {
        const a = sorted[i];
        for (let j = i + 1; j < sorted.length; j++) {
          const b = sorted[j];
          if (b.aabb.minX > a.aabb.maxX) break;
          if (a.isStatic && b.isStatic) continue;
          if (a.aabb.minY > b.aabb.maxY || b.aabb.minY > a.aabb.maxY) continue;
          const m = collide(a, b);
          if (m) contacts.push({ a, b, normal: m.normal, points: m.points, mu: Math.sqrt(a.friction * b.friction) });
        }
      }
      // تحضير نقاط التماس
      for (const c of contacts) {
        const { a, b, normal: n } = c;
        const t = { x: -n.y, y: n.x };
        const rest = Math.max(a.restitution, b.restitution);
        for (const pt of c.points) {
          pt.ra = sub(pt.p, a.pos); pt.rb = sub(pt.p, b.pos);
          const cra = cross(pt.ra, n), crb = cross(pt.rb, n);
          const kn = a.invMass + b.invMass + a.invI * cra * cra + b.invI * crb * crb;
          pt.massN = kn > 1e-12 ? 1 / kn : 0;
          const cta = cross(pt.ra, t), ctb = cross(pt.rb, t);
          const kt = a.invMass + b.invMass + a.invI * cta * cta + b.invI * ctb * ctb;
          pt.massT = kt > 1e-12 ? 1 / kt : 0;
          const dv = {
            x: b.vel.x - b.angVel * pt.rb.y - a.vel.x + a.angVel * pt.ra.y,
            y: b.vel.y + b.angVel * pt.rb.x - a.vel.y - a.angVel * pt.ra.x
          };
          const vn = dot(dv, n);
          pt.vn0 = vn;
          const restTarget = vn < -this.restThreshold ? -rest * vn : 0;
          const bias = Math.min((this.beta / h) * Math.max(pt.pen - this.slop, 0), 300);
          pt.target = Math.max(bias, restTarget);
          pt.jn = 0; pt.jt = 0;
        }
      }
      const cjoints = this.joints.filter(j => j.solve);
      for (let it = 0; it < this.iterations; it++) {
        for (const j of cjoints) j.solve(h);
        for (const c of contacts) {
          const { a, b, normal: n } = c;
          const t = { x: -n.y, y: n.x };
          for (const pt of c.points) {
            let dv = {
              x: b.vel.x - b.angVel * pt.rb.y - a.vel.x + a.angVel * pt.ra.y,
              y: b.vel.y + b.angVel * pt.rb.x - a.vel.y - a.angVel * pt.ra.x
            };
            const vn = dot(dv, n);
            let lam = (pt.target - vn) * pt.massN;
            const oldN = pt.jn;
            pt.jn = Math.max(oldN + lam, 0);
            lam = pt.jn - oldN;
            let px = lam * n.x, py = lam * n.y;
            a.vel.x -= px * a.invMass; a.vel.y -= py * a.invMass;
            a.angVel -= a.invI * (pt.ra.x * py - pt.ra.y * px);
            b.vel.x += px * b.invMass; b.vel.y += py * b.invMass;
            b.angVel += b.invI * (pt.rb.x * py - pt.rb.y * px);
            dv = {
              x: b.vel.x - b.angVel * pt.rb.y - a.vel.x + a.angVel * pt.ra.y,
              y: b.vel.y + b.angVel * pt.rb.x - a.vel.y - a.angVel * pt.ra.x
            };
            const vt = dot(dv, t);
            let lamT = -vt * pt.massT;
            const maxF = c.mu * pt.jn;
            const oldT = pt.jt;
            pt.jt = clamp(oldT + lamT, -maxF, maxF);
            lamT = pt.jt - oldT;
            px = lamT * t.x; py = lamT * t.y;
            a.vel.x -= px * a.invMass; a.vel.y -= py * a.invMass;
            a.angVel -= a.invI * (pt.ra.x * py - pt.ra.y * px);
            b.vel.x += px * b.invMass; b.vel.y += py * b.invMass;
            b.angVel += b.invI * (pt.rb.x * py - pt.rb.y * px);
          }
        }
      }
      // دمج المواقع + الحماية
      const dead = [];
      for (const b of bodies) {
        if (b.isStatic) continue;
        const sp = len(b.vel);
        if (sp > this.maxSpeed) { b.vel.x *= this.maxSpeed / sp; b.vel.y *= this.maxSpeed / sp; }
        b.angVel = clamp(b.angVel, -this.maxAng, this.maxAng);
        b.pos.x += b.vel.x * h; b.pos.y += b.vel.y * h;
        b.angle += b.angVel * h;
        if (!isFinite(b.pos.x) || !isFinite(b.pos.y) || !isFinite(b.angle)) { dead.push(b); continue; }
        if (this.cullRadius && (Math.abs(b.pos.x) > this.cullRadius || Math.abs(b.pos.y) > this.cullRadius)) dead.push(b);
        b.updateTransform();
      }
      for (const b of dead) this.remove(b);
      if (this.onImpact) {
        for (const c of contacts) {
          let best = null;
          for (const pt of c.points) {
            if (pt.jn > 0 && pt.vn0 < -this.restThreshold * 1.5 && (!best || pt.jn > best.jn)) best = pt;
          }
          if (best) this.onImpact({ x: best.p.x, y: best.p.y, impulse: best.jn, speed: -best.vn0, a: c.a, b: c.b });
        }
      }
      this._contacts = contacts;
    }
    toJSON() {
      const dyn = this.bodies.filter(b => !b.isWall);
      const idx = new Map(dyn.map((b, i) => [b, i]));
      const bodies = dyn.map(b => ({
        shape: b.shape, r: b.r, verts: b.verts, x: b.pos.x, y: b.pos.y,
        vx: b.vel.x, vy: b.vel.y, angle: b.angle, w: b.angVel,
        restitution: b.restitution, friction: b.friction, damping: b.damping,
        angDamping: b.angDamping, gravityScale: b.gravityScale, color: b.color,
        isStatic: b.isStatic, label: b.label
      }));
      const joints = this.joints.filter(j => j.type !== 'mouse').map(j => {
        const base = { type: j.type };
        if (j.type === 'pin' || j.type === 'distance' || j.type === 'spring') {
          base.a = j.a ? idx.get(j.a) : null;
          base.b = j.b ? idx.get(j.b) : null;
          base.localA = j.localA; base.localB = j.localB;
          base.worldA = j.worldA; base.worldB = j.worldB;
          if (j.type !== 'pin') { base.rest = j.rest; base.rope = !!j.rope; }
          if (j.type === 'spring') { base.k = j.k; base.c = j.c; }
        }
        return base;
      }).filter(j => (j.a !== null && j.a !== undefined || j.worldA) && (j.b !== null && j.b !== undefined || j.worldB));
      return { bodies, joints };
    }
    loadJSON(data, keep = {}) {
      this.bodies = this.bodies.filter(b => b.isWall);
      this.joints = [];
      const made = (data.bodies || []).map(d => this.add(new Body(d)));
      for (const jd of data.joints || []) {
        const a = jd.a !== null && jd.a !== undefined ? made[jd.a] : null;
        const b = jd.b !== null && jd.b !== undefined ? made[jd.b] : null;
        if (!a && !b) continue;
        if (jd.type === 'pin') {
          const anchor = a ? a.anchorWorld(jd.localA) : jd.worldA;
          this.addJoint(new PinJoint(a, b, anchor));
        } else if (jd.type === 'distance') {
          const pa = a ? a.anchorWorld(jd.localA) : jd.worldA;
          const pb = b ? b.anchorWorld(jd.localB) : jd.worldB;
          this.addJoint(new DistanceJoint(a, b, pa, pb, { rest: jd.rest, rope: jd.rope }));
        } else if (jd.type === 'spring') {
          const pa = a ? a.anchorWorld(jd.localA) : jd.worldA;
          const pb = b ? b.anchorWorld(jd.localB) : jd.worldB;
          this.addJoint(new SpringJoint(a, b, pa, pb, { rest: jd.rest, k: jd.k, c: jd.c }));
        }
      }
      return made;
    }
  }

  return { Body, World, PinJoint, DistanceJoint, SpringJoint, MouseJoint, collide, version: '1.0.0' };
});
