# Original prompt

The following is the original request verbatim. A later instruction asked to finish the prompt and add world detail and graphics changes.

```text
Work in Documents/Alien Rainforest

Build a real-time fantasy alien rainforest scene that runs in the browser. It only needs to look beautiful and let me fly a free camera through it.

PRIORITIES (in this order when they conflict)
1. Visual quality
2. Stable frame pacing at the target spec
3. Small bundle size

CONSTRAINTS
- No Three.js/Babylon.js or other engines.
- WebGPU rendered.
- Everything procedural: no texture/model files. Deliverable is a single self-contained index.html. Report minified size.
- Zero per-frame JS allocations (no GC stutter). Preallocate all buffers.

TARGET
- Windows 11 25H2, Brave 1.101.67 (Chromium 159), RTX 3070 Ti, Ryzen 7 5800X, 165 Hz monitor. Connect to my gamingpc via Tailscale for testing.
- 2560×1440 at full resolution. GPU frame time ≤ 11 ms average, no frame > 16.7 ms during a scripted 60 s fly-through.

SCENE
- Dense, towering alien trees with twisting trunks, luminous veins and sparkling green/gold spores, swaying
- Strong atmospheric depth fog: warm amber near the canopy → deep violet in the distance
- God rays, animated dappled lighting, layered foliage visible from below
- Rocky ravines, natural stone arches and overhangs; levitating crystalline boulders
- Bioluminescent purple/pink foliage, magenta ground cover, giant mushrooms, exotic flowers
- Animated life: flying alien creatures, flocks of luminous insects, falling leaves, drifting particles
- Set pieces: an overgrown crashed spacecraft, a colossal ancient stone sculpture
- World: bounded, but the boundaries can't be visible from the starting area

CONTROLS
WASD move, mouse look (pointer lock), Q/E up/down, Shift to accelerate

VERIFICATION
- Visual critic: a separate subagent that sees ONLY your renders, never your code or reasoning. Give it 6 fixed camera poses, rendered at 2560×1440 in GPU-accelerated Brave, plus a short recording of the fly-through to catch shimmer, aliasing, popping and banding. It returns prioritized, concrete defects. Iterate until it reports nothing above "minor".
- Performance: GPU timestamp queries plus a frame-time log from the scripted fly-through. Report average, 99th percentile and max.

DONE WHEN: both verification gates pass. Deliver index.html, the bundle size, the perf report and the critic's final review.
```

## Later direction

> Just finish the prompt and add as much world detail and graphics changes as you choose
