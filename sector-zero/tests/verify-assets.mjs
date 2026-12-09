import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const ASSETS = path.join(ROOT, 'public', 'assets');

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 20, `${filePath}: file too small`);
  const magic = buf.subarray(0, 4).toString('utf8');
  assert.equal(magic, 'glTF', `${filePath}: invalid GLB magic`);
  const version = buf.readUInt32LE(4);
  assert.equal(version, 2, `${filePath}: expected glTF v2`);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  let primitives = 0;
  let vertices = 0;
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      primitives += 1;
      const posAcc = prim.attributes?.POSITION;
      if (posAcc !== undefined && json.accessors?.[posAcc]) {
        vertices += json.accessors[posAcc].count || 0;
      }
    }
  }
  const bones = (json.skins || []).reduce((acc, s) => acc + (s.joints?.length || 0), 0);
  const anims = (json.animations || []).map((a) => a.name || 'unnamed');
  const materials = (json.materials || []).length;
  const textures = (json.textures || []).length;
  const extensions = json.extensionsUsed || [];
  return {
    bytes: buf.length,
    primitives,
    vertices,
    bones,
    anims,
    materials,
    textures,
    extensions,
  };
}

console.log('=== 1. Rigged Character GLB Validation ===');
for (const charFile of ['soldier.glb', 'soldier_female.glb']) {
  const full = path.join(ASSETS, 'models', charFile);
  assert.ok(fs.existsSync(full), `Missing character GLB: ${charFile}`);
  const info = parseGlb(full);
  assert.ok(info.bones >= 40, `${charFile}: expected rigged skeleton (>=40 joints), got ${info.bones}`);
  assert.ok(info.vertices >= 3000, `${charFile}: vertex count too low (${info.vertices})`);
  assert.ok(info.materials >= 1, `${charFile}: missing PBR materials`);
  console.log(
    `  PASS: ${charFile.padEnd(20)} | ${Math.round(info.bytes / 1024)} KB | verts=${info.vertices} | bones=${info.bones} | mats=${info.materials} | anims=[${info.anims.join(', ')}]`
  );
}

console.log('\n=== 2. First-Person Weapon GLB Validation ===');
for (const wid of ['pulse', 'scar', 'smg', 'shotgun', 'lmg', 'rail', 'plasma', 'pistol']) {
  const full = path.join(ASSETS, 'models', 'weapons', `${wid}.glb`);
  assert.ok(fs.existsSync(full), `Missing weapon GLB: ${wid}.glb`);
  const info = parseGlb(full);
  assert.ok(info.primitives >= 1 && info.vertices >= 50, `${wid}.glb: invalid geometry`);
  assert.ok(info.materials >= 1, `${wid}.glb: missing materials`);
  assert.ok(info.extensions.includes('EXT_meshopt_compression'), `${wid}.glb: must be Meshopt-compressed`);
  console.log(
    `  PASS: ${(`${wid}.glb`).padEnd(12)} | ${Math.round(info.bytes / 1024)} KB | verts=${info.vertices} | mats=${info.materials} | compressed=Meshopt`
  );
}

console.log('\n=== 3. PBR Texture Set Validation (Albedo / Normal / Roughness / AO) ===');
for (const setName of ['ground', 'wall', 'metal', 'grass', 'wood', 'pillar']) {
  const dir = path.join(ASSETS, 'textures', setName);
  assert.ok(fs.existsSync(dir), `Missing PBR texture set: ${setName}`);
  let setKb = 0;
  for (const ch of ['color.jpg', 'normal.jpg', 'roughness.jpg', 'ao.jpg']) {
    const fp = path.join(dir, ch);
    assert.ok(fs.existsSync(fp), `Missing ${setName}/${ch}`);
    const sz = fs.statSync(fp).size;
    assert.ok(sz > 20000, `${setName}/${ch} unexpectedly small (${sz} bytes)`);
    setKb += sz / 1024;
  }
  console.log(`  PASS: textures/${setName.padEnd(8)} | 4 PBR channels (color/normal/roughness/ao) | ${Math.round(setKb)} KB`);
}

console.log('\n=== 4. Environment HDRI Validation ===');
const hdrPath = path.join(ASSETS, 'env', 'sky.hdr');
assert.ok(fs.existsSync(hdrPath), 'Missing sky.hdr');
const hdrHead = fs.readFileSync(hdrPath).subarray(0, 16).toString('utf8');
assert.ok(hdrHead.includes('RADIANCE') || hdrHead.includes('#?RGBE'), 'Invalid Radiance HDR header');
console.log(`  PASS: env/sky.hdr | ${Math.round(fs.statSync(hdrPath).size / 1024)} KB | valid Radiance HDR`);

console.log('\n=== 5. Photorealistic CC0 Prop & Vehicle GLB Validation ===');
for (const pid of [
  'covered_car',
  'barrier',
  'barrel',
  'military_crate',
  'generator',
  'desk',
  'shelf',
  'pipes',
  'fence',
  'street_lamp',
  'shrub',
  'chair',
  'cart',
  'ammo_box',
  'ceiling_lamp',
  'bench',
]) {
  const full = path.join(ASSETS, 'models', 'props', `${pid}.glb`);
  assert.ok(fs.existsSync(full), `Missing prop GLB: ${pid}.glb`);
  const info = parseGlb(full);
  assert.ok(info.primitives >= 1 && info.vertices >= 100, `${pid}.glb: invalid geometry`);
  assert.ok(info.materials >= 1 && info.textures >= 1, `${pid}.glb: missing PBR material or texture`);
  assert.ok(info.extensions.includes('EXT_meshopt_compression'), `${pid}.glb: must be Meshopt-compressed`);
  console.log(
    `  PASS: props/${(`${pid}.glb`).padEnd(18)} | ${Math.round(info.bytes / 1024)} KB | verts=${info.vertices} | tex=${info.textures} | compressed=Meshopt`
  );
}

console.log('\nALL GLB, PBR TEXTURE, AND ANIMATION ASSET VALIDATION CHECKS PASSED!');
