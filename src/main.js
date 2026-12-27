// Pure WebGPU Alien Rainforest renderer — zero external libraries, zero per-frame JS allocations.
import { WORLD_HALF, WATER_Y, terrainH, clamp, mat4Perspective, mat4LookDir, mat4LookAt, mat4Ortho, mat4Mul, mat4Invert } from './math.js';
import { VSTRIDE } from './geom.js';
import { buildWorldData, CAMERA_POSES, sampleFlythrough } from './scene.js';
import {
  SHADOW_WGSL, TERRAIN_WGSL, BARK_WGSL, FOLIAGE_WGSL, VINE_WGSL,
  MUSHROOM_WGSL, CRYSTAL_WGSL, SHIP_WGSL, MONO_WGSL, MANTA_WGSL,
  WATER_WGSL, SKY_WGSL, PARTICLE_WGSL, VOL_WGSL, SHAFT_WGSL, BLOOM_WGSL, COMP_WGSL,
} from './wgsl.js';

const MSAA = 4;
const SHADOW_SIZE = 2048;
const BLOOM_LEVELS = 4;
const MAX_SAMPLES = 16384;

const QS = new URLSearchParams(location.search);
const MODE = QS.get('mode') || ''; // '', 'perf', 'capture', 'video'
const POSE_PARAM = QS.has('pose') ? Number(QS.get('pose')) : -1;
const VIDEO_FRAMES = Number(QS.get('frames') || 450);
const VIDEO_FPS = Number(QS.get('fps') || 30);

async function init() {
  const canvas = document.getElementById('c');
  const hud = document.getElementById('hud');
  if (MODE) hud.classList.add('hide');

  if (!navigator.gpu) {
    hud.textContent = 'WebGPU unavailable in this browser.';
    hud.classList.remove('hide');
    return;
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    hud.textContent = 'No WebGPU adapter found.';
    hud.classList.remove('hide');
    return;
  }
  const hasTS = adapter.features.has('timestamp-query');
  const requiredFeatures = hasTS ? ['timestamp-query'] : [];
  const device = await adapter.requestDevice({ requiredFeatures });
  const ctx = canvas.getContext('webgpu');
  const canvasFmt = navigator.gpu.getPreferredCanvasFormat();

  const w = MODE ? 2560 : Math.min(3840, Math.max(640, Math.floor(innerWidth * devicePixelRatio)));
  const h = MODE ? 1440 : Math.min(2160, Math.max(360, Math.floor(innerHeight * devicePixelRatio)));
  canvas.width = w;
  canvas.height = h;
  ctx.configure({ device, format: canvasFmt, alphaMode: 'opaque' });

  const hw = w >> 1, hh = h >> 1;

  function makeMesh(baked) {
    const vb = device.createBuffer({ size: Math.max(16, baked.vertices.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    if (baked.vertices.byteLength) device.queue.writeBuffer(vb, 0, baked.vertices);
    const ib = device.createBuffer({ size: Math.max(16, baked.indices.byteLength), usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    if (baked.indices.byteLength) device.queue.writeBuffer(ib, 0, baked.indices);
    return { vb, ib, count: baked.indices.length };
  }
  const identityInstData = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0]);
  function makeInst(data, count, layout) {
    const buf = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buf, 0, data);
    const bg = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: buf } }] });
    return { buf, bg, count };
  }

  // Bind group layouts
  const sceneBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
  });
  const shadowBGL = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
  });
  const instBGL = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }],
  });
  const volBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', multisampled: true } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
    ],
  });
  const bloomBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
    ],
  });
  const compBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
    ],
  });

  // Uniform buffers (preallocated once!)
  // Uniforms struct = 4 mat4 (64 floats) + 4 vec4 (16 floats) = 80 floats = 320 bytes
  const uDataMain = new Float32Array(80);
  const uDataRefl = new Float32Array(80);
  const uBufMain = device.createBuffer({ size: 320, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const uBufRefl = device.createBuffer({ size: 320, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  // Samplers
  const shadowSamp = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
  const linSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

  // Render targets (preallocated!)
  const shadowTex = device.createTexture({
    size: [SHADOW_SIZE, SHADOW_SIZE],
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const shadowView = shadowTex.createView();

  const dummyTex = device.createTexture({ size: [1, 1], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
  const dummyView = dummyTex.createView();

  let hdrMS, hdrMSView, hdrRes, hdrResView, depthMS, depthMSView, reflTex, reflView, reflDepth, reflDepthView, volA, volAView, volB, volBView;
  const bloomTex = [], bloomView = [], bloomDims = [], bloomParamsBuf = [], bloomDownBG = [], bloomUpBG = [];
  let sceneBG, reflBG, volMarchBG, volBlurBG, compBG;
  const compParamBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const compParamData = new Float32Array(4);

  let rw = w, rh = h, rhw = hw, rhh = hh;
  function createSizeTargets(tw, th) {
    rw = tw; rh = th; rhw = Math.max(1, tw >> 1); rhh = Math.max(1, th >> 1);
    hdrMS?.destroy(); hdrRes?.destroy(); depthMS?.destroy();
    reflTex?.destroy(); reflDepth?.destroy(); volA?.destroy(); volB?.destroy();
    for (let i = 0; i < bloomTex.length; i++) bloomTex[i]?.destroy();
    bloomTex.length = 0; bloomView.length = 0; bloomDims.length = 0;

    hdrMS = device.createTexture({ size: [rw, rh], sampleCount: MSAA, format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    hdrMSView = hdrMS.createView();
    hdrRes = device.createTexture({ size: [rw, rh], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    hdrResView = hdrRes.createView();
    depthMS = device.createTexture({ size: [rw, rh], sampleCount: MSAA, format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    depthMSView = depthMS.createView();

    reflTex = device.createTexture({ size: [rhw, rhh], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    reflView = reflTex.createView();
    reflDepth = device.createTexture({ size: [rhw, rhh], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    reflDepthView = reflDepth.createView();

    volA = device.createTexture({ size: [rhw, rhh], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    volAView = volA.createView();
    volB = device.createTexture({ size: [rhw, rhh], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    volBView = volB.createView();

    sceneBG = device.createBindGroup({
      layout: sceneBGL,
      entries: [
        { binding: 0, resource: { buffer: uBufMain } },
        { binding: 1, resource: shadowView },
        { binding: 2, resource: shadowSamp },
        { binding: 3, resource: reflView },
        { binding: 4, resource: linSamp },
      ],
    });
    reflBG = device.createBindGroup({
      layout: sceneBGL,
      entries: [
        { binding: 0, resource: { buffer: uBufRefl } },
        { binding: 1, resource: shadowView },
        { binding: 2, resource: shadowSamp },
        { binding: 3, resource: dummyView },
        { binding: 4, resource: linSamp },
      ],
    });
    volMarchBG = device.createBindGroup({
      layout: volBGL,
      entries: [
        { binding: 0, resource: depthMSView },
        { binding: 1, resource: dummyView },
      ],
    });
    volBlurBG = device.createBindGroup({
      layout: volBGL,
      entries: [
        { binding: 0, resource: depthMSView },
        { binding: 1, resource: volAView },
      ],
    });

    // Bloom mip chain
    let bw = rhw, bh = rhh;
    bloomDownBG.length = 0; bloomUpBG.length = 0;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const tex = device.createTexture({ size: [bw, bh], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      bloomTex.push(tex);
      bloomView.push(tex.createView());
      bloomDims.push([bw, bh]);
      if (!bloomParamsBuf[i]) {
        bloomParamsBuf[i] = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      }
      const thresh = i === 0 ? 1.65 : 0.0;
      const arr = new Float32Array([1 / bw, 1 / bh, thresh, 0.65]);
      device.queue.writeBuffer(bloomParamsBuf[i], 0, arr);
      bloomDownBG.push(device.createBindGroup({
        layout: bloomBGL,
        entries: [
          { binding: 0, resource: i === 0 ? hdrResView : bloomView[i - 1] },
          { binding: 1, resource: linSamp },
          { binding: 2, resource: { buffer: bloomParamsBuf[i] } },
        ],
      }));
      bw = Math.max(1, bw >> 1);
      bh = Math.max(1, bh >> 1);
    }
    for (let i = BLOOM_LEVELS - 1; i > 0; i--) {
      bloomUpBG.push({
        dstView: bloomView[i - 1],
        bg: device.createBindGroup({
          layout: bloomBGL,
          entries: [
            { binding: 0, resource: bloomView[i] },
            { binding: 1, resource: linSamp },
            { binding: 2, resource: { buffer: bloomParamsBuf[i - 1] } },
          ],
        }),
      });
    }
    compParamData[0] = 1 / rw;
    compParamData[1] = 1 / rh;
    compParamData[2] = 0.88; // balanced rich cinematic exposure
    compParamData[3] = 0.22; // tight selective bloom strength
    device.queue.writeBuffer(compParamBuf, 0, compParamData);
    compBG = device.createBindGroup({
      layout: compBGL,
      entries: [
        { binding: 0, resource: hdrResView },
        { binding: 1, resource: volBView },
        { binding: 2, resource: bloomView[0] },
        { binding: 3, resource: linSamp },
        { binding: 4, resource: { buffer: compParamBuf } },
      ],
    });
  }
  createSizeTargets(w, h);

  const shadowBG = device.createBindGroup({
    layout: shadowBGL,
    entries: [{ binding: 0, resource: { buffer: uBufMain } }],
  });

  // Vertex buffer layout matching geom.js (12 floats = 48 bytes)
  const vbl = [{
    arrayStride: VSTRIDE * 4,
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 12, format: 'float32x3' },
      { shaderLocation: 2, offset: 24, format: 'float32x2' },
      { shaderLocation: 3, offset: 32, format: 'float32x4' },
    ],
  }];

  const scenePL = device.createPipelineLayout({ bindGroupLayouts: [sceneBGL, instBGL] });
  const sceneOnlyPL = device.createPipelineLayout({ bindGroupLayouts: [sceneBGL] });
  const shadowPL = device.createPipelineLayout({ bindGroupLayouts: [shadowBGL, instBGL] });
  const volPL = device.createPipelineLayout({ bindGroupLayouts: [sceneBGL, volBGL] });
  const bloomPL = device.createPipelineLayout({ bindGroupLayouts: [bloomBGL] });
  const compPL = device.createPipelineLayout({ bindGroupLayouts: [compBGL] });

  // Pipelines compile in the background while the world is built, then startup waits for all of them
  const compiling = [];
  function makePipeline(desc) {
    const slot = { pipeline: null };
    compiling.push(device.createRenderPipelineAsync(desc).then((p) => { slot.pipeline = p; }));
    return slot;
  }
  function makeMod(code) { return device.createShaderModule({ code }); }
  const smShadow = makeMod(SHADOW_WGSL);
  const smTerrain = makeMod(TERRAIN_WGSL);
  const smBark = makeMod(BARK_WGSL);
  const smFoliage = makeMod(FOLIAGE_WGSL);
  const smVine = makeMod(VINE_WGSL);
  const smMush = makeMod(MUSHROOM_WGSL);
  const smCrys = makeMod(CRYSTAL_WGSL);
  const smShip = makeMod(SHIP_WGSL);
  const smMono = makeMod(MONO_WGSL);
  const smManta = makeMod(MANTA_WGSL);
  const smWater = makeMod(WATER_WGSL);
  const smSky = makeMod(SKY_WGSL);
  const smPart = makeMod(PARTICLE_WGSL);
  const smVol = makeMod(VOL_WGSL);
  const smShaft = makeMod(SHAFT_WGSL);
  const smBloom = makeMod(BLOOM_WGSL);
  const smComp = makeMod(COMP_WGSL);

  function mkPipe(mod, vsEntry, fsEntry, sampleCount, opts = {}) {
    return makePipeline({
      layout: scenePL,
      vertex: { module: mod, entryPoint: vsEntry, buffers: vbl },
      fragment: {
        module: mod,
        entryPoint: fsEntry,
        targets: [{ format: 'rgba16float', blend: opts.blend }],
      },
      primitive: { topology: 'triangle-list', cullMode: opts.cull || 'back', frontFace: 'ccw' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: opts.dWrite ?? true, depthCompare: opts.dCmp || 'less' },
      multisample: { count: sampleCount, alphaToCoverageEnabled: Boolean(opts.a2c && sampleCount > 1) },
    });
  }
  function mkShadowPipe(vsEntry, cull = 'back') {
    return makePipeline({
      layout: shadowPL,
      vertex: { module: smShadow, entryPoint: vsEntry, buffers: vbl },
      primitive: { topology: 'triangle-list', cullMode: cull },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2.0 },
    });
  }
  const pShadow = mkShadowPipe('vsShadow', 'none');
  const pShadowSway = mkShadowPipe('vsShadowSway', 'none');

  const blendAlpha = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  };
  const blendAdd = {
    color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
  };

  function makeSceneSet(sc) {
    return {
      terrain: mkPipe(smTerrain, 'vs', 'fs', sc, { cull: 'none' }),
      bark: mkPipe(smBark, 'vs', 'fs', sc),
      foliage: mkPipe(smFoliage, 'vs', 'fs', sc, { cull: 'none', a2c: true }),
      vine: mkPipe(smVine, 'vs', 'fs', sc, { cull: 'none' }),
      mush: mkPipe(smMush, 'vs', 'fs', sc, { cull: 'none' }),
      crysRock: mkPipe(smCrys, 'vs', 'fsRock', sc, { cull: 'none' }),
      crysGlow: mkPipe(smCrys, 'vs', 'fsCrystal', sc),
      outcropGlow: mkPipe(smCrys, 'vsStatic', 'fsCrystal', sc),
      shipHull: mkPipe(smShip, 'vs', 'fsHull', sc, { cull: 'none' }),
      shipGrowth: mkPipe(smShip, 'vs', 'fsGrowth', sc, { cull: 'none' }),
      mono: mkPipe(smMono, 'vs', 'fs', sc),
      monoHalo: mkPipe(smMono, 'vsHalo', 'fs', sc),
      waterfall: mkPipe(smMono, 'vs', 'fsWaterfall', sc, { cull: 'none', blend: blendAlpha, dWrite: false }),
      manta: mkPipe(smManta, 'vs', 'fs', sc, { cull: 'none' }),
      water: mkPipe(smWater, 'vs', 'fs', sc, { cull: 'none', blend: blendAlpha, dWrite: false }),
      sky: makePipeline({
        layout: sceneOnlyPL,
        vertex: { module: smSky, entryPoint: 'vs' },
        fragment: { module: smSky, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
        depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'less-equal' },
        multisample: { count: sc },
      }),
    };
  }
  const pipesMain = makeSceneSet(MSAA);
  const pipesRefl = makeSceneSet(1);

  function mkPartPipe(vsEntry, blend) {
    return makePipeline({
      layout: sceneOnlyPL,
      vertex: { module: smPart, entryPoint: vsEntry },
      fragment: { module: smPart, entryPoint: 'fs', targets: [{ format: 'rgba16float', blend }] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'less' },
      multisample: { count: MSAA },
    });
  }
  const pSpore = mkPartPipe('vsSpore', blendAdd);
  const pInsect = mkPartPipe('vsInsect', blendAdd);
  const pLeaf = mkPartPipe('vsLeaf', blendAlpha);
  const pMist = mkPartPipe('vsMist', blendAlpha);
  const pShaft = mkPipe(smShaft, 'vs', 'fs', MSAA, { cull: 'none', blend: blendAdd, dWrite: false });

  const pVolMarch = makePipeline({
    layout: volPL,
    vertex: { module: smVol, entryPoint: 'vs' },
    fragment: { module: smVol, entryPoint: 'fsMarch', targets: [{ format: 'rgba16float' }] },
  });
  const pVolBlur = makePipeline({
    layout: volPL,
    vertex: { module: smVol, entryPoint: 'vs' },
    fragment: { module: smVol, entryPoint: 'fsBlur', targets: [{ format: 'rgba16float' }] },
  });
  const pBloomDown = makePipeline({
    layout: bloomPL,
    vertex: { module: smBloom, entryPoint: 'vs' },
    fragment: { module: smBloom, entryPoint: 'fsDown', targets: [{ format: 'rgba16float' }] },
  });
  const pBloomUp = makePipeline({
    layout: bloomPL,
    vertex: { module: smBloom, entryPoint: 'vs' },
    fragment: { module: smBloom, entryPoint: 'fsUp', targets: [{ format: 'rgba16float', blend: blendAdd }] },
  });
  const pComp = makePipeline({
    layout: compPL,
    vertex: { module: smComp, entryPoint: 'vs' },
    fragment: { module: smComp, entryPoint: 'fs', targets: [{ format: canvasFmt }] },
  });

  // Compile world geometry once
  const world = buildWorldData();
  // Upload meshes & instance buffers
  const mTerrain = makeMesh(world.terrain);
  const mWater = makeMesh(world.water);
  const mHeroABark = makeMesh(world.treeHeroA.bark);
  const mHeroALeaf = makeMesh(world.treeHeroA.leaves);
  const mHeroAVine = makeMesh(world.treeHeroA.vines);
  const mHeroBBark = makeMesh(world.treeHeroB.bark);
  const mHeroBLeaf = makeMesh(world.treeHeroB.leaves);
  const mHeroBVine = makeMesh(world.treeHeroB.vines);
  const mGiantBark = makeMesh(world.treeGiant.bark);
  const mGiantLeaf = makeMesh(world.treeGiant.leaves);
  const mGiantVine = makeMesh(world.treeGiant.vines);
  const mStdABark = makeMesh(world.treeStdA.bark);
  const mStdALeaf = makeMesh(world.treeStdA.leaves);
  const mStdAVine = makeMesh(world.treeStdA.vines);
  const mStdBBark = makeMesh(world.treeStdB.bark);
  const mStdBLeaf = makeMesh(world.treeStdB.leaves);
  const mStdBVine = makeMesh(world.treeStdB.vines);
  const mArch1Stone = makeMesh(world.archMesh1.stone);
  const mArch1Vine = makeMesh(world.archMesh1.vines);
  const mArch2Stone = makeMesh(world.archMesh2.stone);
  const mArch2Vine = makeMesh(world.archMesh2.vines);
  const mRock = makeMesh(world.rockMesh);
  const mShelfStone = makeMesh(world.shelfMesh.stone);
  const mShelfFlora = makeMesh(world.shelfMesh.flora);
  const mLog = makeMesh(world.logMesh);
  const mLily = makeMesh(world.lilyMesh);
  const mCrysRockA = makeMesh(world.crystalMeshA.rock);
  const mCrysGlowA = makeMesh(world.crystalMeshA.crystals);
  const mCrysRockB = makeMesh(world.crystalMeshB.rock);
  const mCrysGlowB = makeMesh(world.crystalMeshB.crystals);
  const mCrysRockC = makeMesh(world.crystalMeshC.rock);
  const mCrysGlowC = makeMesh(world.crystalMeshC.crystals);
  const mOutcropRock = makeMesh(world.outcropMesh.rock);
  const mOutcropGlow = makeMesh(world.outcropMesh.crystals);
  const mMushA = makeMesh(world.mushA);
  const mMushB = makeMesh(world.mushB);
  const mFlower = makeMesh(world.flowerMesh);
  const mCover = makeMesh(world.coverMesh);
  const mCoverBroad = makeMesh(world.coverBroadMesh);
  const mShipHull = makeMesh(world.shipMesh.hull);
  const mShipGrowth = makeMesh(world.shipMesh.growth);
  const mMonoStone = makeMesh(world.monoMesh.stone);
  const mMonoHalo = makeMesh(world.monoMesh.halo);
  const mMonoVines = makeMesh(world.monoMesh.vines);
  const mMonoFall = makeMesh(world.monoMesh.waterfalls);
  const mManta = makeMesh(world.mantaMesh);
  const mShaft = makeMesh(world.shaftMesh);

  const iIdentity = makeInst(identityInstData, 1, instBGL);
  const iArch1 = makeInst(world.inst.arch1.data, world.inst.arch1.count, instBGL);
  const iArch2 = makeInst(world.inst.arch2.data, world.inst.arch2.count, instBGL);
  const iShip = makeInst(world.inst.ship.data, world.inst.ship.count, instBGL);
  const iMono = makeInst(world.inst.mono.data, world.inst.mono.count, instBGL);
  const iHeroA = makeInst(world.inst.heroA.data, world.inst.heroA.count, instBGL);
  const iHeroB = makeInst(world.inst.heroB.data, world.inst.heroB.count, instBGL);
  const iGiants = makeInst(world.inst.giants.data, world.inst.giants.count, instBGL);
  const iStdA = makeInst(world.inst.stdA.data, world.inst.stdA.count, instBGL);
  const iStdB = makeInst(world.inst.stdB.data, world.inst.stdB.count, instBGL);
  const iRocks = makeInst(world.inst.rocks.data, world.inst.rocks.count, instBGL);
  const iShelves = makeInst(world.inst.shelves.data, world.inst.shelves.count, instBGL);
  const iLogs = makeInst(world.inst.logs.data, world.inst.logs.count, instBGL);
  const iLilies = makeInst(world.inst.lilies.data, world.inst.lilies.count, instBGL);
  const iCrysA = makeInst(world.inst.crysA.data, world.inst.crysA.count, instBGL);
  const iCrysB = makeInst(world.inst.crysB.data, world.inst.crysB.count, instBGL);
  const iCrysC = makeInst(world.inst.crysC.data, world.inst.crysC.count, instBGL);
  const iOutcrops = makeInst(world.inst.outcrops.data, world.inst.outcrops.count, instBGL);
  const iMushA = makeInst(world.inst.mushA.data, world.inst.mushA.count, instBGL);
  const iMushB = makeInst(world.inst.mushB.data, world.inst.mushB.count, instBGL);
  const iFlowers = makeInst(world.inst.flowers.data, world.inst.flowers.count, instBGL);
  const iCover = makeInst(world.inst.cover.data, world.inst.cover.count, instBGL);
  const iCoverBroad = makeInst(world.inst.coverBroad.data, world.inst.coverBroad.count, instBGL);
  const iMantas = makeInst(world.inst.mantas.data, world.inst.mantas.count, instBGL);
  const iShafts = makeInst(world.inst.shafts.data, world.inst.shafts.count, instBGL);
  await Promise.all(compiling);

  // Timestamp query ring buffer: GPU records EVERY frame with ZERO mapAsync/closures during the 60s run!
  const TS_COUNT = 2; // frame start, frame end
  let tsSet = null, tsResolve = null, tsAllBuf = null, tsAllRead = null;
  if (hasTS) {
    tsSet = device.createQuerySet({ type: 'timestamp', count: TS_COUNT });
    tsResolve = device.createBuffer({ size: TS_COUNT * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    tsAllBuf = device.createBuffer({ size: MAX_SAMPLES * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    tsAllRead = device.createBuffer({ size: MAX_SAMPLES * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  }
  const gpuSamples = new Float64Array(MAX_SAMPLES);
  const frameSamples = new Float64Array(MAX_SAMPLES);
  let tsWriteIdx = 0;
  let frameSampleCount = 0;

  // Preallocated render pass descriptor objects (avoid per-frame object/array literal allocations!)
  const sColorEmpty = [];
  const sDepthAtt = { view: shadowView, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store' };
  const sTSWrite = hasTS ? { querySet: tsSet, beginningOfPassWriteIndex: 0 } : undefined;
  const sPassDesc = { colorAttachments: sColorEmpty, depthStencilAttachment: sDepthAtt, timestampWrites: undefined };

  const rColorAtt = [{ view: reflView, loadOp: 'clear', clearValue: { r: 0.08, g: 0.04, b: 0.16, a: 1 }, storeOp: 'store' }];
  const rDepthAtt = { view: reflDepthView, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' };
  const rPassDesc = { colorAttachments: rColorAtt, depthStencilAttachment: rDepthAtt };

  const mColorAtt = [{ view: hdrMSView, resolveTarget: hdrResView, loadOp: 'clear', clearValue: { r: 0.08, g: 0.04, b: 0.16, a: 1 }, storeOp: 'discard' }];
  const mDepthAtt = { view: depthMSView, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store' };
  const mPassDesc = { colorAttachments: mColorAtt, depthStencilAttachment: mDepthAtt };

  const vmColorAtt = [{ view: volAView, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }];
  const vmPassDesc = { colorAttachments: vmColorAtt };
  const vbColorAtt = [{ view: volBView, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }];
  const vbPassDesc = { colorAttachments: vbColorAtt };

  const bloomDownPassDesc = [];
  for (let i = 0; i < BLOOM_LEVELS; i++) {
    bloomDownPassDesc.push({ colorAttachments: [{ view: bloomView[i], loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }] });
  }
  const bloomUpPassDesc = [];
  for (let i = 0; i < bloomUpBG.length; i++) {
    bloomUpPassDesc.push({ colorAttachments: [{ view: bloomUpBG[i].dstView, loadOp: 'load', storeOp: 'store' }] });
  }

  const cColorAtt = [{ view: null, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }];
  const cTSWrite = hasTS ? { querySet: tsSet, endOfPassWriteIndex: 1 } : undefined;
  const cPassDesc = { colorAttachments: cColorAtt, timestampWrites: undefined };

  function syncPassViews() {
    rColorAtt[0].view = reflView;
    rDepthAtt.view = reflDepthView;
    mColorAtt[0].view = hdrMSView;
    mColorAtt[0].resolveTarget = hdrResView;
    mDepthAtt.view = depthMSView;
    vmColorAtt[0].view = volAView;
    vbColorAtt[0].view = volBView;
    for (let i = 0; i < BLOOM_LEVELS; i++) bloomDownPassDesc[i].colorAttachments[0].view = bloomView[i];
    for (let i = 0; i < bloomUpBG.length; i++) bloomUpPassDesc[i].colorAttachments[0].view = bloomUpBG[i].dstView;
  }

  // Scratch matrices & vectors (ZERO per-frame allocation!)
  const mProj = new Float32Array(16);
  const mView = new Float32Array(16);
  const mVP = new Float32Array(16);
  const mInvVP = new Float32Array(16);
  const mReflView = new Float32Array(16);
  const mReflVP = new Float32Array(16);
  const mReflInvVP = new Float32Array(16);
  const mShadowView = new Float32Array(16);
  const mShadowProj = new Float32Array(16);
  const mShadowVP = new Float32Array(16);
  const flyOut = new Float32Array(6);

  // Sun direction (diagonal golden amber raking across ravine, monolith & canopy!)
  const sunLen = Math.hypot(0.56, 0.54, -0.63);
  const sunX = 0.56 / sunLen, sunY = 0.54 / sunLen, sunZ = -0.63 / sunLen;
  mat4LookAt(mShadowView, sunX * 115, sunY * 115 + 14, sunZ * 115 - 12, 0, 10, -12, 0, 1, 0);
  mat4Ortho(mShadowProj, -82, 82, -78, 78, 12, 240);
  mat4Mul(mShadowVP, mShadowProj, mShadowView);

  // Camera state (starts at Pose 0!)
  const p0 = CAMERA_POSES[0];
  let camX = p0[0], camY = p0[1], camZ = p0[2];
  let yaw = Math.atan2(p0[0] - p0[3], p0[2] - p0[5]);
  let pitch = Math.atan2(p0[4] - p0[1], Math.hypot(p0[3] - p0[0], p0[5] - p0[2]));
  let velX = 0, velY = 0, velZ = 0;

  // Input bitmask (zero allocations on key/mouse events)
  let keys = 0; // W=1, S=2, A=4, D=8, Q=16, E=32, Shift=64
  let locked = false;
  let dragging = false;
  let lastMX = 0, lastMY = 0;

  function setKey(code, down) {
    let bit = 0;
    if (code === 'KeyW') bit = 1;
    else if (code === 'KeyS') bit = 2;
    else if (code === 'KeyA') bit = 4;
    else if (code === 'KeyD') bit = 8;
    else if (code === 'KeyQ') bit = 16;
    else if (code === 'KeyE') bit = 32;
    else if (code === 'ShiftLeft' || code === 'ShiftRight') bit = 64;
    if (bit) { if (down) keys |= bit; else keys &= ~bit; }
  }
  addEventListener('keydown', (e) => { setKey(e.code, true); });
  addEventListener('keyup', (e) => { setKey(e.code, false); });
  addEventListener('blur', () => { keys = 0; dragging = false; });
  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === canvas;
    if (locked) hud.classList.add('hide');
    else if (!MODE) hud.classList.remove('hide');
  });
  canvas.addEventListener('mousedown', (e) => {
    if (MODE) return;
    if (canvas.requestPointerLock) canvas.requestPointerLock();
    dragging = true; lastMX = e.clientX; lastMY = e.clientY;
  });
  addEventListener('mouseup', () => { dragging = false; });
  addEventListener('mousemove', (e) => {
    if (locked) {
      yaw -= e.movementX * 0.0022;
      pitch = clamp(pitch - e.movementY * 0.0022, -1.42, 1.42);
    } else if (dragging) {
      yaw -= (e.clientX - lastMX) * 0.003;
      pitch = clamp(pitch - (e.clientY - lastMY) * 0.003, -1.42, 1.42);
      lastMX = e.clientX; lastMY = e.clientY;
    }
  });

  addEventListener('resize', () => {
    if (MODE) return;
    const nw = Math.min(3840, Math.max(640, Math.floor(innerWidth * devicePixelRatio)));
    const nh = Math.min(2160, Math.max(360, Math.floor(innerHeight * devicePixelRatio)));
    if (nw !== canvas.width || nh !== canvas.height) {
      canvas.width = nw; canvas.height = nh;
      ctx.configure({ device, format: canvasFmt, alphaMode: 'opaque' });
      createSizeTargets(nw, nh);
      syncPassViews();
    }
  });

  function draw(pass, mesh, inst) {
    pass.setBindGroup(1, inst.bg);
    pass.setVertexBuffer(0, mesh.vb);
    pass.setIndexBuffer(mesh.ib, 'uint32');
    pass.drawIndexed(mesh.count, inst.count);
  }

  function renderSceneGeometry(pass, pipes, isRefl) {
    pass.setPipeline(pipes.terrain.pipeline); draw(pass, mTerrain, iIdentity);
    pass.setPipeline(pipes.bark.pipeline);
    draw(pass, mHeroABark, iHeroA); draw(pass, mHeroBBark, iHeroB);
    draw(pass, mGiantBark, iGiants);
    draw(pass, mStdABark, iStdA); draw(pass, mStdBBark, iStdB);
    if (iLogs.count) draw(pass, mLog, iLogs);
    pass.setPipeline(pipes.foliage.pipeline);
    draw(pass, mHeroALeaf, iHeroA); draw(pass, mHeroBLeaf, iHeroB);
    draw(pass, mGiantLeaf, iGiants);
    draw(pass, mStdALeaf, iStdA); draw(pass, mStdBLeaf, iStdB);
    if (iShelves.count) draw(pass, mShelfFlora, iShelves);
    if (!isRefl) {
      draw(pass, mCover, iCover); draw(pass, mCoverBroad, iCoverBroad); draw(pass, mFlower, iFlowers);
      if (iLilies.count) draw(pass, mLily, iLilies);
    }
    pass.setPipeline(pipes.vine.pipeline);
    if (mHeroAVine.count) draw(pass, mHeroAVine, iHeroA);
    if (mHeroBVine.count) draw(pass, mHeroBVine, iHeroB);
    if (mGiantVine.count) draw(pass, mGiantVine, iGiants);
    if (mStdAVine.count) draw(pass, mStdAVine, iStdA);
    if (mStdBVine.count) draw(pass, mStdBVine, iStdB);
    draw(pass, mArch1Vine, iArch1); draw(pass, mArch2Vine, iArch2);
    pass.setPipeline(pipes.terrain.pipeline);
    draw(pass, mArch1Stone, iArch1); draw(pass, mArch2Stone, iArch2);
    draw(pass, mRock, iRocks);
    if (iShelves.count) draw(pass, mShelfStone, iShelves);
    pass.setPipeline(pipes.crysRock.pipeline);
    if (iCrysA.count) draw(pass, mCrysRockA, iCrysA);
    if (iCrysB.count) draw(pass, mCrysRockB, iCrysB);
    if (iCrysC.count) draw(pass, mCrysRockC, iCrysC);
    pass.setPipeline(pipes.crysGlow.pipeline);
    if (iCrysA.count) draw(pass, mCrysGlowA, iCrysA);
    if (iCrysB.count) draw(pass, mCrysGlowB, iCrysB);
    if (iCrysC.count) draw(pass, mCrysGlowC, iCrysC);
    pass.setPipeline(pipes.terrain.pipeline); draw(pass, mOutcropRock, iOutcrops);
    pass.setPipeline(pipes.outcropGlow.pipeline); draw(pass, mOutcropGlow, iOutcrops);
    pass.setPipeline(pipes.mush.pipeline); draw(pass, mMushA, iMushA); draw(pass, mMushB, iMushB);
    pass.setPipeline(pipes.shipHull.pipeline); draw(pass, mShipHull, iShip);
    pass.setPipeline(pipes.shipGrowth.pipeline); draw(pass, mShipGrowth, iShip);
    pass.setPipeline(pipes.mono.pipeline); draw(pass, mMonoStone, iMono);
    if (mMonoHalo.count) { pass.setPipeline(pipes.monoHalo.pipeline); draw(pass, mMonoHalo, iMono); }
    if (mMonoVines.count) { pass.setPipeline(pipes.vine.pipeline); draw(pass, mMonoVines, iMono); }
    pass.setPipeline(pipes.manta.pipeline); draw(pass, mManta, iMantas);

    // Sky fills background pixels cleanly
    pass.setPipeline(pipes.sky.pipeline);
    pass.draw(3);

    // Translucent waterfalls & stream water (only water in main pass!)
    pass.setPipeline(pipes.waterfall.pipeline); draw(pass, mMonoFall, iMono);
    if (!isRefl) {
      pass.setPipeline(pipes.water.pipeline); draw(pass, mWater, iIdentity);
      pass.setPipeline(pShaft.pipeline); draw(pass, mShaft, iShafts);
      pass.setPipeline(pMist.pipeline); pass.draw(6, world.counts.mistCount);
      pass.setPipeline(pSpore.pipeline); pass.draw(6, world.counts.sporeCount);
      pass.setPipeline(pInsect.pipeline); pass.draw(6, world.counts.insectCount);
      pass.setPipeline(pLeaf.pipeline); pass.draw(6, world.counts.leafCount);
    }
  }

  function writeUniforms(buf, dst, vp, invVP, ex, ey, ez, simTime, isRefl) {
    dst.set(vp, 0);
    dst.set(invVP, 16);
    dst.set(mShadowVP, 32);
    dst.set(mReflVP, 48);
    dst[64] = ex; dst[65] = ey; dst[66] = ez; dst[67] = simTime;
    dst[68] = sunX; dst[69] = sunY; dst[70] = sunZ; dst[71] = 0;
    dst[72] = isRefl ? rhw : rw;
    dst[73] = isRefl ? rhh : rh;
    dst[74] = 1 / dst[72];
    dst[75] = 1 / dst[73];
    dst[76] = 0.88;  // exposure
    dst[77] = 0.0115; // atmospheric fog density
    dst[78] = 0.22;
    dst[79] = isRefl ? 1.0 : 0.0;
    device.queue.writeBuffer(buf, 0, dst);
  }

  function renderFrame(ex, ey, ez, tx, ty, tz, simTime, slotIdx) {
    mat4Perspective(mProj, 0.96, rw / rh, 0.35, 290);
    mat4LookAt(mView, ex, ey, ez, tx, ty, tz, 0, 1, 0);
    mat4Mul(mVP, mProj, mView);
    mat4Invert(mInvVP, mVP);

    // Mirrored reflection camera across WATER_Y
    const rEY = 2 * WATER_Y - ey;
    const rTY = 2 * WATER_Y - ty;
    mat4LookAt(mReflView, ex, rEY, ez, tx, rTY, tz, 0, 1, 0);
    mat4Mul(mReflVP, mProj, mReflView);
    mat4Invert(mReflInvVP, mReflVP);

    writeUniforms(uBufMain, uDataMain, mVP, mInvVP, ex, ey, ez, simTime, false);
    writeUniforms(uBufRefl, uDataRefl, mReflVP, mReflInvVP, ex, rEY, ez, simTime, true);

    const enc = device.createCommandEncoder();
    const recordTS = hasTS && slotIdx >= 0 && tsWriteIdx < MAX_SAMPLES;

    // 1. Shadow map pass
    sPassDesc.timestampWrites = recordTS ? sTSWrite : undefined;
    const sPass = enc.beginRenderPass(sPassDesc);
    sPass.setBindGroup(0, shadowBG);
    sPass.setPipeline(pShadow.pipeline);
    draw(sPass, mTerrain, iIdentity);
    draw(sPass, mArch1Stone, iArch1); draw(sPass, mArch2Stone, iArch2);
    draw(sPass, mShipHull, iShip); draw(sPass, mMonoStone, iMono);
    if (iCrysA.count) draw(sPass, mCrysRockA, iCrysA);
    if (iCrysB.count) draw(sPass, mCrysRockB, iCrysB);
    if (iCrysC.count) draw(sPass, mCrysRockC, iCrysC);
    draw(sPass, mMushA, iMushA); draw(sPass, mMushB, iMushB);
    draw(sPass, mRock, iRocks);
    if (iShelves.count) draw(sPass, mShelfStone, iShelves);
    if (iLogs.count) draw(sPass, mLog, iLogs);
    sPass.setPipeline(pShadowSway.pipeline);
    draw(sPass, mHeroABark, iHeroA); draw(sPass, mHeroBBark, iHeroB);
    draw(sPass, mGiantBark, iGiants);
    draw(sPass, mStdABark, iStdA); draw(sPass, mStdBBark, iStdB);
    draw(sPass, mHeroALeaf, iHeroA); draw(sPass, mHeroBLeaf, iHeroB);
    draw(sPass, mGiantLeaf, iGiants);
    draw(sPass, mStdALeaf, iStdA); draw(sPass, mStdBLeaf, iStdB);
    sPass.end();

    // 2. Half-res planar reflection pass (mirror stream reflections!)
    const rPass = enc.beginRenderPass(rPassDesc);
    rPass.setBindGroup(0, reflBG);
    renderSceneGeometry(rPass, pipesRefl, true);
    rPass.end();

    // 3. Main 2560x1440 MSAA 4x HDR pass
    const mPass = enc.beginRenderPass(mPassDesc);
    mPass.setBindGroup(0, sceneBG);
    renderSceneGeometry(mPass, pipesMain, false);
    mPass.end();

    // 4. Half-res volumetric god-rays raymarch + bilateral blur
    const vmPass = enc.beginRenderPass(vmPassDesc);
    vmPass.setPipeline(pVolMarch.pipeline);
    vmPass.setBindGroup(0, sceneBG);
    vmPass.setBindGroup(1, volMarchBG);
    vmPass.draw(3);
    vmPass.end();

    const vbPass = enc.beginRenderPass(vbPassDesc);
    vbPass.setPipeline(pVolBlur.pipeline);
    vbPass.setBindGroup(0, sceneBG);
    vbPass.setBindGroup(1, volBlurBG);
    vbPass.draw(3);
    vbPass.end();

    // 5. Bloom mip downsample + additive tent upsample
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const bp = enc.beginRenderPass(bloomDownPassDesc[i]);
      bp.setPipeline(pBloomDown.pipeline);
      bp.setBindGroup(0, bloomDownBG[i]);
      bp.draw(3);
      bp.end();
    }
    for (let i = 0; i < bloomUpBG.length; i++) {
      const bp = enc.beginRenderPass(bloomUpPassDesc[i]);
      bp.setPipeline(pBloomUp.pipeline);
      bp.setBindGroup(0, bloomUpBG[i].bg);
      bp.draw(3);
      bp.end();
    }

    // 6. Final composite + ACES + IGN anti-banding dither
    cColorAtt[0].view = ctx.getCurrentTexture().createView();
    cPassDesc.timestampWrites = recordTS ? cTSWrite : undefined;
    const cPass = enc.beginRenderPass(cPassDesc);
    cPass.setPipeline(pComp.pipeline);
    cPass.setBindGroup(0, compBG);
    cPass.draw(3);
    cPass.end();

    if (recordTS) {
      enc.resolveQuerySet(tsSet, 0, TS_COUNT, tsResolve, 0);
      enc.copyBufferToBuffer(tsResolve, 0, tsAllBuf, tsWriteIdx * 16, 16);
      tsWriteIdx++;
    }

    device.queue.submit([enc.finish()]);
  }

  function stats(arr, count) {
    if (count === 0) return { count: 0, avg: 0, p99: 0, max: 0, min: 0, over167: 0 };
    const copy = Array.from(arr.subarray(0, count)).sort((a, b) => a - b);
    let sum = 0, over167 = 0;
    for (let i = 0; i < count; i++) { sum += copy[i]; if (copy[i] > 16.7) over167++; }
    return {
      count,
      min: copy[0],
      avg: sum / count,
      p50: copy[Math.floor(count * 0.5)],
      p95: copy[Math.floor(count * 0.95)],
      p99: copy[Math.min(count - 1, Math.floor(count * 0.99))],
      max: copy[count - 1],
      over167,
    };
  }

  // Verification modes driven by remote Brave harness
  if (MODE === 'capture') {
    const idx = POSE_PARAM >= 0 ? POSE_PARAM : 0;
    const p = CAMERA_POSES[idx];
    // Warm up 6 frames so pipelines & shadow/refl/bloom settle cleanly
    for (let i = 0; i < 6; i++) renderFrame(p[0], p[1], p[2], p[3], p[4], p[5], 3.5, -1);
    await device.queue.onSubmittedWorkDone();
    window.__READY = p[6];
    window.__RENDER_POSE = async (k) => {
      const q = CAMERA_POSES[k];
      renderFrame(q[0], q[1], q[2], q[3], q[4], q[5], 3.5, -1);
      await device.queue.onSubmittedWorkDone();
      return q[6];
    };
    return;
  }

  if (MODE === 'video') {
    window.__STEP_VIDEO = async (frameIdx) => {
      const simT = (frameIdx / VIDEO_FPS) * (60 / (VIDEO_FRAMES / VIDEO_FPS));
      sampleFlythrough(simT, flyOut);
      renderFrame(flyOut[0], flyOut[1], flyOut[2], flyOut[3], flyOut[4], flyOut[5], simT, -1);
      await device.queue.onSubmittedWorkDone();
      return simT;
    };
    renderFrame(p0[0], p0[1], p0[2], p0[3], p0[4], p0[5], 0, -1);
    await device.queue.onSubmittedWorkDone();
    window.__VIDEO_READY = true;
    return;
  }

  if (MODE === 'perf') {
    // Pure unthrottled 60s scripted fly-through with ZERO per-frame allocations!
    // First 30 frames warm up shader caches & GPU clocks before timing begins.
    let warmup = 30;
    let startT = 0;
    let prevT = 0;
    let slot = 0;
    let done = false;

    function perfTick(now) {
      if (done) return;
      if (warmup > 0) {
        warmup--;
        sampleFlythrough(0, flyOut);
        renderFrame(flyOut[0], flyOut[1], flyOut[2], flyOut[3], flyOut[4], flyOut[5], 0, -1);
        if (warmup === 0) { startT = now; prevT = now; }
        requestAnimationFrame(perfTick);
        return;
      }
      const elapsed = (now - startT) * 0.001;
      const dt = now - prevT;
      prevT = now;
      if (frameSampleCount < MAX_SAMPLES && dt > 0.1) {
        frameSamples[frameSampleCount++] = dt;
      }
      if (elapsed >= 60.0) {
        done = true;
        (async () => {
          let gpuSampleCount = 0;
          if (hasTS && tsWriteIdx > 0) {
            const copyEnc = device.createCommandEncoder();
            copyEnc.copyBufferToBuffer(tsAllBuf, 0, tsAllRead, 0, tsWriteIdx * 16);
            device.queue.submit([copyEnc.finish()]);
            await tsAllRead.mapAsync(GPUMapMode.READ);
            const raw = new BigInt64Array(tsAllRead.getMappedRange());
            for (let i = 0; i < tsWriteIdx; i++) {
              const dtMs = Number(raw[i * 2 + 1] - raw[i * 2]) * 1e-6;
              if (dtMs > 0.05 && dtMs < 200) gpuSamples[gpuSampleCount++] = dtMs;
            }
            tsAllRead.unmap();
          } else {
            await device.queue.onSubmittedWorkDone();
          }
          const report = {
            resolution: [rw, rh],
            msaa: MSAA,
            hasTimestampQuery: hasTS,
            elapsedSec: elapsed,
            gpuMs: stats(gpuSamples, gpuSampleCount),
            frameMs: stats(frameSamples, frameSampleCount),
          };
          window.__PERF_REPORT = report;
          fetch('/report?name=perf_report.json&done=1', { method: 'POST', body: JSON.stringify(report, null, 2) });
        })();
        return;
      }
      sampleFlythrough(elapsed, flyOut);
      renderFrame(flyOut[0], flyOut[1], flyOut[2], flyOut[3], flyOut[4], flyOut[5], elapsed, slot);
      slot ^= 1;
      requestAnimationFrame(perfTick);
    }
    requestAnimationFrame(perfTick);
    return;
  }

  // Interactive free-flight mode (zero per-frame JS allocations!)
  let prev = performance.now();
  let simTime = 0;
  function tick(now) {
    let dt = (now - prev) * 0.001;
    prev = now;
    if (dt > 0.05) dt = 0.05;
    simTime += dt;

    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const fx = -sy * cp, fy = sp, fz = -cy * cp;
    const rx = cy, rz = -sy;

    let ix = 0, iy = 0, iz = 0;
    if (keys & 1) { ix += fx; iy += fy; iz += fz; }
    if (keys & 2) { ix -= fx; iy -= fy; iz -= fz; }
    if (keys & 8) { ix += rx; iz += rz; }
    if (keys & 4) { ix -= rx; iz -= rz; }
    if (keys & 32) { iy += 1; }
    if (keys & 16) { iy -= 1; }

    const il = Math.hypot(ix, iy, iz);
    if (il > 0.001) {
      const spd = (keys & 64) ? 36.0 : 12.5;
      ix = (ix / il) * spd;
      iy = (iy / il) * spd;
      iz = (iz / il) * spd;
    }
    const damp = 1 - Math.exp(-7.5 * dt);
    velX += (ix - velX) * damp;
    velY += (iy - velY) * damp;
    velZ += (iz - velZ) * damp;
    camX += velX * dt;
    camY += velY * dt;
    camZ += velZ * dt;

    // Soft containment well inside the fog wall + terrain/water clearance
    const rLim = WORLD_HALF - 46;
    if (camX < -rLim) camX = -rLim; else if (camX > rLim) camX = rLim;
    if (camZ < -rLim + 12) camZ = -rLim + 12; else if (camZ > rLim - 12) camZ = rLim - 12;
    const gMin = Math.max(WATER_Y + 1.2, terrainH(camX, camZ) + 1.8);
    if (camY < gMin) camY = gMin;
    else if (camY > 68) camY = 68;

    renderFrame(camX, camY, camZ, camX + fx, camY + fy, camZ + fz, simTime, -1);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

init().catch((e) => {
  const hud = document.getElementById('hud');
  if (hud) { hud.textContent = 'Error: ' + e.message; hud.classList.remove('hide'); }
  console.error(e);
});
