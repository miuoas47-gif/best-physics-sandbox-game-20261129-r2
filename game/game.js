/* Momentum Yard — a physics sandbox.
   Hand-rolled 2D rigid-body engine: circles + boxes, SAT collisions,
   sequential impulses with friction and restitution, sleeping bodies,
   drag-and-fling with a mouse spring, explosions, materials and scenes.
   No libraries, no network. Deterministic when driven by ?steps= with a fixed seed. */
"use strict";

const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
const params = new URLSearchParams(location.search);

// ---------- deterministic RNG ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(parseInt(params.get("seed") || "20261129", 10));
function rand(a, b) { return a + rng() * (b - a); }
function pick(arr) { return arr[Math.floor(rng() * arr.length)]; }

// ---------- world ----------
const WORLD = { w: 1280, h: 800, floorY: 740 };
let gravity = 980;            // px/s^2 at 1.00x
let gravityScale = 1;
let timeScale = 1;
let bounceScale = 1;
let paused = false;
let slowmoTimer = 0;

let bodies = [];
let particles = [];
let statics = [];
let nextId = 1;
let impacts = 0;
let chaos = 0;
let score = 0;
let bestStack = 0;
let goalDone = false;
let frameCount = 0;
let fps = 60;
let lastT = 0;
let undoStack = [];
let currentScene = "tower";
let tool = "grab";
let material = "wood";
let dragBody = null;
let dragSpring = null;
let mouse = { x: 0, y: 0, down: false, px: 0, py: 0, vx: 0, vy: 0 };
let hoverBody = null;

const MATERIALS = {
  wood:      { density: 1.0, rest: 0.22, fric: 0.55, color: "#d99a4e", edge: "#8a5a1d", label: "Wood" },
  steel:     { density: 3.2, rest: 0.08, fric: 0.38, color: "#9fb4c8", edge: "#4d6478", label: "Steel" },
  rubber:    { density: 0.9, rest: 0.88, fric: 0.95, color: "#e05252", edge: "#7d1f1f", label: "Rubber" },
  ice:       { density: 0.9, rest: 0.30, fric: 0.03, color: "#aee7f5", edge: "#4d93ad", label: "Ice" },
  explosive: { density: 1.1, rest: 0.15, fric: 0.50, color: "#ff5a3c", edge: "#7d1503", label: "Barrel" },
};
const TOOLS = [
  { id: "grab",   icon: "✋", name: "Grab" },
  { id: "ball",   icon: "⚽", name: "Ball" },
  { id: "box",    icon: "⬛", name: "Box" },
  { id: "plank",  icon: "▬",  name: "Plank" },
  { id: "domino", icon: "▮",  name: "Domino" },
  { id: "barrel", icon: "💣", name: "Barrel" },
  { id: "eraser", icon: "🧽", name: "Eraser" },
  { id: "pin",    icon: "📌", name: "Pin" },
  { id: "fan",    icon: "🌀", name: "Fan" },
  { id: "blast",  icon: "💥", name: "Blast" },
];
const SCENES = [
  { id: "tower",    name: "Tower Stack",    desc: "A tall wooden tower — knock it down", goal: { kind: "topple", n: 12, label: "Topple 12 tower blocks" } },
  { id: "domino",   name: "Domino Run",     desc: "34 dominoes, one push, pure joy", goal: { kind: "topple", n: 20, label: "Topple 20 dominoes" } },
  { id: "bridge",   name: "Bridge Break",   desc: "A plank bridge under heavy balls", goal: { kind: "topple", n: 6, label: "Drop 6 bridge planks" } },
  { id: "pyramid",  name: "Pyramid",        desc: "Stacked crates, built to tumble", goal: { kind: "topple", n: 10, label: "Topple 10 crates" } },
  { id: "pendulum", name: "Pendulum Swing", desc: "Wrecking balls on chains", goal: { kind: "topple", n: 6, label: "Knock 6 blocks off the stack" } },
  { id: "catapult", name: "Catapult",       desc: "Drop the weight, launch the ball", goal: { kind: "score", n: 800, label: "Score 800 smashing the target" } },
  { id: "chaos",    name: "Chaos Rain",     desc: "Forty bodies fall from the sky", goal: { kind: "score", n: 1500, label: "Score 1500 in the chaos" } },
];

// ---------- audio (synthesised, no assets) ----------
let audioCtx = null;
let soundOn = true;
function thump(strength) {
  if (!soundOn || !audioCtx) return;
  const s = Math.min(1, strength);
  if (s < 0.04) return;
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(150 + 60 * (1 - s), t);
  osc.frequency.exponentialRampToValueAtTime(48, t + 0.12);
  gain.gain.setValueAtTime(0.22 * s, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t); osc.stop(t + 0.18);
}
function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* no audio */ }
  }
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
}

// ---------- body factory ----------
function makeBody(shape, x, y, opts) {
  opts = opts || {};
  const mat = MATERIALS[opts.material || material] || MATERIALS.wood;
  const b = {
    id: nextId++, shape,
    x, y, vx: opts.vx || 0, vy: opts.vy || 0,
    angle: opts.angle || 0, angVel: opts.angVel || 0,
    w: opts.w || 0, h: opts.h || 0, r: opts.r || 0,
    material: opts.material || material,
    rest: mat.rest, fric: mat.fric,
    color: mat.color, edge: mat.edge,
    static: !!opts.static, pinned: !!opts.pinned,
    fan: !!opts.fan, windDir: opts.windDir || 1,
    sleep: 0, sleepTimer: 0, trail: [],
    bornAt: frameCount, sx: x, sy: y, spawnAngle: opts.angle || 0,
  };
  if (shape === "circle") {
    b.r = opts.r || 22;
    b.mass = mat.density * Math.PI * b.r * b.r / 1000;
    b.inertia = 0.5 * b.mass * b.r * b.r;
  } else {
    b.w = opts.w || 56; b.h = opts.h || 56;
    b.mass = mat.density * b.w * b.h / 1000;
    b.inertia = b.mass * (b.w * b.w + b.h * b.h) / 12;
  }
  if (b.static || b.pinned) { b.mass = 0; }
  b.invMass = b.mass > 0 ? 1 / b.mass : 0;
  b.invInertia = b.inertia > 0 && b.mass > 0 ? 1 / b.inertia : 0;
  return b;
}
function addBody(b, recordUndo) {
  bodies.push(b);
  if (recordUndo !== false) undoStack.push({ kind: "add", id: b.id });
  return b;
}
function removeBody(b) {
  const i = bodies.indexOf(b);
  if (i >= 0) bodies.splice(i, 1);
  if (dragBody === b) { dragBody = null; dragSpring = null; }
}
function wake(b) { b.sleep = 0; b.sleepTimer = 0; }

// ---------- static world ----------
function buildStatics() {
  statics = [];
  const floor = makeBody("box", WORLD.w / 2, WORLD.floorY + 30, { w: WORLD.w + 80, h: 60, static: true, material: "wood" });
  floor.color = "#2c3a52"; floor.edge = "#16202f";
  statics.push(floor);
  const left = makeBody("box", -20, WORLD.h / 2, { w: 40, h: WORLD.h * 2, static: true, material: "wood" });
  const right = makeBody("box", WORLD.w + 20, WORLD.h / 2, { w: 40, h: WORLD.h * 2, static: true, material: "wood" });
  left.color = right.color = "#2c3a52"; left.edge = right.edge = "#16202f";
  statics.push(left, right);
  // Two floating platforms for stacking play.
  const p1 = makeBody("box", WORLD.w * 0.16, WORLD.floorY - 220, { w: 220, h: 18, static: true, material: "wood" });
  const p2 = makeBody("box", WORLD.w * 0.84, WORLD.floorY - 270, { w: 220, h: 18, static: true, material: "wood" });
  p1.color = p2.color = "#3b5a78"; p1.edge = p2.edge = "#1d3049";
  statics.push(p1, p2);
}
function allBodies() { return statics.concat(bodies); }

// ---------- collision helpers ----------
function boxVerts(b) {
  const c = Math.cos(b.angle), s = Math.sin(b.angle);
  const hw = b.w / 2, hh = b.h / 2;
  const pts = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  return pts.map(([px, py]) => ({ x: b.x + px * c - py * s, y: b.y + px * s + py * c }));
}
function boxAxes(b) {
  const c = Math.cos(b.angle), s = Math.sin(b.angle);
  return [{ x: c, y: s }, { x: -s, y: c }];
}
function project(verts, ax) {
  let mn = Infinity, mx = -Infinity;
  for (const v of verts) {
    const d = v.x * ax.x + v.y * ax.y;
    if (d < mn) mn = d; if (d > mx) mx = d;
  }
  return [mn, mx];
}
function closestPointOnBox(c, b) {
  const dx = c.x - b.x, dy = c.y - b.y;
  const cos = Math.cos(-b.angle), sin = Math.sin(-b.angle);
  const lx = dx * cos - dy * sin, ly = dx * sin + dy * cos;
  const cx = Math.max(-b.w / 2, Math.min(b.w / 2, lx));
  const cy = Math.max(-b.h / 2, Math.min(b.h / 2, ly));
  const cos2 = Math.cos(b.angle), sin2 = Math.sin(b.angle);
  return { x: b.x + cx * cos2 - cy * sin2, y: b.y + cx * sin2 + cy * cos2, inside: lx === cx && ly === cy };
}

// Returns an array of contacts {nx, ny, depth, px, py} (normal points from a
// to b) or null. Box-box uses a clipped two-point manifold: the incident
// face is clipped against the reference face, so a flat stack gets two
// contacts and cannot rock on a single corner.
function collide(a, b) {
  if (a.shape === "circle" && b.shape === "circle") {
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy), r = a.r + b.r;
    if (d >= r) return d === 0 ? [{ nx: 1, ny: 0, depth: r, px: a.x, py: a.y }] : null;
    return [{ nx: dx / d, ny: dy / d, depth: r - d, px: a.x + dx * 0.5, py: a.y + dy * 0.5 }];
  }
  if (a.shape === "circle" && b.shape === "box") {
    const c = collideCircleBox(a, b, false);
    return c ? [c] : null;
  }
  if (a.shape === "box" && b.shape === "circle") {
    const c = collideCircleBox(b, a, true);
    return c ? [c] : null;
  }
  // box-box SAT
  const va = boxVerts(a), vb = boxVerts(b);
  const axes = boxAxes(a).map((ax) => ({ ax, owner: a })).concat(boxAxes(b).map((ax) => ({ ax, owner: b })));
  let minOverlap = Infinity, bestAxis = null, bestOwner = null;
  for (const { ax, owner } of axes) {
    const [mnA, mxA] = project(va, ax);
    const [mnB, mxB] = project(vb, ax);
    const overlap = Math.min(mxA, mxB) - Math.max(mnA, mnB);
    if (overlap <= 0) return null;
    if (overlap < minOverlap) { minOverlap = overlap; bestAxis = ax; bestOwner = owner; }
  }
  let nx = bestAxis.x, ny = bestAxis.y;
  if ((b.x - a.x) * nx + (b.y - a.y) * ny < 0) { nx = -nx; ny = -ny; }
  return boxBoxContacts(a, b, nx, ny, minOverlap, bestOwner);
}
function faceOf(b, dir) {
  const verts = boxVerts(b);
  let best = null, bestDot = -Infinity;
  for (let i = 0; i < 4; i++) {
    const p1 = verts[i], p2 = verts[(i + 1) % 4];
    let ex = p2.x - p1.x, ey = p2.y - p1.y;
    let fnx = -ey, fny = ex;
    const len = Math.hypot(fnx, fny) || 1; fnx /= len; fny /= len;
    const midX = (p1.x + p2.x) / 2, midY = (p1.y + p2.y) / 2;
    if ((midX - b.x) * fnx + (midY - b.y) * fny < 0) { fnx = -fnx; fny = -fny; }
    const d = fnx * dir.x + fny * dir.y;
    if (d > bestDot) { bestDot = d; best = [p1, p2]; }
  }
  return best;
}
function clipSegment(p1, p2, planePoint, planeNormal, keepPositive) {
  const d1 = (p1.x - planePoint.x) * planeNormal.x + (p1.y - planePoint.y) * planeNormal.y;
  const d2 = (p2.x - planePoint.x) * planeNormal.x + (p2.y - planePoint.y) * planeNormal.y;
  const in1 = keepPositive ? d1 >= 0 : d1 <= 0;
  const in2 = keepPositive ? d2 >= 0 : d2 <= 0;
  if (in1 && in2) return [p1, p2];
  if (!in1 && !in2) return [];
  const t = d1 / (d1 - d2);
  const cross = { x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t };
  return in1 ? [p1, cross] : [cross, p2];
}
function boxBoxContacts(a, b, nx, ny, depth, owner) {
  const ref = owner === a ? a : b;
  const inc = owner === a ? b : a;
  const refN = owner === a ? { x: nx, y: ny } : { x: -nx, y: -ny }; // ref -> inc
  const refFace = faceOf(ref, refN);
  const incFace = faceOf(inc, { x: -refN.x, y: -refN.y });
  if (!refFace || !incFace) return [{ nx, ny, depth, px: (a.x + b.x) / 2, py: (a.y + b.y) / 2 }];
  const tx = refFace[1].x - refFace[0].x, ty = refFace[1].y - refFace[0].y;
  const tlen = Math.hypot(tx, ty) || 1;
  const t = { x: tx / tlen, y: ty / tlen };
  let pts = incFace.slice();
  if (pts.length === 2) {
    pts = clipSegment(pts[0], pts[1], refFace[0], t, true);
    if (pts.length === 2) pts = clipSegment(pts[0], pts[1], refFace[1], t, false);
  }
  const contacts = [];
  for (const p of pts) {
    const sep = (p.x - refFace[0].x) * refN.x + (p.y - refFace[0].y) * refN.y;
    if (sep <= 1) contacts.push({ nx, ny, depth: Math.max(0, -sep), px: p.x, py: p.y });
  }
  if (contacts.length === 0) {
    return [{ nx, ny, depth, px: (a.x + b.x) / 2, py: (a.y + b.y) / 2 }];
  }
  return contacts;
}
function collideCircleBox(c, b, flipped) {
  // Normal is returned pointing from the circle toward the box (a -> b),
  // matching circle-circle and box-box. The resolver moves a by -n, so the
  // circle is pushed out of the box, and the normal impulse opposes approach.
  const cp = closestPointOnBox(c, b);
  const dx = cp.x - c.x, dy = cp.y - c.y;
  const d = Math.hypot(dx, dy);
  if (!cp.inside && d >= c.r) return null;
  let nx, ny, depth;
  if (!cp.inside) {
    if (d === 0) { nx = 0; ny = 1; depth = c.r; }
    else { nx = dx / d; ny = dy / d; depth = c.r - d; }
  } else {
    // Centre inside the box: exit through the nearest face. n points into
    // the box (opposite that face's outward normal); depth is the distance
    // to rest the circle's centre one radius outside that face.
    const local = { x: (c.x - b.x) * Math.cos(-b.angle) - (c.y - b.y) * Math.sin(-b.angle),
                    y: (c.x - b.x) * Math.sin(-b.angle) + (c.y - b.y) * Math.cos(-b.angle) };
    const dl = local.x + b.w / 2, dr = b.w / 2 - local.x;
    const dt = local.y + b.h / 2, db = b.h / 2 - local.y;
    const m = Math.min(dl, dr, dt, db);
    const cos = Math.cos(b.angle), sin = Math.sin(b.angle);
    if (m === dl) { nx = cos; ny = sin; }
    else if (m === dr) { nx = -cos; ny = -sin; }
    else if (m === dt) { nx = -sin; ny = cos; }
    else { nx = sin; ny = -cos; }
    depth = m + c.r;
  }
  const res = { nx, ny, depth, px: cp.x, py: cp.y };
  if (flipped) { res.nx = -nx; res.ny = -ny; }
  return res;
}

function resolveCollision(a, b, col, share) {
  share = share === undefined ? 1 : share;
  const { nx, ny, depth, px, py } = col;
  const invSum = a.invMass + b.invMass;
  if (invSum === 0) return;
  // Positional correction (gentler, with slop, so stacks do not jitter apart).
  // Shared between the manifold's contact points.
  const corr = Math.max(depth - 1, 0) * 0.5 * share / invSum;
  a.x -= nx * corr * a.invMass; a.y -= ny * corr * a.invMass;
  b.x += nx * corr * b.invMass; b.y += ny * corr * b.invMass;
  // Relative velocity at contact.
  const rax = px - a.x, ray = py - a.y;
  const rbx = px - b.x, rby = py - b.y;
  const vaX = a.vx - a.angVel * ray, vaY = a.vy + a.angVel * rax;
  const vbX = b.vx - b.angVel * rby, vbY = b.vy + b.angVel * rbx;
  const rvx = vbX - vaX, rvy = vbY - vaY;
  const vn = rvx * nx + rvy * ny;
  const impact = -vn;
  // A sleeping body must wake when a moving body touches it: otherwise the
  // mover sinks into it unopposed and the eventual wake ejects both.
  if (vn < -5 && (a.sleep || b.sleep)) { wake(a); wake(b); }
  if (vn < 0) {
    // Restitution only for real impacts: below the threshold a resting
    // contact gets rest = 0, or gravity's per-step approach velocity would
    // bounce the stack apart ("restitution jitter").
    const rest = impact < 60 ? 0 : Math.min(a.rest, b.rest) * bounceScale;
    const rnA = rax * ny - ray * nx, rnB = rbx * ny - rby * nx;
    const kn = invSum + a.invInertia * rnA * rnA + b.invInertia * rnB * rnB;
    let j = -(vn * (1 + rest)) / kn;
    const jx = j * nx, jy = j * ny;
    a.vx -= jx * a.invMass; a.vy -= jy * a.invMass;
    a.angVel -= a.invInertia * (rax * jy - ray * jx);
    b.vx += jx * b.invMass; b.vy += jy * b.invMass;
    b.angVel += b.invInertia * (rbx * jy - rby * jx);
    // Friction.
    const tx = -ny, ty = nx;
    const vt = rvx * tx + rvy * ty;
    const rtA = rax * ty - ray * tx, rtB = rbx * ty - rby * tx;
    const kt = invSum + a.invInertia * rtA * rtA + b.invInertia * rtB * rtB;
    const mu = Math.sqrt(a.fric * b.fric);
    let jt = -vt / kt;
    jt = Math.max(-j * mu, Math.min(j * mu, jt));
    a.vx -= jt * tx * a.invMass; a.vy -= jt * ty * a.invMass;
    a.angVel -= a.invInertia * (rax * jt * ty - ray * jt * tx);
    b.vx += jt * tx * b.invMass; b.vy += jt * ty * b.invMass;
    b.angVel += b.invInertia * (rbx * jt * ty - rby * jt * tx);
    if (impact > 30) {
      if (impact > 100) { wake(a); wake(b); }
      if (!a.static && !b.static) {
        impacts++;
        const energy = impact * impact * 0.004;
        chaos += energy;
        score += Math.round(energy);
        spawnImpactParticles(px, py, Math.min(10, 2 + impact / 60), nx, ny);
        thump(impact / 500);
        if (impact > 420 && document.getElementById("opt-slowmo").checked) slowmoTimer = 0.25;
        if (impact > 260) maybeExplode(a, impact, px, py) || maybeExplode(b, impact, px, py);
      }
    }
  }
}

// ---------- physics step ----------
function step(dt) {
  const g = gravity * gravityScale;
  // Cap speed: a body faster than ~1400 px/s moves more than a wall's
  // thickness per substep and can tunnel out of the world.
  const escaped = [];
  for (const b of bodies) {
    if (b.pinned || b.sleep) continue;
    b.vy += g * dt;
    // Air drag, very light; extra angular damping for slow bodies so
    // resting stacks settle instead of rocking. Near-rest bodies get
    // stronger damping on all velocities so a stack's residual jitter
    // dies out instead of feeding back through the contacts.
    b.vx *= (1 - 0.02 * dt); b.vy *= (1 - 0.005 * dt);
    b.angVel *= (1 - 0.05 * dt);
    const spd = Math.hypot(b.vx, b.vy);
    if (spd < 60) b.angVel *= 0.94;
    if (spd < 20 && Math.abs(b.angVel) < 0.6) {
      b.vx *= 0.92; b.vy *= 0.92; b.angVel *= 0.85;
    }
    b.x += b.vx * dt; b.y += b.vy * dt;
    b.angle += b.angVel * dt;
    const spdNow = Math.hypot(b.vx, b.vy);
    if (spdNow > 1400) { b.vx *= 1400 / spdNow; b.vy *= 1400 / spdNow; }
    if (b.y > WORLD.h + 300 || b.x < -600 || b.x > WORLD.w + 600 || b.y < -3000) escaped.push(b);
    // Sleeping.
    const sp = Math.hypot(b.vx, b.vy);
    if (sp < 9 && Math.abs(b.angVel) < 0.15 && b.y > 100) {
      b.sleepTimer++;
      if (b.sleepTimer > 50) b.sleep = 1;
    } else b.sleepTimer = 0;
    // Trail.
    if (document.getElementById("opt-trails").checked && sp > 220) {
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 14) b.trail.shift();
    } else if (b.trail.length) b.trail.shift();
  }
  for (const b of escaped) removeBody(b);
  // Mouse spring.
  if (dragBody && dragSpring) {
    const b = dragBody;
    wake(b);
    const dx = dragSpring.x - b.x, dy = dragSpring.y - b.y;
    const k = 0.09;
    b.vx += dx * k * 60 * dt * 8;
    b.vy += dy * k * 60 * dt * 8;
    b.vx *= 0.86; b.vy *= 0.86;
    b.angVel *= 0.9;
  }
  // Fans: a pinned fan body blows every loose body in the lane ahead of
  // it. The push is a steady acceleration, so light planks surf the wind
  // while steel balls barely notice — placement and aim matter.
  for (const f of bodies) {
    if (!f.fan) continue;
    const d = f.windDir || 1;
    const reach = 380, halfH = 100;
    for (const b of bodies) {
      if (b === f || b.pinned || b.static || b.sleep) continue;
      const along = (b.x - f.x) * d;
      if (along < 0 || along > reach) continue;
      if (Math.abs(b.y - f.y) > halfH) continue;
      const falloff = 1 - along / reach;
      wake(b);
      b.vx += d * 780 * falloff * dt;
      b.vy -= 70 * falloff * dt;
    }
    if (rng() < 0.35) {
      particles.push({
        x: f.x + d * rand(30, 200), y: f.y + rand(-70, 70),
        vx: d * rand(240, 420), vy: rand(-20, 20),
        life: rand(0.3, 0.5), maxLife: 0.5,
        size: rand(2, 4), color: "#5fd3ff",
      });
    }
  }
  // Collisions: twenty-five passes — sequential impulses need many rounds
  // to propagate a tall stack's weight from the top to the floor in one step.
  const all = allBodies();
  for (let pass = 0; pass < 25; pass++) {
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i], c = all[j];
        if (a.static && c.static) continue;
        if (a.sleep && c.sleep) continue;
        // Broad phase: bounding circles.
        const rr = (a.shape === "circle" ? a.r : Math.hypot(a.w, a.h) / 2) +
                   (c.shape === "circle" ? c.r : Math.hypot(c.w, c.h) / 2);
        if (Math.abs(a.x - c.x) > rr || Math.abs(a.y - c.y) > rr) continue;
        const col = collide(a, c);
        if (col) for (const contact of col) resolveCollision(a, c, contact, 1 / col.length);
      }
    }
  }
  // Particles.
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 500 * dt; p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  // Stack height: highest dynamic body resting above the floor.
  let top = WORLD.floorY;
  for (const b of bodies) if (!b.pinned) top = Math.min(top, b.y - (b.shape === "circle" ? b.r : b.h / 2));
  const height = Math.max(0, Math.round((WORLD.floorY - top) / 52));
  if (height > bestStack) bestStack = height;
}
function stepFixed() {
  const dt = 1 / 120;
  stepWithPendulum(dt); stepWithPendulum(dt);
}

// ---------- particles & explosions ----------
function spawnImpactParticles(x, y, n, nx, ny) {
  for (let i = 0; i < n; i++) {
    particles.push({
      x, y,
      vx: nx * rand(20, 160) + rand(-120, 120),
      vy: ny * rand(20, 160) + rand(-160, 40),
      life: rand(0.25, 0.6), maxLife: 0.6,
      size: rand(2, 5), color: pick(["#ffd166", "#ffffff", "#9fb0c8"]),
    });
  }
  if (particles.length > 400) particles.splice(0, particles.length - 400);
}
function explode(x, y, power) {
  power = power || 1;
  for (let i = 0; i < 26; i++) {
    const a = rand(0, Math.PI * 2), sp = rand(80, 520) * power;
    particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120,
      life: rand(0.4, 0.9), maxLife: 0.9,
      size: rand(3, 7), color: pick(["#ff6b35", "#ffd166", "#ff3d00", "#ffffff"]),
    });
  }
  for (const b of bodies) {
    if (b.pinned || b.static) continue;
    const dx = b.x - x, dy = b.y - y;
    const d = Math.hypot(dx, dy) || 1;
    if (d < 340 * power) {
      const f = (1 - d / (340 * power)) * 900 * power;
      wake(b);
      b.vx += (dx / d) * f; b.vy += (dy / d) * f - 120;
      b.angVel += rand(-6, 6);
    }
  }
  chaos += 120 * power;
  score += Math.round(60 * power);
  thump(1);
  toast(power > 1 ? "💥 MEGA BLAST!" : "💥 Boom!");
}
function maybeExplode(b, impact, x, y) {
  if (b.material !== "explosive" || b.static) return false;
  if (impact < 260) return false;
  removeBody(b);
  explode(x, y, 1);
  return true;
}

// ---------- scenes ----------
function clearWorld(recordUndo) {
  if (recordUndo !== false) undoStack.push({ kind: "clear", snapshot: bodies.slice() });
  bodies = [];
  particles = [];
  dragBody = null; dragSpring = null;
  impacts = 0; chaos = 0; score = 0; bestStack = 0;
}
function buildScene(id) {
  currentScene = id;
  clearWorld();
  buildStatics(); // reset statics so scene-specific supports never leak between scenes
  buildSceneStatics(id);
  goalDone = false;
  const W = WORLD.w, F = WORLD.floorY;
  if (id === "tower") {
    // A straight 3-wide column, boxes touching exactly (no spawn gaps):
    // any gap becomes a drop that seeds rocking, so the tower starts flush.
    const cx = W / 2;
    for (let row = 0; row < 5; row++) {
      const y = F - 28 - row * 56;
      for (let i = 0; i < 3; i++) {
        const x = cx + (i - 1) * 56;
        addBody(makeBody("box", x, y, { w: 56, h: 56, material: row % 3 === 0 ? "steel" : "wood" }), false);
      }
    }
    // A wrecker ball parked beside the tower — grab it and fling it in.
    addBody(makeBody("circle", cx + 260, F - 26, { r: 26, material: "rubber" }), false);
    addBody(makeBody("circle", cx - 190, F - 24, { r: 24, material: "steel" }), false);
    addBody(makeBody("circle", cx + 190, F - 24, { r: 24, material: "steel" }), false);
  } else if (id === "domino") {
    const y = F - 40;
    const startX = W * 0.09, step = Math.min(38, W * 0.028);
    for (let i = 0; i < 26; i++) {
      const x = startX + i * step;
      addBody(makeBody("box", x, y, { w: 14, h: 80, material: i % 5 === 0 ? "rubber" : "wood" }), false);
    }
    // A staircase of ice dominoes climbing back, then a plank to roll off.
    const topX = startX + 26 * step;
    for (let i = 0; i < 6; i++) {
      addBody(makeBody("box", topX + 30 - i * 40, F - 40 - i * 26, { w: 14, h: 80, angle: 0.12, material: "ice" }), false);
    }
    addBody(makeBody("circle", W * 0.045, F - 26, { r: 26, material: "steel", vx: 260 }), false);
    addBody(makeBody("box", W * 0.5, 300, { w: 90, h: 22, angle: 0.35, material: "wood" }), false);
  } else if (id === "bridge") {
    // Two static towers hold the bridge deck up; the middle sags under load.
    // (The towers themselves are built by buildSceneStatics.)
    const tx1 = W * 0.24, tx2 = W * 0.72;
    const deckY = F - 182;
    const span = tx2 - tx1, n = 11;
    for (let i = 0; i < n; i++) {
      const x = tx1 + (i / (n - 1)) * span;
      addBody(makeBody("box", x, deckY, { w: span / (n - 1) + 2, h: 16, material: "wood" }), false);
    }
    addBody(makeBody("circle", W * 0.32, deckY - 170, { r: 30, material: "steel" }), false);
    addBody(makeBody("circle", W * 0.48, deckY - 250, { r: 36, material: "rubber" }), false);
    addBody(makeBody("circle", W * 0.64, deckY - 170, { r: 30, material: "steel" }), false);
    addBody(makeBody("box", W * 0.48, deckY - 340, { w: 70, h: 70, material: "explosive" }), false);
  } else if (id === "pyramid") {
    const cx = W / 2;
    for (let row = 0; row < 6; row++) {
      const n = 6 - row;
      for (let i = 0; i < n; i++) {
        const x = cx + (i - (n - 1) / 2) * 58;
        const y = F - 29 - row * 58;
        addBody(makeBody("box", x, y, { w: 56, h: 56, material: (row + i) % 4 === 0 ? "steel" : "wood" }), false);
      }
    }
    addBody(makeBody("circle", cx - 260, F - 30, { r: 30, material: "rubber" }), false);
    addBody(makeBody("circle", cx + 260, F - 30, { r: 30, material: "rubber" }), false);
    addBody(makeBody("box", cx, 120, { w: 60, h: 60, material: "explosive" }), false);
  } else if (id === "pendulum") {
    for (const fx of [0.28, 0.5, 0.68]) {
      const cx = W * fx;
      const anchor = makeBody("box", cx, 180, { w: 26, h: 26, pinned: true, material: "steel" });
      anchor.color = "#ffd166"; anchor.edge = "#8a6d1d";
      addBody(anchor, false);
      const ball = makeBody("circle", cx + 150, 420, { r: fx === 0.5 ? 42 : 32, material: fx === 0.5 ? "explosive" : "steel" });
      addBody(ball, false);
      ball.pendulum = { ax: cx, ay: 180, len: Math.hypot(150, 240) };
    }
    for (let i = 0; i < 8; i++) {
      addBody(makeBody("box", W * 0.42 + (i % 4) * 60, F - 28 - Math.floor(i / 4) * 56, { w: 54, h: 54, material: "wood" }), false);
    }
  } else if (id === "catapult") {
    // A lever arm balanced on a fulcrum: the ball rests on the low end, the
    // high end waits for a weight. Press 🚀 Launch (or B) to drop the weight
    // and fling the ball at the target stack across the yard.
    const cx = W * 0.30;
    addBody(makeBody("box", cx, F - 95, { w: 280, h: 18, angle: -0.16, material: "wood" }), false);
    // A steel ball sits flat on the arm (rubber would bounce off before the
    // launch); the arm's spring kick below does the throwing.
    addBody(makeBody("circle", cx - 115, F - 140, { r: 24, material: "steel" }), false);
    const tx = W * 0.72;
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 3 - row; i++) {
        addBody(makeBody("box", tx + (i - (2 - row) / 2) * 58, F - 29 - row * 58,
          { w: 56, h: 56, material: (row + i) % 2 === 0 ? "wood" : "steel" }), false);
      }
    }
    addBody(makeBody("box", tx, F - 29 - 3 * 58, { w: 56, h: 56, material: "explosive" }), false);
  } else { // chaos
    for (let i = 0; i < 40; i++) {
      const x = rand(80, W - 80), y = rand(40, 420);
      if (i % 4 === 0) addBody(makeBody("circle", x, y, { r: rand(16, 34), material: pick(["rubber", "steel", "wood"]) }), false);
      else if (i % 4 === 1) addBody(makeBody("box", x, y, { w: rand(36, 72), h: rand(36, 72), material: pick(["wood", "steel", "ice"]) }), false);
      else if (i % 4 === 2) addBody(makeBody("box", x, y, { w: rand(90, 130), h: 16, angle: rand(-0.5, 0.5), material: "wood" }), false);
      else addBody(makeBody("circle", x, y, { r: 22, material: "explosive" }), false);
    }
  }
  const meta = SCENES.find((s) => s.id === id);
  document.getElementById("foot-scene").textContent = "Scene: " + (meta ? meta.name : id);
  document.querySelectorAll(".scene").forEach((el) => el.classList.toggle("active", el.dataset.scene === id));
  updateHud();
}

// ---------- goals & catapult ----------
// A body counts as toppled when it has moved well away from where it was
// built or tipped over on its side. Each scene sets one goal; finishing it
// pays a 500-point bonus once, so there is something to aim at beyond free
// play. Spawn positions are recorded in makeBody (sx, sy, spawnAngle).
function toppledCount() {
  let n = 0;
  for (const b of bodies) {
    if (b.static || b.pinned || b.fan) continue;
    const moved = Math.hypot(b.x - b.sx, b.y - b.sy);
    const rot = Math.abs(b.angle - b.spawnAngle);
    if (moved > 70 || rot > 0.65) n++;
  }
  return n;
}
function sceneGoal() {
  const s = SCENES.find((x) => x.id === currentScene);
  return s ? s.goal : null;
}
function goalProgress() {
  const g = sceneGoal();
  if (!g) return 0;
  if (g.kind === "score") return score;
  return toppledCount();
}
function updateGoalHud() {
  const g = sceneGoal();
  const el = document.getElementById("foot-goal");
  if (!el) return;
  if (!g) { el.textContent = ""; return; }
  const p = goalProgress();
  el.textContent = "Goal: " + g.label + " — " + Math.min(p, g.n) + "/" + g.n + (goalDone ? " ✓" : "");
}
function checkGoal() {
  const g = sceneGoal();
  if (!g || goalDone) return;
  if (goalProgress() >= g.n) {
    goalDone = true;
    score += 500;
    toast("🏆 Goal complete! +500");
    updateHud();
  }
}
function launchCatapult() {
  if (currentScene !== "catapult") buildScene("catapult");
  const W = WORLD.w, F = WORLD.floorY;
  // Spring-kick the arm and release the spring: the ball in the cup is
  // thrown directly (a rotating arm alone lets the ball roll back toward
  // the pivot instead of launching it), while the arm still kicks for show.
  // The weight still drops onto the high end for show.
  const arm = bodies.find((b) => b.w === 280 && b.h === 18);
  if (arm) { wake(arm); arm.angVel = 7; }
  const cupX = W * 0.30 - 115, cupY = F - 140;
  const ball = bodies
    .filter((b) => b.shape === "circle" && b.r === 24)
    .sort((a, b) => Math.hypot(a.x - cupX, a.y - cupY) - Math.hypot(b.x - cupX, b.y - cupY))[0];
  if (ball) {
    wake(ball);
    // Throw hard and flat, not high: the launch arc has to pass UNDER the
    // floating platform above the arm (a steep throw smacks into it, loses
    // all its speed, and drops back onto the arm). A flat throw clears the
    // platform's right edge and arcs on toward the target stack.
    ball.vx = 950; ball.vy = -480; ball.angVel = 4;
  }
  // The weight drops onto the arm near the pivot (+30): dropped anywhere
  // near the tip it falls straight through the ball's flight path and the
  // two collide mid-air.
  addBody(makeBody("circle", W * 0.30 + 30, F - 420, { r: 30, material: "steel" }), false);
  toast("🚀 Launch!");
  updateHud();
}

// Pendulum constraint: run before collisions each fixed step via wrapper.
const _step = step;
function stepWithPendulum(dt) {
  for (const b of bodies) {
    if (!b.pendulum || b.pinned) continue;
    const p = b.pendulum;
    const dx = b.x - p.ax, dy = b.y - p.ay;
    const d = Math.hypot(dx, dy) || 1;
    const diff = (d - p.len) / d;
    b.x -= dx * diff * 0.5; b.y -= dy * diff * 0.5;
    const vn = (b.vx * dx + b.vy * dy) / d;
    b.vx -= (dx / d) * vn; b.vy -= (dy / d) * vn;
  }
  _step(dt);
}

// ---------- rendering ----------
function resize() {
  const wrap = document.getElementById("stage-wrap");
  const rect = wrap.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  WORLD.w = Math.max(640, Math.round(rect.width));
  WORLD.h = Math.max(480, Math.round(rect.height));
  WORLD.floorY = WORLD.h - 60;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  canvas.style.width = rect.width + "px";
  canvas.style.height = rect.height + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  buildStatics();
  buildSceneStatics(currentScene);
}
// Scene-specific static supports (bridge towers, catapult fulcrum). They
// live apart from buildStatics so a window resize — which rebuilds the
// statics — cannot silently drop them mid-game.
function buildSceneStatics(id) {
  const W = WORLD.w, F = WORLD.floorY;
  if (id === "bridge") {
    const tx1 = W * 0.24, tx2 = W * 0.72;
    const t1 = makeBody("box", tx1, F - 90, { w: 50, h: 200, static: true, material: "steel" });
    const t2 = makeBody("box", tx2, F - 90, { w: 50, h: 200, static: true, material: "steel" });
    t1.color = t2.color = "#3b5a78"; t1.edge = t2.edge = "#1d3049";
    statics.push(t1, t2);
  } else if (id === "catapult") {
    const ful = makeBody("box", W * 0.30, F - 40, { w: 60, h: 80, static: true, material: "steel" });
    ful.color = "#3b5a78"; ful.edge = "#1d3049";
    statics.push(ful);
  }
}
function drawBody(b) {
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(b.angle);
  ctx.fillStyle = b.color;
  ctx.strokeStyle = b.edge;
  ctx.lineWidth = 2.5;
  if (b.fan) {
    // A wall-mounted fan: round housing, three spinning blades, and a
    // chevron showing which way the wind blows. Blades spin with the frame
    // counter so the fan reads as running even while the sim is paused.
    const d = b.windDir || 1;
    ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.save();
    ctx.rotate(frameCount * 0.35);
    ctx.fillStyle = "#dff4ff";
    for (let i = 0; i < 3; i++) {
      ctx.rotate((Math.PI * 2) / 3);
      ctx.beginPath(); ctx.ellipse(13, 0, 12, 6, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = "#0b1220";
    ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#5fd3ff"; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(30 * d, -8); ctx.lineTo(42 * d, 0); ctx.lineTo(30 * d, 8);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (b.shape === "circle") {
    ctx.beginPath(); ctx.arc(0, 0, b.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(b.r * 0.8, 0);
    ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.lineWidth = 3; ctx.stroke();
    if (b.material === "explosive") {
      ctx.fillStyle = "#fff"; ctx.font = `bold ${Math.round(b.r * 0.9)}px sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("✹", 0, 1);
    }
  } else {
    const r = Math.min(8, b.w / 4, b.h / 4);
    ctx.beginPath();
    ctx.moveTo(-b.w / 2 + r, -b.h / 2);
    ctx.lineTo(b.w / 2 - r, -b.h / 2); ctx.arcTo(b.w / 2, -b.h / 2, b.w / 2, -b.h / 2 + r, r);
    ctx.lineTo(b.w / 2, b.h / 2 - r); ctx.arcTo(b.w / 2, b.h / 2, b.w / 2 - r, b.h / 2, r);
    ctx.lineTo(-b.w / 2 + r, b.h / 2); ctx.arcTo(-b.w / 2, b.h / 2, -b.w / 2, b.h / 2 - r, r);
    ctx.lineTo(-b.w / 2, -b.h / 2 + r); ctx.arcTo(-b.w / 2, -b.h / 2, -b.w / 2 + r, -b.h / 2, r);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    if (b.material === "wood") {
      ctx.strokeStyle = "rgba(0,0,0,0.18)"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-b.w / 2 + 8, 0); ctx.lineTo(b.w / 2 - 8, 0); ctx.stroke();
    }
    if (b.material === "explosive") {
      ctx.fillStyle = "#fff"; ctx.font = "bold 15px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("TNT", 0, 1);
    }
    if (b.pinned) {
      ctx.fillStyle = "#ffd166"; ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#8a6d1d"; ctx.stroke();
    }
  }
  ctx.restore();
  // Trail.
  if (b.trail.length > 1) {
    ctx.strokeStyle = b.color; ctx.globalAlpha = 0.35; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(b.trail[0].x, b.trail[0].y);
    for (const t of b.trail) ctx.lineTo(t.x, t.y);
    ctx.stroke(); ctx.globalAlpha = 1;
  }
  // Velocity vector.
  if (document.getElementById("opt-vel").checked) {
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 60) {
      ctx.strokeStyle = "#5fd3ff"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x + b.vx * 0.12, b.y + b.vy * 0.12); ctx.stroke();
    }
  }
  // Sleeping bodies look slightly dimmed.
  if (b.sleep) {
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath(); ctx.arc(b.x, b.y, b.shape === "circle" ? b.r : Math.max(b.w, b.h) / 2, 0, Math.PI * 2); ctx.fill();
  }
}
function render() {
  ctx.clearRect(0, 0, WORLD.w, WORLD.h);
  // Sky gradient + grid.
  const sky = ctx.createLinearGradient(0, 0, 0, WORLD.h);
  sky.addColorStop(0, "#16233d"); sky.addColorStop(0.7, "#0f1830"); sky.addColorStop(1, "#0b1220");
  ctx.fillStyle = sky; ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  ctx.strokeStyle = "rgba(148,178,220,0.07)"; ctx.lineWidth = 1;
  for (let x = 0; x < WORLD.w; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, WORLD.h); ctx.stroke(); }
  for (let y = 0; y < WORLD.h; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WORLD.w, y); ctx.stroke(); }
  // Pendulum chains.
  for (const b of bodies) {
    if (!b.pendulum) continue;
    ctx.strokeStyle = "#8a93a8"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(b.pendulum.ax, b.pendulum.ay); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  for (const s of statics) drawBody(s);
  for (const b of bodies) drawBody(b);
  // Particles.
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Drag spring.
  if (dragBody && dragSpring) {
    ctx.strokeStyle = "#ffb454"; ctx.lineWidth = 3; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(dragSpring.x, dragSpring.y); ctx.lineTo(dragBody.x, dragBody.y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#ffb454";
    ctx.beginPath(); ctx.arc(dragSpring.x, dragSpring.y, 7, 0, Math.PI * 2); ctx.fill();
  }
  // Hover highlight.
  if (hoverBody && tool === "grab") {
    ctx.strokeStyle = "rgba(255,180,84,0.8)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(hoverBody.x, hoverBody.y, (hoverBody.shape === "circle" ? hoverBody.r : Math.max(hoverBody.w, hoverBody.h) / 2) + 6, 0, Math.PI * 2); ctx.stroke();
  }
}

// ---------- HUD / toast ----------
let toastTimer = null;
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
}
function updateHud() {
  document.getElementById("stat-bodies").textContent = String(bodies.length);
  document.getElementById("stat-hits").textContent = String(impacts);
  document.getElementById("stat-chaos").textContent = String(Math.round(chaos));
  document.getElementById("foot-score").textContent = String(score);
  document.getElementById("foot-stack").textContent = String(bestStack);
  updateGoalHud();
}

// ---------- picking & tools ----------
function bodyAt(x, y) {
  for (let i = bodies.length - 1; i >= 0; i--) {
    const b = bodies[i];
    if (b.shape === "circle") {
      if (Math.hypot(x - b.x, y - b.y) <= b.r + 4) return b;
    } else {
      const dx = x - b.x, dy = y - b.y;
      const c = Math.cos(-b.angle), s = Math.sin(-b.angle);
      const lx = dx * c - dy * s, ly = dx * s + dy * c;
      if (Math.abs(lx) <= b.w / 2 + 4 && Math.abs(ly) <= b.h / 2 + 4) return b;
    }
  }
  return null;
}
function spawnAt(x, y) {
  if (tool === "ball") addBody(makeBody("circle", x, y, { r: rand(16, 30) }));
  else if (tool === "box") addBody(makeBody("box", x, y, { w: rand(44, 68), h: rand(44, 68) }));
  else if (tool === "plank") addBody(makeBody("box", x, y, { w: 130, h: 16, angle: rand(-0.3, 0.3) }));
  else if (tool === "domino") addBody(makeBody("box", x, y, { w: 14, h: 80 }));
  else if (tool === "fan") {
    // A fan is pinned where you put it and blows everything in the lane
    // ahead of it to the right; erase it or pin-toggle it to stop the wind.
    const f = makeBody("box", x, y, { w: 54, h: 54, material: "steel", fan: true, pinned: true });
    f.color = "#2b6f8e"; f.edge = "#123f57";
    addBody(f);
  }
  else if (tool === "barrel") addBody(makeBody("circle", x, y, { r: 24, material: "explosive" }));
  else return false;
  return true;
}
function rainBodies() {
  for (let i = 0; i < 12; i++) {
    const x = rand(90, WORLD.w - 90), y = rand(30, 200);
    const kind = i % 3;
    if (kind === 0) addBody(makeBody("circle", x, y, { r: rand(15, 30), material: pick(["rubber", "steel", "wood"]) }));
    else if (kind === 1) addBody(makeBody("box", x, y, { w: rand(40, 70), h: rand(40, 70), material: pick(["wood", "steel", "ice"]) }));
    else addBody(makeBody("box", x, y, { w: rand(90, 130), h: 16, angle: rand(-0.4, 0.4) }));
  }
  toast("🌧 It is raining bodies!");
  updateHud();
}
function undo() {
  const last = undoStack.pop();
  if (!last) { toast("Nothing to undo"); return; }
  if (last.kind === "add") {
    const b = bodies.find((x) => x.id === last.id);
    if (b) removeBody(b);
  } else if (last.kind === "clear") {
    bodies = last.snapshot.slice();
  }
  updateHud();
}

// ---------- input ----------
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
canvas.addEventListener("pointerdown", (e) => {
  ensureAudio();
  const p = canvasPos(e);
  mouse.down = true; mouse.x = p.x; mouse.y = p.y; mouse.px = p.x; mouse.py = p.y;
  canvas.setPointerCapture(e.pointerId);
  if (tool === "blast") { explode(p.x, p.y, 1.4); return; }
  if (tool === "eraser") {
    const b = bodyAt(p.x, p.y);
    if (b) { removeBody(b); updateHud(); }
    return;
  }
  if (tool === "pin") {
    const b = bodyAt(p.x, p.y);
    if (b) { b.pinned = !b.pinned; b.vx = 0; b.vy = 0; b.angVel = 0; toast(b.pinned ? "📌 Pinned!" : "📌 Unpinned"); }
    return;
  }
  if (tool === "grab") {
    const b = bodyAt(p.x, p.y);
    if (b && !b.static) {
      dragBody = b; dragSpring = { x: p.x, y: p.y };
      wake(b);
    }
    return;
  }
  spawnAt(p.x, p.y);
  updateHud();
});
canvas.addEventListener("pointermove", (e) => {
  const p = canvasPos(e);
  mouse.vx = p.x - mouse.px; mouse.vy = p.y - mouse.py;
  mouse.px = p.x; mouse.py = p.y;
  mouse.x = p.x; mouse.y = p.y;
  if (dragSpring) { dragSpring.x = p.x; dragSpring.y = p.y; }
  if (!mouse.down) hoverBody = bodyAt(p.x, p.y);
});
canvas.addEventListener("pointerup", (e) => {
  mouse.down = false;
  if (dragBody) {
    // Fling: impart the pointer's recent velocity.
    dragBody.vx += mouse.vx * 14;
    dragBody.vy += mouse.vy * 14;
    dragBody.angVel += mouse.vx * 0.06;
    wake(dragBody);
  }
  dragBody = null; dragSpring = null;
});
canvas.addEventListener("pointerleave", () => { hoverBody = null; });
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

document.addEventListener("keydown", (e) => {
  if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
  const k = e.key.toLowerCase();
  if (k >= "1" && k <= "9") setTool(TOOLS[parseInt(k, 10) - 1].id);
  else if (k === "0") setTool(TOOLS[9].id);
  else if (k === " ") { e.preventDefault(); togglePause(); }
  else if (k === "g") flipGravity();
  else if (k === "c") { clearWorld(); updateHud(); toast("🧹 Cleared"); }
  else if (k === "z") undo();
  else if (k === "r") { buildScene(currentScene); toast("🔄 Scene rebuilt"); }
  else if (k === "b") {
    if (currentScene === "catapult") launchCatapult();
    else explode(mouse.x || WORLD.w / 2, mouse.y || WORLD.h / 2, 1.4);
  }
  else if (k === "h") toast("Drag to fling · Click to spawn · Space pause · G flip gravity");
});
function togglePause() {
  paused = !paused;
  document.getElementById("btn-pause").textContent = paused ? "▶ Resume" : "⏸ Pause";
}
function flipGravity() {
  gravityScale *= -1;
  document.getElementById("grav-out").textContent = (gravityScale * parseFloat(document.getElementById("gravity").value)).toFixed(2) + "×";
  toast(gravityScale < 0 ? "🙃 Gravity flipped!" : "🌍 Gravity normal");
}

// ---------- UI wiring ----------
function setTool(id) {
  tool = id;
  document.querySelectorAll(".tool").forEach((el) => el.classList.toggle("active", el.dataset.tool === id));
  canvas.style.cursor = id === "grab" ? "grab" : id === "eraser" ? "not-allowed" : "crosshair";
}
function setMaterial(name) {
  material = name;
  document.querySelectorAll(".chip").forEach((el) => el.classList.toggle("active", el.dataset.material === name));
}
function buildUi() {
  const toolsEl = document.getElementById("tools");
  for (const t of TOOLS) {
    const b = document.createElement("button");
    b.className = "tool" + (t.id === tool ? " active" : "");
    b.dataset.tool = t.id;
    b.innerHTML = `<span class="ic">${t.icon}</span>${t.name}`;
    b.addEventListener("click", () => setTool(t.id));
    toolsEl.appendChild(b);
  }
  const matEl = document.getElementById("materials");
  for (const [name, m] of Object.entries(MATERIALS)) {
    const c = document.createElement("button");
    c.className = "chip" + (name === material ? " active" : "");
    c.dataset.material = name;
    c.innerHTML = `<span class="dot" style="background:${m.color}"></span>${m.label}`;
    c.addEventListener("click", () => setMaterial(name));
    matEl.appendChild(c);
  }
  const scenesEl = document.getElementById("scenes");
  for (const s of SCENES) {
    const b = document.createElement("button");
    b.className = "scene" + (s.id === currentScene ? " active" : "");
    b.dataset.scene = s.id;
    b.innerHTML = `<b>${s.name}</b><span>${s.desc}</span>`;
    b.addEventListener("click", () => { buildScene(s.id); toast("🎬 " + s.name); });
    scenesEl.appendChild(b);
  }
  document.getElementById("gravity").addEventListener("input", (e) => {
    const v = parseFloat(e.target.value);
    document.getElementById("grav-out").textContent = (gravityScale * v).toFixed(2) + "×";
    gravity = 980 * v;
  });
  document.getElementById("timescale").addEventListener("input", (e) => {
    timeScale = parseFloat(e.target.value);
    document.getElementById("time-out").textContent = timeScale.toFixed(2) + "×";
  });
  document.getElementById("bounce").addEventListener("input", (e) => {
    bounceScale = parseFloat(e.target.value);
    document.getElementById("bounce-out").textContent = bounceScale.toFixed(2) + "×";
  });
  document.getElementById("btn-gravity").addEventListener("click", flipGravity);
  document.getElementById("btn-zerog").addEventListener("click", () => {
    const slider = document.getElementById("gravity");
    if (parseFloat(slider.value) === 0) { slider.value = "1"; gravity = 980; }
    else { slider.value = "0"; gravity = 0; }
    document.getElementById("grav-out").textContent = (gravityScale * parseFloat(slider.value)).toFixed(2) + "×";
    toast("🛰 Zero-G " + (gravity === 0 ? "on — float away!" : "off"));
  });
  document.getElementById("btn-pause").addEventListener("click", togglePause);
  document.getElementById("btn-step").addEventListener("click", () => { if (paused) stepFixed(); });
  document.getElementById("btn-rain").addEventListener("click", rainBodies);
  document.getElementById("btn-undo").addEventListener("click", undo);
  document.getElementById("btn-shake").addEventListener("click", () => {
    for (const b of bodies) { wake(b); b.vx += rand(-260, 260); b.vy -= rand(60, 320); b.angVel += rand(-5, 5); }
    toast("💥 Shake!");
  });
  document.getElementById("btn-launch").addEventListener("click", launchCatapult);
  document.getElementById("btn-clear").addEventListener("click", () => { clearWorld(); updateHud(); toast("🧹 Cleared"); });
  document.getElementById("opt-sound").addEventListener("change", (e) => { soundOn = e.target.checked; });
  window.addEventListener("resize", resize);
}

// ---------- main loop ----------
function frame(t) {
  requestAnimationFrame(frame);
  if (!lastT) lastT = t;
  const rawDt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  fps = Math.round(1 / Math.max(rawDt, 0.001));
  if (slowmoTimer > 0) slowmoTimer -= rawDt;
  const effScale = timeScale * (slowmoTimer > 0 ? 0.35 : 1);
  if (!paused) {
    const steps = Math.max(1, Math.round((rawDt * effScale) / (1 / 60)));
    for (let i = 0; i < Math.min(steps, 4); i++) stepFixed();
  }
  frameCount++;
  if (frameCount % 15 === 0) {
    document.getElementById("stat-fps").textContent = String(fps);
    checkGoal();
    updateHud();
  }
  render();
}

// ---------- deterministic shot staging ----------
// ?shot=<name> stages one frozen moment for screenshots: it rebuilds a
// scene, scripts a single action, steps the sim a fixed number of times
// with the seeded RNG, then pauses, so the captured frame is the same on
// every run. The four moments: a tower with a wrecker ball mid-flight, a
// bridge being built with the plank tool, a pyramid mid-collapse after a
// blast, and a catapult ball mid-flight toward its target.
function stageShot(name) {
  const W = WORLD.w, F = WORLD.floorY;
  if (name === "tower") {
    buildScene("tower");
    setTool("ball");
    for (let i = 0; i < 60; i++) stepFixed();
    addBody(makeBody("circle", W * 0.16, F - 430, { r: 26, material: "rubber", vx: 430, vy: 40 }), false);
    for (let i = 0; i < 30; i++) stepFixed();
  } else if (name === "build") {
    buildScene("bridge");
    setTool("plank");
    const deckY = F - 182;
    addBody(makeBody("box", W * 0.50, deckY - 170, { w: 130, h: 16, angle: 0.12, material: "wood" }), false);
    addBody(makeBody("box", W * 0.42, deckY - 240, { w: 56, h: 56, material: "steel" }), false);
    for (let i = 0; i < 22; i++) stepFixed();
  } else if (name === "collapse") {
    buildScene("pyramid");
    setTool("blast");
    // Blast the middle of the pyramid, not the top: the top blast only
    // pressed the stack into the floor, while a middle blast throws the
    // crates apart. 65 steps leaves them visibly airborne, mid-collapse.
    explode(W / 2, F - 180, 1.4);
    for (let i = 0; i < 65; i++) stepFixed();
  } else if (name === "flight") {
    buildScene("catapult");
    setTool("grab");
    launchCatapult();
    // The spring release throws the ball at once; 22 steps (~0.37 s) catches
    // it high mid-flight, before it reaches the target stack.
    for (let i = 0; i < 22; i++) stepFixed();
  } else if (name === "fan") {
    // Verification staging only (not a shipped screenshot): a fan blowing a
    // light plank across the yard.
    buildScene("tower");
    setTool("fan");
    const f = makeBody("box", W * 0.20, F - 120, { w: 54, h: 54, material: "steel", fan: true, pinned: true });
    f.color = "#2b6f8e"; f.edge = "#123f57";
    addBody(f, false);
    addBody(makeBody("box", W * 0.20 + 130, F - 120, { w: 130, h: 16, angle: 0, material: "wood" }), false);
    for (let i = 0; i < 90; i++) stepFixed();
  } else {
    return;
  }
  paused = true;
  document.getElementById("btn-pause").textContent = "▶ Resume";
  render();
  updateHud();
}

// ---------- init ----------
function init() {
  buildUi();
  resize();
  const scene = params.get("scene") || "tower";
  buildScene(SCENES.some((s) => s.id === scene) ? scene : "tower");
  // Deterministic pre-simulation for screenshots: ?steps=N settles the scene
  // with fixed steps before the first painted frame.
  const steps = parseInt(params.get("steps") || "0", 10);
  if (steps > 0) {
    for (let i = 0; i < Math.min(steps, 1200); i++) stepFixed();
    render();
    updateHud();
  }
  const shot = params.get("shot");
  if (shot) stageShot(shot);
  // Debug hook for headless testing: ?report=1 writes body states into the title.
  if (params.get("report")) {
    const rep = bodies.map((b) => ({ id: b.id, x: Math.round(b.x), y: Math.round(b.y),
      a: +b.angle.toFixed(2), vx: Math.round(b.vx), vy: Math.round(b.vy), s: b.sleep }));
    document.title = "REPORT " + JSON.stringify({ bestStack, floorY: WORLD.floorY, bodies: rep });
  }
  requestAnimationFrame(frame);
}
init();
