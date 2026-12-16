# SECTOR ZERO — Workspace Engineering Rules

These permanent rules apply to all Antigravity tasks in this repository.

1. **Inspect existing implementation before editing.** Read the actual source files and verify current behavior; never assume the codebase matches prior summaries or reports.
2. **Use the relevant project skill for every substantial task.** Load and follow `.agents/skills/threejs-game-development/SKILL.md`, `.agents/skills/game-performance-profiler/SKILL.md`, or `.agents/skills/multiplayer-networking-qa/SKILL.md` whenever working on rendering/assets, performance/benchmarking, or multiplayer/QA.
3. **Do not rewrite working systems unnecessarily.** Prefer focused, modular, minimum-viable changes that preserve the existing architecture.
4. **Preserve core gameplay functionality.** Never break multiplayer networking, server-authoritative collision, player movement, weapon systems, bot AI, or any of the five maps (`compound`, `district`, `outpost`, `aiub`, `killhouse`).
5. **Avoid unnecessary dependencies.** Keep the runtime lean (Node.js + `ws` + Three.js `0.187.0`). Do not add npm packages without clear technical justification.
6. **Run relevant automated tests after changes.** Run `cd sector-zero && npm test` (all 10 suites) after code, map, asset, or protocol changes.
7. **Run browser-based verification for rendering changes.** Passing unit tests or downloading a GLB is not proof of visual quality; verify rendered output in Chrome and inspect screenshots directly.
8. **Never fabricate test results, FPS measurements, or screenshots.** Always report exact observed GPU hardware, console errors, frame times, and known measurement limitations.
9. **Never claim a task is complete when important work remains.** Clearly distinguish completed code/pipeline work from remaining 3D art dependencies (e.g., commercial/Blender operator and weapon models).
10. **Keep all assets properly licensed and attributed.** Record every external asset's source URL, author, and license in `sector-zero/ASSETS_LICENSES.md`. Never use ripped game assets or `CC-BY-NC` assets.
11. **Preserve the 25 MB public payload budget.** Keep `sector-zero/public/` under 25 MB (verified by `verify-v2-features.mjs`) unless a documented technical assessment explicitly approves a change.
12. **Always commit and push files individually.** Stage, commit, and push every modified file one by one with its own commit (never bundle multiple files into one commit and never use `git add .` or `git add -A`), without mixing unrelated files or overwriting user work.
13. **Report transparently at completion.** Always report modified files, commit hashes, automated test results, browser verification findings, and remaining limitations.
14. **Never silently remove or weaken functionality or tests to make tests pass.** Also keep historical benchmark baselines (such as the V8.5 baseline in `game-performance-profiler`) immutable and compare new runs against them.
