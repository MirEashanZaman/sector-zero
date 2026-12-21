# Sector Zero — Asset Drop-In Paths & License Tracker

Drop downloaded assets into the paths below. Rows marked **Ready** have a loader already wired in the engine. Rows marked **Needs code** need prop-placement hookup first. Where a file is missing, the game falls back to procedural art or synthesized sound.

## Drop-In Paths

| Category | Drop-In Path | Recommended Source | License | Status | Max size |
|---|---|---|---|---|---|
| HDR Sky | `public/assets/env/sky.hdr` | Poly Haven (2K `.hdr`) | CC0 | Ready | 6 MB |
| Ground 2K PBR | `public/assets/textures/ground/{color,normal,roughness,ao}.jpg` | Poly Haven / AmbientCG | CC0 | Ready | 1.5 MB each |
| Wall 2K PBR | `public/assets/textures/wall/{color,normal,roughness,ao}.jpg` | Poly Haven / AmbientCG | CC0 | Ready | 1.5 MB each |
| Rigged Soldier | `public/assets/models/soldier.glb` (or `soldier_{vanguard,spectre,titan,chrono}.glb`) | Mixamo (FBX, convert to `.glb` in Blender, then Draco/Meshopt; 15k–30k tris) | Adobe Mixamo Terms (see note) | Ready | 3 MB |
| Weapons (1P) | `public/assets/models/weapons/{pulse,scar,smg,shotgun,lmg,rail,plasma,pistol}.glb` | Quaternius (CC0, Meshopt-compressed GLB) | CC0 | Ready | 2 MB each |
| Environment Props | `public/assets/models/props/{barrier,container,crate,sandbags}.glb` | Quaternius / Kenney / Sketchfab CC0 or CC-BY (Meshopt + WebP GLB) | CC0 / CC-BY | Ready | 1 MB each |
| Weapon Audio | `public/assets/audio/shot_{pulse,rail,plasma,pistol}.{ogg,m4a}` | Freesound (CC0 or CC-BY only) / Sonniss | CC0 / CC-BY / Sonniss license | Ready | 300 KB each |
| Footstep Audio | `public/assets/audio/footstep_{concrete,metal,dirt,grass,wood}.{ogg,m4a}` | Freesound (CC0 or CC-BY only) / Sonniss | CC0 / CC-BY / Sonniss license | Ready | 100 KB each |
| Tactical Audio | `public/assets/audio/{reload,bullet_crack,heartbeat}.{ogg,m4a}` | Freesound (CC0 or CC-BY only) / Sonniss | CC0 / CC-BY / Sonniss license | Ready | 200 KB each |
| Equipment Audio | `public/assets/audio/{frag_explode,flashbang,smoke_hiss}.{ogg,m4a}` | Freesound (CC0 or CC-BY only) / Sonniss | CC0 / CC-BY / Sonniss license | Ready | 300 KB each |

## Notes

- **Mixamo:** exports FBX, so convert to `.glb` in Blender and compress with Draco/Meshopt. Players can download `.glb` files from a browser game, so check Adobe's current Mixamo terms before launch.
- **Poly Haven textures:** rename `diff` to `color`, `nor_gl` to `normal`, `rough` to `roughness`, and `ao` to `ao`. Use the OpenGL (`nor_gl`) normal map, not DirectX (`nor_dx`).
- **Weapon IDs:** `pulse` = M4A1 Carbine, `rail` = M24 Marksman, `plasma` = M32 Launcher, `pistol` = M19 Sidearm.
- **Freesound:** skip anything marked `CC-BY-NC` (non-commercial).
- **Audio:** test `.ogg` files on iPhone Safari (if needed, add `.mp3`/`.m4a` fallback).

## Attribution Log

Add every CC-BY or royalty-free asset as you drop files in:

| File | Author / Pack | Source URL | License | Date added |
|---|---|---|---|---|
| `public/assets/env/sky.hdr` | Poly Haven (2K HDRI) | https://polyhaven.com/hdris | CC0 | 2026-12-04 |
| `public/assets/textures/ground/{color,normal,roughness,ao}.jpg` | Poly Haven (`clean_asphalt`) | https://polyhaven.com/a/clean_asphalt | CC0 | 2026-12-04 |
| `public/assets/textures/wall/{color,normal,roughness,ao}.jpg` | Poly Haven (`gravel_embedded_concrete_02`) | https://polyhaven.com/a/gravel_embedded_concrete_02 | CC0 | 2026-12-04 |
| `public/assets/audio/{shot_pulse,shot_rail,shot_pistol,reload,frag_explode,footstep_concrete}.{ogg,m4a}` | Freesound (CC0 field recordings + AAC mobile fallbacks) | https://freesound.org | CC0 | 2026-12-04 |
| `public/assets/audio/footstep_metal.{ogg,m4a}` | GiocoSound (`Footstep_Metal_Crouch_5.wav`) | https://freesound.org/people/GiocoSound/sounds/421151/ | CC0 | 2026-12-04 |
| `public/assets/audio/footstep_dirt.{ogg,m4a}` | HenKonen (`Footsteps Dirt Road 1.wav`) | https://freesound.org/people/HenKonen/sounds/682127/ | CC0 | 2026-12-04 |
| `public/assets/audio/footstep_grass.{ogg,m4a}` | OwlStorm (`Hard Female Footstep (2)`) | https://freesound.org/people/OwlStorm/sounds/151238/ | CC0 | 2026-12-04 |
| `public/assets/audio/footstep_wood.{ogg,m4a}` | courter (`Wood Footsteps`) | https://freesound.org/people/courter/sounds/650824/ | CC0 | 2026-12-04 |
| `public/assets/audio/bullet_crack.{ogg,m4a}` | qubodup (`Real Bullet Flyby Sound`) | https://freesound.org/people/qubodup/sounds/855248/ | CC0 | 2026-12-04 |
| `public/assets/audio/heartbeat.{ogg,m4a}` | Cloud-10 (`Heartbeat 97 BPM`) | https://freesound.org/people/Cloud-10/sounds/688735/ | CC0 | 2026-12-04 |
| `public/assets/audio/flashbang.{ogg,m4a}` | craigsmith (`G39-18-Phony Flashbulb.wav`) | https://freesound.org/people/craigsmith/sounds/438635/ | CC0 | 2026-12-04 |
| `public/assets/audio/smoke_hiss.{ogg,m4a}` | HECKFRICKER (`Gas Meter, Two Perspectives`) | https://freesound.org/people/HECKFRICKER/sounds/723697/ | CC0 | 2026-12-04 |
| `public/assets/audio/shot_plasma.{ogg,m4a}` | Patrick_Corra (`Random sci-fi sounds`) | https://freesound.org/people/Patrick_Corra/sounds/633234/ | CC0 | 2026-12-04 |
| `public/assets/models/weapons/pulse.glb` | Mateusz Woliński / SpatialNeglect (`AR-15 style rifle`, modified: Meshopt + 512px WebP compression preserving all 12 articulated meshes) | https://sketchfab.com/3d-models/ar-15-style-rifle-50d33435445e439c95e3b36e9d4bd798 | CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/) | 2026-12-12 |
| `public/assets/models/weapons/scar.glb` | Alex_Z (`FN SCAR-H`, modified: converted `KHR_materials_pbrSpecularGlossiness` to glTF 2.0 `pbrMetallicRoughness`, Meshopt + 512px WebP compression, added `extras.sectorZero.hasAuthoredOptics`, all 4 meshes retained) | https://sketchfab.com/3d-models/fn-scar-h-ba1c338e87fa45c99be0baef5aa8ccd7 | CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/) | 2026-12-12 |
| `public/assets/models/weapons/plasma.glb` | Javier Clemente García / ElGEOsProds (`RBG-6, 40mm Grenade Launcher`, modified: 180-degree Y-axis root rotation correction, Meshopt + 512px WebP compression, all 4 meshes retained) | https://sketchfab.com/3d-models/rbg-6-40mm-grenade-launcher-550060b9cac14ce794b9ba45bf0eb283 | CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/) | 2026-12-12 |
| `public/assets/models/weapons/smg.glb` | D_U (`low-poly HK MP7 A1`, modified: Meshopt compression + `extras.sectorZero` authored PBR/optics metadata) | https://sketchfab.com/3d-models/low-poly-hk-mp7-a1-4715a09c0d054bdba7c0fbf0929a9878 | CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/) | 2026-12-22 |
| `public/assets/models/weapons/shotgun.glb` | 8sianDude (`Remington 870 Police Magnum 12 Gauge Shotgun`, modified: Meshopt + 512px WebP compression + `extras.sectorZero` metadata) | https://sketchfab.com/3d-models/remington-870-police-magnum-12-gauge-shotgun-eea11de7e9d24b6683962b8388c319eb | CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/) | 2026-12-22 |
| `public/assets/models/weapons/lmg.glb` | Kendrick Russell (`M249 Machine Gun`, modified: 180-degree Y-axis root rotation correction, Meshopt + 512px WebP compression + `extras.sectorZero` metadata) | https://sketchfab.com/3d-models/m249-machine-gun-bf0105376a2d4c37926f3ce95316460d | CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/) | 2026-12-22 |
| `public/assets/models/weapons/rail.glb` | Vlasov Daniil (`Modern Sniper Rifle \| Free Lowpoly`, modified: centered pivot, converted `KHR_materials_transmission` optic glass to standard alpha-blend PBR, Meshopt + 512px WebP compression + `extras.sectorZero` metadata) | https://sketchfab.com/3d-models/modern-sniper-rifle-free-lowpoly-45c99509f1ee4c2a8c9c3336d3e2ff5a | CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/) | 2026-12-22 |
| `public/assets/models/weapons/pistol.glb` | 8sianDude (`Colt Government Model 1911 "Pre-Series 70"`, modified: isolated pistol receiver mesh, centered pivot, 180-degree Y-axis root rotation correction, Meshopt + 512px WebP compression + `extras.sectorZero` metadata) | https://sketchfab.com/3d-models/colt-government-model-1911-pre-series-70-d678acd79a3e48c7a390922192a3cc2f | CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/) | 2026-12-22 |
| `public/assets/models/props/{barrier,container,crate}.glb` | Quaternius (`Downtown City MegaKit`, Meshopt + WebP 512px GLB) | https://quaternius.com | CC0 | 2026-12-04 |
| `public/assets/models/props/sandbags.glb` | Sector Zero (Stacked tactical sandbags, Meshopt GLB) | In-repo generated | CC0 | 2026-12-04 |
| `public/assets/models/soldier.glb` | Three.js / Mixamo (`Soldier.glb` photorealistic rigged military soldier) | https://github.com/mrdoob/three.js/blob/dev/examples/models/gltf/Soldier.glb | Mixamo / Three.js Example | 2026-12-09 |
| `public/assets/textures/metal/{color,normal,roughness,ao}.jpg` | Poly Haven (`corrugated_iron_02` 1K PBR) | https://polyhaven.com/a/corrugated_iron_02 | CC0 | 2026-12-09 |
| `public/assets/textures/grass/{color,normal,roughness,ao}.jpg` | Poly Haven (`aerial_grass_rock` 1K PBR) | https://polyhaven.com/a/aerial_grass_rock | CC0 | 2026-12-09 |
| `public/assets/textures/wood/{color,normal,roughness,ao}.jpg` | Poly Haven (`wood_planks` 1K PBR) | https://polyhaven.com/a/wood_planks | CC0 | 2026-12-09 |
| `public/assets/textures/pillar/{color,normal,roughness,ao}.jpg` | Poly Haven (`concrete_wall_008` 1K PBR) | https://polyhaven.com/a/concrete_wall_008 | CC0 | 2026-12-09 |
| `public/assets/models/soldier_female.glb` | Three.js / Mixamo (`Michelle.glb` photorealistic rigged female operator sharing `Soldier.glb` locomotion) | https://github.com/mrdoob/three.js/blob/dev/examples/models/gltf/Michelle.glb | Mixamo / Three.js Example | 2026-12-09 |
| `public/assets/models/props/covered_car.glb` | Poly Haven (`covered_car`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/covered_car | CC0 | 2026-12-09 |
| `public/assets/models/props/barrier.glb` | Poly Haven (`concrete_road_barrier`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/concrete_road_barrier | CC0 | 2026-12-09 |
| `public/assets/models/props/barrel.glb` | Poly Haven (`barrel_03`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/barrel_03 | CC0 | 2026-12-09 |
| `public/assets/models/props/military_crate.glb` | Poly Haven (`wooden_military_crate`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/wooden_military_crate | CC0 | 2026-12-09 |
| `public/assets/models/props/generator.glb` | Poly Haven (`portable_generator`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/portable_generator | CC0 | 2026-12-09 |
| `public/assets/models/props/desk.glb` | Poly Haven (`SchoolDesk_01`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/SchoolDesk_01 | CC0 | 2026-12-09 |
| `public/assets/models/props/shelf.glb` | Poly Haven (`Shelf_01`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/Shelf_01 | CC0 | 2026-12-09 |
| `public/assets/models/props/pipes.glb` | Poly Haven (`modular_industrial_pipes_01`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/modular_industrial_pipes_01 | CC0 | 2026-12-09 |
| `public/assets/models/props/fence.glb` | Poly Haven (`modular_chainlink_fence`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/modular_chainlink_fence | CC0 | 2026-12-09 |
| `public/assets/models/props/street_lamp.glb` | Poly Haven (`street_lamp_01`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/street_lamp_01 | CC0 | 2026-12-09 |
| `public/assets/models/props/shrub.glb` | Poly Haven (`shrub_01`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/shrub_01 | CC0 | 2026-12-09 |
| `public/assets/env/sky.hdr` (1K update) | Poly Haven (`kloofendal_48d_partly_cloudy_puresky` 1K HDRI) | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | CC0 | 2026-12-09 |
| `public/assets/models/props/chair.glb` | Poly Haven (`SchoolChair_01`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/SchoolChair_01 | CC0 | 2026-12-10 |
| `public/assets/models/props/cart.glb` | Poly Haven (`industrial_storage_cart`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/industrial_storage_cart | CC0 | 2026-12-10 |
| `public/assets/models/props/ammo_box.glb` | Poly Haven (`ammo_box`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/ammo_box | CC0 | 2026-12-10 |
| `public/assets/models/props/ceiling_lamp.glb` | Poly Haven (`hanging_industrial_lamp`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/hanging_industrial_lamp | CC0 | 2026-12-10 |
| `public/assets/models/props/bench.glb` | Poly Haven (`painted_wooden_bench`, Meshopt + WebP 512px GLB) | https://polyhaven.com/a/painted_wooden_bench | CC0 | 2026-12-10 |
