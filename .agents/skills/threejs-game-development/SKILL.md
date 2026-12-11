---
name: threejs-game-development
description: >-
  Senior Three.js r187 game-engine developer for SECTOR ZERO. Use for rendering
  architecture, PBR materials, lighting, shadows, GLB/GLTF asset integration,
  skeleton compatibility, first-person viewmodels, third-person operators, LOD,
  instancing, map architecture, and graphics quality tiers.
---

# SECTOR ZERO — Three.js Game Development Skill

## 1. Verified Project Architecture
- **Engine**: Three.js `0.187.0` (`sector-zero/package.json`), ES modules loaded via import map in `sector-zero/public/index.html`.
- **Core client modules**:
  - `sector-zero/public/js/main.js`: WebGLRenderer (`ACESFilmicToneMapping`, `PCFSoftShadowMap`), lazy-loaded `EffectComposer` (`RenderPass`, `GTAOPass`, `UnrealBloomPass`, filmic grade `ShaderPass`, `OutputPass`), `renderFrame()` (`renderer.info.autoReset = false` + explicit `reset()`), `applyQualityPreset()`, `rebuildArenaForCurrentMap()`, `window.__szQuality()`.
  - `sector-zero/public/js/arena-view.js`: Builds all 5 maps (`compound`, `district`, `outpost`, `aiub`, `killhouse`), static geometry batching via `mergeStaticGroupByMaterial(arenaGroup)`, architectural detailing (perimeter buttresses, security rails, recessed mullioned window bays, doorway frames/canopies, rooftop HVAC/masts), `THREE.LOD` static Poly Haven CC0 GLBs, and rigged 3rd-person avatars (`createAvatarMesh`, `attachSpecOpsGear`, `applyRigFootAndHandIK`).
  - `sector-zero/public/js/asset-pipeline.js`: Lazy `GLTFLoader` + `MeshoptDecoder` + `SkeletonUtils`, multi-skeleton bone resolver (`findRigBones` supporting Mixamo, Unreal/MetaHuman, Unity Humanoid, VRM/Rigify), `loadOptionalWeaponGltf` with articulated node discovery (`mag`, `bolt`, `trigger`, `muzzle`), `loadOptionalPropGltf`, `applyExternalPbrMaps`.
  - `sector-zero/public/js/pbr-materials.js`: Infinite-projection `ShaderMaterial` atmospheric Sky Dome (`gl_Position.z = gl_Position.w * 0.9999`) tuned per time-of-day (`noon`, `dawn`, `dusk`, `night_ops`), 1K CC0 `sky.hdr` PMREM IBL (`scene.environment`), and cached procedural PBR textures.
  - `sector-zero/public/js/viewmodel.js`: First-person weapon rig, parented forearm sleeves + tactical gloves + watch, persistent 3D `tacticalKit` (holographic reflex optic, AN/PEQ-15 laser, vertical foregrip), weapon-specific recoil/reload/ADS/sprint/inspect animations, and articulated GLB node animation (`mag`, `bolt`).
  - `sector-zero/shared/device-tiers.js`: `QUALITY_ORDER` (`ultra_low`, `low`, `medium`, `high`, `ultra`, `cinematic`), `QUALITY_BUDGETS`, `classifyHardwareTier()`, `resolveEffectiveQuality()`, `shouldWarnManualOverride()`, `shouldRebuildArenaForTierChange()`.

## 2. Rendering & PBR Workflow
1. **Tone Mapping & Exposure**: Preserve `ACESFilmicToneMapping` with per-TOD `renderer.toneMappingExposure` (`noon: 1.00`, `dawn: 1.05`, `dusk: 1.08`, `night_ops: 1.14`). Avoid excessive bloom or washed-out emissives.
2. **Shadows**: Keep `sun.shadow.bias = -0.00035`, `normalBias = 0.028`, and clamp `shadowMapSize` to `renderer.capabilities.maxTextureSize`. Disable `castShadow` on small decorative/foliage props (`shrub`, `ammo_box`, `chair`, `ceiling_lamp`, `bench`, `barrel`) and keep shadows on large structural geometry and operators.
3. **Materials & Texture Reuse**: Always reuse shared materials and `BufferGeometry` instances across repeated props; enforce matte fabric roughness (`>= 0.74`) on operator uniforms and metalness limits (`<= 0.28`) so cloth never looks like plastic.
4. **Sky & IBL**: Keep the infinite Sky Dome shader (`BackSide`, `depthWrite: false`, `fog: false`) separate from `scene.environment` PMREM IBL so equirectangular seams or far-plane clipping never appear.

## 3. GLB/GLTF Asset Integration & Validation Protocol
Before claiming any imported `.glb` is integrated:
1. **Optimize**: Compress with `@gltf-transform/cli optimize --compress meshopt --texture-compress webp --texture-size 512` (preserve silhouettes; keep total `sector-zero/public/` payload `< 25 MB`).
2. **Verify Licensing**: Record source URL, author, and license in `sector-zero/ASSETS_LICENSES.md`. Never use ripped or non-commercial (`CC-BY-NC`) assets.
3. **Validate Structure**: Run `node sector-zero/tests/verify-assets.mjs` (glTF v2 header, vertex/material/texture counts, `EXT_meshopt_compression`, `>= 40` bones on characters).
4. **Validate Rigging & Transforms**: Never assume drop-in files work automatically. Explicitly verify:
   - Root scale (`targetHeight = 1.85m` for operators, weapon length per class) and forward facing axis (`-Z` / `+Z`).
   - Bone naming against `findRigBones()` (`hips`, `spine`, `head`, `upperArmL/R`, `lowerArmL/R`, `handL`, `rightHand`, legs/feet).
   - Animation clip names & track bindings (`Idle`, `Walk`, `Run`, `Jump`, `Crouch`, `Prone`, `Death`, `Fire`).
   - Weapon sub-node names (`mag`, `bolt`, `trigger`, `muzzle`) and 1P left/right hand contact during hip-fire, ADS, sprint, and reload.
5. **Runtime Visual Check**: Inspect live browser screenshots (`1280×720`, `HIGH`) and confirm `window.__szQuality()` reports the asset loaded and attached with `0` console errors.

## 4. Map Architecture, LOD & Quality Tiers
- **Static Batching**: Add non-animated architectural geometry (buttresses, window frames, sills, lintels, HVAC, curbs) to `arenaGroup` before `mergeStaticGroupByMaterial(arenaGroup)` to avoid draw-call bloat.
- **Distance LOD**: Wrap repeated static GLB props in `THREE.LOD` (cull small clutter past `26–34m`; swap large props to lightweight proxy past `42–52m`).
- **Collision Separation**: Decorative GLB props must never accidentally block player movement, doorways, spawns, or bullet raycasts (`shared/arena.js` remains authoritative).
- **Manual Quality Precedence**: Always route tier selection through `resolveEffectiveQuality(requested, detected)`. Never silently downgrade an explicit user preset (`low`..`cinematic`); show a non-blocking warning via `shouldWarnManualOverride()` if the selection exceeds detected hardware, and rebuild `arenaView` via `shouldRebuildArenaForTierChange()` when crossing asset-tier boundaries.

## 5. Strict Engineering Rules
- Preserve existing working gameplay, collision, networking, and test systems.
- Never replace sophisticated rigged/PBR systems with simplified placeholders.
- Clearly distinguish code/pipeline improvements from visual improvements that require professionally authored 3D art (e.g., V8.1 operators, V8.2 high-poly weapons and skinned 1P arms).
- Run `cd sector-zero && npm test` after every change.
