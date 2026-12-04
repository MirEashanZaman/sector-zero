# Sector Zero — Asset Drop-In Paths & License Tracker

Drop downloaded assets into the paths below. Rows marked **Ready** have a loader already wired in the engine. Rows marked **Needs code** need prop-placement hookup first. Where a file is missing, the game falls back to procedural art or synthesized sound.

## Drop-In Paths

| Category | Drop-In Path | Recommended Source | License | Status | Max size |
|---|---|---|---|---|---|
| HDR Sky | `public/assets/env/sky.hdr` | Poly Haven (2K `.hdr`) | CC0 | Ready | 6 MB |
| Ground 2K PBR | `public/assets/textures/ground/{color,normal,roughness,ao}.jpg` | Poly Haven / AmbientCG | CC0 | Ready | 1.5 MB each |
| Wall 2K PBR | `public/assets/textures/wall/{color,normal,roughness,ao}.jpg` | Poly Haven / AmbientCG | CC0 | Ready | 1.5 MB each |
| Rigged Soldier | `public/assets/models/soldier.glb` (or `soldier_{vanguard,spectre,titan,chrono}.glb`) | Mixamo (FBX, convert to `.glb` in Blender, then Draco/Meshopt; 15k–30k tris) | Adobe Mixamo Terms (see note) | Ready | 3 MB |
| Weapons (1P) | `public/assets/models/weapons/{pulse,rail,plasma,pistol}.glb` (M4A1, M24, M32, M19) | Quaternius / Kenney / Sketchfab CC0 or CC-BY | CC0 / CC-BY | Ready | 2 MB each |
| Environment Props | `public/assets/models/props/{barrier,container,crate,sandbags}.glb` | Quaternius / Kenney / Sketchfab CC0 or CC-BY | CC0 / CC-BY | Ready | 1 MB each |
| Weapon Audio | `public/assets/audio/shot_{pulse,rail,plasma,pistol}.ogg` | Freesound (CC0 or CC-BY only) / Sonniss | CC0 / CC-BY / Sonniss license | Ready | 300 KB each |
| Footstep Audio | `public/assets/audio/footstep_{concrete,metal,dirt,grass,wood}.ogg` | Freesound (CC0 or CC-BY only) / Sonniss | CC0 / CC-BY / Sonniss license | Ready | 100 KB each |
| Tactical Audio | `public/assets/audio/{reload,bullet_crack,heartbeat}.ogg` | Freesound (CC0 or CC-BY only) / Sonniss | CC0 / CC-BY / Sonniss license | Ready | 200 KB each |
| Equipment Audio | `public/assets/audio/{frag_explode,flashbang,smoke_hiss}.ogg` | Freesound (CC0 or CC-BY only) / Sonniss | CC0 / CC-BY / Sonniss license | Ready | 300 KB each |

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
| `public/assets/audio/{shot_pulse,shot_rail,shot_pistol,reload,frag_explode,footstep_concrete}.ogg` | Freesound (CC0 field recordings) | https://freesound.org | CC0 | 2026-12-04 |
| `public/assets/audio/{shot_plasma,footstep_metal,footstep_dirt,footstep_grass,footstep_wood,bullet_crack,heartbeat,flashbang,smoke_hiss}.ogg` | Sector Zero (FFmpeg procedural DSP synthesis) | In-repo generated | CC0 | 2026-12-04 |
| `public/assets/models/weapons/{pulse,rail,plasma,pistol}.glb` | Quaternius (`Ultimate Guns Pack`, converted from OBJ+MTL) | https://quaternius.com | CC0 | 2026-12-04 |
| `public/assets/models/props/{barrier,container,crate}.glb` | Quaternius (`Downtown City MegaKit`, packed to GLB with 512px PBR textures) | https://quaternius.com | CC0 | 2026-12-04 |
| `public/assets/models/props/sandbags.glb` | Sector Zero (Stacked tactical sandbags GLB) | In-repo generated | CC0 | 2026-12-04 |
| `public/assets/models/{soldier,soldier_spectre,soldier_titan,soldier_chrono}.glb` | Quaternius (`Ultimate Modular Men` & `Ultimate Modular Women`, rigged 62-bone GLB with 24 animations) | https://quaternius.com | CC0 | 2026-12-04 |
