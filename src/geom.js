// AAA procedural geometry library (pure math, zero external assets).
// Vertex layout: 12 floats = pos(3), normal(3), uv(2), aux(4).
import { makeRng, fbm2, ridged2, terrainH, terrainNormal, WORLD_HALF, WATER_Y, SHIP_X, SHIP_Z, clamp, lerp, smoothstep } from './math.js';

export const VSTRIDE = 12;

export class MeshBuilder {
  constructor() { this.v = []; this.i = []; }
  get vCount() { return this.v.length / VSTRIDE; }
  vert(px, py, pz, nx, ny, nz, u, v, ax = 0, ay = 1, az = 0, aw = 0) {
    const id = this.v.length / VSTRIDE;
    this.v.push(px, py, pz, nx, ny, nz, u, v, ax, ay, az, aw);
    return id;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  recomputeNormals() {
    const v = this.v, idx = this.i;
    for (let k = 0; k < v.length; k += VSTRIDE) { v[k + 3] = 0; v[k + 4] = 0; v[k + 5] = 0; }
    for (let k = 0; k < idx.length; k += 3) {
      const a = idx[k] * VSTRIDE, b = idx[k + 1] * VSTRIDE, c = idx[k + 2] * VSTRIDE;
      const e1x = v[b] - v[a], e1y = v[b + 1] - v[a + 1], e1z = v[b + 2] - v[a + 2];
      const e2x = v[c] - v[a], e2y = v[c + 1] - v[a + 1], e2z = v[c + 2] - v[a + 2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      v[a + 3] += nx; v[a + 4] += ny; v[a + 5] += nz;
      v[b + 3] += nx; v[b + 4] += ny; v[b + 5] += nz;
      v[c + 3] += nx; v[c + 4] += ny; v[c + 5] += nz;
    }
    for (let k = 0; k < v.length; k += VSTRIDE) {
      const l = Math.hypot(v[k + 3], v[k + 4], v[k + 5]) || 1;
      v[k + 3] /= l; v[k + 4] /= l; v[k + 5] /= l;
    }
  }
  bake() { return { vertices: new Float32Array(this.v), indices: new Uint32Array(this.i) }; }
}

function norm3(x, y, z, out) {
  const l = Math.hypot(x, y, z) || 1;
  out[0] = x / l; out[1] = y / l; out[2] = z / l;
}

function addTube(mb, pts, radialSegs, fluteCount, fluteAmp, twist, auxFn, capEnd = false, crag = 0, seed = 0) {
  const n = pts.length;
  const startV = mb.vCount;
  const tmpT = [0, 1, 0], tmpR = [1, 0, 0], tmpB = [0, 0, 1];
  let prevR = [1, 0, 0];

  for (let s = 0; s < n; s++) {
    const p = pts[s];
    const p0 = pts[Math.max(0, s - 1)];
    const p1 = pts[Math.min(n - 1, s + 1)];
    norm3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2], tmpT);

    let rx = prevR[0], ry = prevR[1], rz = prevR[2];
    const d = rx * tmpT[0] + ry * tmpT[1] + rz * tmpT[2];
    rx -= tmpT[0] * d; ry -= tmpT[1] * d; rz -= tmpT[2] * d;
    if (Math.hypot(rx, ry, rz) < 1e-4) {
      if (Math.abs(tmpT[1]) < 0.9) { rx = 0; ry = 1; rz = 0; } else { rx = 1; ry = 0; rz = 0; }
      const d2 = rx * tmpT[0] + ry * tmpT[1] + rz * tmpT[2];
      rx -= tmpT[0] * d2; ry -= tmpT[1] * d2; rz -= tmpT[2] * d2;
    }
    norm3(rx, ry, rz, tmpR);
    prevR[0] = tmpR[0]; prevR[1] = tmpR[1]; prevR[2] = tmpR[2];
    tmpB[0] = tmpT[1] * tmpR[2] - tmpT[2] * tmpR[1];
    tmpB[1] = tmpT[2] * tmpR[0] - tmpT[0] * tmpR[2];
    tmpB[2] = tmpT[0] * tmpR[1] - tmpT[1] * tmpR[0];

    const vCoord = s / Math.max(1, n - 1);
    const rad = p[3];

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const th = u * Math.PI * 2;
      const fl = fluteCount > 0 ? Math.sin(th * fluteCount + vCoord * twist) : 0;
      const fl2 = fluteCount > 0 ? Math.sin(th * (fluteCount * 2 - 1) - vCoord * twist * 0.65) : 0;
      const rockN = crag > 0 ? (ridged2(Math.cos(th) * 2.6 + vCoord * 7.2 + seed, Math.sin(th) * 2.6 + vCoord * 6.1, 3) - 0.45) * crag : 0;
      const rMod = rad * Math.max(0.18, 1 + fluteAmp * (fl * 0.65 + fl2 * 0.35) + rockN);
      const c = Math.cos(th), si = Math.sin(th);
      const dx = tmpR[0] * c + tmpB[0] * si;
      const dy = tmpR[1] * c + tmpB[1] * si;
      const dz = tmpR[2] * c + tmpB[2] * si;
      const px = p[0] + dx * rMod, py = p[1] + dy * rMod, pz = p[2] + dz * rMod;
      const aux = auxFn ? auxFn(u, vCoord, fl, py, dx, dy, dz) : [0, 1, 0, 0];
      mb.vert(px, py, pz, dx, dy, dz, u, vCoord, aux[0], aux[1], aux[2], aux[3]);
    }
  }
  const stride = radialSegs + 1;
  for (let s = 0; s < n - 1; s++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = startV + s * stride + j;
      mb.quad(a, a + 1, a + stride + 1, a + stride);
    }
  }
  if (capEnd) {
    const p = pts[n - 1];
    const cid = mb.vert(p[0], p[1], p[2], tmpT[0], tmpT[1], tmpT[2], 0.5, 1, 0, 1, 0, 0);
    const base = startV + (n - 1) * stride;
    for (let j = 0; j < radialSegs; j++) mb.tri(base + j, base + j + 1, cid);
  }
}

// Delicate ribbed organic bioluminescent flower-bud lantern pod
function addLanternPod(mb, cx, cy, cz, rad, h) {
  const rings = 6, segs = 8;
  const start = mb.vCount;
  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    const prof = Math.sin(Math.pow(v, 0.78) * Math.PI) * (0.85 + 0.15 * v);
    const rr = rad * prof;
    const y = cy - v * h;
    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const th = u * Math.PI * 2;
      const rib = 1.0 + Math.sin(th * 5) * 0.1 * prof;
      mb.vert(cx + Math.cos(th) * rr * rib, y, cz + Math.sin(th) * rr * rib, Math.cos(th), 0.45 - v, Math.sin(th), u, v, 1.0, 1.0, v, 1.0);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let j = 0; j < segs; j++) {
      const a = start + r * stride + j;
      mb.quad(a, a + stride, a + stride + 1, a + 1);
    }
  }
}

function addBox(mb, cx, cy, cz, sx, sy, sz, rx = 0, ry = 0, rz = 0, ax = 0, ay = 1, az = 0, aw = 0, topScale = 1.0) {
  const crx = Math.cos(rx), srx = Math.sin(rx);
  const cry = Math.cos(ry), sry = Math.sin(ry);
  const crz = Math.cos(rz), srz = Math.sin(rz);
  const xform = (x, y, z) => {
    const x1 = x * crz - y * srz, y1 = x * srz + y * crz, z1 = z;
    const x2 = x1 * cry + z1 * sry, y2 = y1, z2 = -x1 * sry + z1 * cry;
    return [x2, y2 * crx - z2 * srx, y2 * srx + z2 * crx];
  };
  const faces = [
    [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [topScale, 1, topScale], [-topScale, 1, topScale]]],
    [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-topScale, 1, -topScale], [topScale, 1, -topScale]]],
    [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [topScale, 1, -topScale], [topScale, 1, topScale]]],
    [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-topScale, 1, topScale], [-topScale, 1, -topScale]]],
    [[0, 1, 0], [[-topScale, 1, topScale], [topScale, 1, topScale], [topScale, 1, -topScale], [-topScale, 1, -topScale]]],
    [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  ];
  const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (const [fn, pts] of faces) {
    const n = xform(fn[0], fn[1], fn[2]);
    const ids = pts.map((p, k) => {
      const q = xform(p[0] * sx * 0.5, p[1] * sy * 0.5, p[2] * sz * 0.5);
      return mb.vert(cx + q[0], cy + q[1], cz + q[2], n[0], n[1], n[2], uvs[k][0], uvs[k][1], ax, ay, az, aw);
    });
    mb.quad(ids[0], ids[1], ids[2], ids[3]);
  }
}

function addFrond(mb, ox, oy, oz, dirX, dirY, dirZ, len, width, droop, twist, segs, aw = 0, glowBias = 0) {
  let fx = dirX, fy = dirY, fz = dirZ;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  let sx = -fz, sy = 0, sz = fx;
  const sl = Math.hypot(sx, sz) || 1;
  if (sl < 0.01) { sx = 1; sz = 0; } else { sx /= sl; sz /= sl; }
  const ux = sy * fz - sz * fy, uy = sz * fx - sx * fz, uz = sx * fy - sy * fx;

  const base = mb.vCount;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const arch = Math.sin(t * Math.PI * 0.85) * len * 0.22 - t * t * droop * len;
    const cx = ox + fx * (t * len) + ux * arch;
    const cy = oy + fy * (t * len) + uy * arch;
    const cz = oz + fz * (t * len) + uz * arch;
    const w = width * (0.45 + 0.65 * Math.sin(Math.pow(t, 0.48) * Math.PI));
    const tw = twist * t;
    const ct = Math.cos(tw), st = Math.sin(tw);
    const rx = sx * ct + ux * st, ry = sy * ct + uy * st, rz = sz * ct + uz * st;
    const nx = ux * ct - sx * st, ny = uy * ct - sy * st, nz = uz * ct - sz * st;
    mb.vert(cx - rx * w, cy - ry * w - w * 0.14, cz - rz * w, nx, ny, nz, 0.0, t, 1.0, 1.0 - t * 0.2, t, aw + glowBias);
    mb.vert(cx + nx * w * 0.14, cy + ny * w * 0.14, cz + nz * w * 0.14, nx, ny, nz, 0.5, t, 0.15, 1.0, t, aw + glowBias);
    mb.vert(cx + rx * w, cy + ry * w - w * 0.14, cz + rz * w, nx, ny, nz, 1.0, t, 1.0, 1.0 - t * 0.2, t, aw + glowBias);
  }
  for (let i = 0; i < segs; i++) {
    const r = base + i * 3;
    mb.quad(r, r + 1, r + 4, r + 3);
    mb.quad(r + 1, r + 2, r + 5, r + 4);
  }
}

// Graceful organic curved hanging rainforest liana with alternating feathered heart-shaped leaves
function addHangingVine(mb, ax, ay, az, len, rng, seed) {
  const driftX = (rng() - 0.5) * 2.4;
  const driftZ = (rng() - 0.5) * 2.2;
  const maxLen = Math.max(1.8, Math.min(len, 6.8));
  const pts = [];
  for (let s = 0; s <= 10; s++) {
    const t = s / 10;
    const sway = Math.sin(t * 4.4 + seed) * 0.52 * t + Math.sin(t * 2.1 - seed) * 0.24;
    const rad = lerp(0.11, 0.032, Math.pow(t, 0.72));
    pts.push([ax + driftX * t * t + sway, ay + 0.65 - t * (maxLen + 0.65), az + driftZ * t * t + Math.cos(t * 3.5 + seed) * 0.32 * t, rad]);
  }
  addTube(mb, pts, 5, 0, 0, 0, (u, v) => [0.0, 0.85, v, 0], true);
  // Alternating hanging heart-shaped leaves (aux.w = 1.0 selects leaf cutout in VINE_WGSL)
  for (let s = 2; s <= 9; s++) {
    const p = pts[s];
    const side = (s % 2 === 0 ? 1 : -1);
    const a = seed + s * 1.45 + side * 0.6;
    const lLen = 0.52 + rng() * 0.34;
    const lWid = 0.20 + rng() * 0.12;
    const base = mb.vCount;
    const dx = Math.cos(a), dz = Math.sin(a);
    const rx = -dz, rz = dx;
    const swayW = s / 10;
    mb.vert(p[0], p[1], p[2], -dz, 0.3, dx, 0.5, 0.0, 0, 0.9, swayW, 1.0);
    mb.vert(p[0] + dx * lLen * 0.45 + rx * lWid, p[1] - lLen * 0.32, p[2] + dz * lLen * 0.45 + rz * lWid, -dz, 0.4, dx, 0.0, 0.48, 0, 0.92, swayW, 1.0);
    mb.vert(p[0] + dx * lLen * 0.45 - rx * lWid, p[1] - lLen * 0.32, p[2] + dz * lLen * 0.45 - rz * lWid, -dz, 0.4, dx, 1.0, 0.48, 0, 0.92, swayW, 1.0);
    mb.vert(p[0] + dx * lLen * 0.82, p[1] - lLen * 0.96, p[2] + dz * lLen * 0.82, -dz, 0.2, dx, 0.5, 1.0, 0, 0.84, swayW, 1.0);
    mb.quad(base, base + 1, base + 3, base + 2);
  }
}

// ---------- TERRAIN & WATER ----------
export function buildTerrain() {
  const N = 220;
  const mb = new MeshBuilder();
  const nrm = [0, 1, 0];
  for (let iz = 0; iz <= N; iz++) {
    const z = lerp(-WORLD_HALF, WORLD_HALF, iz / N);
    for (let ix = 0; ix <= N; ix++) {
      const x = lerp(-WORLD_HALF, WORLD_HALF, ix / N);
      const y = terrainH(x, z);
      terrainNormal(x, z, nrm);
      const e = 2.8;
      const avgN = (terrainH(x + e, z) + terrainH(x - e, z) + terrainH(x, z + e) + terrainH(x, z - e)) * 0.25;
      let ao = clamp(0.88 + (y - avgN) * 0.16, 0.28, 1.05);
      // Strong contact shadow AO directly beneath the crashed spacecraft hull footprint!
      const sd = Math.hypot((x - SHIP_X) * 0.85, (z - SHIP_Z) * 0.72);
      ao *= lerp(0.32, 1.0, smoothstep(3.2, 9.5, sd));

      const wet = 1 - smoothstep(WATER_Y - 0.1, WATER_Y + 2.2, y);
      const dtx = x - (SHIP_X + 3.0), dtz = z - (SHIP_Z + 10.0);
      const tProj = clamp((dtx * 0.28 + dtz * 0.96) / 14.0, 0, 1);
      const tPerp = Math.abs(dtx * 0.96 - dtz * 0.28);
      const scorch = (1 - smoothstep(1.2, 4.8, tPerp)) * smoothstep(0, 0.16, tProj) * (1 - smoothstep(0.75, 1.0, tProj));
      const crashBlast = 1 - smoothstep(4.5, 9.8, sd);
      const mossPatch = fbm2(x * 0.08 + 5.1, z * 0.08 - 3.3, 3);
      mb.vert(x, y, z, nrm[0], nrm[1], nrm[2], x * 0.1, z * 0.1, wet, ao, Math.max(scorch, crashBlast * 0.7), mossPatch);
    }
  }
  const stride = N + 1;
  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      const a = iz * stride + ix;
      mb.quad(a, a + stride, a + stride + 1, a + 1);
    }
  }
  return mb.bake();
}

export function buildWater() {
  const NX = 110, NZ = 140;
  const mb = new MeshBuilder();
  const minX = -56, maxX = 56, minZ = -104, maxZ = 98;
  const ids = new Int32Array((NX + 1) * (NZ + 1)).fill(-1);
  for (let iz = 0; iz <= NZ; iz++) {
    const z = lerp(minZ, maxZ, iz / NZ);
    for (let ix = 0; ix <= NX; ix++) {
      const x = lerp(minX, maxX, ix / NX);
      const depth = WATER_Y - terrainH(x, z);
      if (depth > -1.1) {
        ids[iz * (NX + 1) + ix] = mb.vert(x, WATER_Y, z, 0, 1, 0, x * 0.05, z * 0.05, clamp(depth, 0, 4), 1, 0, 0);
      }
    }
  }
  for (let iz = 0; iz < NZ; iz++) {
    for (let ix = 0; ix < NX; ix++) {
      const a = ids[iz * (NX + 1) + ix], b = ids[iz * (NX + 1) + ix + 1];
      const c = ids[(iz + 1) * (NX + 1) + ix + 1], d = ids[(iz + 1) * (NX + 1) + ix];
      if (a >= 0 && b >= 0 && c >= 0 && d >= 0) mb.quad(a, d, c, b);
    }
  }
  return mb.bake();
}

// ---------- ALIEN TREES (gnarled furrowed bark + cohesive sunlit canopy palette!) ----------
export function buildTreeVariant(seed, tallScale = 1.0, hero = false, giant = false) {
  const rng = makeRng(seed);
  const bark = new MeshBuilder();
  const leaves = new MeshBuilder();
  const vines = new MeshBuilder();

  const H = (giant ? 48 + rng() * 8 : hero ? 37 + rng() * 8 : 26 + rng() * 11) * tallScale;
  const baseR = (giant ? 2.4 : hero ? 1.8 + rng() * 0.4 : 1.25 + rng() * 0.45) * Math.pow(tallScale, 0.72);
  const leanA = rng() * Math.PI * 2;
  const leanMag = (hero ? 2.2 : 1.8 + rng() * 2.0) * tallScale;
  const twistDir = rng() > 0.5 ? 1 : -1;
  const twistAmt = twistDir * (3.6 + rng() * 2.4);
  const fluteN = hero || giant ? 8 : 6;

  const trunkPts = [];
  const segs = hero || giant ? 28 : 17;
  // Compact soil-anchored root column (never punches out of nearby canyon slopes!)
  trunkPts.push([0, -4.2, 0, baseR * 1.16]);
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const swirl = t * Math.PI * 1.35 * twistDir;
    const cx = Math.cos(leanA) * leanMag * t * t + Math.cos(swirl) * (hero ? 1.45 : 0.8) * Math.sin(t * Math.PI);
    const cz = Math.sin(leanA) * leanMag * t * t + Math.sin(swirl) * (hero ? 1.45 : 0.8) * Math.sin(t * Math.PI);
    const cy = t * H - 1.2;
    const flare = Math.pow(1 - t, 4.2) * 1.45;
    const taper = lerp(1.0, 0.16, Math.pow(t, 0.75));
    trunkPts.push([cx, cy, cz, baseR * (taper + flare)]);
  }

  addTube(bark, trunkPts, hero || giant ? 20 : 11, fluteN, hero || giant ? 0.3 : 0.22, twistAmt, (u, v, fl) => {
    const groove = smoothstep(-0.35, -0.94, fl);
    // Keep sap veins strictly on lower/mid trunk (v < 0.65) so thin upper branches NEVER alias!
    const vein = groove * (1.0 - smoothstep(0.45, 0.72, v));
    const ao = lerp(0.24, 1.0, smoothstep(-0.9, 0.75, fl)) * lerp(0.45, 1.0, smoothstep(0, 0.22, v));
    return [vein, ao, smoothstep(0.06, 0.95, v), 0];
  }, true, 0.1, seed * 0.1);

  const rootN = hero || giant ? 7 : 5;
  for (let r = 0; r < rootN; r++) {
    const a = (r / rootN) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const rLen = baseR * (3.8 + rng() * 1.9);
    const rH = 2.8 + rng() * 2.8;
    const pts = [];
    for (let s = 0; s <= 9; s++) {
      const t = s / 9;
      const dist = lerp(baseR * 0.36, rLen, Math.pow(t, 0.9));
      const y = lerp(rH, -3.5, Math.pow(t, 0.92)) + Math.sin(t * Math.PI) * 1.4;
      pts.push([Math.cos(a) * dist - Math.sin(a) * Math.sin(t * 5 + r) * 0.42, y, Math.sin(a) * dist + Math.cos(a) * Math.sin(t * 5 + r) * 0.42, baseR * lerp(0.46, 0.06, t)]);
    }
    addTube(bark, pts, 7, 3, 0.2, 1.8 * twistDir, (u, v, fl) => [smoothstep(-0.3, -0.9, fl) * (1 - v) * 0.55, lerp(0.32, 0.95, (fl + 1) * 0.5), 0, 0], true, 0.08, r);
  }
  // Tiered scalloped semicircular bracket-mushroom shelves embedded tightly inside lower trunks
  if (hero || giant) {
    const shN = giant ? 5 : 4;
    for (let k = 0; k < shN; k++) {
      const tOn = lerp(0.14, 0.36, (k + rng() * 0.6) / shN);
      const idf = tOn * segs;
      const i0 = Math.min(segs - 1, Math.floor(idf));
      const fr = idf - i0;
      const tx = lerp(trunkPts[i0][0], trunkPts[i0 + 1][0], fr);
      const ty = lerp(trunkPts[i0][1], trunkPts[i0 + 1][1], fr);
      const tz = lerp(trunkPts[i0][2], trunkPts[i0 + 1][2], fr);
      const tr = lerp(trunkPts[i0][3], trunkPts[i0 + 1][3], fr) * 0.45;
      const sa = rng() * Math.PI * 2;
      const rad = (giant ? 0.85 : 0.68) + rng() * 0.34;
      const cx = tx + Math.cos(sa) * tr, cz = tz + Math.sin(sa) * tr;
      const baseV = bark.vCount;
      const cTop = bark.vert(cx, ty + 0.06, cz, 0, 1, 0, 0.5, 0.5, 0.2, 0.65, 0.5, 1.0);
      const cBot = bark.vert(cx, ty - 0.1, cz, 0, -1, 0, 0.5, 0.5, 1.0, 0.4, 0.0, 1.0);
      const fanSegs = 6;
      for (let j = 0; j <= fanSegs; j++) {
        const fa = sa + lerp(-1.15, 1.15, j / fanSegs);
        const rr = rad * (0.8 + 0.2 * Math.sin((j / fanSegs) * Math.PI * 3.0));
        const px = cx + Math.cos(fa) * rr, pz = cz + Math.sin(fa) * rr;
        bark.vert(px, ty + 0.01, pz, Math.cos(fa), 0.7, Math.sin(fa), j / fanSegs, 1, 0.6, 0.85, 1.0, 1.0);
        bark.vert(px, ty - 0.05, pz, Math.cos(fa), -0.6, Math.sin(fa), j / fanSegs, 0, 1.0, 0.75, 0.0, 1.0);
      }
      for (let j = 0; j < fanSegs; j++) {
        const v0 = baseV + 2 + j * 2;
        bark.tri(cTop, v0, v0 + 2);
        bark.tri(cBot, v0 + 3, v0 + 1);
        bark.quad(v0, v0 + 1, v0 + 3, v0 + 2);
      }
    }
  }

  const branchTiers = giant ? 3 : hero ? 3 : 2;
  const canopyTips = [];
  for (let tier = 0; tier < branchTiers; tier++) {
    const tBase = lerp(0.52, 0.88, tier / Math.max(1, branchTiers - 1));
    const bCount = giant ? 6 : hero ? (tier === 0 ? 5 : 4) : (tier === 0 ? 4 : 3);
    for (let b = 0; b < bCount; b++) {
      const tOn = clamp(tBase + (rng() - 0.5) * 0.12, 0.46, 0.96);
      const idf = tOn * segs;
      const i0 = Math.min(segs - 1, Math.floor(idf));
      const fr = idf - i0;
      const ox = lerp(trunkPts[i0][0], trunkPts[i0 + 1][0], fr);
      const oy = lerp(trunkPts[i0][1], trunkPts[i0 + 1][1], fr);
      const oz = lerp(trunkPts[i0][2], trunkPts[i0 + 1][2], fr);
      const orad = lerp(trunkPts[i0][3], trunkPts[i0 + 1][3], fr);

      const ba = (b / bCount) * Math.PI * 2 + tier * 1.15 + (rng() - 0.5) * 0.5;
      const bLen = (giant ? 15.0 + rng() * 6.0 : hero ? 11.2 + rng() * 6.2 : 8.5 + rng() * 5.0) * tallScale * lerp(1.15, 0.72, tier / branchTiers);
      const bPts = [];
      for (let s = 0; s <= 7; s++) {
        const t = s / 7;
        const arc = Math.sin(t * Math.PI * 0.78) * bLen * 0.34 + t * bLen * (0.28 + tier * 0.12);
        const curve = Math.sin(t * 3.1 + b) * 0.8;
        bPts.push([ox + Math.cos(ba) * bLen * t - Math.sin(ba) * curve, oy + arc, oz + Math.sin(ba) * bLen * t + Math.cos(ba) * curve, orad * lerp(0.52, 0.032, Math.pow(t, 0.85))]);
      }
      // aux.x = 0 on upper branches -> ZERO aliased neon striping!
      addTube(bark, bPts, 7, 4, 0.14, 1.8 * twistDir, (u, v, fl) => [0, 0.65 + 0.35 * fl, clamp(tOn + v * 0.2, 0, 1), 0], true);
      const tip = bPts[bPts.length - 1];
      canopyTips.push([tip[0], tip[1], tip[2], ba, tier]);
      const mid = bPts[4];
      canopyTips.push([mid[0], mid[1] + 0.5, mid[2], ba + 0.5, tier]);
      // Subtle twig fork on hero/giant limbs so upper silhouettes never look bare/clipped
      if (hero || giant) {
        const fa = ba + (b % 2 === 0 ? 0.52 : -0.52);
        const fLen = bLen * 0.42;
        const fp = [[mid[0], mid[1], mid[2], mid[3] * 0.7], [mid[0] + Math.cos(fa) * fLen * 0.55, mid[1] + fLen * 0.25, mid[2] + Math.sin(fa) * fLen * 0.55, mid[3] * 0.36], [mid[0] + Math.cos(fa) * fLen, mid[1] + fLen * 0.38, mid[2] + Math.sin(fa) * fLen, 0.025]];
        addTube(bark, fp, 5, 0, 0, 0, () => [0, 0.75, clamp(tOn + 0.12, 0, 1), 0], true);
        canopyTips.push([fp[2][0], fp[2][1], fp[2][2], fa, tier]);
      }

      if (hero) {
        const vp = bPts[2 + Math.floor(rng() * 3)];
        addHangingVine(vines, vp[0], vp[1], vp[2], 5.5 + rng() * 6.5, rng, seed + b * 3.1 + tier);
      }
    }
  }
  const top = trunkPts[trunkPts.length - 1];
  canopyTips.push([top[0], top[1] + 0.9, top[2], 0, branchTiers]);

  // Cohesive lush canopy fronds (lower tier has subtle deep orchid-plum underside bioluminescence; upper crowns harmonize into emerald-olive!)
  for (const [tx, ty, tz, ba, tier] of canopyTips) {
    const fCount = giant ? 16 : hero ? 14 : 11;
    for (let f = 0; f < fCount; f++) {
      const a = ba + (f / fCount) * Math.PI * 2 + (rng() - 0.5) * 0.4;
      const elev = 0.08 + rng() * 0.42 + (f % 2) * 0.2;
      const len = (giant ? 7.2 + rng() * 3.2 : hero ? 5.8 + rng() * 3.2 : 4.8 + rng() * 2.8) * Math.pow(tallScale, 0.5);
      const wid = (giant ? 2.2 : 1.7) + rng() * 0.85;
      const droop = 0.36 + rng() * 0.32;
      // Smooth tier-driven coloring (NO patchy random magenta/yellow polka crowns in aerial view!)
      const aw = tier === 0 ? 0.45 + rng() * 0.22 : rng() * 0.18;
      addFrond(leaves, tx, ty + (f % 3) * 0.65, tz, Math.cos(a), elev, Math.sin(a), len, wid, droop, (rng() - 0.5) * 0.55, 5, aw, 0);
    }
  }

  bark.recomputeNormals();
  leaves.recomputeNormals();
  vines.recomputeNormals();
  return { bark: bark.bake(), leaves: leaves.bake(), vines: vines.bake() };
}

export function buildStoneArch(span, height, thickness, seed) {
  const rng = makeRng(seed);
  const mb = new MeshBuilder();
  const vines = new MeshBuilder();
  // Monumental stratified volcanic stone bridge with flared piers, flat-ish mossy deck & soffit stalactites
  const segs = 78;
  const pts = [];
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const x = (t - 0.5) * span;
    const archCurve = Math.pow(Math.sin(t * Math.PI), 0.58);
    const strataStep = Math.sin(t * Math.PI * 10.0 + seed) * 0.34 + (t - 0.5) * 1.5 * (seed > 15 ? -1 : 1);
    const y = archCurve * height - 7.8 + Math.sin(t * Math.PI * 3.0 + seed) * 0.65 + strataStep;
    const z = Math.sin(t * Math.PI * 2.0 + seed * 0.5) * 2.1;
    const cragMod = 0.74 + 0.44 * ridged2(t * 9.5 + seed, seed * 0.4, 4);
    const r = thickness * lerp(2.45, 0.96, Math.sin(t * Math.PI)) * cragMod;
    pts.push([x, y, z, r]);
  }
  const startV = mb.vCount;
  addTube(mb, pts, 48, 12, 0.24, 1.0, (u, v, fl, py, dx, dy) => {
    const ao = lerp(0.24, 1.0, smoothstep(-0.85, 0.85, fl)) * lerp(0.44, 1.0, clamp(dy * 0.5 + 0.5, 0, 1));
    return [0, ao, smoothstep(0.08, 0.68, dy), 1.0];
  }, true, 0.88, seed * 0.3);
  // Subtle angular strata shelf flattening on top & fractured horizontal facets along sides
  for (let k = startV; k < mb.vCount; k++) {
    const vi = k * VSTRIDE;
    const vx = mb.v[vi], vy = mb.v[vi + 1], vz = mb.v[vi + 2];
    const stepY = Math.round(vy * 0.65) / 0.65;
    mb.v[vi + 1] = lerp(vy, stepY, 0.16);
    const sideStrata = Math.sin(vy * 1.85 + vx * 0.25 + seed) * 0.36;
    mb.v[vi + 2] = vz + sideStrata * (Math.abs(mb.v[vi + 5]) + 0.2);
  }
  // Overhanging fractured pier buttress boulders & soffit stalactites
  for (let k = 0; k < 12; k++) {
    const flank = k < 6 ? lerp(0.16, 0.40, k / 5) : lerp(0.60, 0.84, (k - 6) / 5);
    const p = pts[clamp(Math.floor(flank * segs), 0, segs)];
    const stLen = 1.6 + rng() * 2.4;
    addTube(mb, [
      [p[0] + (rng() - 0.5) * 1.8, p[1] - p[3] * 0.40, p[2] + (rng() - 0.5) * 1.6, 0.78 + rng() * 0.48],
      [p[0] + (rng() - 0.5) * 1.8, p[1] - p[3] * 0.40 - stLen, p[2] + (rng() - 0.5) * 1.6, 0.14 + rng() * 0.08],
    ], 7, 4, 0.26, 0.8, () => [0, 0.40, 0.1, 1.0], true, 0.45, k + seed);
  }
  // Lush leafy rainforest lianas draping across both sides of the arch opening + fern crest tufts
  for (let k = 0; k < 28; k++) {
    const flank = k < 14 ? lerp(0.14, 0.46, k / 13) : lerp(0.54, 0.86, (k - 14) / 13);
    const p = pts[clamp(Math.floor(flank * segs), 0, segs)];
    const vLen = 2.8 + rng() * 4.8;
    const zOff = (rng() - 0.5) * p[3] * 1.05;
    addHangingVine(vines, p[0], p[1] - p[3] * 0.58, p[2] + zOff, vLen, rng, k * 2.1 + seed);
  }
  mb.recomputeNormals();
  vines.recomputeNormals();
  return { stone: mb.bake(), vines: vines.bake() };
}

// ---------- STRATIFIED CANTILEVERED CLIFF LEDGE (breaks up bare U-shaped canyon walls!) ----------
export function buildCliffShelf(seed) {
  const rng = makeRng(seed);
  const stone = new MeshBuilder();
  const flora = new MeshBuilder();
  const base = buildRockOverhang(seed + 41);
  for (let k = 0; k < base.vertices.length; k += VSTRIDE) {
    const vy = base.vertices[k + 1];
    const flatY = vy > 0 ? vy * 0.34 : vy * 2.15;
    stone.vert(base.vertices[k] * 2.45, flatY * 1.15, base.vertices[k + 2] * 1.65, base.vertices[k + 3], base.vertices[k + 4], base.vertices[k + 5], base.vertices[k + 6], base.vertices[k + 7], 0, base.vertices[k + 9], clamp(vy * 0.8 + 0.25, 0, 1), 1.0);
  }
  for (let k = 0; k < base.indices.length; k++) stone.i.push(base.indices[k]);
  // Lush fern fronds crowning the overhanging shelf edge
  for (let k = 0; k < 12; k++) {
    const fx = lerp(-2.0, 2.0, k / 11) + (rng() - 0.5) * 0.35;
    const fz = (rng() - 0.5) * 1.4;
    const a = rng() * Math.PI * 2;
    addFrond(flora, fx, 0.28, fz, Math.cos(a), 0.32 + rng() * 0.36, Math.sin(a), 1.15 + rng() * 0.65, 0.34, 0.62, (rng() - 0.5) * 0.3, 4, k % 3 === 0 ? 1.55 : 0.3, 0);
  }
  stone.recomputeNormals();
  flora.recomputeNormals();
  return { stone: stone.bake(), flora: flora.bake() };
}

// ---------- GNARLED MOSSY FALLEN RAINFOREST LOG ----------
export function buildFallenLog(seed) {
  const rng = makeRng(seed);
  const bark = new MeshBuilder();
  const pts = [];
  for (let s = 0; s <= 12; s++) {
    const t = s / 12;
    pts.push([lerp(-3.8, 3.8, t), Math.sin(t * Math.PI) * 0.22 + (rng() - 0.5) * 0.08, Math.sin(t * 3.2) * 0.36, lerp(0.68, 0.44, t)]);
  }
  addTube(bark, pts, 12, 6, 0.16, 1.4, (u, v, fl) => [smoothstep(-0.4, -0.95, fl) * 0.35, lerp(0.32, 0.95, (fl + 1) * 0.5), 0, 0], true, 0.14, seed);
  // Bracket shelf mushrooms sprouting along the damp side
  for (let k = 0; k < 4; k++) {
    const p = pts[2 + k * 2];
    addBox(bark, p[0], p[1] + 0.15, p[2] + p[3] * 0.85, 0.68, 0.10, 0.48, 0, rng() * 0.4, 0, 0.4, 0.85, 0.8, 1.0, 0.82);
  }
  bark.recomputeNormals();
  return bark.bake();
}

// ---------- FLOATING WATER-LILY & GLOWING RIVER LOTUS ----------
export function buildWaterLily(seed) {
  const rng = makeRng(seed);
  const mb = new MeshBuilder();
  // 3 notched floating dark-jade lily pads
  for (let p = 0; p < 3; p++) {
    const px = p === 0 ? 0 : (p === 1 ? 0.82 : -0.76);
    const pz = p === 0 ? 0 : (p === 1 ? 0.42 : -0.34);
    const rad = p === 0 ? 0.68 : 0.46 + rng() * 0.14;
    const base = mb.vCount;
    const c = mb.vert(px, 0.03, pz, 0, 1, 0, 0.5, 0.5, 0.2, 0.85, 0.4, 1.82);
    const segs = 12;
    for (let j = 0; j <= segs; j++) {
      const a = lerp(0.22, Math.PI * 2 - 0.22, j / segs) + p * 1.9;
      mb.vert(px + Math.cos(a) * rad, 0.045, pz + Math.sin(a) * rad, 0, 1, 0, 0.5 + Math.cos(a) * 0.45, 0.5 + Math.sin(a) * 0.45, 0.8, 0.92, 0.65, 1.82);
    }
    for (let j = 0; j < segs; j++) mb.tri(c, base + 1 + j, base + 2 + j);
  }
  // Delicate glowing lotus flower on main pad
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    addFrond(mb, 0, 0.06, 0, Math.cos(a), 0.72, Math.sin(a), 0.42, 0.16, 0.36, 0.1, 4, 2.0, 0.3);
  }
  mb.recomputeNormals();
  return mb.bake();
}

// ---------- GROUNDED CRAGGY BASALT BOULDER (zero floating mushroom discs!) ----------
export function buildRockOverhang(seed) {
  const mb = new MeshBuilder();
  const stacks = 18, slices = 20;
  for (let i = 0; i <= stacks; i++) {
    const v = i / stacks;
    const phi = v * Math.PI;
    const yRaw = Math.cos(phi);
    const sinP = Math.sin(phi);
    for (let j = 0; j <= slices; j++) {
      const u = j / slices;
      const th = u * Math.PI * 2;
      const nx = sinP * Math.cos(th), nz = sinP * Math.sin(th);
      const n1 = ridged2(nx * 2.2 + seed * 0.17, nz * 2.2 + yRaw * 2.8, 3);
      const n2 = fbm2(nx * 4.5 - seed, nz * 4.5 + yRaw * 3.5, 2) * 0.18;
      const rad = 0.72 + n1 * 0.48 + n2;
      mb.vert(nx * rad * 1.28, yRaw * rad * 0.88, nz * rad * 1.08, nx, yRaw, nz, u * 2, v * 2, 0, lerp(0.32, 1.0, yRaw * 0.5 + 0.5), clamp(yRaw, 0, 1), 1.0);
    }
  }
  const stride = slices + 1;
  for (let i = 0; i < stacks; i++) {
    for (let j = 0; j < slices; j++) {
      const a = i * stride + j;
      mb.quad(a, a + 1, a + stride + 1, a + stride);
    }
  }
  mb.recomputeNormals();
  return mb.bake();
}

// Grounded glowing translucent crystal cluster outcrop (for arch ledges & riverbank hero focal points!)
export function buildCrystalOutcrop(seed) {
  const rng = makeRng(seed);
  const rock = new MeshBuilder();
  const crys = new MeshBuilder();
  const b = buildRockOverhang(seed + 13);
  for (let k = 0; k < b.vertices.length; k += VSTRIDE) {
    rock.vert(b.vertices[k] * 0.85, b.vertices[k + 1] * 0.52 - 0.18, b.vertices[k + 2] * 0.85, b.vertices[k + 3], b.vertices[k + 4], b.vertices[k + 5], b.vertices[k + 6], b.vertices[k + 7], b.vertices[k + 8], b.vertices[k + 9], b.vertices[k + 10], b.vertices[k + 11]);
  }
  for (let k = 0; k < b.indices.length; k++) rock.i.push(b.indices[k]);
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + rng() * 0.45;
    const rad0 = k === 0 ? 0.08 : 0.35 + rng() * 0.42;
    const len = k === 0 ? 2.55 : 1.15 + rng() * 1.15;
    const thick = k === 0 ? 0.28 : 0.13 + rng() * 0.12;
    addCrystalCluster(crys, Math.cos(a) * rad0, -0.1, Math.sin(a) * rad0, Math.cos(a) * (k === 0 ? 0.14 : 0.45), 0.92, Math.sin(a) * (k === 0 ? 0.14 : 0.45), len, thick, k % 3 === 0 ? 0.22 : 0.94);
  }
  crys.recomputeNormals();
  return { rock: rock.bake(), crystals: crys.bake() };
}

// ---------- LEVITATING CRYSTALLINE BOULDER (fractured volcanic island + socketed geode crystals + root tendrils!) ----------
function addCrystalCluster(mb, ox, oy, oz, dx, dy, dz, len, rad, aw = 1.0) {
  let fx = dx, fy = dy, fz = dz;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, ry = 0, rz = fx;
  const rl = Math.hypot(rx, rz);
  if (rl < 0.01) { rx = 1; rz = 0; } else { rx /= rl; rz /= rl; }
  const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;

  const sides = 6;
  const baseIdx = mb.vCount;
  const midLen = len * 0.72;
  const tip = mb.vert(ox + fx * len, oy + fy * len, oz + fz * len, fx, fy, fz, 0.5, 1.0, 1.0, 1.0, 1.0, aw);
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const nx = rx * ca + ux * sa, ny = ry * ca + uy * sa, nz = rz * ca + uz * sa;
    // Deep recessed dark root base -> translucent refractive mid -> bright crystal termination
    mb.vert(ox - fx * 0.18 + nx * rad, oy - fy * 0.18 + ny * rad, oz - fz * 0.18 + nz * rad, nx, ny, nz, k / sides, 0.0, 0.25, 0.4, 0.08, aw);
    mb.vert(ox + fx * midLen + nx * rad * 0.7, oy + fy * midLen + ny * rad * 0.7, oz + fz * midLen + nz * rad * 0.7, nx, ny, nz, k / sides, 0.72, 0.9, 0.9, 0.72, aw);
  }
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    const b0 = baseIdx + 1 + k * 2, m0 = b0 + 1, b1 = baseIdx + 1 + k1 * 2, m1 = b1 + 1;
    mb.quad(b0, b1, m1, m0);
    mb.tri(m0, m1, tip);
  }
}

export function buildCrystalBoulder(seed, variant = 0) {
  const rng = makeRng(seed);
  const rock = new MeshBuilder();
  const crys = new MeshBuilder();
  const stacks = 24, slices = 24;
  // 3 distinct floating rainforest islet profiles: 0=wide terraced mesa, 1=slender spire, 2=jagged twin-keel shard
  const wScale = variant === 0 ? 1.38 : variant === 1 ? 0.78 : 1.08;
  const hDown = variant === 0 ? 1.65 : variant === 1 ? 2.85 : 2.25;
  const hUp = variant === 0 ? 0.65 : variant === 1 ? 0.95 : 0.78;
  for (let i = 0; i <= stacks; i++) {
    const v = i / stacks;
    const phi = v * Math.PI;
    const cy = Math.cos(phi);
    const y = cy > 0 ? Math.pow(cy, variant === 0 ? 0.48 : 0.72) * hUp : -Math.pow(-cy, 0.94) * hDown;
    const sp = Math.sin(phi);
    for (let j = 0; j <= slices; j++) {
      const u = j / slices;
      const th = u * Math.PI * 2;
      const nx = sp * Math.cos(th), nz = sp * Math.sin(th);
      const n = ridged2(nx * 3.4 + seed * 0.31, nz * 3.4 + cy * 3.1, 4);
      const crag = fbm2(nx * 6.0 - seed, nz * 6.0 + cy * 4.2, 3);
      const strata = Math.sin(cy * 11.0 + n * 2.8) * 0.12;
      const keelBias = variant === 2 ? Math.sin(th * 2.0 + seed) * 0.22 * (1 - Math.abs(cy)) : 0;
      const taper = cy < 0 ? lerp(1.04, 0.18, Math.pow(-cy, 0.9)) : 1.10;
      const r = (0.56 + n * 0.74 + (crag - 0.5) * 0.34 + strata + keelBias) * taper * wScale;
      rock.vert(nx * r, y + (cy > 0 ? (n - 0.45) * 0.42 : 0), nz * r * (variant === 2 ? 0.82 : 1.0), nx, cy, nz, u, v, 0.0, lerp(0.24, 1.0, n * 0.72 + (1 - v) * 0.28), smoothstep(0.18, 0.74, cy), 0);
    }
  }
  const stride = slices + 1;
  for (let i = 0; i < stacks; i++) {
    for (let j = 0; j < slices; j++) {
      const a = i * stride + j;
      rock.quad(a, a + 1, a + stride + 1, a + stride);
    }
  }
  const addSpray = (ox, oy, oz, dx, dy, dz, len, rad, tint) => {
    addCrystalCluster(crys, ox, oy, oz, dx, dy, dz, len, rad, tint);
    for (let s = 0; s < 2; s++) {
      const ang = s * 2.1 + rng() * 0.8;
      const jx = Math.cos(ang) * 0.28, jz = Math.sin(ang) * 0.28;
      addCrystalCluster(crys, ox + jx * 0.38, oy + 0.06, oz + jz * 0.38, dx + jx, dy, dz + jz, len * (0.48 + rng() * 0.28), rad * (0.58 + rng() * 0.22), clamp(tint + (s === 0 ? -0.15 : 0.15), 0.12, 1.0));
    }
  };
  addSpray(0.06, -hDown * 0.56, -0.04, 0.08, -0.98, -0.06, variant === 1 ? 1.85 : 1.42, variant === 1 ? 0.16 : 0.18, 0.96);
  if (variant !== 1) {
    addSpray(-0.34 * wScale, -hDown * 0.44, 0.18, -0.32, -0.9, 0.22, 1.02, 0.12, 0.72);
    addSpray(0.36 * wScale, -hDown * 0.42, 0.12, 0.38, -0.85, 0.18, 0.94, 0.11, 0.26);
  }
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + rng() * 0.55;
    const dy = k % 2 === 0 ? -0.45 - rng() * 0.32 : 0.28 + rng() * 0.26;
    const r0 = (0.48 + rng() * 0.24) * wScale;
    addSpray(Math.cos(a) * r0, -0.08 + dy * 0.38, Math.sin(a) * r0, Math.cos(a), dy, Math.sin(a), 0.62 + rng() * 0.38, 0.075 + rng() * 0.048, k % 3 === 0 ? 0.22 : 0.92);
  }
  // Gnarled curved aerial rootlets tucked cleanly inside rock keel + 3 small detached orbiting levitating pebbles!
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    const r0 = (0.30 + rng() * 0.32) * wScale;
    const rPts = [];
    const rLen = 1.15 + rng() * 0.95;
    for (let s = 0; s <= 6; s++) {
      const t = s / 6;
      rPts.push([Math.cos(a) * r0 + Math.sin(t * 4.8 + k) * 0.16, lerp(-0.1, -hDown * 0.58 - rLen, t), Math.sin(a) * r0 + Math.cos(t * 4.0 + k) * 0.16, lerp(0.11, 0.042, t)]);
    }
    addTube(rock, rPts, 5, 0, 0, 0, () => [0, 0.44, 0.40, 0], true);
  }
  // 3 small faceted craggy volcanic rock shards orbiting the floating islet (zero cube primitives!)
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + seed;
    const rr = (1.48 + rng() * 0.48) * wScale;
    const ry = lerp(-hDown * 0.58, 0.25, rng());
    const sz = 0.14 + rng() * 0.14;
    addCrystalCluster(rock, Math.cos(a) * rr, ry, Math.sin(a) * rr, Math.cos(a) * 0.4, 0.85, Math.sin(a) * 0.4, sz * 2.4, sz * 0.85, 0.0);
  }
  rock.recomputeNormals();
  crys.recomputeNormals();
  return { rock: rock.bake(), crystals: crys.bake() };
}

// ---------- GIANT MUSHROOM (organic fibrous curved stalk + ruffled translucent cap + deep gills!) ----------
export function buildGiantMushroom(seed, variant = 0) {
  const rng = makeRng(seed);
  const mb = new MeshBuilder();
  const h = 3.2 + rng() * 2.2 + variant * 0.9;
  const leanX = (rng() - 0.5) * 1.15;
  const leanZ = (rng() - 0.5) * 1.15;
  const capR = 1.85 + rng() * 1.05;

  const sPts = [];
  for (let s = 0; s <= 12; s++) {
    const t = s / 12;
    sPts.push([
      leanX * t * t + Math.sin(t * Math.PI * 1.2) * 0.28,
      lerp(-0.45, h, t),
      leanZ * t * t + Math.cos(t * Math.PI) * 0.12,
      lerp(0.52, 0.19, Math.pow(t, 0.68)) * (1 + Math.pow(1 - t, 3.2) * 0.45),
    ]);
  }
  addTube(mb, sPts, 14, 7, 0.08, 1.8, (u, v) => [0.22 * smoothstep(0.58, 1.0, v), lerp(0.28, 0.95, smoothstep(0, 0.45, v)), 0, 0], false);

  const top = sPts[sPts.length - 1];
  const rings = 22, slices = 72;
  const waveFreq = variant === 1 ? 8 : 6;
  const capStart = mb.vCount;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    for (let j = 0; j <= slices; j++) {
      const u = j / slices;
      const th = u * Math.PI * 2;
      const ruffle = Math.sin(th * waveFreq + seed) * 0.11 * t * t + Math.sin(th * (waveFreq * 2 - 1)) * 0.04 * t * t;
      const rad = Math.pow(t, 0.88) * capR * (1 + ruffle * 0.22);
      const dome = Math.cos(t * Math.PI * 0.56) * capR * (variant === 0 ? 0.52 : 0.34);
      const lip = Math.pow(t, 3.5) * -0.18;
      const y = top[1] + dome - 0.1 + ruffle + lip;
      mb.vert(top[0] + Math.cos(th) * rad, y, top[2] + Math.sin(th) * rad, Math.cos(th) * t, 1 - t * 0.65, Math.sin(th) * t, Math.cos(th) * t * 0.5 + 0.5, Math.sin(th) * t * 0.5 + 0.5, 0, lerp(0.84, 1.0, t), t, 1.0);
    }
  }
  const stride = slices + 1;
  for (let r = 0; r < rings; r++) {
    for (let j = 0; j < slices; j++) {
      const a = capStart + r * stride + j;
      mb.quad(a, a + 1, a + stride + 1, a + stride);
    }
  }
  const gStart = mb.vCount;
  for (let r = 0; r <= 8; r++) {
    const t = lerp(0.08, 1.0, r / 8);
    for (let j = 0; j <= slices; j++) {
      const u = j / slices;
      const th = u * Math.PI * 2;
      const ruffle = Math.sin(th * waveFreq + seed) * 0.11 * t * t + Math.sin(th * (waveFreq * 2 - 1)) * 0.04 * t * t;
      const rad = Math.pow(t, 0.88) * capR * (1 + ruffle * 0.22);
      const domeEnd = Math.cos(Math.PI * 0.56) * capR * (variant === 0 ? 0.52 : 0.34) - 0.28;
      const rib = Math.sin(th * 34) * 0.085 * (1 - t * 0.18) * Math.sin(t * Math.PI);
      const y = top[1] + lerp(-0.08, domeEnd, t) + Math.sin(t * Math.PI) * 0.2 + ruffle + rib;
      mb.vert(top[0] + Math.cos(th) * rad, y, top[2] + Math.sin(th) * rad, 0, -1, 0, u, t, 1.0 - t * 0.18, 1.0, 1.0 - t, 2.0);
    }
  }
  for (let r = 0; r < 8; r++) {
    for (let j = 0; j < slices; j++) {
      const a = gStart + r * stride + j;
      mb.quad(a, a + stride, a + stride + 1, a + 1);
    }
  }
  mb.recomputeNormals();
  return mb.bake();
}

// ---------- EXOTIC ALIEN FLOWER (grounded basal leaf tuft + cupped curved translucent orchid petals!) ----------
export function buildExoticFlower(seed) {
  const rng = makeRng(seed);
  const mb = new MeshBuilder();
  const h = 1.05 + rng() * 0.65;
  // Grounded basal leaf rosette so flower NEVER looks like a stick poking out of bare rock!
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + rng() * 0.5;
    addFrond(mb, 0, -0.06, 0, Math.cos(a), 0.38, Math.sin(a), 0.68, 0.2, 0.58, 0.15, 3, 0.25, 0);
  }
  addTube(mb, [[0, -0.18, 0, 0.065], [0.06, h * 0.45, 0.04, 0.048], [0.1, h * 0.82, 0.07, 0.04], [0.12, h, 0.08, 0.07]], 6, 0, 0, 0, (u, v) => [0.2, lerp(0.25, 0.9, v), 0.25, 0], false);
  const petals = 6;
  for (let k = 0; k < petals; k++) {
    const a = (k / petals) * Math.PI * 2 + (rng() - 0.5) * 0.14;
    addFrond(mb, 0.12, h, 0.08, Math.cos(a), 0.96 + (k % 2) * 0.22, Math.sin(a), 0.68 + rng() * 0.18, 0.26, 0.72, 0.18, 5, 2.0, 0.3);
    const sa = a + Math.PI / petals;
    addTube(mb, [[0.12, h, 0.08, 0.018], [0.12 + Math.cos(sa) * 0.13, h + 0.3, 0.08 + Math.sin(sa) * 0.13, 0.011]], 4, 0, 0, 0, () => [1, 1, 1, 3], true);
    addLanternPod(mb, 0.12 + Math.cos(sa) * 0.13, h + 0.37, 0.08 + Math.sin(sa) * 0.13, 0.036, 0.075);
  }
  mb.recomputeNormals();
  return mb.bake();
}

export function buildGroundCover(seed, broad = false) {
  const rng = makeRng(seed);
  const mb = new MeshBuilder();
  const count = broad ? 8 : 10;
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    const len = broad ? 0.95 + rng() * 0.65 : 1.05 + rng() * 0.72;
    const elev = broad ? 0.52 + rng() * 0.45 : 0.44 + rng() * 0.58;
    const wid = broad ? 0.52 + rng() * 0.18 : 0.33 + rng() * 0.15;
    const aw = broad ? 1.55 + (k % 2) * 0.2 : 1.0 + (k % 3) * 0.18;
    addFrond(mb, 0, -0.08, 0, Math.cos(a), elev, Math.sin(a), len, wid, broad ? 0.48 : 0.58 + rng() * 0.22, (rng() - 0.5) * 0.35, 5, aw, 0);
  }
  // Upright central fiddlehead crown tuft closes the hollow rosette center hole!
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + rng() * 0.4;
    addFrond(mb, 0, -0.04, 0, Math.cos(a) * 0.45, 1.0, Math.sin(a) * 0.45, 0.48, 0.22, 0.32, 0.18, 3, broad ? 1.55 : 1.05, 0);
  }
  mb.recomputeNormals();
  return mb.bake();
}

// ---------- HERO SET PIECE #1: OVERGROWN CRASHED SPACECRAFT (high-detail weathered scout + snapped debris + contour-wrapping roots!) ----------
export function buildSpacecraft() {
  const hull = new MeshBuilder();
  const growth = new MeshBuilder();
  const rng = makeRng(9021);

  const stations = [
    [-9.1, 0.16, 0.13, -0.24],
    [-8.0, 0.48, 0.30, -0.18],
    [-6.6, 0.94, 0.54, -0.10],
    [-5.0, 1.48, 0.86, 0.04],
    [-3.4, 1.92, 1.18, 0.24],
    [-1.8, 2.24, 1.38, 0.38],
    [-0.2, 2.46, 1.42, 0.34],
    [1.8, 2.54, 1.38, 0.24],
    [4.0, 2.34, 1.24, 0.12],
    [6.0, 1.92, 1.02, 0.02],
    [7.5, 1.48, 0.82, -0.05],
  ];
  const prof = [];
  const pN = 28;
  for (let j = 0; j <= pN; j++) {
    const a = (j / pN) * Math.PI * 2;
    const sx = Math.sin(a), cy = Math.cos(a);
    const chineY = cy > 0 ? Math.pow(cy, 0.86) : -Math.pow(-cy, 0.70) * 0.92;
    prof.push([Math.sign(sx) * Math.pow(Math.abs(sx), 0.84), chineY]);
  }
  for (let s = 0; s < stations.length; s++) {
    const [z, w, h, yOff] = stations[s];
    const v = s / (stations.length - 1);
    for (let j = 0; j < prof.length; j++) {
      const px = prof[j][0] * w, py = prof[j][1] * h + yOff;
      const isGlass = s >= 3 && s <= 6 && prof[j][1] > 0.60;
      hull.vert(px, py, z, prof[j][0], prof[j][1], 0, j / (prof.length - 1), v, isGlass ? 1.0 : 0.0, 1.0, Math.max(0, prof[j][1]), isGlass ? 2.0 : 0.0);
    }
  }
  const stride = prof.length;
  for (let s = 0; s < stations.length - 1; s++) {
    for (let j = 0; j < prof.length - 1; j++) {
      const a = s * stride + j;
      hull.quad(a, a + stride, a + stride + 1, a + 1);
    }
  }
  const noseId = hull.vert(0, -0.22, -9.35, 0, 0, -1, 0.5, 0, 0, 0.9, 0, 1.0);
  for (let j = 0; j < prof.length - 1; j++) hull.tri(j + 1, j, noseId);
  const rearBase = (stations.length - 1) * stride;
  const rearId = hull.vert(0, 0, 7.65, 0, 0, 1, 0.5, 1, 0, 0.6, 0, 1.0);
  for (let j = 0; j < prof.length - 1; j++) hull.tri(rearBase + j, rearBase + j + 1, rearId);

  // Flush molded dorsal spine ridge (zero stray canopy mullions!)
  addBox(hull, 0, 1.46, 2.2, 0.88, 0.42, 5.4, -0.04, 0, 0, 0, 0.82, 0.85, 1.0, 0.52);
  addBox(hull, 0, 1.62, 2.4, 0.48, 0.28, 3.8, -0.02, 0, 0, 0, 0.72, 0.8, 0.0, 0.44);
  // Nose sensor probe boom & armored cheek intakes (tucked solidly to nose ring!)
  addTube(hull, [[0, -0.22, -8.8, 0.16], [0, -0.22, -9.85, 0.04]], 8, 0, 0, 0, () => [0, 0.75, 0.2, 1.0], true);
  for (const side of [-1, 1]) {
    addBox(hull, side * 1.98, -0.04, -1.6, 0.72, 0.62, 2.8, 0, -side * 0.14, side * 0.12, 0, 0.68, 0.5, 1.0, 0.74);
    addBox(hull, side * 2.0, -0.04, -3.02, 0.58, 0.46, 0.22, 0, -side * 0.14, side * 0.12, 0, 0.12, 0.0, 1.0, 0.9);
  }
  // Wide-set canted twin tail fins mounted cleanly onto engine nacelle booms
  addBox(hull, -3.28, 1.68, 5.2, 0.18, 1.95, 2.6, 0.36, 0, 0.54, 0, 0.9, 0.45, 0.0, 0.36);
  addBox(hull, 3.28, 1.48, 5.3, 0.18, 1.62, 2.3, 0.40, 0.08, -0.60, 0, 0.9, 0.45, 0.0, 0.40);
  // Hull plating fragments tucked snugly on impact berm (no floating grey triangle poking through soil!)
  addBox(hull, 4.9, -1.15, 1.6, 1.5, 0.16, 2.0, -0.06, -0.45, -0.08, 0, 0.62, 0.5, 1.0, 0.72);

  // Swept beveled delta wings (starboard buckled!)
  const addWing = (side, droop) => {
    const base = hull.vCount;
    const y0 = 0.05, y1 = -0.35 + droop * 2.2;
    const x0 = side * 1.9, x1 = side * (side > 0 ? 7.4 : 6.4);
    const zLE0 = -2.2, zTE0 = 5.0, zLE1 = 2.6, zTE1 = 5.6;
    const th0 = 0.44, th1 = 0.14;
    const pts = [
      [x0, y0 + th0, zLE0], [x1, y1 + th1, zLE1], [x1, y1 + th1, zTE1], [x0, y0 + th0, zTE0],
      [x0, y0 - th0, zLE0], [x1, y1 - th1, zLE1], [x1, y1 - th1, zTE1], [x0, y0 - th0, zTE0],
    ];
    for (let k = 0; k < pts.length; k++) hull.vert(pts[k][0], pts[k][1], pts[k][2], 0, k < 4 ? 1 : -1, 0, k & 1, (k >> 1) & 1, 0, 0.95, k < 4 ? 1.0 : 0.0, 0.0);
    if (side > 0) {
      hull.quad(base, base + 3, base + 2, base + 1); hull.quad(base + 4, base + 5, base + 6, base + 7);
      hull.quad(base, base + 1, base + 5, base + 4); hull.quad(base + 2, base + 3, base + 7, base + 6);
      hull.quad(base + 1, base + 2, base + 6, base + 5);
    } else {
      hull.quad(base, base + 1, base + 2, base + 3); hull.quad(base + 4, base + 7, base + 6, base + 5);
      hull.quad(base, base + 4, base + 5, base + 1); hull.quad(base + 2, base + 6, base + 7, base + 3);
      hull.quad(base + 1, base + 5, base + 6, base + 2);
    }
    addBox(hull, x1, y1, (zLE1 + zTE1) * 0.5, 0.34, 0.68, 2.4, 0, 0, side * 0.22, 0, 0.85, 0.4, 1.0, 0.65);
  };
  addWing(-1, -0.35);
  addWing(1, 0.08);

  // Heavy double-walled armored nacelles with recessed radial stator blades + turbine hub cone
  for (const side of [-1, 1]) {
    const nx = side * 3.15, ny = 0.28;
    addTube(hull, [[nx, ny, 1.32, 0.86], [nx, ny, 4.2, 1.04], [nx, ny, 6.5, 0.96], [nx, ny, 7.45, 0.78]], 24, 0, 0, 0, () => [0, 0.88, 0.4, 1.0], false);
    addTube(hull, [[nx, ny, 7.45, 0.72], [nx, ny, 6.0, 0.52]], 24, 0, 0, 0, () => [0, 0.14, 0.0, 1.0], true);
    if (side === -1) {
      const rPts = [];
      for (let k = 0; k <= 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        rPts.push([nx + Math.cos(a) * 0.38, ny + Math.sin(a) * 0.38, 6.26, 0.075]);
      }
      addTube(hull, rPts, 6, 0, 0, 0, () => [1, 1, 1, 3.0], false);
    }
    addTube(hull, [[nx, ny, 1.32, 0.86], [nx, ny, 1.30, 0.68], [nx, ny, 2.08, 0.48]], 24, 0, 0, 0, () => [0, 0.20, 0.0, 1.0], true);
    addTube(hull, [[nx, ny, 1.56, 0.05], [nx, ny, 1.98, 0.22]], 10, 0, 0, 0, () => [0, 0.24, 0.1, 1.0], true);
    for (let b = 0; b < 10; b++) {
      const ba = (b / 10) * Math.PI * 2;
      addBox(hull, nx + Math.cos(ba) * 0.35, ny + Math.sin(ba) * 0.35, 1.84, 0.50, 0.05, 0.12, 0.28, 0, ba, 0, 0.18, 0, 1.0, 0.9);
    }
  }
  // Comms mast antenna, sheared landing-gear strut & grounded torn wing debris field
  addTube(hull, [[0.42, 1.72, 2.8, 0.055], [0.58, 2.85, 3.2, 0.015]], 5, 0, 0, 0, () => [0, 0.5, 0, 1.0], true);
  addBox(hull, -5.6, -1.28, 3.6, 1.65, 0.18, 2.35, 0.14, 0.62, 0.28, 0, 0.55, 0.4, 1.0, 0.72);
  addBox(hull, 5.6, -1.10, 0.8, 1.4, 0.16, 1.95, -0.10, -0.52, -0.18, 0, 0.58, 0.4, 1.0, 0.68);
  addTube(hull, [[-3.8, -0.65, -1.8, 0.12], [-4.8, -2.55, -2.2, 0.08]], 6, 0, 0, 0, () => [0, 0.42, 0.2, 1.0], true);
  addBox(hull, -4.9, -2.52, -2.25, 0.72, 0.36, 0.88, 0.12, 0.4, 0.35, 0, 0.32, 0.1, 1.0, 0.82);
  // Subtle curled translucent pilot headrest silhouette visible behind dark canopy glass
  addBox(hull, 0, 0.82, -1.35, 0.62, 0.78, 0.24, -0.22, 0, 0, 0, 0.22, 0, 1.0, 0.76);
  // Exposed dark scorched hull rib plates breaking up starboard wing-root seam
  for (let k = 0; k < 3; k++) {
    addBox(hull, 2.15 + k * 0.42, 0.48 - k * 0.06, 0.6 + k * 0.85, 0.38, 0.16, 0.88, 0.08, -0.28, -0.14, 0, 0.26, 0.1, 1.0, 0.82);
  }

  // Thick gnarled rainforest roots & moss-draped tendrils gripping snugly over fuselage & wings
  for (let r = 0; r < 7; r++) {
    const zStart = 0.2 + r * 1.0;
    const side = r % 2 === 0 ? 1 : -1;
    const pts = [];
    for (let s = 0; s <= 10; s++) {
      const t = s / 10;
      const a = lerp(0.32, 1.95, t) * side;
      pts.push([Math.sin(a) * 2.58, Math.cos(a) * 1.48 - 0.12 - t * 0.62, zStart + Math.sin(t * 5.0 + r) * 0.28, lerp(0.16, 0.042, t)]);
    }
    addTube(growth, pts, 6, 3, 0.12, 1.8, (u, v, fl) => [0, lerp(0.36, 0.84, (fl + 1) * 0.5), 0, 0], true, 0.08, r);
  }
  // Small feathered creeping fern tufts along rear wing root seam only (zero nose/wingtip clutter!)
  for (let k = 0; k < 6; k++) {
    const side = k % 2 === 0 ? 1 : -1;
    addFrond(growth, side * (2.2 + (k % 3) * 0.4), 0.55, 3.6 + k * 0.55, side * 0.65, 0.55, 0.4, 1.4 + rng() * 0.5, 0.36, 0.52, 0.2, 4, 2.0, 0);
  }

  hull.recomputeNormals();
  growth.recomputeNormals();
  return { hull: hull.bake(), growth: growth.bake() };
}

// ---------- HERO SET PIECE #2: COLOSSAL ANCIENT TERRACED KHMER/ALIEN RELIC SHRINE ----------
// Monumental split-spire basalt temple gate framing a slowly-rotating gilded armillary astrolabe ring
// & pulsing levitating amber relic core over twin foaming waterfalls and animated plunge-pool splash rings!
export function buildColossalSculpture() {
  const stone = new MeshBuilder();
  const halo = new MeshBuilder();
  const vines = new MeshBuilder();
  const waterFalls = new MeshBuilder();

  // Broad stepped ziggurat ceremonial basalt sanctuary plinth & wide weathered temple stairway
  addBox(stone, 0, 1.8, 0, 28.0, 3.6, 20.0, 0, 0, 0, 0, 0.50, 0.35, 0, 0.88);
  addBox(stone, 0, 4.9, -0.4, 22.8, 3.2, 15.2, 0, 0, 0, 0, 0.62, 0.45, 0, 0.84);
  addBox(stone, 0, 7.6, -0.6, 18.0, 2.4, 12.2, 0, 0, 0, 0, 0.74, 0.52, 0, 0.80);
  // Overhanging carved temple cornice moldings
  addBox(stone, 0, 3.7, 0.1, 26.2, 0.65, 19.2, 0, 0, 0, 0.08, 0.82, 0.55, 0, 0.96);
  addBox(stone, 0, 6.6, -0.3, 21.4, 0.65, 14.8, 0, 0, 0, 0.08, 0.86, 0.60, 0, 0.96);
  // Wide stepped ceremonial stairway leading straight up from mirror basin pool
  for (let s = 0; s < 7; s++) {
    addBox(stone, 0, 0.45 + s * 0.62, 9.4 + (6 - s) * 0.88, 9.2, 0.68, 1.16, 0, 0, 0, 0.06, 0.62, 0.55, 0, 0.94);
  }
  for (const side of [-1, 1]) {
    // Flanked temple stair balustrades with coiled terminal bollards
    addBox(stone, side * 5.2, 2.3, 12.2, 1.45, 4.0, 6.8, 0.38, 0, 0, 0.05, 0.56, 0.45, 0, 0.90);
    addBox(stone, side * 5.2, 1.3, 15.8, 1.85, 2.6, 2.1, 0, 0, 0, 0.08, 0.68, 0.48, 0, 0.82);
    // Carved stone water-spout gargoyle channels projecting out of the plinth
    addBox(stone, side * 8.6, 6.8, 7.6, 2.8, 1.35, 2.8, 0, 0, 0, 0.05, 0.64, 0.52, 0, 0.88);
    addBox(stone, side * 8.6, 6.3, 8.7, 2.2, 0.72, 1.6, 0.14, 0, 0, 0.05, 0.48, 0.42, 0, 0.82);
  }

  // Asymmetric weathered stone stelae obelisks flanking the sanctuary (cracked right + fallen mossy rubble!)
  for (const side of [-1, 1]) {
    const ox = side * 15.2, oz = 4.6;
    const topH = side < 0 ? 22.0 : 17.2;
    addBox(stone, ox, 1.1, oz, 6.2, 2.2, 6.2, 0, 0, 0, 0, 0.48, 0.42, 0, 0.88);
    addBox(stone, ox, 2.8, oz, 4.6, 1.4, 4.6, 0, 0, 0, 0, 0.58, 0.48, 0, 0.82);
    addTube(stone, [
      [ox, 3.2, oz, 2.2], [ox + (side > 0 ? 0.35 : 0), topH * 0.5, oz, 1.92], [ox + (side > 0 ? 0.78 : 0), topH, oz, 1.44],
    ], 4, 0, 0, 0, (u, v) => [0.25, lerp(0.54, 0.92, v), 0.38, 0], true, 0.38, side * 3.1);
    if (side < 0) {
      addBox(stone, ox, topH + 0.38, oz, 2.4, 0.9, 2.4, 0, Math.PI * 0.25, 0, 0.05, 0.72, 0.52, 0, 0.82);
      addTube(stone, [[ox, topH + 0.72, oz, 1.36], [ox, topH + 3.2, oz, 0.34]], 4, 0, 0, 0, (u, v) => [0, lerp(0.75, 0.96, v), 0.52, 0], true, 0.16, side);
    } else {
      addBox(stone, ox + 0.82, topH + 0.15, oz, 2.35, 1.1, 2.15, 0.32, 0.46, -0.52, 0.05, 0.68, 0.48, 0, 0.58);
      addBox(stone, ox + 2.6, 0.85, oz + 2.4, 2.5, 1.4, 2.0, 0.18, 0.55, 0.38, 0.05, 0.52, 0.38, 0, 0.78);
      addBox(stone, ox + 0.7, 0.55, oz + 3.8, 1.8, 1.1, 1.6, -0.22, 0.28, 0.24, 0.05, 0.48, 0.34, 0, 0.72);
    }
    addBox(stone, ox + (side > 0 ? 0.4 : 0), lerp(3.8, topH - 1.5, 0.5), oz + 1.50, 0.40, topH * 0.60, 0.24, -0.05, 0, side > 0 ? -0.04 : 0, 0.78, 0.72, 0.38, 1.0, 0.94);

    // Towering monumental split Khmer megalithic gateway towers framing the levitating relic core!
    const tx = side * 7.6;
    addBox(stone, tx, 14.5, -0.8, 6.4, 13.5, 8.6, 0, 0, -side * 0.04, 0.05, 0.58, 0.45, 0, 0.86);
    // Tiered temple tower cornices & cantilevered lotus fins
    for (let tier = 0; tier < 5; tier++) {
      const ty = 21.8 + tier * 3.1;
      const sx = lerp(6.6, 2.6, tier / 4);
      const sz = lerp(8.8, 3.8, tier / 4);
      addBox(stone, tx - side * tier * 0.58, ty, -0.8, sx, 2.1, sz, 0, 0, -side * 0.05, 0.08, lerp(0.64, 0.90, tier / 4), lerp(0.45, 0.75, tier / 4), 0, 0.82);
      addBox(stone, tx - side * tier * 0.58, ty + 1.18, -0.8, sx * 1.14, 0.65, sz * 1.12, 0, 0, -side * 0.05, 0.12, lerp(0.72, 0.95, tier / 4), lerp(0.55, 0.82, tier / 4), 0, 0.94);
    }
    // Carved vertical chiseled rune pilaster strips on front face of gateway towers
    addBox(stone, tx, 14.6, 3.58, 0.65, 11.4, 0.36, 0, 0, -side * 0.04, 0.85, 0.74, 0.45, 1.0, 0.96);
    // Thick gnarled strangler-fig roots wrapping asymmetrically up lower plinth corners
    const rPts = [];
    for (let s = 0; s <= 10; s++) {
      const t = s / 10;
      rPts.push([
        side * lerp(10.8, 7.6, t) + Math.sin(t * 5.0 + side) * 0.45,
        lerp(0.2, 13.5, t),
        lerp(8.2, 3.2, t) + Math.cos(t * 4.0) * 0.35,
        lerp(0.78, 0.18, t),
      ]);
    }
    addTube(stone, rPts, 7, 4, 0.18, 1.6 * side, (u, v, fl) => [0, lerp(0.32, 0.85, (fl + 1) * 0.5), 0.35, 0], true, 0.16, side * 7.2);
  }
  // Monumental corbeled stone lintel bridge uniting the twin gateway towers overhead
  addBox(stone, 0, 34.4, -0.8, 14.6, 3.2, 7.2, 0, 0, 0, 0.08, 0.84, 0.58, 0, 0.88);
  addBox(stone, 0, 37.2, -0.8, 10.6, 2.8, 5.8, 0, 0, 0, 0.08, 0.90, 0.64, 0, 0.78);
  addBox(stone, 0, 39.8, -0.8, 6.8, 2.8, 4.4, 0, 0, 0, 0.08, 0.94, 0.70, 0, 0.68);
  addBox(stone, 0, 42.4, -0.8, 3.2, 3.0, 2.8, 0, Math.PI * 0.25, 0, 0.08, 0.98, 0.76, 0, 0.34);

  // Recessed dark sanctuary altar backdrop inside portal niche (gives razor-high contrast behind glowing relic!)
  addBox(stone, 0, 19.6, -3.8, 10.4, 24.0, 2.4, 0, 0, 0, 0, 0.16, 0.1, 0, 0.96);

  // Floating slowly-rotating gilded concentric armillary astrolabe ring + central pulsing amber relic octahedron!
  const addRing = (radius, thick, tiltX, tiltY, awVal, zOff = 0.0) => {
    const segs = 40;
    const pts = [];
    const cx = Math.cos(tiltX), sx = Math.sin(tiltX), cy = Math.cos(tiltY), sy = Math.sin(tiltY);
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const x0 = Math.cos(a) * radius, y0 = Math.sin(a) * radius, z0 = 0;
      const y1 = y0 * cx - z0 * sx, z1 = y0 * sx + z0 * cx;
      const x2 = x0 * cy + z1 * sy, z2 = -x0 * sy + z1 * cy;
      pts.push([x2, 20.6 + y1, 0.4 + z2 + zOff, thick]);
    }
    addTube(halo, pts, 8, 4, 0.12, 0.0, () => [0.65, 0.90, 0.65, awVal], false, 0.06, radius);
  };
  addRing(6.3, 0.36, 0.18, 0.22, 0.0, 0.8);
  addRing(4.8, 0.26, -0.34, 0.45, 2.0, 1.0);
  addRing(3.4, 0.20, 0.28, -0.52, 2.0, 1.15);
  // Symmetric glowing faceted amber relic octahedron suspended dead center inside portal!
  const gz = 1.35, gr = 1.95;
  const gF = halo.vert(0, 20.6, gz + 1.55, 0, 0, 1, 0.5, 0.5, 1, 1, 0.9, 2.0);
  const gB = halo.vert(0, 20.6, gz - 1.55, 0, 0, -1, 0.5, 0.5, 1, 1, 0.2, 2.0);
  const gPts = [[0, 20.6 + gr * 1.48, gz], [gr, 20.6, gz], [0, 20.6 - gr * 1.48, gz], [-gr, 20.6, gz]];
  const gIds = gPts.map((p, k) => halo.vert(p[0], p[1], p[2], k === 1 ? 1 : k === 3 ? -1 : 0, k === 0 ? 1 : k === 2 ? -1 : 0, 0.4, 0.5, 0.5, 1, 1, 0.7, 2.0));
  for (let k = 0; k < 4; k++) {
    halo.tri(gF, gIds[k], gIds[(k + 1) % 4]);
    halo.tri(gB, gIds[(k + 1) % 4], gIds[k]);
  }

  // Lush leafy rainforest lianas draping gracefully off gateway cornices & lintel
  const mrng = makeRng(8821);
  for (const side of [-1, 1]) {
    for (let k = 0; k < 6; k++) {
      addHangingVine(vines, side * (4.6 + mrng() * 5.2), 21.8 + (k % 3) * 4.8, 3.2 + mrng() * 1.0, 3.6 + mrng() * 4.8, mrng, k * 1.9 + side);
    }
  }
  for (let k = 0; k < 6; k++) {
    addHangingVine(vines, lerp(-4.5, 4.5, k / 5), 32.8, 2.4, 2.8 + mrng() * 3.8, mrng, 30 + k);
  }

  // Cascading 3-layer foaming waterfalls + wide horizontal plunge-pool splash foam discs!
  for (const side of [-1, 1]) {
    const fx = side * 8.6, fz = 9.0;
    for (let layer = 0; layer < 3; layer++) {
      const base = waterFalls.vCount;
      const zPush = layer * 0.42;
      const wScale = 0.92 + layer * 0.34;
      for (let i = 0; i <= 14; i++) {
        const v = i / 14;
        const y = lerp(6.6, 0.35, v);
        const z = fz + zPush + Math.pow(v, 0.62) * (2.6 + layer * 0.85);
        const w = lerp(0.95, 2.65, v) * wScale;
        waterFalls.vert(fx - w, y, z, 0, 0.2, 1, 0, v, 1, 1, v, layer);
        waterFalls.vert(fx + w, y, z, 0, 0.2, 1, 1, v, 1, 1, v, layer);
      }
      for (let i = 0; i < 14; i++) {
        const a = base + i * 2;
        waterFalls.quad(a, a + 2, a + 3, a + 1);
      }
    }
    // Horizontal animated splash foam ring right where waterfall hits basin pool!
    const sBase = waterFalls.vCount;
    const sc = waterFalls.vert(fx, 1.38, fz + 3.0, 0, 1, 0, 0.5, 0.5, 1, 1, 1, 3.0);
    const segs = 16;
    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      waterFalls.vert(fx + Math.cos(a) * 4.4, 1.36, fz + 3.0 + Math.sin(a) * 3.8, 0, 1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5, 1, 1, 0.0, 3.0);
    }
    for (let j = 0; j < segs; j++) waterFalls.tri(sc, sBase + 1 + j, sBase + 2 + j);
  }
  stone.recomputeNormals();
  halo.recomputeNormals();
  vines.recomputeNormals();
  return { stone: stone.bake(), halo: halo.bake(), vines: vines.bake(), waterfalls: waterFalls.bake() };
}

export function buildSunShafts() {
  const mb = new MeshBuilder();
  const segs = 18;
  for (let i = 0; i <= 1; i++) {
    const rad = i === 0 ? 0.42 : 1.75;
    const y = i === 0 ? 1.0 : 0.0;
    for (let j = 0; j <= segs; j++) {
      const u = j / segs, th = u * Math.PI * 2;
      const c = Math.cos(th), s = Math.sin(th);
      mb.vert(c * rad, y, s * rad, c, 0.25, s, u, i, 1 - i, 1, i, 0);
    }
  }
  const stride = segs + 1;
  for (let j = 0; j < segs; j++) mb.quad(j, j + stride, j + stride + 1, j + 1);
  return mb.bake();
}

// Streamlined obsidian alien sky-ray (closed volumetric airfoil body + curved cephalic horns + sinuous ribbons!)
export function buildMantaCreature() {
  const mb = new MeshBuilder();
  const nx = 38, nz = 26;
  // Two-shell solid rounded airfoil (top + belly) eliminates paper-thin folded origami underside bug!
  for (const shell of [1, -1]) {
    const base = mb.vCount;
    for (let iz = 0; iz <= nz; iz++) {
      const v = iz / nz;
      const z = lerp(-2.4, 2.1, v);
      const bodyEnv = Math.sin(Math.pow(v, 0.50) * Math.PI);
      const span = bodyEnv * 5.2;
      for (let ix = 0; ix <= nx; ix++) {
        const u = ix / nx;
        const sx = u * 2 - 1;
        const x = sx * span;
        const zSweep = z + Math.pow(Math.abs(sx), 1.48) * 2.4;
        const wingCurve = Math.pow(Math.abs(sx), 2.1) * 0.62;
        const bodyThick = Math.cos(Math.abs(sx) * Math.PI * 0.5) * Math.sin(v * Math.PI) * (shell > 0 ? 0.52 : 0.26);
        const y = wingCurve + bodyThick * shell;
        mb.vert(x, y, zSweep, 0, shell, 0, u, v, Math.abs(sx), 1.0, Math.abs(x), shell < 0 ? 0.15 : 0.0);
      }
    }
    const stride = nx + 1;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = base + iz * stride + ix;
        if (shell > 0) mb.quad(a, a + stride, a + stride + 1, a + 1);
        else mb.quad(a, a + 1, a + stride + 1, a + stride);
      }
    }
  }
  // Curved organic cephalic horn lobes flanking the mouth + undulating ribbon tails
  for (const side of [-1, 1]) {
    addTube(mb, [
      [side * 0.72, 0.08, -1.85, 0.20], [side * 0.92, 0.12, -2.55, 0.16], [side * 0.66, 0.16, -3.15, 0.05],
    ], 6, 0, 0, 0, () => [0.55, 1.0, 0.2, 0.6], true);
    const pts = [];
    for (let s = 0; s <= 14; s++) {
      const t = s / 14;
      pts.push([side * (0.28 + t * 0.95 + Math.sin(t * 4.2) * 0.28), Math.sin(t * 3.8) * 0.24 - t * 0.12, 2.0 + t * 6.0, lerp(0.14, 0.018, t)]);
    }
    addTube(mb, pts, 6, 0, 0, 0, (u, v) => [0.42, 1, 0.6 + v * 3.2, 0.5], true);
  }
  mb.recomputeNormals();
  return mb.bake();
}
