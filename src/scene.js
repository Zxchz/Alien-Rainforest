// Deterministic world assembly, instancing buffers, camera poses, and 60s fly-through spline.
import { makeRng, terrainH, terrainNormal, ravineX, WORLD_HALF, WATER_Y, SHIP_X, SHIP_Z, MONOLITH_X, MONOLITH_Z, clamp, lerp } from './math.js';
import {
  buildTerrain, buildWater, buildTreeVariant, buildStoneArch,
  buildRockOverhang, buildCrystalBoulder, buildCrystalOutcrop, buildGiantMushroom,
  buildExoticFlower, buildGroundCover, buildSpacecraft,
  buildColossalSculpture, buildMantaCreature, buildSunShafts,
  buildCliffShelf, buildFallenLog, buildWaterLily,
} from './geom.js';

export const INST_STRIDE = 8; // pos(3), scale(1), yaw(1), tiltX(1), tiltZ(1), seed(1)

function packInstances(list) {
  const arr = new Float32Array(list.length * INST_STRIDE);
  for (let i = 0; i < list.length; i++) {
    const o = list[i], k = i * INST_STRIDE;
    arr[k] = o[0]; arr[k + 1] = o[1]; arr[k + 2] = o[2]; arr[k + 3] = o[3];
    arr[k + 4] = o[4]; arr[k + 5] = o[5]; arr[k + 6] = o[6]; arr[k + 7] = o[7];
  }
  return { data: arr, count: list.length };
}

function distToClearZones(x, z) {
  // Keep sightline channel & set-piece clearances uncluttered
  const dShip = Math.hypot(x - SHIP_X, z - SHIP_Z);
  const dMono = Math.hypot(x - MONOLITH_X, z - MONOLITH_Z);
  const rx = ravineX(z);
  const dCenter = Math.abs(x - rx);
  return { dShip, dMono, dCenter };
}

export function buildWorldData() {
  const rng = makeRng(133742);
  const nrm = [0, 1, 0];

  const terrain = buildTerrain();
  const water = buildWater();
  const treeHeroA = buildTreeVariant(101, 1.04, true, false);
  const treeHeroB = buildTreeVariant(202, 1.1, true, false);
  const treeGiant = buildTreeVariant(255, 1.0, false, true);
  const treeStdA = buildTreeVariant(303, 0.96, false, false);
  const treeStdB = buildTreeVariant(404, 0.9, false, false);
  const archMesh1 = buildStoneArch(44, 28, 2.8, 11);
  const archMesh2 = buildStoneArch(52, 32, 3.0, 27);
  const rockMesh = buildRockOverhang(77);
  const shelfMesh = buildCliffShelf(91);
  const logMesh = buildFallenLog(144);
  const lilyMesh = buildWaterLily(211);
  const crystalMeshA = buildCrystalBoulder(55, 0);
  const crystalMeshB = buildCrystalBoulder(89, 1);
  const crystalMeshC = buildCrystalBoulder(123, 2);
  const outcropMesh = buildCrystalOutcrop(63);
  const mushA = buildGiantMushroom(701, 0);
  const mushB = buildGiantMushroom(702, 1);
  const flowerMesh = buildExoticFlower(808);
  const coverMesh = buildGroundCover(909, false);
  const coverBroadMesh = buildGroundCover(915, true);
  const shipMesh = buildSpacecraft();
  const monoMesh = buildColossalSculpture();
  const mantaMesh = buildMantaCreature();
  const shaftMesh = buildSunShafts();

  // Differentiated hero arches (wider, loftier Arch #2 keeps Pose 3 & fly-through sightlines 100% open!)
  const arch1Inst = packInstances([[ravineX(-8) - 0.5, 1.8, -8, 1.0, 0.14, 0, 0, 1.0]]);
  const arch2Inst = packInstances([[ravineX(-38) + 1.5, 2.2, -37.5, 1.04, -0.24, 0, 0, 2.0]]);

  // Spacecraft placement: settled firmly into sculpted earthen impact berm, nose & wings clearly visible!
  const shipY = terrainH(SHIP_X, SHIP_Z) + 1.32;
  const shipInst = packInstances([[SHIP_X, shipY, SHIP_Z, 1.15, 2.35, -0.06, 0.18, 0.0]]);

  // Colossal stone sculpture rising majestically from ceremonial basin pool (full crown, stairs & waterfalls fit Pose 3!)
  const monoY = terrainH(MONOLITH_X, MONOLITH_Z) - 1.2;
  const monoInst = packInstances([[MONOLITH_X, monoY, MONOLITH_Z, 0.62, 0.14, 0, 0, 0.0]]);

  // Hero framing trees (cathedral nave framing, left edge clear, sightline to Arch #1, ship & monolith wide open!)
  const heroA = [];
  const heroB = [];
  const giants = [];
  const heroCoords = [
    [-19.5, 34, 1.04], [17.5, 36, 0.98],
    [-19.0, 20, 1.1],  [21.0, 24, 1.05],
    [-22.0, 6, 1.15],  [28.0, -14, 1.1],
    [-21.5, -22, 1.06],[22.0, -28, 1.12],
    [-26.0, -48, 1.2], [20.5, -52, 1.12],
    [-33.0, 50, 1.08], [26.0, 48, 1.06],
    [-18.0, 62, 1.04], [24.0, 62, 1.0],
  ];
  // Seat every trunk strictly on genuinely flat terraces with NO cliff-edge drop-off (zero hanging roots!)
  const treeBaseY = (x, z) => Math.min(
    terrainH(x, z),
    terrainH(x - 4.2, z), terrainH(x + 4.2, z), terrainH(x, z - 4.2), terrainH(x, z + 4.2),
    terrainH(x - 3.2, z - 3.2), terrainH(x + 3.2, z - 3.2), terrainH(x - 3.2, z + 3.2), terrainH(x + 3.2, z + 3.2)
  ) - 0.6;
  const onFlatEnough = (x, z, minNy = 0.72) => { terrainNormal(x, z, nrm); return nrm[1] >= minNy; };
  const onTerrace = (x, z, rad = 5.4, maxDrop = 4.2) => {
    const hc = terrainH(x, z);
    for (let dx = -rad; dx <= rad; dx += rad) {
      for (let dz = -rad; dz <= rad; dz += rad) {
        if (dx === 0 && dz === 0) continue;
        if (hc - terrainH(x + dx, z + dz) > maxDrop) return false;
      }
    }
    return true;
  };
  heroCoords.forEach(([ox, z, s], idx) => {
    const dir = ox < 0 ? -1 : 1;
    let x = ravineX(z) + ox;
    for (let step = 0; step < 16; step++) {
      if (onFlatEnough(x, z, 0.72) && onTerrace(x, z, 5.4, 4.2) && Math.hypot(x - SHIP_X, z - SHIP_Z) >= 24.0 && Math.hypot(x - MONOLITH_X, z - MONOLITH_Z) >= 22.0) break;
      x += dir * 2.5;
    }
    if (!onFlatEnough(x, z, 0.70) || !onTerrace(x, z, 5.4, 4.4) || Math.hypot(x - SHIP_X, z - SHIP_Z) < 24.0) return;
    if (Math.hypot(x - MONOLITH_X, z - MONOLITH_Z) < 22.0 || Math.abs(x - ravineX(z)) < 11.5) return;
    const y = treeBaseY(x, z) - 2.6;
    const item = [x, y, z, s, rng() * Math.PI * 2, (rng() - 0.5) * 0.06, (rng() - 0.5) * 0.06, rng() * 100];
    if (idx % 2 === 0) heroA.push(item); else heroB.push(item);
  });
  // Emergent towering mother trees breaking up the aerial canopy silhouette!
  const giantCoords = [[-44, 18], [46, -12], [-50, -42], [48, -56], [-38, -76], [36, 40]];
  for (const [gx, gz] of giantCoords) {
    if (!onFlatEnough(gx, gz, 0.68) || !onTerrace(gx, gz, 4.8, 4.5)) continue;
    giants.push([gx, treeBaseY(gx, gz) - 1.2, gz, 1.05 + rng() * 0.15, rng() * Math.PI * 2, 0, 0, rng() * 100]);
  }

  // Dense surrounding forest trees (reject cliff-edge overhangs so zero roots hang in mid-air!)
  const stdA = [];
  const stdB = [];
  for (let i = 0; i < 1200 && stdA.length + stdB.length < 230; i++) {
    const x = lerp(-126, 126, rng());
    const z = lerp(-122, 114, rng());
    const { dShip, dMono, dCenter } = distToClearZones(x, z);
    if (dCenter < 20.5 && z > -74 && z < 66) continue;
    if (dShip < 25.0) continue;
    if (dMono < 25.0) continue;
    const y = terrainH(x, z);
    if (y < WATER_Y + 0.6) continue;
    terrainNormal(x, z, nrm);
    if (nrm[1] < 0.74) continue;
    if (!onTerrace(x, z, 5.4, 4.0)) continue;
    const s = 0.8 + rng() * 0.44;
    const item = [x, treeBaseY(x, z) - 2.6, z, s, rng() * Math.PI * 2, (rng() - 0.5) * 0.08, (rng() - 0.5) * 0.08, rng() * 100];
    if (rng() > 0.5) stdA.push(item); else stdB.push(item);
  }
  // Outer rim forest wall blended smoothly into mountain slope (shorter crowns so no trunk slivers poke through horizon!)
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    const rad = 104 + rng() * 18;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad - 4;
    const y = terrainH(x, z) - 3.5;
    const item = [x, y, z, 0.92 + rng() * 0.25, rng() * Math.PI * 2, 0, 0, rng() * 100];
    if (k % 2 === 0) stdA.push(item); else stdB.push(item);
  }

  // Only verified flat-terrace background trees far behind Pose 2 camera!
  const shipBackCoords = [[SHIP_X + 26, SHIP_Z - 20], [SHIP_X + 28, SHIP_Z - 6], [SHIP_X + 22, SHIP_Z - 28]];
  shipBackCoords.forEach(([bx, bz], k) => {
    if (!onTerrace(bx, bz, 6.0, 4.0)) return;
    const item = [bx, treeBaseY(bx, bz) - 0.8, bz, 0.92 + (k % 3) * 0.14, rng() * Math.PI * 2, 0, 0, rng() * 100];
    if (k % 2 === 0) stdA.push(item); else stdB.push(item);
  });

  // Grounded mossy boulders (sunk deeper into slopes so ZERO floating discs!)
  const rocks = [];
  for (let i = 0; i < 64; i++) {
    const z = lerp(-92, 86, rng());
    const side = rng() > 0.5 ? 1 : -1;
    const lat = side * (12.0 + rng() * 34.0);
    const x = ravineX(z) + lat;
    if (Math.hypot(x - SHIP_X, z - SHIP_Z) < 20.0) continue;
    if (Math.hypot(x - MONOLITH_X, z - MONOLITH_Z) < 44.0) continue;
    terrainNormal(x, z, nrm);
    if (nrm[1] < 0.72) continue;
    const y = terrainH(x, z) - 2.3;
    const s = 1.6 + rng() * 2.8;
    rocks.push([x, y, z, s, rng() * Math.PI * 2, (rng() - 0.5) * 0.18, (rng() - 0.5) * 0.18, rng() * 10]);
  }
  // Stream stepping boulders (skip spacecraft crash zone & nose completely!)
  for (let i = 0; i < 22; i++) {
    const z = lerp(-54, 52, i / 21 + (rng() - 0.5) * 0.03);
    const side = i % 2 === 0 ? 1 : -1;
    const x = ravineX(z) + side * (4.4 + rng() * 3.2);
    if (Math.hypot(x - SHIP_X, z - SHIP_Z) < 16.5) continue;
    const y = terrainH(x, z) - 0.25;
    rocks.push([x, y, z, 0.9 + rng() * 1.1, rng() * Math.PI * 2, 0.1, -0.1, rng() * 10]);
  }

  // Grounded glowing translucent crystal outcrops framing Arch #1 ledges & riverbanks (hero focal payoff in Pose 4!)
  const outcrops = [
    [ravineX(-6) - 8.4, terrainH(ravineX(-6) - 8.4, -5.5) + 0.25, -5.5, 1.35, 0.4, 0.08, -0.18, 1.1],
    [ravineX(-5) + 7.6, terrainH(ravineX(-5) + 7.6, -4.2) + 0.15, -4.2, 1.15, 2.2, -0.05, 0.14, 2.3],
    [ravineX(-10) - 9.2, terrainH(ravineX(-10) - 9.2, -10.5) + 0.35, -10.5, 1.42, 1.3, 0.1, -0.22, 3.6],
    [ravineX(-11) + 8.8, terrainH(ravineX(-11) + 8.8, -11.2) + 0.28, -11.2, 1.28, 3.5, -0.08, 0.2, 4.8],
    [ravineX(6) - 7.8, terrainH(ravineX(6) - 7.8, 6.0) + 0.1, 6.0, 0.95, 0.8, 0.06, -0.1, 5.9],
    [ravineX(1) - 8.2, terrainH(ravineX(1) - 8.2, 1.0) + 0.08, 1.0, 0.92, 2.9, -0.04, 0.1, 7.1],
  ];

  // Levitating crystalline islets (distributed across 3 distinct sculpted profiles, spaced gracefully!)
  const crystals = [
    [ravineX(18) - 15.2, 18.2, 18, 1.32, 0.4, 0.04, 0.06, 1.2],
    [ravineX(10) + 14.5, 23.4, 10, 1.12, 1.7, -0.05, 0.04, 2.5],
    [ravineX(-2) - 17.2, 21.5, -2, 1.36, 2.3, 0.04, -0.05, 3.8],
    [ravineX(-16) + 18.4, 23.6, -16, 1.28, 0.9, 0.05, 0.04, 4.9],
    [ravineX(-26) - 16.8, 24.4, -26, 1.38, 3.1, -0.04, 0.05, 5.7],
    [ravineX(-50) - 19.6, 27.2, -50, 1.72, 1.1, 0.03, -0.04, 6.4],
    [ravineX(-52) + 20.0, 26.8, -52, 1.62, 2.8, -0.04, 0.03, 7.2],
  ];
  for (let i = 0; i < 8; i++) {
    const z = lerp(-74, 58, rng());
    const x = ravineX(z) + (rng() > 0.5 ? 1 : -1) * (22 + rng() * 20);
    if (Math.hypot(x - SHIP_X, z - SHIP_Z) < 20) continue;
    if (Math.hypot(x - MONOLITH_X, z - MONOLITH_Z) < 26) continue;
    const y = Math.max(terrainH(x, z) + 15.0, 23.0 + rng() * 14.0);
    crystals.push([x, y, z, 0.85 + rng() * 1.05, rng() * Math.PI * 2, (rng() - 0.5) * 0.14, (rng() - 0.5) * 0.14, rng() * 20]);
  }

  // Giant bioluminescent mushrooms (rich clusters framing foreground, spacecraft, riverbanks, monolith)
  const mushListA = [];
  const mushListB = [];
  const pushMushCluster = (cx, cz, count, baseScale) => {
    for (let k = 0; k < count; k++) {
      const a = rng() * Math.PI * 2;
      const d = k === 0 ? 0 : (2.1 + rng() * 2.8);
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      const y = terrainH(x, z);
      if (y < WATER_Y + 0.15) continue;
      if (Math.hypot(x - SHIP_X, z - SHIP_Z) < 15.8) continue;
      // Keep Pose 0 sightline to crashed spacecraft completely clear of foreground mushrooms!
      if (x > ravineX(42.5) + 4.5 && x < SHIP_X + 6.0 && z > SHIP_Z + 4.0 && z < 36.0) continue;
      // Keep foreground bottom-right corner of Pose 3 monolith completely unobstructed!
      if (x > MONOLITH_X + 2.0 && x < MONOLITH_X + 24.0 && z > MONOLITH_Z + 10.0 && z < MONOLITH_Z + 32.0) continue;
      terrainNormal(x, z, nrm);
      if (nrm[1] < 0.76) continue; // keep mushrooms grounded on terraces, never clinging sideways on cliffs!
      const s = baseScale * (k === 0 ? 1.15 : 0.45 + rng() * 0.55);
      const item = [x, y - 0.15, z, s, rng() * Math.PI * 2, nrm[2] * 0.18, -nrm[0] * 0.18, rng() * 50];
      if ((k + Math.floor(cx)) % 2 === 0) mushListA.push(item); else mushListB.push(item);
    }
  };
  // Hero clusters (keep sightline in front of spacecraft & Pose 0 left clean!)
  pushMushCluster(ravineX(36) - 12.6, 36, 4, 0.95);
  pushMushCluster(ravineX(35) + 10.5, 35, 4, 1.0);
  pushMushCluster(ravineX(25) - 9.2, 25, 4, 0.92);
  pushMushCluster(SHIP_X + 12.2, SHIP_Z + 3.4, 4, 0.88);
  pushMushCluster(SHIP_X + 14.5, SHIP_Z - 9.5, 4, 0.85);
  pushMushCluster(MONOLITH_X - 16.5, MONOLITH_Z + 12.0, 5, 1.1);
  pushMushCluster(MONOLITH_X + 17.0, MONOLITH_Z + 10.5, 5, 1.05);
  for (let i = 0; i < 34; i++) {
    const z = lerp(-78, 68, rng());
    const side = rng() > 0.5 ? 1 : -1;
    const x = ravineX(z) + side * (7.2 + rng() * 24.0);
    if (Math.hypot(x - MONOLITH_X, z - MONOLITH_Z) < 14) continue;
    if (Math.hypot(x - SHIP_X, z - SHIP_Z) < 14.5) continue;
    pushMushCluster(x, z, 2 + Math.floor(rng() * 3), 0.65 + rng() * 0.65);
  }

  // Exotic flowers scattered near mushrooms, riverbanks, and foreground ledges (strictly clear of ship nose!)
  const flowers = [];
  for (let i = 0; i < 360 && flowers.length < 96; i++) {
    const z = lerp(-74, 62, rng());
    const x = ravineX(z) + (rng() > 0.5 ? 1 : -1) * (5.8 + rng() * 22.0);
    const y = terrainH(x, z);
    if (y < WATER_Y + 0.05) continue;
    terrainNormal(x, z, nrm);
    if (nrm[1] < 0.74) continue;
    if (Math.hypot(x - MONOLITH_X, z - MONOLITH_Z) < 9.5) continue;
    if (Math.hypot(x - SHIP_X, z - SHIP_Z) < 16.2) continue;
    flowers.push([x, y - 0.05, z, 0.7 + rng() * 0.75, rng() * Math.PI * 2, (rng() - 0.5) * 0.2, (rng() - 0.5) * 0.2, rng() * 30]);
  }
  // Extra flowers framing crash terrace perimeter outside the nose probe (r >= 15.8m!)
  for (let i = 0; i < 32; i++) {
    const a = rng() * Math.PI * 2;
    const r = 15.8 + rng() * 4.8;
    const x = SHIP_X + Math.cos(a) * r;
    const z = SHIP_Z + Math.sin(a) * r;
    const y = terrainH(x, z);
    if (y < WATER_Y + 0.1) continue;
    terrainNormal(x, z, nrm);
    if (nrm[1] < 0.8) continue;
    flowers.push([x, y - 0.05, z, 0.72 + rng() * 0.52, rng() * Math.PI * 2, 0, 0, rng() * 30]);
  }

  const cover = [];
  const coverBroad = [];
  for (let i = 0; i < 2800 && cover.length + coverBroad.length < 1520; i++) {
    const z = lerp(-86, 72, rng());
    const x = ravineX(z) + (rng() - 0.5) * 82.0;
    const y = terrainH(x, z);
    if (y < WATER_Y + 0.08) continue;
    terrainNormal(x, z, nrm);
    if (nrm[1] < 0.76) continue;
    if (Math.hypot(x - MONOLITH_X, z - MONOLITH_Z) < 11.0) continue;
    if (Math.hypot(x - SHIP_X, z - SHIP_Z) < 12.2) continue;
    const s = 0.78 + rng() * 1.48;
    const item = [x, y - 0.14, z, s, rng() * Math.PI * 2, nrm[2] * 0.24, -nrm[0] * 0.24, rng() * 40];
    if (rng() > 0.48) cover.push(item); else coverBroad.push(item);
  }

  // Exclude Pose 0 lower-left foreground & Pose 2 bottom boulder crest from distracting sticks/rocks
  const rocksClean = rocks.filter(([x, , z]) => Math.hypot(x - (ravineX(44) - 4), z - 36) > 5.5);
  // Keep mantas gracefully elevated cleanly above Arch #2 & fly-through arcs
  const mantas = [];
  for (let i = 0; i < 7; i++) {
    const z = lerp(18, -22, i / 6);
    const x = ravineX(z) + (i % 2 === 0 ? -1 : 1) * (6.4 + (i % 3) * 1.4);
    const y = 26.8 + (i % 3) * 2.2;
    mantas.push([x, y, z, 0.34 + rng() * 0.12, rng() * Math.PI * 2, 1.8 + rng() * 0.9, 0.085 + rng() * 0.035, rng() * 60]);
  }

  // Delicate angled golden god rays behind landmarks (never chalking out monolith or arch!)
  const shafts = [
    [ravineX(24) - 2.0, 2.0, 24.0, 3.6, 54.0, 0, 0, 1.0],
    [ravineX(16) - 6.5, 4.0, 14.0, 4.0, 56.0, 0, 0, 1.5],
    [SHIP_X + 3.0, 5.0, SHIP_Z - 4.0, 4.4, 52.0, 0, 0, 3.0],
    [ravineX(-6) - 1.5, 4.0, -6.0, 4.8, 56.0, 0, 0, 4.0],
    [MONOLITH_X - 8.5, 6.0, MONOLITH_Z - 4.0, 5.4, 62.0, 0, 0, 6.0],
    [MONOLITH_X + 10.5, 6.0, MONOLITH_Z - 2.0, 5.0, 60.0, 0, 0, 7.0],
    [ravineX(-48) + 6.0, 4.0, -48.0, 4.8, 58.0, 0, 0, 10.0],
  ];

  // Filter hero trees too close to spacecraft cliff rim so zero hanging trunks above Pose 2
  const heroFiltered = (list) => list.filter(([x, , z]) => Math.hypot(x - SHIP_X, z - SHIP_Z) > 15.5);
  // Stratified cantilevered cliff ledges sunk deeply into mid-valley canyon walls (clear of Pose 0/3 foregrounds!)
  const shelves = [];
  for (let i = 0; i < 24; i++) {
    const z = lerp(-56, 26, i / 23 + (rng() - 0.5) * 0.02);
    const side = i % 2 === 0 ? -1 : 1;
    const x = ravineX(z) + side * (22.5 + rng() * 6.5);
    if (Math.hypot(x - SHIP_X, z - SHIP_Z) < 18.5) continue;
    if (Math.hypot(x - MONOLITH_X, z - MONOLITH_Z) < 34.0) continue;
    const y = Math.min(terrainH(x, z), terrainH(x - side * 3.5, z)) - 1.2;
    if (y < WATER_Y + 3.5) continue;
    const yaw = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    shelves.push([x, y, z, 1.35 + rng() * 1.15, yaw + (rng() - 0.5) * 0.35, (rng() - 0.5) * 0.08, (rng() - 0.5) * 0.08, rng() * 20]);
  }
  // Gnarled mossy fallen rainforest logs resting cleanly on gentle banks & forest floor
  const logs = [];
  const logSpots = [
    [ravineX(34) - 10.5, 34, 0.65], [ravineX(22) - 11.2, 22, -0.55],
    [ravineX(14) + 12.2, 14, 0.9],  [ravineX(-18) - 11.5, -18, 0.4],
    [ravineX(-26) + 11.8, -26, -0.7], [ravineX(-46) - 13.5, -46, 0.3],
    [ravineX(29) + 11.6, 29, -0.35], [SHIP_X + 10.8, SHIP_Z + 11.5, 1.2],
  ];
  for (const [lx, lz, yaw] of logSpots) {
    if (Math.hypot(lx - SHIP_X, lz - SHIP_Z) < 14.5) continue;
    const ly = terrainH(lx, lz);
    if (ly < WATER_Y + 0.25) continue;
    logs.push([lx, ly - 0.18, lz, 0.85 + rng() * 0.42, yaw, (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.1, rng() * 30]);
  }
  // Floating dark-jade water-lilies & glowing river lotuses hugging calm stream edges
  const lilies = [];
  for (let i = 0; i < 32; i++) {
    const z = lerp(-56, 38, i / 31 + (rng() - 0.5) * 0.02);
    const side = i % 2 === 0 ? -1 : 1;
    const x = ravineX(z) + side * (2.6 + rng() * 2.2);
    if (WATER_Y - terrainH(x, z) < 0.25) continue;
    lilies.push([x, WATER_Y, z, 0.72 + rng() * 0.55, rng() * Math.PI * 2, 0, 0, rng() * 40]);
  }

  // Also filter flowers clear of foreground giant mushroom caps so zero petals clip mushroom domes!
  const allMush = mushListA.concat(mushListB);
  const flowersClean = flowers.filter(([fx, , fz]) => !allMush.some(([mx, , mz]) => Math.hypot(fx - mx, fz - mz) < 2.2));
  // Remove any crystal island overlapping a giant mushroom canopy (horizontal < 12m & vertical < 14m)
  const crystalsClean = crystals.filter(([cx, cy, cz]) => !allMush.some(([mx, my, mz]) => Math.hypot(cx - mx, cz - mz) < 12.0 && Math.abs(cy - my) < 14.0));
  const crysA = [], crysB = [], crysC = [];
  crystalsClean.forEach((it, idx) => {
    const mod = idx % 3;
    if (mod === 0) crysA.push(it); else if (mod === 1) crysB.push(it); else crysC.push(it);
  });
  return {
    terrain, water,
    treeHeroA, treeHeroB, treeGiant, treeStdA, treeStdB,
    archMesh1, archMesh2, rockMesh, shelfMesh, logMesh, lilyMesh,
    crystalMeshA, crystalMeshB, crystalMeshC, outcropMesh,
    mushA, mushB, flowerMesh, coverMesh, coverBroadMesh,
    shipMesh, monoMesh, mantaMesh, shaftMesh,
    inst: {
      arch1: arch1Inst,
      arch2: arch2Inst,
      ship: shipInst,
      mono: monoInst,
      heroA: packInstances(heroFiltered(heroA)),
      heroB: packInstances(heroFiltered(heroB)),
      giants: packInstances(giants),
      stdA: packInstances(stdA),
      stdB: packInstances(stdB),
      rocks: packInstances(rocksClean),
      shelves: packInstances(shelves),
      logs: packInstances(logs),
      lilies: packInstances(lilies),
      crysA: packInstances(crysA),
      crysB: packInstances(crysB),
      crysC: packInstances(crysC),
      outcrops: packInstances(outcrops),
      mushA: packInstances(mushListA),
      mushB: packInstances(mushListB),
      flowers: packInstances(flowersClean),
      cover: packInstances(cover),
      coverBroad: packInstances(coverBroad),
      mantas: packInstances(mantas),
      shafts: packInstances(shafts),
    },
    counts: {
      sporeCount: 960,
      insectCount: 256,
      leafCount: 160,
      mistCount: 28,
    },
  };
}

// 6 fixed verification camera poses: [ex, ey, ez, tx, ty, tz, name]
export const CAMERA_POSES = [
  [ravineX(42.5) + 1.4, 11.4, 42.5, -3.2, 15.2, -52.0, 'pose0_establishing'],
  [ravineX(26) + 2.5, 5.4, 26.0, ravineX(8) - 5.5, 29.5, 2.0, 'pose1_under_canopy'],
  [SHIP_X - 13.8, terrainH(SHIP_X, SHIP_Z) + 4.1, SHIP_Z + 16.5, SHIP_X + 0.2, terrainH(SHIP_X, SHIP_Z) + 1.4, SHIP_Z - 0.8, 'pose2_spacecraft'],
  [MONOLITH_X + 1.2, 11.2, MONOLITH_Z + 32.0, MONOLITH_X, 16.0, MONOLITH_Z, 'pose3_monolith'],
  [ravineX(12.2) - 3.6, 8.0, 12.2, ravineX(-14) - 1.2, 14.8, -22.0, 'pose4_arch_crystals'],
  [ravineX(44) + 5.2, 44.2, 44.0, ravineX(-20), 15.0, -28.0, 'pose5_aerial_canopy'],
];

// Scripted 60s smooth Catmull-Rom fly-through keyframes — wide clearance past arches, walls, islands & mantas!
const FLY_KEYS = [
  [0.0,  ravineX(44) + 1.5, 11.2, 44.0,  -3.0, 15.0, -50.0],
  [8.0,  ravineX(30) + 0.5, 8.2,  30.0,   3.0, 11.5, -8.0],
  [16.0, ravineX(15) - 2.0, 9.2,  15.0,  SHIP_X, terrainH(SHIP_X, SHIP_Z) + 1.8, SHIP_Z],
  [23.0, ravineX(4),        8.6,  4.0,   ravineX(-14), 14.0, -24.0],
  [31.0, ravineX(-20),      10.6, -20.0, MONOLITH_X, 17.8, MONOLITH_Z],
  [39.0, MONOLITH_X + 1.4,  12.6, -42.5, MONOLITH_X, 18.2, MONOLITH_Z],
  [45.0, ravineX(-24),      37.5, -24.0, ravineX(8), 11.5, 18.0],
  [52.0, ravineX(16),       35.5, 16.0,  ravineX(-26), 11.5, -36.0],
  [60.0, ravineX(44) + 1.5, 11.2, 44.0,  -3.0, 15.0, -50.0],
];

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// Zero-alloc fly-through sampler: writes [ex,ey,ez, tx,ty,tz] into out6
export function sampleFlythrough(timeSec, out6) {
  const t = ((timeSec % 60) + 60) % 60;
  const n = FLY_KEYS.length;
  let seg = 0;
  for (let i = 0; i < n - 1; i++) {
    if (t >= FLY_KEYS[i][0] && t <= FLY_KEYS[i + 1][0]) { seg = i; break; }
  }
  const k0 = FLY_KEYS[Math.max(0, seg - 1)];
  const k1 = FLY_KEYS[seg];
  const k2 = FLY_KEYS[Math.min(n - 1, seg + 1)];
  const k3 = FLY_KEYS[Math.min(n - 1, seg + 2)];
  const u = (t - k1[0]) / Math.max(1e-4, k2[0] - k1[0]);
  for (let c = 0; c < 6; c++) {
    out6[c] = catmull(k0[c + 1], k1[c + 1], k2[c + 1], k3[c + 1], u);
  }
}
