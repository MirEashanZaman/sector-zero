---
name: game-performance-profiler
description: >-
  Senior real-time graphics performance engineer for SECTOR ZERO. Use for
  benchmarking FPS, 1% lows, frame-time spikes, multi-pass draw-call and
  triangle telemetry, LOD/instancing optimization, shader compilation analysis,
  memory budgets, and comparing changes against the immutable V8.5 baseline.
---

# SECTOR ZERO — Game Performance Profiler Skill

## 1. Immutable V8.5 Multiplayer Stress Baseline (Historical Reference)
Do **not** overwrite or rewrite the V8.5 baseline results. Compare all future optimizations and art drops against this historical record:

- **Command**: `cd sector-zero && npm run bench:v85` (`sector-zero/tests/bench-v85-multiplayer.mjs`, commits `1d291df`, `ca9e980`)
- **Conditions**: `1280×720`, `HIGH` preset, 2 live Chrome WebSocket clients + 6 active AI bots (**8 combatants**), movement (`W`/`D`/`A`) + `KeyV` camera switches
- **Hardware**: `ANGLE (AMD, AMD Radeon (TM) Graphics (0x000015E7) Direct3D11 vs_5_0 ps_5_0, D3D11)`
- **Public Asset Payload**: `19.85 MB` (budget: `< 25 MB`) · **Automated Regression**: `10/10` suites passed · **Console Errors**: `0`

| Map (`HIGH`) | Avg FPS | 1% Low FPS | Max Spike | Draw Calls | Triangles | JS Heap | Live Ping | Attached GLB Props |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Industrial Outpost** | `59.4` | `57.8` | `50.2 ms` | `462` | `292,748` | `62.3 MB` | `7 ms` | `23` |
| **Urban District** | `59.2` | `30.0` | `33.4 ms` | `408` | `102,868` | `97.1 MB` | `6 ms` | `30` |
| **Killhouse (Night-Ops)** | `55.0` | `20.0` | `166.7 ms` | `353` | `202,536` | `55.3 MB` | `5 ms` | `15` |
| **Compound** | `45.7` | `12.0` | `133.2 ms` | `508` | `253,248` | `55.4 MB` | `16 ms` | `9` |
| **AIUB Campus** | `27.1` | `0.6` | `1999.8 ms` | `241` | `100,771` | `48.7 MB` | `4 ms` | `15` |

## 2. Verified Methodology & Known Limitations of `bench-v85-multiplayer.mjs`
Always account for these verified script behaviors when interpreting results:
1. **Frame-Delta Filtering (`0 < dt < 2000`)**: Stalls `>= 2000 ms` are excluded from `window.__v85Frames`. AIUB's `1999.8 ms` spike sits right at the filter boundary.
2. **1% Low Definition**: Computed as `1000 / frames[Math.floor(frames.length * 0.99)]` (single 99th-percentile frame time, not the mean of the slowest 1% frames).
3. **Cold Shader Compile vs. Warmed-Up Steady State**: Only `5500 ms` elapses after clicking Play before sampling begins; first-time `KeyV` 3rd-person toggle or late GLB texture uploads can trigger a one-time compile stall inside the 4-second sample window. Always separate cold-start spikes from warmed-up steady-state runs.
4. **Multi-Tab Visibility & Shared Storage**: Both Chrome tabs share the same `localStorage` (`sz_quality_v1`). Client 1 stays foreground via `Page.bringToFront`; Client 2 runs as a background tab (may throttle `rAF` despite `--disable-background-timer-throttling`, though its WebSocket connection and bots remain active).
5. **Point-in-Time Telemetry**: `drawCalls`, `triangles`, `geometries`, `textures`, and `#ping-badge` are read once at the end of the sampling window (single frustum snapshot + single loopback ping sample, not WAN latency).
6. **Accurate Multi-Pass Counts**: `main.js` sets `renderer.info.autoReset = false` and calls `renderer.info.reset()` at the start of `renderFrame()`, so `window.__szQuality().drawCalls` and `triangles` reflect total multi-pass rendering (shadow pass + main pass + `EffectComposer` passes).

## 3. Repeatable Benchmark Protocol
For any performance profiling or before/after optimization:
1. **Environment**: `1280×720`, `HIGH` preset, record exact `gpuRenderer` string from `window.__szQuality()`. Never present headless SwiftShader results as hardware-GPU performance.
2. **All Five Maps**: Test `compound`, `district`, `outpost`, `aiub`, and `killhouse` independently.
3. **Separate Cold vs. Warm**: Run a warmup pass (including 1st/3rd-person toggle and full 360° look) before measuring steady-state FPS, 1% low, and max spike; report cold-start shader spikes separately.
4. **Telemetry Required**: Avg FPS, 1% low FPS, max frame-time spike (ms), multi-pass draw calls, triangle count, `geometries`, `textures`, JS heap (MB), attached GLB prop count, and `0` console errors.
5. **Visual Proof**: Capture before-and-after screenshots at identical camera positions/lighting to confirm visual quality was not degraded.

## 4. Optimization Checklist (Highest ROI First)
1. **Geometry & Meshopt**: Audit vertex counts via `node sector-zero/tests/verify-assets.mjs`. Keep individual static prop GLBs compact (`< 10k` verts where silhouette allows) with `EXT_meshopt_compression` and 512px WebP textures.
2. **Distance LOD & Culling**: Use `THREE.LOD` for repeated props and distance-skip expensive per-frame updates (e.g., Foot IK skipped `> 48m`, nameplates hidden `>= 68m`).
3. **Draw Calls & Batching**: Merge static non-animated geometry by material (`mergeStaticGroupByMaterial`), reuse `InstancedMesh` for repeated world items, and disable `castShadow` on small clutter/foliage.
4. **Post-Processing Budgets**: Keep `HIGH` balanced for integrated GPUs (`gtao: false`, `pixelRatioDefault: 1.25`, `2048` shadows, `bloom: true`) while preserving full `GTAOPass` on `ULTRA` and `CINEMATIC`. Never silently override manual user presets.
5. **Payload Budget**: Keep `sector-zero/public/` strictly `< 25 MB` (verified by `verify-v2-features.mjs`).

## 5. Mandatory Reporting Format for Every Optimization
1. Baseline measurements (GPU, resolution, preset, all 5 maps).
2. Identified CPU/GPU bottleneck (backed by telemetry, not guesses).
3. Implemented change.
4. After-change measurements (same hardware, maps, and conditions).
5. Visual comparison (before/after screenshots).
6. Full regression test results (`cd sector-zero && npm test`).
