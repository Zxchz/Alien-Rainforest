<div align="center">

# Alien Rainforest

**A small file. A whole alien rainforest.**

Fly through a procedural WebGPU world of luminous plants, stone arches, drifting creatures, a crashed spacecraft, and an ancient shrine.

[**Explore the rainforest ↗**](https://zacharykrivis.com/alien-rainforest) · [The original prompt](PROMPT.md) · [Inspiration](#inspiration)

</div>

![A rainforest ravine with a crashed spacecraft, glowing crystals, a stone arch, and flying creatures](docs/images/ravine.jpg)

## Enter the world

Open the [live experience](https://zacharykrivis.com/alien-rainforest) in a desktop browser with WebGPU and a compatible GPU, or download `index.html` and open it directly. Give the world a moment to generate, then click the scene to look around.

| Control | Action |
| --- | --- |
| Mouse | Look around (click to capture; Esc to release) |
| W / A / S / D | Fly forward, left, backward, right |
| Q / E | Descend / ascend |
| Shift | Fly faster |

This is an exploratory graphics demo designed for a desktop keyboard and mouse. WebGPU support and performance vary by browser and hardware.

## A world made from code

<table><tr><td><img src="docs/images/canopy.jpg" alt="Looking up through the forest canopy toward an alien moon"><br><sub>Under the canopy</sub></td><td><img src="docs/images/spacecraft.jpg" alt="A crashed spacecraft among alien plants"><br><sub>The wreck</sub></td></tr></table>

![A monumental shrine in the rainforest, illuminated by a golden relic](docs/images/shrine.jpg)

The world is drawn directly with WebGPU and WGSL, without a 3D engine or external models or textures. The trees, terrain, plants, creatures, lighting, and set pieces are generated in code. The playable deliverable is a single self-contained HTML file; these screenshots are documentation only.

The current minified `index.html` is **120,040 bytes** (about **117.23 KiB**). To change and rebuild it, install Node.js and run `npm ci`, then `node build.mjs`. Readable source modules live in `src/`.

## A prompt engineering experiment

The [original prompt](PROMPT.md) is included verbatim, along with the later direction to keep building. It is useful as a concrete example of how to frame an ambitious creative coding task:

- **Set priorities** so the agent can make tradeoffs when beauty, frame pacing, and bundle size conflict.
- **Specify boundaries and an environment:** rendering API, no engine or external assets, controls, resolution, and target hardware.
- **Describe the intended experience** in visual and interactive terms, leaving implementation choices open.
- **Make acceptance testable:** require fixed camera views, an independent visual critic, GPU timestamps, and a timed fly-through.
- **Keep the feedback loop visible:** a detailed prompt can guide iteration, but it does not guarantee that the final result satisfies every gate.

The scene was developed iteratively with an AI coding agent; the initial prompt alone did not produce the final result. The final blind visual review still reported major and moderate defects, and its sandbox could not decode the video; it reviewed extracted frame strips instead. The requested visual gate therefore **did not pass**. The no-allocation requirement has not been independently proven by an allocation profiler.

## Measured performance

A 60-second scripted fly-through on the target RTX 3070 Ti / Ryzen 7 5800X system in GPU-accelerated Brave at 2560 × 1440 with 4× MSAA produced the following R32 measurements. The complete summary is in [the report](docs/perf-report.json).

| Measurement | Average | 99th percentile | Maximum | Frames over 16.7 ms |
| --- | ---: | ---: | ---: | ---: |
| GPU timestamps (6,868 samples) | 7.74 ms | 10.35 ms | 11.14 ms | 0 |
| Wall-clock frame intervals (6,869 samples) | 8.74 ms | 12.20 ms | 24.30 ms | 20 |

The GPU-time targets were met in this run; the wall-clock log had 20 intervals above 16.7 ms, so it does not establish a no-stutter frame-pacing pass. Results are specific to that run and machine.

## Inspiration

Inspired by [Abyssal Garden](https://github.com/Noniv/abyssal-garden) by Noniv, its procedural single-file WebGPU world, and the prompt and visual-review approach behind it. Explore the original [Abyssal Garden demo](https://noniv.github.io/abyssal-garden/).
