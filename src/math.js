// Deterministic PRNG, procedural noise, terrain heightfield, and zero-alloc math helpers.
// All functions avoid allocating objects or arrays in hot paths.

export const WORLD_HALF = 140;
export const WATER_Y = 1.15;

// Mulberry32 seeded PRNG
export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iz) {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function vnoise2(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2(x, z, oct = 4) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise2(x * freq, z * freq);
    norm += amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

export function ridged2(x, z, oct = 3) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(vnoise2(x * freq, z * freq) * 2 - 1);
    sum += amp * n * n;
    norm += amp;
    freq *= 2.11;
    amp *= 0.5;
  }
  return sum / norm;
}

export function clamp(x, a, b) {
  return x < a ? a : x > b ? b : x;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Graceful S-curve ravine spine running +Z (behind start) through 0 toward -Z (monolith)
export function ravineX(z) {
  return 10.5 * Math.sin(z * 0.025 + 0.2) + 4.0 * Math.cos(z * 0.052);
}

// Spacecraft crash site anchor (on right mossy ravine terrace, visible from Pose 0)
export const SHIP_X = ravineX(2) + 14.2;
export const SHIP_Z = 2.0;

// Colossal stone sculpture anchor (grand focal apex beyond arch #2)
export const MONOLITH_X = ravineX(-68) + 0.5;
export const MONOLITH_Z = -68.0;

// Master terrain heightfield (CPU & GPU share the baked mesh built from this function)
export function terrainH(x, z) {
  const rx = ravineX(z);
  const dx = x - rx;
  const adx = Math.abs(dx);

  // Subtle winding basin floor modulation
  const nLow = fbm2(x * 0.024 + 13.7, z * 0.024 - 7.3, 4);
  const nMid = fbm2(x * 0.075 - 4.1, z * 0.075 + 9.2, 3);
  const nRidge = ridged2(x * 0.032 + 2.5, z * 0.032 + 19.4, 3);

  // Central stream channel dips below WATER_Y = 1.15
  const streamW = 7.2 + 2.2 * Math.sin(z * 0.065) + 1.5 * (nLow - 0.5);
  const inStream = 1 - smoothstep(streamW * 0.42, streamW * 1.15, adx);
  let h = 1.9 + (nLow - 0.48) * 3.6 + (nMid - 0.5) * 1.3;
  h -= inStream * 2.75;

  // Organic terraced cliff rise using multi-octave noise (zero periodic sine washboard stripes!)
  const wallStart = streamW + 3.0;
  const wallT = smoothstep(wallStart, wallStart + 22.0, adx);
  const rawCliff = wallT * (18.5 + 16.0 * nRidge + (nLow - 0.5) * 10.0);
  h += rawCliff;

  // Flatten & raise a lush crash terrace + earthen impact berm hugging the crashed spacecraft belly
  const sd = Math.hypot((x - SHIP_X) * 0.85, (z - SHIP_Z) * 0.72);
  const shipMask = 1 - smoothstep(7.0, 15.5, sd);
  const shipTerrace = 4.55 + (nMid - 0.5) * 0.45;
  const bermRing = Math.exp(-Math.pow((sd - 8.8) / 2.4, 2)) * 0.42;
  h = lerp(h, shipTerrace, shipMask * 0.92) + bermRing;

  // Scorched gouge trench trailing behind spacecraft (+Z,+X slightly)
  const tx = x - (SHIP_X + 3.0);
  const tz = z - (SHIP_Z + 10.0);
  const tProj = clamp((tx * 0.28 + tz * 0.96) / 14.0, 0, 1);
  const tPerp = Math.abs(tx * 0.96 - tz * 0.28);
  const trenchMask = (1 - smoothstep(1.2, 4.0, tPerp)) * smoothstep(0.0, 0.2, tProj) * (1 - smoothstep(0.75, 1.0, tProj));
  h -= trenchMask * 1.35 * (1 - inStream);

  // Dramatic ceremonial basin pool & stepped rocky plinth around the monolith
  const md = Math.hypot(x - MONOLITH_X, z - MONOLITH_Z);
  const plazaPool = 1 - smoothstep(11.0, 22.0, md);
  // Pool rim around the monolith base for mirror reflections
  h = lerp(h, -0.35, plazaPool * smoothstep(5.5, 11.5, md) * 0.88);
  const plinth = 1 - smoothstep(5.5, 10.5, md);
  h = lerp(h, 4.8, plinth * 0.95);

  // Subtle rise behind the monolith forming a natural amphitheater
  const backWall = smoothstep(-74, -124, z);
  h += backWall * (28.0 + 22.0 * nRidge);

  // Outer perimeter mountain/cliff bowl closing all horizons invisibly behind deep violet fog
  const edgeR = Math.hypot(x * 0.95, (z + 6) * 0.92);
  const rim = smoothstep(76, 134, edgeR);
  h += rim * rim * (44.0 + 28.0 * nRidge + 10.0 * nLow);

  // Also curve behind starting point so flying backward never sees an edge
  const frontBack = smoothstep(68, 126, z);
  h += frontBack * (22.0 + 18.0 * nRidge);

  return h;
}

export function terrainNormal(x, z, out) {
  const e = 0.6;
  const hx = terrainH(x + e, z) - terrainH(x - e, z);
  const hz = terrainH(x, z + e) - terrainH(x, z - e);
  const len = Math.hypot(-hx, 2 * e, -hz) || 1;
  out[0] = -hx / len;
  out[1] = (2 * e) / len;
  out[2] = -hz / len;
  return out;
}

// Zero-alloc mat4 (column-major Float32Array(16)) helpers
export function mat4Perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy * 0.5);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  // WebGPU clip depth [0, 1]
  out[10] = far / (near - far);
  out[11] = -1;
  out[14] = (far * near) / (near - far);
}

export function mat4LookDir(out, ex, ey, ez, fx, fy, fz, ux, uy, uz) {
  // right = normalize(cross(f, u))
  let rx = fy * uz - fz * uy;
  let ry = fz * ux - fx * uz;
  let rz = fx * uy - fy * ux;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  // up = cross(r, f)
  const vx = ry * fz - rz * fy;
  const vy = rz * fx - rx * fz;
  const vz = rx * fy - ry * fx;

  out[0] = rx; out[4] = ry; out[8] = rz; out[12] = -(rx * ex + ry * ey + rz * ez);
  out[1] = vx; out[5] = vy; out[9] = vz; out[13] = -(vx * ex + vy * ey + vz * ez);
  out[2] = -fx; out[6] = -fy; out[10] = -fz; out[14] = fx * ex + fy * ey + fz * ez;
  out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
}

export function mat4LookAt(out, ex, ey, ez, tx, ty, tz, ux, uy, uz) {
  let fx = tx - ex, fy = ty - ey, fz = tz - ez;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  mat4LookDir(out, ex, ey, ez, fx, fy, fz, ux, uy, uz);
}

export function mat4Ortho(out, l, r, b, t, n, f) {
  out.fill(0);
  out[0] = 2 / (r - l);
  out[5] = 2 / (t - b);
  out[10] = 1 / (n - f);
  out[12] = -(r + l) / (r - l);
  out[13] = -(t + b) / (t - b);
  out[14] = n / (n - f);
  out[15] = 1;
}

export function mat4Mul(out, a, b) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
  for (let i = 0; i < 4; i++) {
    const o = i * 4;
    const b0 = b[o], b1 = b[o + 1], b2 = b[o + 2], b3 = b[o + 3];
    out[o] = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
    out[o + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
    out[o + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
    out[o + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
  }
}

export function mat4Invert(out, m) {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return false;
  det = 1 / det;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return true;
}
