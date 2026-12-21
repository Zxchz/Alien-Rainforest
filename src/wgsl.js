// Cinematic WGSL shaders: true 3D triplanar rock/soil, mirror-crisp planar reflections,
// sharp crescent moon + stars, weathered PBR spacecraft, sculpted Angkor basalt guardian,
// lush leafy lianas, feathered alpha-cutout foliage, selective bloom, and IGN anti-banding.

const COMMON = /*WGSL*/ `
struct Uniforms {
  viewProj : mat4x4<f32>,
  invViewProj : mat4x4<f32>,
  shadowVP : mat4x4<f32>,
  reflVP : mat4x4<f32>,
  camPos : vec4<f32>,
  sunDir : vec4<f32>,
  res : vec4<f32>,
  params : vec4<f32>,
};

@group(0) @binding(0) var<uniform> u : Uniforms;
@group(0) @binding(1) var shadowTex : texture_depth_2d;
@group(0) @binding(2) var shadowSamp : sampler_comparison;
@group(0) @binding(3) var reflTex : texture_2d<f32>;
@group(0) @binding(4) var linSamp : sampler;

struct Inst {
  posScale : vec4<f32>,
  rotSeed : vec4<f32>,
};

struct VIn {
  @location(0) pos : vec3<f32>,
  @location(1) nrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) aux : vec4<f32>,
};

struct VOut {
  @builtin(position) clip : vec4<f32>,
  @location(0) wp : vec3<f32>,
  @location(1) wn : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) aux : vec4<f32>,
  @location(4) @interpolate(flat) seed : f32,
};

fn rotY(v : vec3<f32>, a : f32) -> vec3<f32> {
  let c = cos(a); let s = sin(a);
  return vec3<f32>(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}
fn rotX(v : vec3<f32>, a : f32) -> vec3<f32> {
  let c = cos(a); let s = sin(a);
  return vec3<f32>(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
}
fn rotZ(v : vec3<f32>, a : f32) -> vec3<f32> {
  let c = cos(a); let s = sin(a);
  return vec3<f32>(v.x * c - v.y * s, v.x * s + v.y * c, v.z);
}
fn xformPos(p : vec3<f32>, it : Inst) -> vec3<f32> {
  var q = p * it.posScale.w;
  q = rotZ(rotX(rotY(q, it.rotSeed.x), it.rotSeed.y), it.rotSeed.z);
  return q + it.posScale.xyz;
}
fn xformNrm(n : vec3<f32>, it : Inst) -> vec3<f32> {
  return normalize(rotZ(rotX(rotY(n, it.rotSeed.x), it.rotSeed.y), it.rotSeed.z));
}

fn spow(x : f32, e : f32) -> f32 { return pow(max(x, 0.0001), e); }

fn h21(p : vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}
fn vnoise(p : vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2<f32>(1.0, 0.0)), w.x),
    mix(h21(i + vec2<f32>(0.0, 1.0)), h21(i + vec2<f32>(1.0, 1.0)), w.x),
    w.y
  );
}
fn fbm(p : vec2<f32>) -> f32 {
  var s = 0.0; var a = 0.5; var q = p;
  for (var i = 0; i < 4; i++) {
    s += a * vnoise(q);
    q = mat2x2<f32>(1.6, 1.2, -1.2, 1.6) * q;
    a *= 0.5;
  }
  return s;
}
fn fbm3(p : vec2<f32>) -> f32 {
  var s = 0.0; var a = 0.5; var q = p;
  for (var i = 0; i < 3; i++) {
    s += a * vnoise(q);
    q = mat2x2<f32>(1.7, 1.1, -1.1, 1.7) * q;
    a *= 0.5;
  }
  return s;
}
fn ign(px : vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(px, vec2<f32>(0.06711056, 0.00583715))));
}

// High-contrast animated dappled canopy light projected along sunDir
fn dappleMask(wp : vec3<f32>, t : f32) -> f32 {
  let sd = u.sunDir.xyz;
  let proj = wp.xz + sd.xz * ((34.0 - wp.y) / max(0.32, sd.y));
  let n1 = vnoise(proj * 0.125 + vec2<f32>(t * 0.05, -t * 0.035));
  let n2 = vnoise(proj * 0.27 + vec2<f32>(-t * 0.04, t * 0.05));
  let raw = n1 * 0.65 + n2 * 0.35;
  return smoothstep(0.44, 0.74, raw) * 1.12 + 0.12;
}

const POISSON = array<vec2<f32>, 9>(
  vec2<f32>(0.0, 0.0),
  vec2<f32>(-0.707, -0.707), vec2<f32>(0.707, -0.707),
  vec2<f32>(-0.707, 0.707),  vec2<f32>(0.707, 0.707),
  vec2<f32>(-1.0, 0.0), vec2<f32>(1.0, 0.0),
  vec2<f32>(0.0, -1.0), vec2<f32>(0.0, 1.0)
);
fn sampleShadow(wp : vec3<f32>, wn : vec3<f32>) -> f32 {
  let biased = wp + wn * 0.44 + u.sunDir.xyz * 0.24;
  let sc = u.shadowVP * vec4<f32>(biased, 1.0);
  let uv = sc.xy * vec2<f32>(0.5, -0.5) + vec2<f32>(0.5, 0.5);
  let d = sc.z - 0.0036;
  let edgeFade = smoothstep(0.004, 0.055, uv.x) * smoothstep(0.996, 0.945, uv.x)
               * smoothstep(0.004, 0.055, uv.y) * smoothstep(0.996, 0.945, uv.y);
  if (edgeFade < 0.001 || d < 0.0 || d > 1.0) {
    return 0.14;
  }
  var vis = 0.0;
  let r = 1.65 / 2048.0;
  for (var i = 0; i < 9; i++) {
    vis += textureSampleCompareLevel(shadowTex, shadowSamp, uv + POISSON[i] * r, d);
  }
  return mix(0.14, vis * (1.0 / 9.0), edgeFade);
}

// Balanced atmospheric twilight depth fog: cool misty teal-slate foreground,
// velvety deep plum-violet distance, focused warm apricot-amber canopy glow near sunDir
fn fogColorAt(rd : vec3<f32>, dist : f32, wpY : f32) -> vec3<f32> {
  let sunCos = max(dot(rd, u.sunDir.xyz), 0.0);
  let upper = smoothstep(8.0, 42.0, wpY) * 0.55 + smoothstep(0.05, 0.52, rd.y) * 0.45;
  let valleyMist = exp(-max(0.0, wpY - 1.2) * 0.11);
  let nearSlate = vec3<f32>(0.036, 0.052, 0.098);
  let deepViolet = vec3<f32>(0.030, 0.024, 0.102);
  let horizonPlum = vec3<f32>(0.072, 0.044, 0.135);
  let mistGlow = vec3<f32>(0.068, 0.088, 0.142);
  let warmAmber = vec3<f32>(0.68, 0.34, 0.17);
  let goldBloom = vec3<f32>(0.96, 0.54, 0.24);
  let distT = smoothstep(28.0, 128.0, dist);
  var col = mix(nearSlate, deepViolet, distT);
  col = mix(col, horizonPlum, smoothstep(0.02, 0.26, rd.y) * smoothstep(42.0, 118.0, dist) * 0.55);
  col = mix(col, mistGlow, valleyMist * smoothstep(22.0, 74.0, dist) * 0.32);
  // Subtle layered atmospheric mountain-ridge haze bands so far horizons never flatten into blank purple void
  let hAz = atan2(rd.x, rd.z);
  let fRidge1 = 0.02 + fbm3(vec2<f32>(hAz * 4.2 + 1.2, 1.8)) * 0.11;
  let fRidge2 = -0.06 + fbm3(vec2<f32>(hAz * 8.4 + 3.6, 2.4)) * 0.10;
  let fMask = smoothstep(68.0, 124.0, dist);
  col = mix(col, vec3<f32>(0.098, 0.062, 0.195), smoothstep(fRidge1 + 0.024, fRidge1 - 0.012, rd.y) * fMask * 0.65);
  col = mix(col, vec3<f32>(0.052, 0.038, 0.145), smoothstep(fRidge2 + 0.024, fRidge2 - 0.012, rd.y) * fMask * 0.68);
  let bandH = smoothstep(-0.08, 0.08, rd.y) * smoothstep(0.28, 0.04, rd.y);
  col = mix(col, vec3<f32>(0.18, 0.095, 0.20), bandH * fMask * (0.28 + 0.35 * spow(sunCos, 1.8)));
  let sunUpper = spow(upper, 1.85) * (0.14 + 0.86 * spow(sunCos, 2.8)) * (1.0 - smoothstep(86.0, 140.0, dist) * 0.68);
  col = mix(col, warmAmber, sunUpper * 0.46);
  col += goldBloom * spow(sunCos, 7.5) * (0.08 + 0.26 * upper) * smoothstep(16.0, 82.0, dist);
  return col;
}

fn applyFog(c : vec3<f32>, wp : vec3<f32>) -> vec3<f32> {
  let dvec = wp - u.camPos.xyz;
  let dist = length(dvec);
  let rd = dvec / max(dist, 0.001);
  let dEff = max(0.0, dist - 18.0);
  let hScale = exp(-max(0.0, wp.y - 3.5) * 0.028);
  let valleyWisp = exp(-max(0.0, wp.y - 1.4) * 0.14) * smoothstep(18.0, 56.0, dist) * 0.16;
  let expFog = 1.0 - exp(-dEff * (0.0088 + 0.0062 * hScale));
  let farWall = smoothstep(94.0, 138.0, dist);
  let amt = clamp(max(expFog * 0.85 + valleyWisp, farWall * 0.96), 0.0, 0.975);
  return mix(c, fogColorAt(rd, dist, wp.y), amt);
}

// Microfacet PBR: deep cool slate-teal shadows vs warm golden-amber key light
fn pbrLight(albedo : vec3<f32>, n : vec3<f32>, v : vec3<f32>, rough : f32, metal : f32, sunVis : f32, ao : f32) -> vec3<f32> {
  let l = u.sunDir.xyz;
  let h = normalize(l + v);
  let ndl = max(dot(n, l), 0.0);
  let ndv = max(dot(n, v), 0.001);
  let ndh = max(dot(n, h), 0.0);
  let vdh = max(dot(v, h), 0.0);
  let r = max(rough, 0.14);
  let a2 = r * r * r * r;
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * denom * denom + 1e-5);
  let k = (r + 1.0) * (r + 1.0) * 0.125;
  let G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
  let F0 = mix(vec3<f32>(0.04), albedo, metal);
  let F = F0 + (1.0 - F0) * spow(1.0 - vdh, 5.0);
  let spec = D * G * F / (4.0 * ndv * ndl + 0.001);
  let kd = (1.0 - F) * (1.0 - metal);
  let sunCol = vec3<f32>(5.2, 2.8, 1.25) * sunVis;
  let skyCol = vec3<f32>(0.115, 0.175, 0.245);
  let gndCol = vec3<f32>(0.040, 0.068, 0.078);
  let hemi = mix(gndCol, skyCol, n.y * 0.5 + 0.5) * ao;
  let fillNdl = max(dot(n, normalize(vec3<f32>(-l.x, 0.48, -l.z))), 0.0);
  let fillCol = vec3<f32>(0.088, 0.138, 0.195) * fillNdl * ao;
  let rim = spow(1.0 - ndv, 3.3) * vec3<f32>(0.11, 0.19, 0.28) * (0.35 + 0.65 * max(n.y, 0.0)) * ao;
  return (kd * albedo * 0.3183 + spec) * sunCol * ndl + albedo * (hemi + fillCol) * (1.0 - metal * 0.68) + rim * (1.0 - r * 0.4);
}
`;

export const SHADOW_WGSL = /*WGSL*/ `
struct ShadowU {
  viewProj : mat4x4<f32>,
  invViewProj : mat4x4<f32>,
  shadowVP : mat4x4<f32>,
  reflVP : mat4x4<f32>,
  camPos : vec4<f32>,
  sunDir : vec4<f32>,
  res : vec4<f32>,
  params : vec4<f32>,
};
@group(0) @binding(0) var<uniform> u : ShadowU;
struct Inst { posScale : vec4<f32>, rotSeed : vec4<f32>, };
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
struct VIn {
  @location(0) pos : vec3<f32>,
  @location(1) nrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) aux : vec4<f32>,
};
fn rotY(v : vec3<f32>, a : f32) -> vec3<f32> { let c = cos(a); let s = sin(a); return vec3<f32>(v.x*c+v.z*s,v.y,-v.x*s+v.z*c); }
fn rotX(v : vec3<f32>, a : f32) -> vec3<f32> { let c = cos(a); let s = sin(a); return vec3<f32>(v.x,v.y*c-v.z*s,v.y*s+v.z*c); }
fn rotZ(v : vec3<f32>, a : f32) -> vec3<f32> { let c = cos(a); let s = sin(a); return vec3<f32>(v.x*c-v.y*s,v.x*s+v.y*c,v.z); }
fn xformPos(p : vec3<f32>, it : Inst) -> vec3<f32> {
  return rotZ(rotX(rotY(p * it.posScale.w, it.rotSeed.x), it.rotSeed.y), it.rotSeed.z) + it.posScale.xyz;
}
@vertex fn vsShadow(in : VIn, @builtin(instance_index) iid : u32) -> @builtin(position) vec4<f32> {
  return u.shadowVP * vec4<f32>(xformPos(in.pos, insts[iid]), 1.0);
}
@vertex fn vsShadowSway(in : VIn, @builtin(instance_index) iid : u32) -> @builtin(position) vec4<f32> {
  let it = insts[iid]; let t = u.camPos.w; var p = in.pos; let w = in.aux.z;
  p.x += sin(t * 0.85 + it.rotSeed.w + p.y * 0.08) * 0.45 * w;
  p.z += cos(t * 0.68 + it.rotSeed.w * 1.3 + p.y * 0.07) * 0.35 * w;
  return u.shadowVP * vec4<f32>(xformPos(p, it), 1.0);
}
`;

// True isotropic 3D triplanar rock/soil shader (ZERO parallel XZ striping, ZERO vertical cliff smearing!)
export const TERRAIN_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid];
  let wp = xformPos(in.pos, it);
  o.wp = wp; o.wn = xformNrm(in.nrm, it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
fn fbm2g(p : vec2<f32>) -> f32 {
  let n0 = vnoise(p);
  let q = mat2x2<f32>(1.7, 1.1, -1.1, 1.7) * p;
  return n0 * 0.66 + vnoise(q) * 0.34;
}
// Fast guarded 3D triplanar rock/soil shader (ZERO striping, ZERO vertical smear, ~4x faster than unbranched fbm3!)
fn triFast(wp : vec3<f32>, w : vec3<f32>, freq : f32) -> f32 {
  var s = 0.0;
  if (w.x > 0.05) { s += fbm2g(wp.yz * freq + vec2<f32>(-2.7, 5.1)) * w.x; }
  if (w.y > 0.05) { s += fbm2g(wp.xz * freq) * w.y; }
  if (w.z > 0.05) { s += fbm2g(wp.xy * freq + vec2<f32>(3.4, -1.9)) * w.z; }
  return s;
}
@fragment fn fs(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let wp = in.wp; let t = u.camPos.w;
  let nBase = normalize(in.wn);
  let dCam = length(wp - u.camPos.xyz);
  let detailFade = 1.0 - smoothstep(26.0, 108.0, dCam);

  // Sharp normalized triplanar blend weights — flat ground uses ONLY XZ, cliffs use XY/YZ!
  var wN = pow(abs(nBase), vec3<f32>(5.0));
  wN /= max(0.0001, wN.x + wN.y + wN.z);

  let macroN = triFast(wp, wN, 0.22);
  let midN = triFast(wp, wN, 1.05);
  var fineN = 0.5;
  if (detailFade > 0.05) { fineN = triFast(wp, wN, 1.85); }

  let slope = 1.0 - clamp(nBase.y, 0.0, 1.0);
  let isArchRock = step(0.95, in.aux.w);
  let rockMask = max(smoothstep(0.28, 0.58, slope), isArchRock * 0.78);

  // Fractured volcanic strata strictly on steep rock walls
  let strataWarp = macroN * 2.4 + midN * 1.1;
  let strataHoriz = sin(wp.y * 1.65 + strataWarp * 2.4) * 0.5 + 0.5;
  let crackLine = smoothstep(0.70, 0.94, abs(sin(wp.y * 3.1 + strataWarp * 3.6)));
  let vFissure = smoothstep(0.72, 0.95, midN * 0.65 + fineN * 0.35);
  let cliffTex = mix(strataHoriz, 1.0 - crackLine, 0.52) * rockMask;

  // Guarded 1-sided finite-difference tangent normals (zero speckled shimmer aliasing on canyon cliffs!)
  var dH = vec3<f32>(0.0);
  if (detailFade > 0.06) {
    let e = 0.22;
    if (wN.y > 0.08) {
      let c = vnoise(wp.xz * 1.45);
      dH.x += (vnoise((wp.xz + vec2<f32>(e, 0.0)) * 1.45) - c) * wN.y;
      dH.z += (vnoise((wp.xz + vec2<f32>(0.0, e)) * 1.45) - c) * wN.y;
    }
    if (wN.x > 0.08) {
      let c = vnoise(wp.yz * 1.35);
      dH.y += (vnoise((wp.yz + vec2<f32>(e, 0.0)) * 1.35) - c) * wN.x;
      dH.z += (vnoise((wp.yz + vec2<f32>(0.0, e)) * 1.35) - c) * wN.x;
    }
    if (wN.z > 0.08) {
      let c = vnoise(wp.xy * 1.35);
      dH.x += (vnoise((wp.xy + vec2<f32>(e, 0.0)) * 1.35) - c) * wN.z;
      dH.y += (vnoise((wp.xy + vec2<f32>(0.0, e)) * 1.35) - c) * wN.z;
    }
    dH.y += (strataHoriz - 0.5) * 0.20 * rockMask;
  }
  let n = normalize(nBase - dH * mix(0.46, 1.05, rockMask) * detailFade);

  let wet = in.aux.x; let scorch = in.aux.z; let mossP = in.aux.w;
  let creviceAO = mix(0.56, 1.0, smoothstep(0.18, 0.72, midN * 0.65 + fineN * 0.35)) * (1.0 - crackLine * 0.30 * rockMask);
  let ao = max(0.30, in.aux.y * creviceAO);

  let jadeMoss = vec3<f32>(0.026, 0.105, 0.046);
  let darkLoam = vec3<f32>(0.042, 0.032, 0.028);
  let magentaMoss = vec3<f32>(0.092, 0.034, 0.086);
  let soilVar = smoothstep(0.30, 0.72, midN * 0.6 + fineN * 0.4);
  let soil = mix(mix(darkLoam, jadeMoss, soilVar), magentaMoss, smoothstep(0.46, 0.82, mossP + macroN * 0.22) * 0.78);

  let basaltDeep = vec3<f32>(0.044, 0.052, 0.068);
  let basaltMid = vec3<f32>(0.118, 0.112, 0.115);
  let basaltWarm = vec3<f32>(0.192, 0.156, 0.128);
  let rockTone = mix(basaltDeep, mix(basaltMid, basaltWarm, smoothstep(0.38, 0.84, cliffTex)), smoothstep(0.20, 0.78, midN * 0.65 + macroN * 0.35));
  let rock = rockTone * (0.72 + 0.38 * fineN) * (1.0 - vFissure * 0.18);

  var albedo = mix(soil, rock, rockMask);
  let ledgeMoss = smoothstep(0.28, 0.70, nBase.y) * smoothstep(0.18, 0.60, macroN * 0.6 + midN * 0.4) * step(0.01, in.aux.w);
  albedo = mix(albedo, vec3<f32>(0.040, 0.162, 0.066) * (0.72 + 0.48 * fineN), ledgeMoss * (0.84 + 0.12 * isArchRock));
  albedo = mix(albedo, vec3<f32>(0.018, 0.015, 0.016), scorch * 0.90);
  let wetShore = wet * (1.0 - smoothstep(0.25, 0.72, slope));
  albedo = mix(albedo, albedo * 0.50 + vec3<f32>(0.008, 0.016, 0.020), wetShore * 0.74);

  let shadowD = sampleShadow(wp, nBase);
  // Tight grazing cutoff completely eliminates stray ochre light-leak blotches on steep shadow walls!
  let sunVis = shadowD * dappleMask(wp, t) * smoothstep(0.34, 0.74, nBase.y + 0.14);
  let v = normalize(u.camPos.xyz - wp);
  // True matte volcanic stone & soil (zero glossy plastic white noise sparkles on canyon walls!)
  let rough = mix(mix(0.98, 0.94, rockMask), 0.56, wetShore * 0.72);
  let underGlow = smoothstep(0.45, -0.75, nBase.y) * step(0.5, in.aux.w);
  let stoneFill = vec3<f32>(0.040, 0.072, 0.108) * underGlow * ao;
  var col = pbrLight(albedo, n, v, rough, 0.0, sunVis, ao) + stoneFill;

  // Soft bioluminescent crystal bounce onto Arch #1 banks
  let bL = wp - vec3<f32>(-5.5, 2.2, -5.5);
  let bR = wp - vec3<f32>(10.2, 2.0, -4.2);
  let bF = wp - vec3<f32>(9.8, 1.8, 4.0);
  col += vec3<f32>(0.08, 0.38, 0.62) * (1.0 / (1.0 + dot(bL, bL) * 0.16)) * ao * 0.30;
  col += vec3<f32>(0.48, 0.12, 0.42) * (1.0 / (1.0 + dot(bR, bR) * 0.16)) * ao * 0.24;
  col += vec3<f32>(0.10, 0.36, 0.56) * (1.0 / (1.0 + dot(bF, bF) * 0.17)) * ao * 0.22;

  let vein = smoothstep(0.84, 0.96, fbm(wp.xz * 0.38 + 3.1)) * (1.0 - rockMask) * (1.0 - scorch);
  let glowTint = mix(vec3<f32>(0.78, 0.16, 0.50), vec3<f32>(0.12, 0.78, 0.54), smoothstep(0.3, 0.7, macroN));
  col += glowTint * vein * 0.14 * (0.72 + 0.28 * sin(t * 1.4 + wp.x * 0.3 + wp.z * 0.25));

  return vec4<f32>(applyFog(col, wp), 1.0);
}
`;

export const BARK_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid]; let t = u.camPos.w;
  var p = in.pos; let w = in.aux.z;
  p.x += sin(t * 0.85 + it.rotSeed.w + p.y * 0.08) * 0.44 * w;
  p.z += cos(t * 0.68 + it.rotSeed.w * 1.3 + p.y * 0.07) * 0.34 * w;
  let wp = xformPos(p, it);
  o.wp = wp; o.wn = xformNrm(in.nrm, it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fs(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let wp = in.wp; let t = u.camPos.w;
  let nBase = normalize(in.wn);
  if (in.aux.w > 0.5) {
    let shelfAlb = mix(vec3<f32>(0.092, 0.046, 0.068), vec3<f32>(0.045, 0.132, 0.062), smoothstep(0.25, 0.85, nBase.y));
    let vS = normalize(u.camPos.xyz - wp);
    let sv = sampleShadow(wp, nBase) * dappleMask(wp, t);
    var sCol = pbrLight(shelfAlb, nBase, vS, 0.86, 0.0, sv, in.aux.y);
    let rimS = smoothstep(0.35, -0.6, nBase.y) * 0.45 + 0.18 * spow(1.0 - max(dot(nBase, vS), 0.0), 2.8);
    sCol += vec3<f32>(0.78, 0.34, 0.22) * rimS * 0.28;
    return vec4<f32>(applyFog(sCol, wp), 1.0);
  }
  let bUv = vec2<f32>(in.uv.x * 32.0, in.uv.y * 54.0);
  let ridge = fbm(bUv);
  let rX = fbm(bUv + vec2<f32>(0.4, 0.0)) - ridge;
  let rY = fbm(bUv + vec2<f32>(0.0, 0.4)) - ridge;
  let dCam = length(wp - u.camPos.xyz);
  let nFade = 1.0 - smoothstep(24.0, 88.0, dCam);
  let n = normalize(nBase + vec3<f32>(rX, rY * 0.3, -rX) * 3.4 * nFade);

  let barkDark = vec3<f32>(0.036, 0.024, 0.036);
  let barkMid = vec3<f32>(0.142, 0.088, 0.078);
  let mossTop = smoothstep(0.30, 0.74, nBase.y) * smoothstep(0.34, 0.70, ridge);
  var albedo = mix(barkDark, barkMid, smoothstep(0.24, 0.78, ridge));
  albedo = mix(albedo, vec3<f32>(0.048, 0.148, 0.068), mossTop * 0.78);

  let v = normalize(u.camPos.xyz - wp);
  let shadowD = sampleShadow(wp, nBase);
  let sunVis = shadowD * dappleMask(wp, t) * smoothstep(0.05, 0.55, nBase.y + 0.25);
  let ao = in.aux.y * lerp(0.38, 1.0, ridge);
  var col = pbrLight(albedo, n, v, 0.88, 0.0, sunVis, ao);

  let distFade = smoothstep(46.0, 8.0, dCam);
  let warp = fbm(vec2<f32>(in.uv.x * 6.0, in.uv.y * 8.0 + in.seed * 0.2)) * 0.45;
  let cWave1 = abs(sin((in.uv.x * 7.0 + warp) * 3.14159));
  let cWave2 = abs(sin((in.uv.x * 13.0 - in.uv.y * 4.0 + warp * 1.6) * 3.14159));
  let crack = spow(1.0 - min(cWave1, cWave2 * 1.15), 36.0) * smoothstep(0.65, 0.25, ridge);
  let sapCrevice = crack * smoothstep(0.26, 0.78, in.aux.x) * distFade;
  let flow = sin(in.uv.y * 9.0 - t * 1.15 + in.seed * 0.7) * 0.5 + 0.5;
  let pulse = 0.58 + 0.42 * spow(flow, 2.0);
  let sapCol = mix(vec3<f32>(0.14, 1.05, 0.52), vec3<f32>(1.65, 1.08, 0.20), smoothstep(0.55, 0.94, flow));
  col += sapCol * sapCrevice * pulse * 1.35;

  return vec4<f32>(applyFog(col, wp), 1.0);
}
fn lerp(a : f32, b : f32, t : f32) -> f32 { return a + (b - a) * t; }
`;

export const FOLIAGE_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid]; let t = u.camPos.w;
  var p = in.pos; let sway = in.aux.z;
  let phase = it.rotSeed.w + p.x * 0.35 + p.z * 0.35;
  p.x += sin(t * 0.85 + it.rotSeed.w + p.y * 0.08) * 0.44 * clamp(p.y * 0.03, 0.0, 1.0) + sin(t * 1.85 + phase) * 0.11 * sway;
  p.y += sin(t * 1.5 + phase * 1.2) * 0.06 * sway;
  p.z += cos(t * 0.72 + it.rotSeed.w * 1.2 + p.y * 0.07) * 0.34 * clamp(p.y * 0.03, 0.0, 1.0) + cos(t * 1.6 + phase) * 0.09 * sway;
  let wp = xformPos(p, it);
  o.wp = wp; o.wn = xformNrm(in.nrm, it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fs(in : VOut, @builtin(front_facing) ff : bool) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let mat = in.aux.w;
  let ux = abs(in.uv.x - 0.5) * 2.0;
  let vy = in.uv.y;
  var alpha = 1.0;
  var vein = 0.0;
  if (mat > 1.79 && mat < 1.85) {
    // Smooth dark-jade floating lily pad disc (zero fern serration!)
    let dPad = length(in.uv - vec2<f32>(0.5)) * 2.0;
    if (dPad > 1.0) { discard; }
    vein = smoothstep(0.08, 0.0, abs(in.uv.x - 0.5)) * 0.25;
  } else if (mat < 1.85) {
    let taper = sin(spow(vy, 0.48) * 3.14159);
    let freq = select(12.0, 18.0, mat < 0.75);
    let leafWave = abs(sin((vy - ux * 0.28) * freq * 3.14159));
    let serration = 0.24 + 0.76 * spow(leafWave, 0.48);
    let rachis = smoothstep(0.065, 0.012, ux);
    let leaflet = smoothstep(taper * serration, taper * serration - 0.14, ux);
    alpha = max(rachis * (1.0 - smoothstep(0.92, 1.0, vy)), leaflet);
    if (alpha < 0.28) { discard; }
    vein = max(rachis, smoothstep(0.80, 1.0, leafWave) * 0.42);
  } else if (mat < 2.75) {
    let w = sin(spow(vy, 0.58) * 3.14159) * (0.92 + 0.08 * sin(vy * 9.0));
    alpha = smoothstep(w, w - 0.14, ux);
    if (alpha < 0.30) { discard; }
    vein = smoothstep(0.16, 0.0, ux);
  }

  let wp = in.wp; let t = u.camPos.w;
  var n = normalize(in.wn);
  if (!ff) { n = -n; }
  let v = normalize(u.camPos.xyz - wp);
  let l = u.sunDir.xyz;
  let tip = in.aux.z;

  var albedo = vec3<f32>(0.022, 0.125, 0.062);
  var emissive = vec3<f32>(0.0);
  var sssCol = vec3<f32>(0.58, 0.88, 0.16);
  var rough = 0.40;

  if (mat < 0.75) {
    let hue = fract(in.seed * 0.173);
    let dCamLeaf = length(in.wp - u.camPos.xyz);
    let stripeSoft = mix(0.24, 0.82, smoothstep(55.0, 14.0, dCamLeaf));
    albedo = mix(vec3<f32>(0.020, 0.128, 0.062), vec3<f32>(0.036, 0.112, 0.098), hue) * (0.55 + 0.45 * smoothstep(0.0, 0.5, vy));
    let topWarm = smoothstep(0.0, 0.85, n.y) * smoothstep(0.25, 1.0, tip);
    albedo = mix(albedo, vec3<f32>(0.14, 0.22, 0.060), topWarm * 0.62);
    let bio = smoothstep(0.42, 0.72, mat) * (1.0 - smoothstep(0.2, 0.75, n.y));
    emissive = mix(vec3<f32>(0.03, 0.22, 0.14), vec3<f32>(0.36, 0.09, 0.28), bio) * (vein * 0.30 * stripeSoft + smoothstep(0.68, 1.0, tip) * 0.14) * 0.24;
    rough = 0.36;
  } else if (mat < 1.85) {
    let isBroad = smoothstep(1.48, 1.58, mat);
    let instVar = fract(in.seed * 0.237);
    let fernBase = mix(vec3<f32>(0.028, 0.018, 0.056), vec3<f32>(0.044, 0.022, 0.054), instVar);
    let fernTip = mix(vec3<f32>(0.18, 0.048, 0.175), vec3<f32>(0.12, 0.058, 0.26), smoothstep(0.28, 0.82, instVar));
    let broadBase = vec3<f32>(0.015, 0.072, 0.065);
    let broadTip = mix(vec3<f32>(0.042, 0.175, 0.132), vec3<f32>(0.13, 0.056, 0.18), smoothstep(0.45, 0.9, instVar));
    let gAO = smoothstep(0.0, 0.42, vy);
    albedo = mix(mix(fernBase, fernTip, tip * 0.72), mix(broadBase, broadTip, tip * 0.65), isBroad) * (0.42 + 0.58 * gAO);
    sssCol = mix(vec3<f32>(0.68, 0.18, 0.44), vec3<f32>(0.14, 0.66, 0.56), isBroad);
    let pulse = 0.78 + 0.22 * sin(t * 1.4 + in.seed + tip * 2.5);
    emissive = mix(mix(vec3<f32>(0.11, 0.020, 0.14), vec3<f32>(0.34, 0.08, 0.24), tip * tip), vec3<f32>(0.030, 0.22, 0.22), isBroad) * (0.3 + 0.7 * vein) * gAO * pulse * 0.24;
    rough = 0.34;
  } else if (mat < 2.75) {
    // Rich translucent orchid petal gradient (deep wine throat -> coral-rose -> soft peach rim)
    let petal = mix(vec3<f32>(0.36, 0.045, 0.24), mix(vec3<f32>(0.76, 0.20, 0.42), vec3<f32>(0.94, 0.56, 0.30), smoothstep(0.45, 1.0, vy)), smoothstep(0.08, 0.75, vy));
    albedo = petal;
    sssCol = vec3<f32>(1.25, 0.38, 0.64);
    emissive = petal * (0.32 + 0.65 * vein) * 0.52;
    rough = 0.38;
  } else {
    let bulb = mix(vec3<f32>(0.42, 1.85, 1.28), vec3<f32>(2.2, 1.38, 0.42), fract(in.seed * 0.37));
    return vec4<f32>(applyFog(bulb, wp), 1.0);
  }

  let sunVis = sampleShadow(wp, n) * dappleMask(wp, t);
  var col = pbrLight(albedo, n, v, rough, 0.0, sunVis, in.aux.y * (0.52 + 0.48 * smoothstep(0.0, 0.38, vy)));
  let backLit = spow(max(dot(v, -l), 0.0), 3.0) * (0.24 + 0.92 * sunVis);
  col += sssCol * backLit * (0.45 + 0.55 * tip) * (0.6 + 0.4 * vein) + emissive;
  return vec4<f32>(applyFog(col, wp), alpha);
}
`;

// Shaded woody hanging lianas + feathered alpha-cutout hanging vine leaves (zero bare green noodles!)
export const VINE_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid]; let t = u.camPos.w;
  var p = in.pos; let w = in.aux.z;
  p.x += sin(t * 1.05 + it.rotSeed.w + p.y * 0.22) * 0.22 * w;
  p.z += cos(t * 0.9 + it.rotSeed.w * 1.4 + p.y * 0.18) * 0.16 * w;
  let wp = xformPos(p, it);
  o.wp = wp; o.wn = xformNrm(in.nrm, it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fs(in : VOut, @builtin(front_facing) ff : bool) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let nearFadeVine = smoothstep(2.6, 6.4, length(in.wp - u.camPos.xyz));
  if (nearFadeVine < 0.02) { discard; }
  let t = u.camPos.w;
  var n = normalize(in.wn);
  if (!ff) { n = -n; }
  let v = normalize(u.camPos.xyz - in.wp);
  if (in.aux.w > 0.5) {
    // Heart-shaped hanging liana leaf cutout
    let ux = abs(in.uv.x - 0.5) * 2.0;
    let vy = in.uv.y;
    let prof = sin(spow(vy, 0.58) * 3.14159);
    if (ux > prof) { discard; }
    let lAlb = mix(vec3<f32>(0.020, 0.095, 0.048), vec3<f32>(0.048, 0.155, 0.072), vy) * (0.65 + 0.35 * smoothstep(0.18, 0.0, ux));
    let sunVis = sampleShadow(in.wp, n) * dappleMask(in.wp, t);
    var lCol = pbrLight(lAlb, n, v, 0.42, 0.0, sunVis, in.aux.y);
    lCol += vec3<f32>(0.18, 0.42, 0.12) * spow(max(dot(v, -u.sunDir.xyz), 0.0), 3.0) * sunVis * 0.42;
    return vec4<f32>(applyFog(lCol, in.wp), 1.0);
  }
  // Shaded woody-mossy rainforest stem (subtle dew/moss sheen, never flat unlit green tube!)
  let barkN = fbm3(vec2<f32>(in.uv.x * 8.0, in.uv.y * 22.0));
  let stemAlb = mix(vec3<f32>(0.036, 0.030, 0.026), vec3<f32>(0.032, 0.088, 0.044), smoothstep(0.32, 0.72, barkN));
  let sunVis = sampleShadow(in.wp, n) * dappleMask(in.wp, t);
  let col = pbrLight(stemAlb, n, v, 0.82, 0.0, sunVis, in.aux.y);
  return vec4<f32>(applyFog(col, in.wp), 1.0);
}
`;

export const MUSHROOM_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid];
  let wp = xformPos(in.pos, it);
  o.wp = wp; o.wn = xformNrm(in.nrm, it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fs(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let wp = in.wp; let t = u.camPos.w;
  let n = normalize(in.wn); let v = normalize(u.camPos.xyz - wp);
  let mat = in.aux.w; let pick = fract(in.seed * 0.317);
  let glowCol = mix(vec3<f32>(1.18, 0.24, 0.64), vec3<f32>(0.18, 0.96, 1.24), smoothstep(0.60, 0.80, pick));
  let warmGlow = mix(glowCol, vec3<f32>(1.05, 0.26, 0.78), smoothstep(0.86, 0.97, pick));
  let pulse = 0.82 + 0.18 * sin(t * 1.2 + in.seed);

  if (mat < 0.5) {
    let fib = fbm(vec2<f32>(in.uv.x * 18.0, in.uv.y * 10.0));
    let stalk = mix(vec3<f32>(0.11, 0.082, 0.105), warmGlow * 0.26, in.aux.x) * (0.62 + 0.48 * fib);
    let col = pbrLight(stalk, n, v, 0.72, 0.0, sampleShadow(wp, n) * dappleMask(wp, t), in.aux.y) + warmGlow * in.aux.x * 0.28 * pulse;
    return vec4<f32>(applyFog(col, wp), 1.0);
  } else if (mat < 1.5) {
    let mott = fbm(in.uv * 24.0 + in.seed * 0.7);
    let sp = smoothstep(0.76, 0.90, mott) * smoothstep(0.18, 0.82, in.aux.z);
    let capBase = mix(vec3<f32>(0.068, 0.020, 0.095), vec3<f32>(0.195, 0.048, 0.155), smoothstep(0.22, 1.0, in.aux.z));
    let capTint = mix(capBase, vec3<f32>(0.038, 0.112, 0.145), smoothstep(0.60, 0.80, pick) * 0.78);
    let sunVis = sampleShadow(wp, n) * dappleMask(wp, t);
    var col = pbrLight(capTint, n, v, 0.86, 0.0, sunVis, in.aux.y);
    let rim = spow(1.0 - max(dot(n, v), 0.0), 3.0);
    let backGlow = spow(max(dot(v, -u.sunDir.xyz), 0.0), 2.5) * 0.30;
    col += warmGlow * (sp * 0.22 + rim * 0.28 + in.aux.z * 0.06 + backGlow * in.aux.z) * pulse;
    return vec4<f32>(applyFog(col, wp), 1.0);
  } else {
    let gillRib = smoothstep(-0.35, 0.92, sin(in.uv.x * 6.28318 * 34.0));
    let edgeSoft = smoothstep(0.0, 0.22, in.uv.y) * smoothstep(1.0, 0.45, in.uv.y);
    let emissive = warmGlow * (0.28 + 0.65 * gillRib) * in.aux.x * edgeSoft * pulse * 0.68;
    return vec4<f32>(applyFog(emissive, wp), 1.0);
  }
}
`;

export const CRYSTAL_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid]; let t = u.camPos.w;
  var q = in.pos * it.posScale.w;
  let spin = it.rotSeed.x + t * (0.10 + fract(it.rotSeed.w) * 0.09);
  q = rotZ(rotX(rotY(q, spin), it.rotSeed.y), it.rotSeed.z);
  let wp = q + it.posScale.xyz + vec3<f32>(0.0, sin(t * 0.68 + it.rotSeed.w * 2.1) * 0.58, 0.0);
  o.wp = wp; o.wn = normalize(rotZ(rotX(rotY(in.nrm, spin), it.rotSeed.y), it.rotSeed.z));
  o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@vertex fn vsStatic(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid];
  let wp = xformPos(in.pos, it);
  o.wp = wp; o.wn = xformNrm(in.nrm, it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fsRock(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let nBase = normalize(in.wn); let v = normalize(u.camPos.xyz - in.wp);
  var wN = pow(abs(nBase), vec3<f32>(4.0));
  wN /= max(0.0001, wN.x + wN.y + wN.z);
  let grain = fbm3(in.wp.yz * 1.45) * wN.x + fbm3(in.wp.xz * 1.45) * wN.y + fbm3(in.wp.xy * 1.45) * wN.z;
  let fine = fbm3(in.wp.yz * 3.8) * wN.x + fbm3(in.wp.xz * 3.8) * wN.y + fbm3(in.wp.xy * 3.8) * wN.z;
  let strata = sin(in.wp.y * 4.4 + grain * 3.2);
  let n = normalize(nBase + vec3<f32>((grain - 0.5) * 0.45, strata * 0.34, (fine - 0.5) * 0.45) * 0.65);
  let moss = smoothstep(0.26, 0.72, nBase.y) * in.aux.z;
  let rockCol = mix(vec3<f32>(0.052, 0.056, 0.072), vec3<f32>(0.145, 0.128, 0.118), smoothstep(0.28, 0.78, grain) * (0.58 + 0.42 * smoothstep(-0.4, 0.6, strata)));
  let alb = mix(rockCol * (0.72 + 0.42 * fine), vec3<f32>(0.042, 0.148, 0.062) * (0.72 + 0.45 * fine), moss * 0.90);
  var col = pbrLight(alb, n, v, mix(0.84, 0.92, moss), 0.0, sampleShadow(in.wp, nBase) * dappleMask(in.wp, u.camPos.w), in.aux.y);
  col += vec3<f32>(0.05, 0.34, 0.50) * smoothstep(0.20, -0.82, nBase.y) * 0.24;
  return vec4<f32>(applyFog(col, in.wp), 1.0);
}
@fragment fn fsCrystal(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let n = normalize(in.wn); let v = normalize(u.camPos.xyz - in.wp);
  let ndv = max(dot(n, v), 0.0);
  let fres = spow(1.0 - ndv, 2.4);
  let t = u.camPos.w;
  let pulse = 0.84 + 0.16 * sin(t * 1.9 + in.seed * 3.1 + in.uv.y * 4.0);
  let inner = fbm(in.uv * 11.0 + in.seed * 0.5);
  let tint = smoothstep(0.25, 0.78, 1.0 - in.aux.w);
  let deepCore = mix(vec3<f32>(0.012, 0.12, 0.38), vec3<f32>(0.20, 0.018, 0.32), tint);
  let edgeGlow = mix(vec3<f32>(0.16, 1.02, 1.65), vec3<f32>(1.05, 0.22, 1.42), tint);
  let baseHeat = mix(1.0, 0.38, in.uv.y);
  let spec = spow(max(dot(reflect(-u.sunDir.xyz, n), v), 0.0), 96.0) * vec3<f32>(2.4, 1.9, 1.4);
  let col = (deepCore * (0.42 + 0.85 * inner) + edgeGlow * (0.20 + 1.12 * fres) * baseHeat * in.aux.z) * pulse + spec * 0.92;
  return vec4<f32>(applyFog(col, in.wp), 1.0);
}
`;

export const SHIP_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid];
  let wp = xformPos(in.pos, it);
  o.wp = wp; o.wn = xformNrm(in.nrm, it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fsHull(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let wp = in.wp; let t = u.camPos.w;
  let n = normalize(in.wn); let v = normalize(u.camPos.xyz - wp);
  let mat = in.aux.w;
  if (mat > 2.5) {
    let flk = 0.82 + 0.18 * sin(t * 6.5) * sin(t * 2.9);
    return vec4<f32>(applyFog(vec3<f32>(0.22, 2.05, 2.65) * flk, wp), 1.0);
  }
  if (mat > 1.5) {
    // Crisp dark obsidian-sapphire canopy glass with sharp mullions, hairline crack & faint dying HUD
    let frame = max(smoothstep(0.472, 0.494, abs(fract(in.uv.x * 3.0) - 0.5)), smoothstep(0.476, 0.495, abs(fract(in.uv.y * 2.0) - 0.5)));
    let crack = smoothstep(0.016, 0.002, abs((in.uv.x - 0.34) * 1.15 + (in.uv.y - 0.48) * 0.75 + sin(in.uv.y * 26.0) * 0.012)) * step(0.18, in.uv.y) * step(in.uv.y, 0.76);
    let fres = spow(1.0 - max(dot(n, v), 0.0), 3.8);
    let reflCol = mix(vec3<f32>(0.032, 0.072, 0.145), vec3<f32>(0.18, 0.22, 0.28), smoothstep(0.32, 0.92, n.y));
    let spec = spow(max(dot(reflect(-u.sunDir.xyz, n), v), 0.0), 420.0) * vec3<f32>(1.4, 1.18, 0.92);
    let hudFlick = 0.65 + 0.35 * sin(t * 4.2);
    let consoleGlow = vec3<f32>(0.025, 0.18, 0.24) * smoothstep(0.36, 0.04, abs(in.uv.x - 0.5)) * smoothstep(0.42, 0.12, in.uv.y) * hudFlick;
    let baseGlass = vec3<f32>(0.005, 0.010, 0.018) + consoleGlow + reflCol * fres * 0.62 + spec * 0.32 + vec3<f32>(0.24, 0.30, 0.36) * crack * 0.52;
    let glass = mix(baseGlass, vec3<f32>(0.052, 0.058, 0.072), frame * 0.90);
    return vec4<f32>(applyFog(glass, wp), 1.0);
  }
  let wear = fbm(in.uv * 16.0);
  let grime = fbm(vec2<f32>(in.uv.x * 26.0, in.uv.y * 6.0));
  let seamH = smoothstep(0.486, 0.498, abs(fract(in.uv.y * 4.0 + floor(in.uv.x * 4.0) * 0.25) - 0.5));
  let seamV = smoothstep(0.490, 0.498, abs(fract(in.uv.x * 4.0) - 0.5));
  let seam = max(seamH, seamV);
  let rivets = smoothstep(0.42, 0.47, abs(fract(in.uv.x * 28.0) - 0.5)) * smoothstep(0.45, 0.49, abs(fract(in.uv.y * 4.0) - 0.5));
  let stripe = smoothstep(0.40, 0.415, in.uv.y) * smoothstep(0.50, 0.485, in.uv.y);
  var alb = mix(vec3<f32>(0.26, 0.30, 0.35), vec3<f32>(0.09, 0.10, 0.125), step(0.5, mat));
  alb = mix(alb, vec3<f32>(0.62, 0.24, 0.075), stripe * (1.0 - step(0.5, mat)) * 0.72 * smoothstep(0.28, 0.72, wear));
  alb *= (0.70 + 0.34 * wear) * (1.0 - seam * 0.56) * (1.0 - rivets * 0.18);
  // Dark soot & rain-streak weathering (crisp metal-grime contrast, zero muddy green smear!)
  let soot = smoothstep(0.32, 0.0, n.y) * smoothstep(0.25, 0.78, wear) * 0.65;
  alb = mix(alb, vec3<f32>(0.025, 0.022, 0.024), max(soot, smoothstep(0.68, 0.94, grime) * 0.38));
  let moss = smoothstep(0.58, 0.92, n.y) * smoothstep(0.56, 0.82, wear) * (1.0 - step(0.5, mat) * 0.5);
  alb = mix(alb, vec3<f32>(0.042, 0.122, 0.052), moss * 0.78);
  let rough = mix(mix(0.22, 0.58, wear * 0.6 + grime * 0.4), 0.92, max(moss, soot * 0.7));
  let metal = mix(0.84, 0.0, max(moss, soot * 0.65));
  let sunVis = sampleShadow(wp, n) * dappleMask(wp, t);
  let col = pbrLight(alb, n, v, rough, metal, sunVis, in.aux.y) + alb * vec3<f32>(0.08, 0.12, 0.18) * (0.35 + 0.65 * max(n.y, 0.0));
  return vec4<f32>(applyFog(col, wp), 1.0);
}
@fragment fn fsGrowth(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let n = normalize(in.wn); let v = normalize(u.camPos.xyz - in.wp); let t = u.camPos.w;
  if (in.aux.w > 1.5) {
    let ux = abs(in.uv.x - 0.5) * 2.0;
    let vy = in.uv.y;
    let taper = sin(spow(vy, 0.48) * 3.14159);
    let leafWave = abs(sin((vy - ux * 0.24) * 11.0 * 3.14159));
    let serration = 0.28 + 0.72 * spow(leafWave, 0.45);
    let rachis = smoothstep(0.08, 0.015, ux);
    let leaflet = smoothstep(taper * serration, taper * serration - 0.14, ux);
    let alpha = max(rachis * (1.0 - smoothstep(0.92, 1.0, vy)), leaflet);
    if (alpha < 0.32) { discard; }
    let fernCol = mix(vec3<f32>(0.038, 0.125, 0.058), vec3<f32>(0.058, 0.185, 0.082), smoothstep(0.25, 0.95, vy));
    let sunVis = sampleShadow(in.wp, n) * dappleMask(in.wp, t);
    let col = pbrLight(fernCol, n, v, 0.58, 0.0, sunVis, in.aux.y * (0.45 + 0.55 * vy));
    return vec4<f32>(applyFog(col, in.wp), 1.0);
  }
  if (in.aux.w > 0.5) {
    return vec4<f32>(applyFog(vec3<f32>(0.24, 1.45, 0.82) * (0.75 + 0.25 * sin(t * 2.2 + in.wp.z)), in.wp), 1.0);
  }
  let alb = vec3<f32>(0.044, 0.028, 0.030);
  var col = pbrLight(alb, n, v, 0.88, 0.0, sampleShadow(in.wp, n) * dappleMask(in.wp, t), in.aux.y);
  return vec4<f32>(applyFog(col, in.wp), 1.0);
}
`;

export const MONO_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid];
  let wp = xformPos(in.pos, it);
  o.wp = wp; o.wn = xformNrm(in.nrm, it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@vertex fn vsHalo(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid]; let t = u.camPos.w;
  var p = in.pos - vec3<f32>(0.0, 20.6, 0.4);
  p = rotY(rotZ(p, t * 0.18), t * 0.11);
  p += vec3<f32>(0.0, 20.6 + sin(t * 0.72) * 0.55, 0.4);
  let wp = xformPos(p, it);
  o.wp = wp; o.wn = xformNrm(rotY(rotZ(in.nrm, t * 0.18), t * 0.11), it); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fs(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let wp = in.wp; let t = u.camPos.w;
  let nBase = normalize(in.wn); let v = normalize(u.camPos.xyz - wp);
  if (in.aux.w > 1.5) {
    let pulse = 0.86 + 0.14 * sin(t * 1.4);
    let edge = spow(1.0 - max(dot(nBase, v), 0.0), 2.2);
    return vec4<f32>(applyFog((vec3<f32>(1.15, 0.48, 0.10) + vec3<f32>(1.45, 0.85, 0.30) * edge) * pulse, wp), 1.0);
  }
  var wN = pow(abs(nBase), vec3<f32>(4.0));
  wN /= max(0.0001, wN.x + wN.y + wN.z);
  let grain = fbm3(wp.yz * 0.72) * wN.x + fbm3(wp.xz * 0.72) * wN.y + fbm3(wp.xy * 0.72) * wN.z;
  let fine = fbm3(wp.yz * 2.4) * wN.x + fbm3(wp.xz * 2.4) * wN.y + fbm3(wp.xy * 2.4) * wN.z;
  let streaks = fbm3(vec2<f32>(wp.x * 1.35 + wp.z * 0.8, wp.y * 0.18));
  let ashlar = smoothstep(0.94, 0.996, abs(sin(wp.y * 1.25 + grain * 1.2))) * 0.14;
  let n = normalize(nBase + vec3<f32>((grain - 0.5) * 0.55, (fine - 0.5) * 0.44, (streaks - 0.5) * 0.40) * 1.15);
  let basalt = mix(vec3<f32>(0.088, 0.095, 0.112), vec3<f32>(0.21, 0.185, 0.162), grain * 0.62 + fine * 0.38);
  let moss = smoothstep(0.28, 0.78, nBase.y) * smoothstep(0.26, 0.68, grain * 0.7 + fine * 0.3);
  var alb = mix(basalt * (0.56 + 0.54 * streaks) * (1.0 - ashlar), vec3<f32>(0.045, 0.165, 0.068) * (0.72 + 0.48 * fine), moss * 0.88);
  let shadowD = sampleShadow(wp, nBase);
  let sunVis = shadowD * dappleMask(wp, t) * smoothstep(0.05, 0.55, nBase.y + 0.25);
  var col = pbrLight(alb, n, v, mix(0.86, 0.95, moss), 0.0, sunVis, in.aux.y);
  // Dramatic Rembrandt side-raking warm key + cool fill + upward chest-gem amber bounce sculpting the carved face!
  let monoRim = spow(1.0 - max(dot(nBase, v), 0.0), 2.5) * max(dot(nBase, normalize(vec3<f32>(0.78, 0.52, -0.32))), 0.0);
  col += vec3<f32>(1.10, 0.60, 0.22) * monoRim * 0.70;
  let rakeKey = max(dot(n, normalize(vec3<f32>(0.84, 0.24, 0.48))), 0.0);
  col += alb * vec3<f32>(0.58, 0.38, 0.24) * rakeKey * in.aux.y;
  let coolFill = max(dot(n, normalize(vec3<f32>(-0.82, 0.32, 0.42))), 0.0);
  col += alb * vec3<f32>(0.10, 0.18, 0.28) * coolFill * in.aux.y;
  let cCore = wp - vec3<f32>(-13.7, 16.06, -67.5);
  let cSpill = 1.0 / (1.0 + dot(cCore, cCore) * 0.085);
  let cDir = normalize(vec3<f32>(-13.7, 16.06, -67.5) - wp);
  col += vec3<f32>(1.42, 0.70, 0.18) * cSpill * (0.28 + 0.72 * max(dot(n, cDir), 0.0)) * 0.62;
  let rimL = spow(1.0 - max(dot(nBase, v), 0.0), 2.8) * 0.16;
  col += vec3<f32>(0.22, 0.38, 0.56) * rimL;
  if (in.aux.w > 0.5) {
    let gx = abs(fract(in.uv.x) - 0.5);
    let gy = smoothstep(0.35, 0.92, sin(in.uv.y * 38.0 + grain * 1.8) * sin(in.uv.y * 13.0));
    let glyph = smoothstep(0.34, 0.08, gx) * gy;
    col += vec3<f32>(0.96, 0.52, 0.16) * glyph * 0.20 * (0.78 + 0.22 * sin(t * 1.1 + wp.y * 0.25));
  }
  return vec4<f32>(applyFog(col, wp), 1.0);
}
@fragment fn fsWaterfall(in : VOut) -> @location(0) vec4<f32> {
  if (u.params.w > 0.5 && in.wp.y < 1.12) { discard; }
  let t = u.camPos.w;
  if (in.aux.w > 2.5) {
    // Animated concentric plunge-pool splash foam rings!
    let r = length(in.uv - vec2<f32>(0.5)) * 2.0;
    let ring = sin(r * 16.0 - t * 5.2) * 0.5 + 0.5;
    let churn = fbm3(in.uv * 11.0 + vec2<f32>(t * 0.8, -t * 1.1));
    let foam = clamp((smoothstep(0.65, 0.1, r) * 0.85 + ring * smoothstep(0.95, 0.25, r) * 0.55) * (0.55 + 0.65 * churn), 0.0, 1.0);
    let col = mix(vec3<f32>(0.12, 0.28, 0.36), vec3<f32>(0.82, 0.92, 0.96), foam);
    return vec4<f32>(applyFog(col, in.wp), foam * smoothstep(1.0, 0.55, r) * 0.78);
  }
  let flow1 = fbm3(vec2<f32>(in.uv.x * 9.0, in.uv.y * 5.2 - t * 4.4));
  let flow2 = fbm3(vec2<f32>(in.uv.x * 22.0, in.uv.y * 3.2 - t * 6.8));
  let streak = smoothstep(0.28, 0.84, flow1 * 0.50 + flow2 * 0.50);
  let splash = smoothstep(0.66, 1.0, in.uv.y) * (0.55 + 0.45 * flow2);
  let crest = smoothstep(0.16, 0.0, in.uv.y) * 0.65;
  let foam = clamp(streak * 0.88 + splash * 0.95 + crest, 0.0, 1.0);
  let edgeFade = smoothstep(0.0, 0.26, in.uv.x) * smoothstep(1.0, 0.74, in.uv.x);
  let mistCol = mix(vec3<f32>(0.08, 0.22, 0.30), vec3<f32>(0.80, 0.90, 0.95), foam);
  let alpha = clamp((0.20 + foam * 0.72) * edgeFade * (0.35 + 0.65 * smoothstep(1.0, 0.86, in.uv.y) + splash * 0.45), 0.0, 0.86);
  return vec4<f32>(applyFog(mistCol, in.wp), alpha);
}
`;

export const MANTA_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid]; let t = u.camPos.w;
  let spd = it.rotSeed.z; let rad = it.rotSeed.y; let ph = it.rotSeed.w + t * spd;
  let cx = it.posScale.x + sin(ph) * rad;
  let cy = it.posScale.y + sin(ph * 2.0) * 2.0;
  let cz = it.posScale.z + cos(ph * 0.72) * rad * 1.15;
  let dx = cos(ph) * rad * spd; let dy = cos(ph * 2.0) * 4.0 * spd;
  let dz = -sin(ph * 0.72) * rad * 1.15 * 0.72 * spd;
  let yaw = atan2(-dx, -dz);
  let pitch = atan2(dy, length(vec2<f32>(dx, dz))) * 0.45;
  var p = in.pos;
  p.y += sin(t * 2.4 + it.rotSeed.w - in.aux.z * 0.68) * 0.56 * smoothstep(0.15, 2.8, in.aux.z) * (1.0 + in.uv.y * 0.45);
  p = rotY(rotX(p * it.posScale.w, pitch), yaw);
  let wp = p + vec3<f32>(cx, cy, cz);
  o.wp = wp; o.wn = normalize(rotY(rotX(in.nrm, pitch), yaw)); o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fs(in : VOut) -> @location(0) vec4<f32> {
  let n = normalize(in.wn); let v = normalize(u.camPos.xyz - in.wp);
  let edge = clamp(in.aux.x, 0.0, 1.0);
  let body = mix(vec3<f32>(0.012, 0.024, 0.072), vec3<f32>(0.036, 0.014, 0.095), in.uv.y);
  let spot = smoothstep(0.72, 0.92, fbm(in.uv * 16.0 + vec2<f32>(in.seed * 0.3, 0.0)));
  let gillStripe = smoothstep(0.55, 0.95, sin(in.uv.x * 26.0 + in.uv.y * 8.0) * 0.5 + 0.5) * smoothstep(0.2, 0.72, edge) * (1.0 - smoothstep(0.7, 0.95, edge));
  let rimCol = mix(vec3<f32>(0.10, 0.92, 1.32), vec3<f32>(0.82, 0.26, 0.78), fract(in.seed * 0.29 + in.uv.y * 0.35));
  let pulse = 0.80 + 0.20 * sin(u.camPos.w * 2.4 + in.seed - in.uv.y * 4.0);
  let glow = spot * 0.48 + gillStripe * 0.34 + smoothstep(0.74, 0.98, edge) * 0.32 + in.aux.w * 0.30;
  let backSss = spow(max(dot(v, -u.sunDir.xyz), 0.0), 2.6) * vec3<f32>(0.14, 0.48, 0.68) * 0.44;
  let col = pbrLight(body, n, v, 0.68, 0.0, 0.58, 1.0) + rimCol * glow * pulse + backSss;
  return vec4<f32>(applyFog(col, in.wp), 1.0);
}
`;

// Glassy mirror-clear dark obsidian rainforest stream with soft rippled reflections & shore froth
export const WATER_WGSL = /*WGSL*/ `
${COMMON}
@vertex fn vs(in : VIn) -> VOut {
  var o : VOut;
  o.wp = in.pos; o.wn = vec3<f32>(0.0, 1.0, 0.0); o.uv = in.uv; o.aux = in.aux; o.seed = 0.0;
  o.clip = u.viewProj * vec4<f32>(in.pos, 1.0);
  return o;
}
@fragment fn fs(in : VOut) -> @location(0) vec4<f32> {
  let wp = in.wp; let t = u.camPos.w; let depth = max(0.0, in.aux.x);
  let p1 = wp.xz * 1.15 + vec2<f32>(t * 0.09, t * 0.46);
  let p2 = wp.xz * 2.95 + vec2<f32>(-t * 0.14, t * 0.64);
  let h1 = vnoise(p1); let h2 = vnoise(p2);
  let h1x = vnoise(p1 + vec2<f32>(0.10, 0.0)); let h1z = vnoise(p1 + vec2<f32>(0.0, 0.10));
  let h2x = vnoise(p2 + vec2<f32>(0.10, 0.0)); let h2z = vnoise(p2 + vec2<f32>(0.0, 0.10));
  let d = length(wp - u.camPos.xyz);
  let rippleFade = 1.0 - smoothstep(28.0, 118.0, d);
  let n = normalize(vec3<f32>(((h1 - h1x) + (h2 - h2x) * 0.7) * 0.56 * rippleFade, 1.0, ((h1 - h1z) + (h2 - h2z) * 0.7) * 0.56 * rippleFade));

  let v = normalize(u.camPos.xyz - wp);
  let ndv = max(dot(n, v), 0.001);
  let fres = clamp(0.22 + 0.72 * spow(1.0 - ndv, 2.4), 0.24, 0.92);

  let rc = u.reflVP * vec4<f32>(wp, 1.0);
  var ruv = rc.xy / max(rc.w, 0.001) * vec2<f32>(0.5, -0.5) + vec2<f32>(0.5, 0.5);
  ruv = clamp(ruv + n.xz * 0.022, vec2<f32>(0.006), vec2<f32>(0.994));
  let rOff = vec2<f32>(0.0014, 0.0032);
  let reflRaw = (textureSampleLevel(reflTex, linSamp, ruv, 0.0).rgb
               + textureSampleLevel(reflTex, linSamp, clamp(ruv + rOff, vec2<f32>(0.006), vec2<f32>(0.994)), 0.0).rgb * 0.5
               + textureSampleLevel(reflTex, linSamp, clamp(ruv - rOff, vec2<f32>(0.006), vec2<f32>(0.994)), 0.0).rgb * 0.5) * 0.5;
  // Crisp soft-knee tone compression preserves glowing mushrooms, monolith & arch reflections clearly!
  let refl = reflRaw / (vec3<f32>(1.0) + reflRaw * 0.42);
  let reflAtten = smoothstep(0.99, 0.24, ndv);

  let deepCol = vec3<f32>(0.003, 0.015, 0.032);
  let shallowCol = vec3<f32>(0.018, 0.118, 0.135);
  let caustic = spow(smoothstep(0.46, 0.94, h1 * 0.45 + h2 * 0.55), 3.2) * exp(-depth * 0.78);
  var body = mix(shallowCol, deepCol, 1.0 - exp(-depth * 1.15)) + vec3<f32>(0.18, 0.78, 0.72) * caustic * 0.22;
  let sunVis = sampleShadow(wp, vec3<f32>(0.0, 1.0, 0.0)) * dappleMask(wp, t);
  let h = normalize(u.sunDir.xyz + v);
  let spec = spow(max(dot(n, h), 0.0), 380.0) * vec3<f32>(6.8, 4.0, 1.9) * sunVis;
  let shoreFoam = exp(-depth * 14.0) * smoothstep(0.0, 0.35, depth) * (0.24 + 0.76 * vnoise(wp.xz * 3.8 + vec2<f32>(t * 0.18, -t * 0.32)));
  let col = mix(body, refl, fres * (0.68 + 0.32 * reflAtten)) + spec + vec3<f32>(0.20, 0.34, 0.40) * shoreFoam * 0.12;
  return vec4<f32>(applyFog(col, wp), smoothstep(0.0, 0.22, depth) * 0.95);
}
`;

// Crisp twilight sky with layered clouds, distant misty forest canopy silhouettes, twinkling stars & cratered crescent moon
export const SKY_WGSL = /*WGSL*/ `
${COMMON}
@vertex fn vs(@builtin(vertex_index) vid : u32) -> @builtin(position) vec4<f32> {
  let pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(pts[vid], 0.99999, 1.0);
}
@fragment fn fs(@builtin(position) pos : vec4<f32>) -> @location(0) vec4<f32> {
  let ndc = vec2<f32>(pos.x * u.res.z * 2.0 - 1.0, 1.0 - pos.y * u.res.w * 2.0);
  let pFar = u.invViewProj * vec4<f32>(ndc, 1.0, 1.0);
  let rd = normalize(pFar.xyz / pFar.w - u.camPos.xyz);
  let sunCos = max(dot(rd, u.sunDir.xyz), 0.0);
  let elev = clamp(rd.y, -0.2, 1.0);

  let horizonViolet = vec3<f32>(0.028, 0.022, 0.095);
  let midPlum = vec3<f32>(0.115, 0.056, 0.22);
  let zenithIndigo = vec3<f32>(0.24, 0.14, 0.20);
  var sky = mix(horizonViolet, midPlum, smoothstep(-0.04, 0.28, elev));
  sky = mix(sky, zenithIndigo, smoothstep(0.24, 0.85, elev));
  let cu = rd.xz / max(0.14, elev + 0.14);
  let cloud1 = fbm(cu * 1.45 + vec2<f32>(u.camPos.w * 0.010, -u.camPos.w * 0.007));
  let cloud2 = fbm(cu * 3.6 - vec2<f32>(u.camPos.w * 0.006, u.camPos.w * 0.009));
  let cloudBand = cloud1 * 0.62 + cloud2 * 0.38;
  let cloudMask = smoothstep(0.32, 0.78, cloudBand);
  let cloudLit = mix(vec3<f32>(0.06, 0.036, 0.18), vec3<f32>(1.08, 0.52, 0.28), smoothstep(0.36, 0.84, cloudBand) * (0.28 + 0.72 * spow(sunCos, 1.6)));
  sky = mix(sky, sky * 0.55 + cloudLit * 0.72, cloudMask * 0.74 * smoothstep(-0.01, 0.16, elev));

  // Varied distant twilight stars (cool blue & warm ivory pinpoint temps, occluded cleanly behind moon!)
  let starGrid = rd.xz / max(0.2, elev + 0.22) * 160.0;
  let starCell = floor(starGrid);
  let starF = fract(starGrid) - 0.5;
  let sr = h21(starCell);
  let sTone = mix(vec3<f32>(0.72, 0.86, 1.0), vec3<f32>(1.0, 0.88, 0.72), fract(sr * 17.3));
  let starDot = smoothstep(0.24, 0.03, length(starF)) * step(0.986, sr) * (1.0 - cloudMask * 0.82) * smoothstep(0.10, 0.38, elev);
  sky += sTone * starDot * (0.35 + 0.65 * sin(u.camPos.w * 2.4 + sr * 40.0)) * (0.5 + 0.7 * fract(sr * 31.1));

  // Opaque solid sphere crescent alien moon lit from UPPER-RIGHT matching the golden sun!
  let moonDir = normalize(vec3<f32>(-0.18, 0.74, -0.64));
  let mAng = dot(rd, moonDir);
  let mRad = 0.9882;
  let moonDisc = smoothstep(mRad - 0.0004, mRad + 0.0004, mAng);
  let mRight = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), moonDir));
  let mUp = cross(moonDir, mRight);
  let mDelta = rd - moonDir;
  let mUV = vec2<f32>(dot(mDelta, mRight), dot(mDelta, mUp)) * 18.0;
  let rNorm = clamp(length(mUV) / 2.75, 0.0, 1.0);
  let mZ = sqrt(max(0.0, 1.0 - rNorm * rNorm));
  let mSphereN = normalize(mRight * (mUV.x / 2.75) + mUp * (mUV.y / 2.75) - moonDir * mZ);
  let mSun = normalize(vec3<f32>(0.78, 0.42, -0.46));
  let litTerm = smoothstep(-0.08, 0.46, dot(mSphereN, mSun));
  let mMaria = fbm(mUV * 1.65 + vec2<f32>(1.1, -0.8));
  let mCraters = fbm(mUV * 5.6 - vec2<f32>(2.4, 1.7));
  let mTex = smoothstep(0.22, 0.78, mMaria * 0.64 + mCraters * 0.36);
  let litAlb = mix(vec3<f32>(0.48, 0.42, 0.50), vec3<f32>(0.96, 0.85, 0.76), mTex);
  let earthShine = vec3<f32>(0.036, 0.038, 0.072) * (0.7 + 0.3 * mTex);
  let moonFinal = mix(earthShine, litAlb * (0.28 + 0.76 * litTerm), litTerm);
  sky = mix(sky, moonFinal, moonDisc);
  sky += vec3<f32>(0.52, 0.38, 0.68) * smoothstep(0.980, mRad, mAng) * 0.07 * (1.0 - moonDisc);

  // Soft multi-layered misty mountain horizon silhouettes (eliminates blank purple void & triangle peaks!)
  let az = atan2(rd.x, rd.z);
  let ridge1 = 0.035 + fbm3(vec2<f32>(az * 3.8 + 0.8, 1.4)) * 0.145;
  let ridge2 = 0.012 + fbm3(vec2<f32>(az * 7.2 + 3.1, 2.7)) * 0.11;
  let ridge3 = -0.01 + fbm3(vec2<f32>(az * 13.5 + 5.7, 4.1)) * 0.075;
  let sil1 = smoothstep(ridge1 + 0.010, ridge1 - 0.008, elev);
  let sil2 = smoothstep(ridge2 + 0.010, ridge2 - 0.008, elev);
  let sil3 = smoothstep(ridge3 + 0.008, ridge3 - 0.006, elev);
  sky = mix(sky, mix(vec3<f32>(0.078, 0.048, 0.165), vec3<f32>(0.22, 0.12, 0.18), spow(sunCos, 2.0) * 0.45), sil1 * 0.78);
  sky = mix(sky, vec3<f32>(0.044, 0.032, 0.118), sil2 * 0.84);
  sky = mix(sky, vec3<f32>(0.022, 0.022, 0.078), sil3 * 0.90);

  sky += vec3<f32>(1.15, 0.54, 0.18) * spow(sunCos, 7.5) * 0.52;
  sky += vec3<f32>(2.8, 1.55, 0.62) * spow(sunCos, 52.0) * 1.10;
  sky += vec3<f32>(4.6, 3.2, 1.7) * smoothstep(0.9968, 0.9993, sunCos);
  return vec4<f32>(sky, 1.0);
}
`;

// Sparse delicate green/gold spores, widely dispersed luminous insect trails, slender falling leaves
export const PARTICLE_WGSL = /*WGSL*/ `
${COMMON}
struct POut {
  @builtin(position) clip : vec4<f32>,
  @location(0) wp : vec3<f32>,
  @location(1) uv : vec2<f32>,
  @location(2) col : vec3<f32>,
  @location(3) kind : f32,
};
fn h1(n : f32) -> f32 { return fract(sin(n * 127.1 + 311.7) * 43758.5453123); }

@vertex fn vsSpore(@builtin(vertex_index) vid : u32, @builtin(instance_index) iid : u32) -> POut {
  let fi = f32(iid); let t = u.camPos.w;
  let corners = array<vec2<f32>, 6>(vec2<f32>(-1,-1),vec2<f32>(1,-1),vec2<f32>(1,1),vec2<f32>(-1,-1),vec2<f32>(1,1),vec2<f32>(-1,1));
  let c = corners[vid];
  let ang = h1(fi * 1.13) * 6.28318;
  let rad = 12.0 + sqrt(h1(fi * 2.17)) * 78.0;
  let wp = vec3<f32>(sin(t * 0.14 + fi * 0.37) * 2.0 + cos(ang) * rad, fract(h1(fi * 3.11) + t * (0.012 + h1(fi * 4.19) * 0.018)) * 34.0 + 1.5, cos(t * 0.12 + fi * 0.51) * 2.0 + sin(ang) * rad - 8.0);
  let sz = (0.020 + h1(fi * 5.71) * 0.028) * (0.65 + 0.35 * sin(t * 3.2 + fi * 1.9));
  let right = normalize(vec3<f32>(u.viewProj[0][0], u.viewProj[1][0], u.viewProj[2][0]));
  let up = normalize(vec3<f32>(u.viewProj[0][1], u.viewProj[1][1], u.viewProj[2][1]));
  var o : POut;
  o.clip = u.viewProj * vec4<f32>(wp + right * c.x * sz + up * c.y * sz, 1.0);
  o.wp = wp; o.uv = c;
  o.col = mix(vec3<f32>(0.32, 2.25, 0.72), vec3<f32>(2.45, 1.85, 0.35), h1(fi * 7.31)) * (0.55 + 0.45 * sin(t * 4.2 + fi));
  o.kind = 0.0;
  return o;
}

@vertex fn vsInsect(@builtin(vertex_index) vid : u32, @builtin(instance_index) iid : u32) -> POut {
  let fi = f32(iid); let t = u.camPos.w;
  let corners = array<vec2<f32>, 6>(vec2<f32>(-1,-1),vec2<f32>(1,-1),vec2<f32>(1,1),vec2<f32>(-1,-1),vec2<f32>(1,1),vec2<f32>(-1,1));
  let c = corners[vid];
  // 8 smaller gracefully dispersed flocks drifting along canopy/river corridors (never one flat blue dot patch!)
  let flockId = floor(fi / 24.0);
  let fc = vec3<f32>((h1(flockId * 13.7) - 0.5) * 44.0, 4.8 + h1(flockId * 19.3) * 14.0, -52.0 + h1(flockId * 29.1) * 86.0);
  let ft = t * (0.72 + h1(flockId * 5.3) * 0.42) + fi * 0.27;
  let wp = fc + vec3<f32>(sin(ft * 1.1 + flockId) * 5.4 + cos(t * 2.6 + fi) * 0.85, sin(ft * 1.6 + fi * 0.4) * 2.1, cos(ft * 0.9 + flockId * 2.0) * 5.2 + sin(t * 2.2 + fi * 1.3) * 0.85);
  let sz = 0.032 + h1(fi * 3.7) * 0.022;
  let right = normalize(vec3<f32>(u.viewProj[0][0], u.viewProj[1][0], u.viewProj[2][0]));
  let up = normalize(vec3<f32>(u.viewProj[0][1], u.viewProj[1][1], u.viewProj[2][1]));
  var o : POut;
  o.clip = u.viewProj * vec4<f32>(wp + right * c.x * sz + up * c.y * sz, 1.0);
  o.wp = wp; o.uv = c;
  let sel = h1(flockId * 9.7);
  o.col = mix(mix(vec3<f32>(0.42, 1.85, 1.65), vec3<f32>(1.95, 0.56, 1.35), step(0.42, sel)), vec3<f32>(2.35, 1.82, 0.52), step(0.68, sel)) * (0.55 + 0.45 * sin(t * 14.0 + fi * 3.3));
  o.kind = 2.0;
  return o;
}

@vertex fn vsLeaf(@builtin(vertex_index) vid : u32, @builtin(instance_index) iid : u32) -> POut {
  let fi = f32(iid); let t = u.camPos.w;
  let corners = array<vec2<f32>, 6>(vec2<f32>(-1,-1),vec2<f32>(1,-1),vec2<f32>(1,1),vec2<f32>(-1,-1),vec2<f32>(1,1),vec2<f32>(-1,1));
  let c = corners[vid];
  let fall = fract(h1(fi * 1.91) + t * (0.025 + h1(fi * 2.83) * 0.022));
  let wp = vec3<f32>((h1(fi * 4.3) - 0.5) * 68.0 + sin(t * 1.1 + fi) * 2.4, 30.0 * (1.0 - fall) + 1.5, -58.0 + h1(fi * 6.7) * 102.0 + cos(t * 0.85 + fi * 1.4) * 2.2);
  let spin = t * (1.6 + h1(fi * 8.1) * 1.4) + fi;
  var lp = rotY(rotX(rotZ(vec3<f32>(c.x * 0.14, c.y * 0.065, 0.0), spin), sin(t * 2.3 + fi) * 0.8), spin * 0.7);
  var o : POut;
  o.clip = u.viewProj * vec4<f32>(wp + lp, 1.0);
  o.wp = wp; o.uv = c;
  o.col = mix(vec3<f32>(0.16, 0.34, 0.14), vec3<f32>(0.42, 0.28, 0.12), step(0.55, h1(fi * 3.5)));
  o.kind = 1.0;
  return o;
}

@vertex fn vsMist(@builtin(vertex_index) vid : u32, @builtin(instance_index) iid : u32) -> POut {
  let fi = f32(iid); let t = u.camPos.w;
  let corners = array<vec2<f32>, 6>(vec2<f32>(-1,-1),vec2<f32>(1,-1),vec2<f32>(1,1),vec2<f32>(-1,-1),vec2<f32>(1,1),vec2<f32>(-1,1));
  let c = corners[vid];
  let drift = sin(t * 0.14 + fi * 1.7) * 4.5;
  let isSmoke = fi >= 16.0;
  var wp = vec3<f32>(0.0);
  var sz = 7.5;
  var col = vec3<f32>(0.24, 0.22, 0.36);
  if (isSmoke) {
    // Rising curling vapor/smoke plume drifting lazily out of the crashed spacecraft's port nacelle!
    let sf = fi - 16.0;
    let life = fract(sf / 12.0 + t * 0.085);
    wp = vec3<f32>(26.2 - life * 2.4 + sin(t * 0.65 + sf) * (0.4 + life * 1.1), 6.2 + life * 11.2, 1.4 + life * 1.6 + cos(t * 0.55 + sf) * (0.3 + life));
    sz = mix(0.85, 3.8, life);
    col = mix(vec3<f32>(0.36, 0.30, 0.28), vec3<f32>(0.18, 0.16, 0.26), life) * (1.0 - life) * 0.62;
  } else {
    // Low dreamy translucent valley-mist sheets skimming over the stream & shrine plunge pool!
    let mz = mix(-66.0, 26.0, fi / 15.0);
    let rx = 10.5 * sin(mz * 0.025 + 0.2) + 4.0 * cos(mz * 0.052);
    wp = vec3<f32>(rx + drift * 0.55 + (h1(fi * 5.7) - 0.5) * 6.0, 2.2 + h1(fi * 3.1) * 1.4, mz);
    sz = 5.5 + h1(fi * 8.3) * 4.5;
    col = mix(vec3<f32>(0.16, 0.18, 0.30), vec3<f32>(0.28, 0.18, 0.32), h1(fi * 2.3));
  }
  let right = normalize(vec3<f32>(u.viewProj[0][0], u.viewProj[1][0], u.viewProj[2][0]));
  let up = normalize(vec3<f32>(u.viewProj[0][1], u.viewProj[1][1], u.viewProj[2][1]));
  var o : POut;
  o.clip = u.viewProj * vec4<f32>(wp + right * c.x * sz + up * c.y * (sz * select(0.32, 0.85, isSmoke)), 1.0);
  o.wp = wp; o.uv = c; o.col = col; o.kind = select(3.0, 4.0, isSmoke);
  return o;
}

@fragment fn fs(in : POut) -> @location(0) vec4<f32> {
  let dist = length(in.wp - u.camPos.xyz);
  if (in.kind > 2.5) {
    let r2 = dot(in.uv, in.uv);
    if (r2 > 1.0) { discard; }
    let w = exp(-r2 * 3.2) * smoothstep(1.0, 0.18, r2);
    let fade = smoothstep(4.5, 13.0, dist);
    let alpha = w * fade * select(0.11, 0.24, in.kind > 3.5);
    return vec4<f32>(applyFog(in.col, in.wp), alpha);
  }
  let nearFade = smoothstep(8.0, 15.0, dist);
  if (in.kind < 0.5) {
    let r2 = dot(in.uv, in.uv);
    if (r2 > 1.0) { discard; }
    let glow = exp(-r2 * 4.4) * smoothstep(1.0, 0.20, r2) * nearFade * (1.0 - smoothstep(22.0, 76.0, dist));
    return vec4<f32>(min(in.col, vec3<f32>(1.05)) * glow * 0.42, glow);
  } else if (in.kind > 1.5) {
    let r2 = dot(in.uv, in.uv);
    if (r2 > 1.0) { discard; }
    let glow = exp(-r2 * 5.2) * smoothstep(1.0, 0.26, r2) * nearFade * (1.0 - smoothstep(18.0, 66.0, dist));
    return vec4<f32>(min(in.col, vec3<f32>(1.15)) * glow * 0.58, glow);
  } else {
    let lx = in.uv.x;
    let ly = in.uv.y * 0.5 + 0.5;
    let prof = sin(spow(ly, 0.68) * 3.14159) * 0.72;
    if (abs(lx) > prof) { discard; }
    let soft = smoothstep(prof, prof * 0.55, abs(lx));
    let fade = smoothstep(8.0, 15.0, dist) * (1.0 - smoothstep(22.0, 56.0, dist)) * smoothstep(24.0, 14.0, in.wp.y) * soft;
    return vec4<f32>(applyFog(in.col * 0.85, in.wp) * fade, fade * 0.65);
  }
}
`;

export const VOL_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var depthTex : texture_depth_multisampled_2d;
@group(1) @binding(1) var volSrc : texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) vid : u32) -> @builtin(position) vec4<f32> {
  let pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(pts[vid], 0.0, 1.0);
}
fn hgPhase(cosT : f32, g : f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159 * spow(1.0 + g2 - 2.0 * g * cosT, 1.5));
}
@fragment fn fsMarch(@builtin(position) pos : vec4<f32>) -> @location(0) vec4<f32> {
  let dims = vec2<f32>(textureDimensions(depthTex));
  let halfUv = pos.xy / max(vec2<f32>(1.0), dims * 0.5);
  let pxFull = clamp(vec2<i32>(halfUv * dims), vec2<i32>(0), vec2<i32>(dims) - vec2<i32>(1));
  let depth = textureLoad(depthTex, pxFull, 0);
  let ndc = vec2<f32>(halfUv.x * 2.0 - 1.0, 1.0 - halfUv.y * 2.0);
  let pWorld = u.invViewProj * vec4<f32>(ndc, depth, 1.0);
  let wpEnd = pWorld.xyz / pWorld.w;
  let ray = wpEnd - u.camPos.xyz;
  let maxDist = min(length(ray), 104.0);
  let rd = ray / max(0.001, length(ray));

  let steps = 28;
  let stepLen = maxDist / f32(steps);
  let jit = ign(pos.xy);
  let t = u.camPos.w;
  let sunCos = dot(rd, u.sunDir.xyz);
  let phase = 0.04 + 1.38 * hgPhase(sunCos, 0.72);

  var acc = vec3<f32>(0.0);
  for (var i = 0; i < steps; i++) {
    let dist = (f32(i) + jit) * stepLen;
    let p = u.camPos.xyz + rd * dist;
    let sc = u.shadowVP * vec4<f32>(p, 1.0);
    let suv = sc.xy * vec2<f32>(0.5, -0.5) + vec2<f32>(0.5, 0.5);
    var lit = 0.42;
    if (suv.x > 0.01 && suv.x < 0.99 && suv.y > 0.01 && suv.y < 0.99 && sc.z > 0.0 && sc.z < 1.0) {
      lit = textureSampleCompareLevel(shadowTex, shadowSamp, suv, sc.z - 0.002);
    }
    let gobo = spow(dappleMask(p, t), 1.85);
    let hFade = smoothstep(-0.5, 4.5, p.y) * smoothstep(54.0, 14.0, p.y);
    let warm = mix(vec3<f32>(1.52, 0.78, 0.30), vec3<f32>(0.22, 0.14, 0.38), smoothstep(42.0, 102.0, dist) * 0.58);
    let tr = exp(-dist * 0.016);
    acc += warm * lit * gobo * hFade * tr * stepLen * 0.0135;
  }
  return vec4<f32>(acc * phase, depth);
}
@fragment fn fsBlur(@builtin(position) pos : vec4<f32>) -> @location(0) vec4<f32> {
  let dim = vec2<i32>(textureDimensions(volSrc));
  let p = vec2<i32>(pos.xy);
  let center = textureLoad(volSrc, clamp(p, vec2<i32>(0), dim - vec2<i32>(1)), 0);
  var sum = center.rgb * 0.25; var wSum = 0.25;
  let offs = array<vec2<i32>, 8>(
    vec2<i32>(-2,0),vec2<i32>(2,0),vec2<i32>(0,-2),vec2<i32>(0,2),
    vec2<i32>(-1,-1),vec2<i32>(1,-1),vec2<i32>(-1,1),vec2<i32>(1,1)
  );
  for (var i = 0; i < 8; i++) {
    let s = textureLoad(volSrc, clamp(p + offs[i], vec2<i32>(0), dim - vec2<i32>(1)), 0);
    let w = exp(-abs(s.a - center.a) * 120.0) * 0.12;
    sum += s.rgb * w; wSum += w;
  }
  return vec4<f32>(sum / wSum, center.a);
}
`;

export const SHAFT_WGSL = /*WGSL*/ `
${COMMON}
@group(1) @binding(0) var<storage, read> insts : array<Inst>;
@vertex fn vs(in : VIn, @builtin(instance_index) iid : u32) -> VOut {
  var o : VOut; let it = insts[iid];
  let r = it.posScale.w;
  let h = it.rotSeed.x;
  let sd = normalize(u.sunDir.xyz);
  let side = normalize(cross(vec3<f32>(0.0, 0.0, 1.0), sd));
  let fwd = normalize(cross(sd, side));
  let local = vec3<f32>(in.pos.x * r, in.pos.y * h, in.pos.z * r);
  let wp = it.posScale.xyz + side * local.x + sd * local.y + fwd * local.z;
  let wn = normalize(side * in.nrm.x + sd * in.nrm.y + fwd * in.nrm.z);
  o.wp = wp; o.wn = wn; o.uv = in.uv; o.aux = in.aux; o.seed = it.rotSeed.w;
  o.clip = u.viewProj * vec4<f32>(wp, 1.0);
  return o;
}
@fragment fn fs(in : VOut) -> @location(0) vec4<f32> {
  let n = normalize(in.wn);
  let v = normalize(u.camPos.xyz - in.wp);
  let edge = spow(abs(dot(n, v)), 9.5);
  let vFade = smoothstep(0.0, 0.46, in.uv.y) * smoothstep(1.0, 0.34, in.uv.y);
  let dist = length(in.wp - u.camPos.xyz);
  let dFade = smoothstep(14.0, 30.0, dist) * (1.0 - smoothstep(66.0, 118.0, dist));
  let t = u.camPos.w;
  let wisp = 0.22 + 0.78 * fbm(vec2<f32>(in.uv.x * 13.0 + sin(in.uv.y * 4.0) * 0.55, in.uv.y * 3.8 - t * 0.1 + in.seed));
  let col = vec3<f32>(1.28, 0.72, 0.30) * edge * vFade * dFade * wisp * 0.044;
  return vec4<f32>(col, 0.0);
}
`;

export const BLOOM_WGSL = /*WGSL*/ `
@group(0) @binding(0) var srcTex : texture_2d<f32>;
@group(0) @binding(1) var srcSamp : sampler;
@group(0) @binding(2) var<uniform> params : vec4<f32>;
@vertex fn vs(@builtin(vertex_index) vid : u32) -> @builtin(position) vec4<f32> {
  let pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(pts[vid], 0.0, 1.0);
}
@fragment fn fsDown(@builtin(position) pos : vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy * params.xy; let o = params.xy * 1.0;
  var c = textureSampleLevel(srcTex, srcSamp, uv, 0.0).rgb * 0.25
        + (textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(-o.x, 0.0), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>( o.x, 0.0), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(0.0, -o.y), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(0.0,  o.y), 0.0).rgb) * 0.125
        + (textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(-o.x, -o.y), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>( o.x, -o.y), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(-o.x,  o.y), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>( o.x,  o.y), 0.0).rgb) * 0.0625;
  if (params.z > 0.0) {
    let l = max(c.r, max(c.g, c.b));
    let k = max(l - params.z, 0.0) / max(l, 0.0001);
    c = min(c * k * smoothstep(params.z * 0.7, params.z * 1.4, l), vec3<f32>(4.2));
  }
  return vec4<f32>(c, 1.0);
}
@fragment fn fsUp(@builtin(position) pos : vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy * params.xy; let o = params.xy * 1.25;
  let c = textureSampleLevel(srcTex, srcSamp, uv, 0.0).rgb * 0.25
        + (textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(-o.x, 0.0), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>( o.x, 0.0), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(0.0, -o.y), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(0.0,  o.y), 0.0).rgb) * 0.125
        + (textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(-o.x, -o.y), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>( o.x, -o.y), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>(-o.x,  o.y), 0.0).rgb
         + textureSampleLevel(srcTex, srcSamp, uv + vec2<f32>( o.x,  o.y), 0.0).rgb) * 0.0625;
  return vec4<f32>(c * params.w, 1.0);
}
`;

export const COMP_WGSL = /*WGSL*/ `
@group(0) @binding(0) var hdrTex : texture_2d<f32>;
@group(0) @binding(1) var volTex : texture_2d<f32>;
@group(0) @binding(2) var bloomTex : texture_2d<f32>;
@group(0) @binding(3) var samp : sampler;
@group(0) @binding(4) var<uniform> params : vec4<f32>;
@vertex fn vs(@builtin(vertex_index) vid : u32) -> @builtin(position) vec4<f32> {
  let pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(pts[vid], 0.0, 1.0);
}
fn acesFilm(x : vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
}
fn ign(px : vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(px, vec2<f32>(0.06711056, 0.00583715))));
}
@fragment fn fs(@builtin(position) pos : vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pos.xy * params.xy;
  var col = textureSampleLevel(hdrTex, samp, uv, 0.0).rgb
          + textureSampleLevel(volTex, samp, uv, 0.0).rgb
          + textureSampleLevel(bloomTex, samp, uv, 0.0).rgb * params.w;
  let q = uv * 2.0 - 1.0;
  col *= 1.0 - dot(q, q) * 0.16;
  col = acesFilm(col * params.z);
  let lum = dot(col, vec3<f32>(0.2126, 0.7152, 0.0722));
  col = clamp(mix(vec3<f32>(lum), col, 1.15), vec3<f32>(0.0), vec3<f32>(1.0));
  var srgb = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  let dither = (ign(pos.xy) + ign(pos.xy + vec2<f32>(17.3, 9.1)) - 1.0) * (2.5 / 255.0);
  return vec4<f32>(clamp(srgb + dither, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
`;
