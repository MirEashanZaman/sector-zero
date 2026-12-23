import * as THREE from 'three';

/**
 * Phase 10.3: Per-Map Environmental Identity, Ground Composition & Storytelling Layer.
 * All geometry is added directly to `arenaGroup` BEFORE `mergeStaticGroupByMaterial(arenaGroup)`
 * so rich architectural & ground storytelling details batch into minimal draw calls
 * and are cleanly disposed via `owned.ownMaterial` / `owned.ownTexture`.
 *
 * Strictly visual-only: never alters `shared/arena.js` collision, spawns, or raycasts.
 */

function makeCanvasTex(width, height, drawFn, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  drawFn(ctx, width, height);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

function makeAsphaltRoadTexture() {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#2d3137';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1600; i++) {
      const x = (i * 73) % w;
      const y = (i * 137) % h;
      const v = 36 + ((i * 29) % 24);
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
      ctx.fillRect(x, y, 2, 2);
    }
    // Subtle wheel rut darkening
    ctx.fillStyle = 'rgba(18, 20, 24, 0.28)';
    ctx.fillRect(42, 0, 38, h);
    ctx.fillRect(176, 0, 38, h);
    // Dashed yellow center divider
    ctx.fillStyle = '#c89b38';
    ctx.fillRect(w / 2 - 4, 14, 8, 96);
    ctx.fillRect(w / 2 - 4, 146, 8, 96);
    // Crisp weathered shoulder lines
    ctx.fillStyle = 'rgba(218, 222, 226, 0.55)';
    ctx.fillRect(10, 0, 5, h);
    ctx.fillRect(w - 15, 0, 5, h);
  }, 1, 6);
}

function makeDirtGravelTexture() {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#6c5d49';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2200; i++) {
      const x = (i * 89) % w;
      const y = (i * 151) % h;
      const tone = (i * 43) % 3;
      ctx.fillStyle = tone === 0 ? '#5a4c3a' : tone === 1 ? '#7d6c55' : '#8a7a64';
      ctx.fillRect(x, y, 3, 2);
    }
    // Subtle vehicle tire ruts
    ctx.fillStyle = 'rgba(54, 43, 31, 0.35)';
    ctx.fillRect(54, 0, 28, h);
    ctx.fillRect(174, 0, 28, h);
  }, 4, 4);
}

function makeCampusPaverTexture() {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#aba59a';
    ctx.fillRect(0, 0, w, h);
    const tile = 32;
    for (let y = 0; y < h; y += tile) {
      for (let x = 0; x < w; x += tile) {
        const shade = ((x / tile + y / tile) % 2 === 0) ? '#b7b1a5' : '#9f998e';
        ctx.fillStyle = shade;
        ctx.fillRect(x + 1, y + 1, tile - 2, tile - 2);
      }
    }
    ctx.strokeStyle = 'rgba(72, 68, 62, 0.35)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= w; i += tile) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(w, i);
      ctx.stroke();
    }
  }, 4, 4);
}

function makeTacticalHazardTexture() {
  return makeCanvasTex(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#25282c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#c89b32';
    for (let x = -h; x < w + h; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + 22, h);
      ctx.lineTo(x + 22 + h, 0);
      ctx.lineTo(x + h, 0);
      ctx.closePath();
      ctx.fill();
    }
  }, 6, 1);
}

function makeRangeFloorMarkingTexture() {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#2c323b';
    ctx.fillRect(0, 0, w, h);
    // Subtle rubberized range mat grid
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= w; i += 32) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke();
    }
    // Crisp yellow tactical lane border + distance tick
    ctx.fillStyle = '#d4a336';
    ctx.fillRect(8, 0, 6, h);
    ctx.fillRect(w - 14, 0, 6, h);
    ctx.fillStyle = 'rgba(220, 226, 232, 0.45)';
    ctx.fillRect(28, h / 2 - 2, w - 56, 4);
  }, 1, 5);
}

function addBox(parent, w, h, d, x, y, z, mat, rotY = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  if (rotY) mesh.rotation.y = rotY;
  parent.add(mesh);
  return mesh;
}

function addPlane(parent, w, d, x, y, z, mat, rotY = 0) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
  mesh.rotation.x = -Math.PI / 2;
  if (rotY) mesh.rotation.z = rotY;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

export function buildMapEnvironmentPolish({
  arenaGroup,
  mapId,
  arenaHalf,
  owned,
  isLow = false,
  materials = {},
}) {
  const detailCount = { groundLayers: 0, structures: 0 };

  const concreteCurbMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    color: mapId === 'aiub' ? 0xbcb6aa : 0x7b7e80,
    roughness: 0.9,
    metalness: 0.04,
  }));
  const darkMetalMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    color: 0x262a30,
    roughness: 0.56,
    metalness: 0.58,
  }));
  const hazardMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    map: owned.ownTexture(makeTacticalHazardTexture()),
    roughness: 0.82,
    metalness: 0.08,
  }));
  const paintedWhiteMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    color: 0xc9ccd0,
    roughness: 0.88,
    metalness: 0.02,
  }));
  const paintedYellowMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    color: 0xc99c34,
    roughness: 0.86,
    metalness: 0.04,
  }));

  const inset = Math.max(8, arenaHalf - 1.2);

  if (mapId === 'compound') {
    // 1. COMPOUND — Modern Military Installation: tarmac motor-pool lanes, perimeter hazard curbs, sandbag bunkers, overhead cable conduits
    const tarmacMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      color: 0x45494e,
      roughness: 0.92,
      metalness: 0.04,
    }));
    const sandbagMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      color: 0x8a7d63,
      roughness: 0.95,
      metalness: 0.02,
    }));

    // Main north-south and east-west military tarmac vehicle corridors
    addPlane(arenaGroup, 9.5, arenaHalf * 1.85, 0, 0.016, 0, tarmacMat);
    addPlane(arenaGroup, arenaHalf * 1.85, 8.5, 0, 0.017, 0, tarmacMat);
    detailCount.groundLayers += 2;

    // Stenciled lane striping + spawn staging bays (North & South)
    for (const z of [-arenaHalf * 0.62, arenaHalf * 0.62]) {
      addPlane(arenaGroup, 14, 0.45, 0, 0.021, z, hazardMat);
      for (const x of [-6.8, 6.8]) {
        addPlane(arenaGroup, 0.35, 6.5, x, 0.021, z + (z < 0 ? -3.2 : 3.2), paintedYellowMat);
      }
      detailCount.groundLayers += 3;
    }

    // Perimeter concrete safety curbs & industrial conduit runs along perimeter walls
    for (const s of [-1, 1]) {
      addBox(arenaGroup, arenaHalf * 1.9, 0.24, 0.65, 0, 0.12, s * inset, concreteCurbMat);
      addBox(arenaGroup, 0.65, 0.24, arenaHalf * 1.9, s * inset, 0.12, 0, concreteCurbMat);
      // Overhead steel cable conduits near wall top
      addBox(arenaGroup, arenaHalf * 1.82, 0.16, 0.18, 0, 5.1, s * (arenaHalf - 0.55), darkMetalMat);
      addBox(arenaGroup, 0.18, 0.16, arenaHalf * 1.82, s * (arenaHalf - 0.55), 5.1, 0, darkMetalMat);
      detailCount.structures += 4;
    }

    // Corner sandbag defensive revetments (tucked strictly in corners outside playable paths)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * (arenaHalf - 3.6);
        const cz = sz * (arenaHalf - 3.6);
        for (let tier = 0; tier < 3; tier++) {
          addBox(arenaGroup, 2.8 - tier * 0.25, 0.28, 0.68, cx, 0.14 + tier * 0.26, cz, sandbagMat, sx * sz * 0.78);
        }
        detailCount.structures += 3;
      }
    }
  } else if (mapId === 'district') {
    // 2. DISTRICT — Dense Urban Combat: weathered asphalt boulevard, crosswalks, raised sidewalk curbs, street bollards
    const roadTex = owned.ownTexture(makeAsphaltRoadTexture());
    const roadMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: 0.9,
      metalness: 0.05,
    }));
    const sidewalkMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      color: 0x8e9196,
      roughness: 0.92,
      metalness: 0.03,
    }));

    // Cross-intersection asphalt boulevards
    addPlane(arenaGroup, 11.5, arenaHalf * 1.92, 0, 0.018, 0, roadMat);
    addPlane(arenaGroup, arenaHalf * 1.92, 10.5, 0, 0.016, 0, roadMat, Math.PI / 2);
    detailCount.groundLayers += 2;

    // Crosswalk zebra bars at 4 approaches to central intersection
    for (const s of [-1, 1]) {
      for (let i = -3; i <= 3; i++) {
        addPlane(arenaGroup, 0.65, 2.4, i * 1.35, 0.022, s * 9.2, paintedWhiteMat);
        addPlane(arenaGroup, 2.4, 0.65, s * 9.2, 0.022, i * 1.35, paintedWhiteMat);
      }
      detailCount.groundLayers += 14;
    }

    // Raised perimeter urban sidewalks & corner steel traffic bollards
    for (const s of [-1, 1]) {
      addBox(arenaGroup, arenaHalf * 1.92, 0.16, 2.4, 0, 0.08, s * (arenaHalf - 1.5), sidewalkMat);
      addBox(arenaGroup, 2.4, 0.16, arenaHalf * 1.92, s * (arenaHalf - 1.5), 0.08, 0, sidewalkMat);
      detailCount.structures += 2;
    }
    if (!isLow) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          for (let b = 0; b < 3; b++) {
            addBox(arenaGroup, 0.2, 0.85, 0.2, sx * (arenaHalf - 2.9 - b * 1.6), 0.43, sz * (arenaHalf - 2.9), darkMetalMat);
          }
          detailCount.structures += 3;
        }
      }
    }
  } else if (mapId === 'outpost') {
    // 3. OUTPOST — Remote Tactical Military Outpost: compacted dirt/gravel aprons, industrial fuel pipe runs, sandbag emplacements
    const dirtTex = owned.ownTexture(makeDirtGravelTexture());
    const dirtMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      map: dirtTex,
      roughness: 0.96,
      metalness: 0.02,
    }));
    const rustPipeMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      color: 0x6e4f3a,
      roughness: 0.72,
      metalness: 0.42,
    }));
    const sandbagMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      color: 0x827358,
      roughness: 0.95,
      metalness: 0.02,
    }));

    // Wide compacted dirt/gravel ground expanses breaking up concrete floor
    addPlane(arenaGroup, arenaHalf * 1.85, 16, 0, 0.015, -arenaHalf * 0.56, dirtMat);
    addPlane(arenaGroup, arenaHalf * 1.85, 16, 0, 0.015, arenaHalf * 0.56, dirtMat);
    addPlane(arenaGroup, 14, arenaHalf * 1.85, -arenaHalf * 0.62, 0.016, 0, dirtMat);
    addPlane(arenaGroup, 14, arenaHalf * 1.85, arenaHalf * 0.62, 0.016, 0, dirtMat);
    detailCount.groundLayers += 4;

    // Helipad / supply landing zone hazard border near south apron
    for (const s of [-1, 1]) {
      addPlane(arenaGroup, 10, 0.5, 0, 0.021, arenaHalf * 0.56 + s * 4.8, hazardMat);
      addPlane(arenaGroup, 0.5, 10, s * 4.8, 0.021, arenaHalf * 0.56, hazardMat);
    }
    detailCount.groundLayers += 4;

    // Elevated perimeter fuel/coolant pipe runs mounted along outer walls
    for (const s of [-1, 1]) {
      addBox(arenaGroup, arenaHalf * 1.84, 0.28, 0.28, 0, 3.4, s * (arenaHalf - 0.5), rustPipeMat);
      addBox(arenaGroup, arenaHalf * 1.84, 0.22, 0.22, 0, 2.95, s * (arenaHalf - 0.5), darkMetalMat);
      addBox(arenaGroup, 0.28, 0.28, arenaHalf * 1.84, s * (arenaHalf - 0.5), 3.4, 0, rustPipeMat);
      detailCount.structures += 3;
    }

    // Perimeter corner sandbag fighting positions
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * (arenaHalf - 4.2);
        const cz = sz * (arenaHalf - 4.2);
        addBox(arenaGroup, 3.4, 0.55, 0.72, cx, 0.28, cz, sandbagMat, sx * sz * 0.78);
        addBox(arenaGroup, 2.8, 0.35, 0.6, cx, 0.72, cz, sandbagMat, sx * sz * 0.78);
        detailCount.structures += 2;
      }
    }
  } else if (mapId === 'aiub') {
    // 4. AIUB — Modern University Campus: paved academic courtyard walkways, blue/white campus trim bands, landscaped planter beds
    const paverTex = owned.ownTexture(makeCampusPaverTexture());
    const paverMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      map: paverTex,
      roughness: 0.88,
      metalness: 0.04,
    }));
    const campusBlueMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      color: 0x204b82,
      roughness: 0.65,
      metalness: 0.12,
    }));
    const hedgeMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      color: 0x3b5f36,
      roughness: 0.94,
      metalness: 0.02,
    }));

    // Architectural stone walkways forming a grand campus quad axis
    addPlane(arenaGroup, 9.0, arenaHalf * 1.86, 0, 0.017, 0, paverMat);
    addPlane(arenaGroup, arenaHalf * 1.86, 8.5, 0, 0.018, 0, paverMat);
    // Subtle AIUB blue architectural accent strips bordering the main quad promenade
    for (const s of [-1, 1]) {
      addPlane(arenaGroup, 0.32, arenaHalf * 1.82, s * 4.65, 0.021, 0, campusBlueMat);
      addPlane(arenaGroup, arenaHalf * 1.82, 0.32, 0, 0.021, s * 4.4, campusBlueMat);
    }
    detailCount.groundLayers += 6;

    // Perimeter manicured planter beds with concrete coping (strictly along outer perimeter wall)
    for (const s of [-1, 1]) {
      for (const offset of [-arenaHalf * 0.45, arenaHalf * 0.45]) {
        addBox(arenaGroup, 7.5, 0.45, 1.35, offset, 0.225, s * (arenaHalf - 1.25), concreteCurbMat);
        addBox(arenaGroup, 6.9, 0.55, 0.95, offset, 0.65, s * (arenaHalf - 1.25), hedgeMat);
        detailCount.structures += 2;
      }
      // Campus blue architectural band along outer wall mid-height
      addBox(arenaGroup, arenaHalf * 1.9, 0.36, 0.14, 0, 3.8, s * (arenaHalf - 0.35), campusBlueMat);
      addBox(arenaGroup, 0.14, 0.36, arenaHalf * 1.9, s * (arenaHalf - 0.35), 3.8, 0, campusBlueMat);
      detailCount.structures += 2;
    }
  } else if (mapId === 'killhouse') {
    // 5. KILLHOUSE — Tactical CQB Training Facility: rubberized range floor lanes, breach staging lines, overhead steel baffle trusses, acoustic wall panels
    const rangeTex = owned.ownTexture(makeRangeFloorMarkingTexture());
    const rangeFloorMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      map: rangeTex,
      roughness: 0.94,
      metalness: 0.04,
    }));
    const acousticPanelMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      color: 0x343b44,
      roughness: 0.94,
      metalness: 0.06,
    }));

    // Tactical range lane strips with safety borders
    addPlane(arenaGroup, 8.2, arenaHalf * 1.84, 0, 0.018, 0, rangeFloorMat);
    addPlane(arenaGroup, arenaHalf * 1.84, 7.6, 0, 0.016, 0, rangeFloorMat, Math.PI / 2);
    // North & South breach staging pads
    for (const s of [-1, 1]) {
      addPlane(arenaGroup, 11, 0.48, 0, 0.022, s * (arenaHalf - 5.2), hazardMat);
      addPlane(arenaGroup, 0.42, 4.2, -5.5, 0.022, s * (arenaHalf - 3.1), paintedYellowMat);
      addPlane(arenaGroup, 0.42, 4.2, 5.5, 0.022, s * (arenaHalf - 3.1), paintedYellowMat);
    }
    detailCount.groundLayers += 8;

    // Overhead steel range gantry trusses & ballistic acoustic wall baffles
    for (let z = -arenaHalf + 8; z <= arenaHalf - 8; z += 14) {
      addBox(arenaGroup, arenaHalf * 1.9, 0.28, 0.32, 0, 6.2, z, darkMetalMat);
      if (!isLow) {
        addBox(arenaGroup, arenaHalf * 1.9, 0.14, 0.14, 0, 5.65, z, darkMetalMat);
      }
      detailCount.structures += 2;
    }
    for (const s of [-1, 1]) {
      for (let pos = -arenaHalf + 6; pos <= arenaHalf - 6; pos += 8) {
        addBox(arenaGroup, 5.6, 2.4, 0.18, pos, 2.2, s * (arenaHalf - 0.42), acousticPanelMat);
        addBox(arenaGroup, 0.18, 2.4, 5.6, s * (arenaHalf - 0.42), 2.2, pos, acousticPanelMat);
      }
      detailCount.structures += 6;
    }
  }

  return detailCount;
}
