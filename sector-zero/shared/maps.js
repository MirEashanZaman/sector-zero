function makeBox(id, cx, cy, cz, sx, sy, sz, style = 'cover') {
  return {
    id,
    center: [cx, cy, cz],
    size: [sx, sy, sz],
    min: [cx - sx / 2, cy - sy / 2, cz - sz / 2],
    max: [cx + sx / 2, cy + sy / 2, cz + sz / 2],
    style,
  };
}

function makePerimeter(half, wallHeight) {
  return [
    makeBox('wall_n', 0, wallHeight / 2, -half, half * 2 + 1, wallHeight, 1.4, 'wall'),
    makeBox('wall_s', 0, wallHeight / 2, half, half * 2 + 1, wallHeight, 1.4, 'wall'),
    makeBox('wall_w', -half, wallHeight / 2, 0, 1.4, wallHeight, half * 2 + 1, 'wall'),
    makeBox('wall_e', half, wallHeight / 2, 0, 1.4, wallHeight, half * 2 + 1, 'wall'),
  ];
}

function makeEnterableBuilding(prefix, cx, cz, w, d, floorH = 4.0) {
  const t = 0.6;
  const doorW = 3.2;
  const sideW = (w - doorW) / 2;
  const boxes = [];
  boxes.push(makeBox(`${prefix}_wn_l`, cx - (doorW / 2 + sideW / 2), floorH / 2, cz - d / 2, sideW, floorH, t, 'wall'));
  boxes.push(makeBox(`${prefix}_wn_r`, cx + (doorW / 2 + sideW / 2), floorH / 2, cz - d / 2, sideW, floorH, t, 'wall'));
  boxes.push(makeBox(`${prefix}_ws_l`, cx - (doorW / 2 + sideW / 2), floorH / 2, cz + d / 2, sideW, floorH, t, 'wall'));
  boxes.push(makeBox(`${prefix}_ws_r`, cx + (doorW / 2 + sideW / 2), floorH / 2, cz + d / 2, sideW, floorH, t, 'wall'));
  boxes.push(makeBox(`${prefix}_ww`, cx - w / 2, floorH / 2, cz, t, floorH, d, 'wall'));
  boxes.push(makeBox(`${prefix}_we`, cx + w / 2, floorH / 2, cz, t, floorH, d, 'wall'));

  boxes.push(makeBox(`${prefix}_f2`, cx, floorH, cz, w, 0.45, d, 'platform'));

  const railH = 1.25;
  boxes.push(makeBox(`${prefix}_r2_n`, cx, floorH + railH / 2, cz - d / 2, w - 3.6, railH, 0.45, 'cover'));
  boxes.push(makeBox(`${prefix}_r2_s`, cx, floorH + railH / 2, cz + d / 2, w - 3.6, railH, 0.45, 'cover'));
  boxes.push(makeBox(`${prefix}_r2_w`, cx - w / 2, floorH + railH / 2, cz, 0.45, railH, d - 3.6, 'cover'));
  boxes.push(makeBox(`${prefix}_r2_e`, cx + w / 2, floorH + railH / 2, cz, 0.45, railH, d - 3.6, 'cover'));

  for (let i = 0; i < 6; i++) {
    const stepH = ((i + 1) / 6) * floorH;
    const stepZ = cz + d / 2 + 1.1 + (5 - i) * 1.15;
    boxes.push(makeBox(`${prefix}_stair_${i}`, cx + w / 2 + 1.4, stepH / 2, stepZ, 2.4, stepH, 1.2, 'ramp'));
  }
  return boxes;
}

export const MAP_ORDER = ['compound', 'district', 'outpost', 'aiub', 'killhouse'];

export const MAPS = {
  compound: {
    id: 'compound',
    name: 'SECTOR ZERO (Classic 56m)',
    half: 28,
    wallHeight: 7,
    timeOfDay: 'noon',
    callouts: [
      { label: 'NORTH GARAGE', x: 0, z: -20 },
      { label: 'MID BRIDGE', x: 0, z: 0 },
      { label: 'SOUTH YARD', x: 0, z: 20 },
      { label: 'WEST FLANK', x: -18, z: 0 },
      { label: 'EAST FLANK', x: 18, z: 0 },
    ],
    domZones: [
      { id: 'A', label: 'A', x: -16, y: 0, z: -12, radius: 4.0 },
      { id: 'B', label: 'B', x: 0, y: 3.4, z: 0, radius: 4.2 },
      { id: 'C', label: 'C', x: 16, y: 0, z: 12, radius: 4.0 },
    ],
    bombSites: [
      { id: 'A', label: 'SITE A', x: -16, y: 0, z: -12, radius: 3.6 },
      { id: 'B', label: 'SITE B', x: 16, y: 0, z: 12, radius: 3.6 },
    ],
    jumpPads: [
      { id: 'pad_nw', x: -18, y: 0.1, z: -16, radius: 1.75, boostY: 16.5, boostX: 5.5, boostZ: 4.5 },
      { id: 'pad_ne', x: 18, y: 0.1, z: -16, radius: 1.75, boostY: 16.5, boostX: -5.5, boostZ: 4.5 },
      { id: 'pad_sw', x: -18, y: 0.1, z: 16, radius: 1.75, boostY: 16.5, boostX: 5.5, boostZ: -4.5 },
      { id: 'pad_se', x: 18, y: 0.1, z: 16, radius: 1.75, boostY: 16.5, boostX: -5.5, boostZ: -4.5 },
    ],
    pickups: [
      { id: 'pk_mid', kind: 'shield', x: 0, y: 3.7, z: 0 },
      { id: 'pk_w', kind: 'health', x: -20, y: 3.6, z: 0 },
      { id: 'pk_e', kind: 'health', x: 20, y: 3.6, z: 0 },
      { id: 'pk_n', kind: 'health', x: 0, y: 0.9, z: -19 },
      { id: 'pk_s', kind: 'health', x: 0, y: 0.9, z: 19 },
    ],
    spawns: [
      { x: -22, y: 0.1, z: -22, yaw: -Math.PI * 0.75 },
      { x: 22, y: 0.1, z: -22, yaw: Math.PI * 0.75 },
      { x: -22, y: 0.1, z: 22, yaw: -Math.PI * 0.25 },
      { x: 22, y: 0.1, z: 22, yaw: Math.PI * 0.25 },
      { x: 0, y: 0.1, z: -24, yaw: Math.PI },
      { x: 0, y: 0.1, z: 24, yaw: 0 },
      { x: -20, y: 3.65, z: -4, yaw: -Math.PI * 0.5 },
      { x: 20, y: 3.65, z: 4, yaw: Math.PI * 0.5 },
    ],
    boxes: [
      ...makePerimeter(28, 7),
      makeBox('mid_plat', 0, 1.7, 0, 8.5, 3.4, 8.5, 'platform'),
      makeBox('mid_cover_n', 0, 4.15, -3.5, 3.2, 1.5, 0.5, 'cover'),
      makeBox('mid_cover_s', 0, 4.15, 3.5, 3.2, 1.5, 0.5, 'cover'),
      makeBox('west_plat', -20, 1.6, 0, 7, 3.2, 14, 'platform'),
      makeBox('east_plat', 20, 1.6, 0, 7, 3.2, 14, 'platform'),
      makeBox('bridge_w', -10.4, 3.15, 0, 12.4, 0.5, 3.2, 'bridge'),
      makeBox('bridge_e', 10.4, 3.15, 0, 12.4, 0.5, 3.2, 'bridge'),
      makeBox('ramp_n_1', 0, 0.55, -8.2, 3.6, 1.1, 2.0, 'ramp'),
      makeBox('ramp_n_2', 0, 1.15, -6.4, 3.6, 2.3, 2.0, 'ramp'),
      makeBox('ramp_n_3', 0, 1.65, -4.9, 3.6, 3.3, 1.4, 'ramp'),
      makeBox('ramp_s_1', 0, 0.55, 8.2, 3.6, 1.1, 2.0, 'ramp'),
      makeBox('ramp_s_2', 0, 1.15, 6.4, 3.6, 2.3, 2.0, 'ramp'),
      makeBox('ramp_s_3', 0, 1.65, 4.9, 3.6, 3.3, 1.4, 'ramp'),
      makeBox('pillar_nw', -11, 2.6, -12, 2.6, 5.2, 2.6, 'pillar'),
      makeBox('pillar_ne', 11, 2.6, -12, 2.6, 5.2, 2.6, 'pillar'),
      makeBox('pillar_sw', -11, 2.6, 12, 2.6, 5.2, 2.6, 'pillar'),
      makeBox('pillar_se', 11, 2.6, 12, 2.6, 5.2, 2.6, 'pillar'),
      makeBox('low_nw', -6, 0.9, -15, 3.8, 1.8, 1.1, 'cover'),
      makeBox('low_ne', 6, 0.9, -15, 3.8, 1.8, 1.1, 'cover'),
      makeBox('low_sw', -6, 0.9, 15, 3.8, 1.8, 1.1, 'cover'),
      makeBox('low_se', 6, 0.9, 15, 3.8, 1.8, 1.1, 'cover'),
      makeBox('spawn_blk_n', 0, 1.4, -22, 6, 2.8, 1.2, 'pillar'),
      makeBox('spawn_blk_s', 0, 1.4, 22, 6, 2.8, 1.2, 'pillar'),
    ],
  },
  district: {
    id: 'district',
    name: 'URBAN DISTRICT (96m — 2-Floor)',
    half: 48,
    wallHeight: 9,
    timeOfDay: 'dusk',
    callouts: [
      { label: 'NORTH HQ', x: 0, z: -24 },
      { label: 'MAIN BLVD', x: 0, z: 0 },
      { label: 'SOUTH DEPOT', x: 0, z: 24 },
      { label: 'WEST ALLEY', x: -30, z: 0 },
      { label: 'EAST MARKET', x: 30, z: 0 },
    ],
    domZones: [
      { id: 'A', label: 'A', x: 0, y: 0, z: -24, radius: 4.6 },
      { id: 'B', label: 'B', x: 0, y: 0, z: 0, radius: 5.0 },
      { id: 'C', label: 'C', x: 0, y: 0, z: 24, radius: 4.6 },
    ],
    bombSites: [
      { id: 'A', label: 'SITE A', x: -24, y: 0, z: -12, radius: 4.0 },
      { id: 'B', label: 'SITE B', x: 24, y: 0, z: 12, radius: 4.0 },
    ],
    jumpPads: [
      { id: 'pad_dw', x: -34, y: 0.1, z: -24, radius: 1.8, boostY: 17.5, boostX: 6.5, boostZ: 4.5 },
      { id: 'pad_de', x: 34, y: 0.1, z: 24, radius: 1.8, boostY: 17.5, boostX: -6.5, boostZ: -4.5 },
    ],
    pickups: [
      { id: 'pk_d_mid', type: 'shield', x: 0, y: 0.9, z: 0, value: 50, respawnTime: 20 },
      { id: 'pk_d_nhq', type: 'health', x: 0, y: 4.5, z: -24, value: 40, respawnTime: 14 },
      { id: 'pk_d_sdep', type: 'health', x: 0, y: 4.5, z: 24, value: 40, respawnTime: 14 },
      { id: 'pk_d_w', type: 'health', x: -32, y: 0.9, z: 0, value: 40, respawnTime: 14 },
      { id: 'pk_d_e', type: 'health', x: 32, y: 0.9, z: 0, value: 40, respawnTime: 14 },
      { id: 'pk_d_ammo_w', type: 'ammo', x: -16, y: 0.9, z: -12, value: 2, respawnTime: 18 },
      { id: 'pk_d_ammo_e', type: 'ammo', x: 16, y: 0.9, z: 12, value: 2, respawnTime: 18 },
    ],
    spawns: [
      { x: -38, y: 0.1, z: -38, yaw: -Math.PI * 0.75 },
      { x: 0, y: 0.1, z: -42, yaw: Math.PI },
      { x: 38, y: 0.1, z: -38, yaw: Math.PI * 0.75 },
      { x: -38, y: 0.1, z: 38, yaw: -Math.PI * 0.25 },
      { x: 0, y: 0.1, z: 42, yaw: 0 },
      { x: 38, y: 0.1, z: 38, yaw: Math.PI * 0.25 },
      { x: -40, y: 0.1, z: -12, yaw: -Math.PI * 0.5 },
      { x: 40, y: 0.1, z: -12, yaw: Math.PI * 0.5 },
      { x: -40, y: 0.1, z: 12, yaw: -Math.PI * 0.5 },
      { x: 40, y: 0.1, z: 12, yaw: Math.PI * 0.5 },
      { x: -20, y: 0.1, z: -38, yaw: Math.PI },
      { x: 20, y: 0.1, z: 38, yaw: 0 },
    ],
    boxes: [
      ...makePerimeter(48, 9),
      ...makeEnterableBuilding('nhq', 0, -24, 14, 10, 4.0),
      ...makeEnterableBuilding('sdep', 0, 24, 14, 10, 4.0),
      makeBox('blvd_bar_w', -10, 0.6, 0, 4.5, 1.2, 1.1, 'cover'),
      makeBox('blvd_bar_e', 10, 0.6, 0, 4.5, 1.2, 1.1, 'cover'),
      makeBox('blvd_crate_n', 0, 1.0, -7, 3.2, 2.0, 2.2, 'cover'),
      makeBox('blvd_crate_s', 0, 1.0, 7, 3.2, 2.0, 2.2, 'cover'),
      makeBox('alley_cont_nw', -26, 1.4, -14, 5.2, 2.8, 2.4, 'cover'),
      makeBox('alley_cont_sw', -26, 1.4, 14, 5.2, 2.8, 2.4, 'cover'),
      makeBox('market_cont_ne', 26, 1.4, -14, 5.2, 2.8, 2.4, 'cover'),
      makeBox('market_cont_se', 26, 1.4, 14, 5.2, 2.8, 2.4, 'cover'),
      makeBox('street_blk_w', -24, 0.55, 0, 1.2, 1.1, 4.4, 'cover'),
      makeBox('street_blk_e', 24, 0.55, 0, 1.2, 1.1, 4.4, 'cover'),
      makeBox('pillar_dnw', -18, 3.2, -32, 3.2, 6.4, 3.2, 'pillar'),
      makeBox('pillar_dne', 18, 3.2, -32, 3.2, 6.4, 3.2, 'pillar'),
      makeBox('pillar_dsw', -18, 3.2, 32, 3.2, 6.4, 3.2, 'pillar'),
      makeBox('pillar_dse', 18, 3.2, 32, 3.2, 6.4, 3.2, 'pillar'),
    ],
  },
  outpost: {
    id: 'outpost',
    name: 'INDUSTRIAL OUTPOST (104m)',
    half: 52,
    wallHeight: 9,
    timeOfDay: 'dawn',
    callouts: [
      { label: 'CENTRAL FOUNDRY', x: 0, z: 0 },
      { label: 'WEST YARD', x: -34, z: 0 },
      { label: 'EAST DOCK', x: 34, z: 0 },
      { label: 'NORTH TRENCH', x: 0, z: -32 },
      { label: 'SOUTH HELIPAD', x: 0, z: 32 },
    ],
    domZones: [
      { id: 'A', label: 'A', x: -32, y: 0, z: 0, radius: 4.8 },
      { id: 'B', label: 'B', x: 0, y: 0, z: 0, radius: 5.0 },
      { id: 'C', label: 'C', x: 32, y: 0, z: 0, radius: 4.8 },
    ],
    bombSites: [
      { id: 'A', label: 'SITE A', x: -28, y: 0, z: -22, radius: 4.2 },
      { id: 'B', label: 'SITE B', x: 28, y: 0, z: 22, radius: 4.2 },
    ],
    jumpPads: [
      { id: 'pad_on', x: 0, y: 0.1, z: -24, radius: 1.8, boostY: 17.5, boostX: 0, boostZ: 6.5 },
      { id: 'pad_os', x: 0, y: 0.1, z: 24, radius: 1.8, boostY: 17.5, boostX: 0, boostZ: -6.5 },
    ],
    pickups: [
      { id: 'pk_o_mid', type: 'shield', x: 0, y: 4.5, z: 0, value: 50, respawnTime: 20 },
      { id: 'pk_o_w', type: 'health', x: -34, y: 0.9, z: 0, value: 40, respawnTime: 14 },
      { id: 'pk_o_e', type: 'health', x: 34, y: 0.9, z: 0, value: 40, respawnTime: 14 },
      { id: 'pk_o_n', type: 'health', x: 0, y: 0.9, z: -34, value: 40, respawnTime: 14 },
      { id: 'pk_o_s', type: 'health', x: 0, y: 0.9, z: 34, value: 40, respawnTime: 14 },
      { id: 'pk_o_ammo_nw', type: 'ammo', x: -18, y: 0.9, z: -16, value: 2, respawnTime: 18 },
      { id: 'pk_o_ammo_se', type: 'ammo', x: 18, y: 0.9, z: 16, value: 2, respawnTime: 18 },
    ],
    spawns: [
      { x: -42, y: 0.1, z: -40, yaw: -Math.PI * 0.75 },
      { x: 42, y: 0.1, z: -40, yaw: Math.PI * 0.75 },
      { x: -42, y: 0.1, z: 40, yaw: -Math.PI * 0.25 },
      { x: 42, y: 0.1, z: 40, yaw: Math.PI * 0.25 },
      { x: -44, y: 0.1, z: 0, yaw: -Math.PI * 0.5 },
      { x: 44, y: 0.1, z: 0, yaw: Math.PI * 0.5 },
      { x: 0, y: 0.1, z: -44, yaw: Math.PI },
      { x: 0, y: 0.1, z: 44, yaw: 0 },
      { x: -24, y: 0.1, z: -42, yaw: Math.PI },
      { x: 24, y: 0.1, z: -42, yaw: Math.PI },
      { x: -24, y: 0.1, z: 42, yaw: 0 },
      { x: 24, y: 0.1, z: 42, yaw: 0 },
    ],
    boxes: [
      ...makePerimeter(52, 9),
      ...makeEnterableBuilding('foundry', 0, 0, 16, 12, 4.0),
      makeBox('out_cont_w1', -24, 1.4, -12, 6.0, 2.8, 2.5, 'cover'),
      makeBox('out_cont_w2', -24, 1.4, 12, 6.0, 2.8, 2.5, 'cover'),
      makeBox('out_cont_e1', 24, 1.4, -12, 6.0, 2.8, 2.5, 'cover'),
      makeBox('out_cont_e2', 24, 1.4, 12, 6.0, 2.8, 2.5, 'cover'),
      makeBox('trench_n1', -10, 0.55, -28, 4.6, 1.1, 1.1, 'cover'),
      makeBox('trench_n2', 10, 0.55, -28, 4.6, 1.1, 1.1, 'cover'),
      makeBox('trench_s1', -10, 0.55, 28, 4.6, 1.1, 1.1, 'cover'),
      makeBox('trench_s2', 10, 0.55, 28, 4.6, 1.1, 1.1, 'cover'),
      makeBox('tower_nw', -34, 1.8, -26, 6.5, 3.6, 6.5, 'platform'),
      makeBox('tower_se', 34, 1.8, 26, 6.5, 3.6, 6.5, 'platform'),
      makeBox('silo_ne', 34, 3.5, -26, 4.5, 7.0, 4.5, 'pillar'),
      makeBox('silo_sw', -34, 3.5, 26, 4.5, 7.0, 4.5, 'pillar'),
    ],
  },
  aiub: {
    id: 'aiub',
    name: 'AIUB CAMPUS (92m — Globe & Field)',
    half: 46,
    wallHeight: 9,
    timeOfDay: 'noon',
    callouts: [
      { label: 'D-BUILDING GLOBE', x: 0, z: -24 },
      { label: 'CENTRAL FIELD', x: 0, z: 0 },
      { label: 'ANNEX HALL', x: 0, z: 24 },
      { label: 'SKY BRIDGE', x: -26, z: 0 },
      { label: 'MAIN GATE', x: 28, z: 0 },
    ],
    domZones: [
      { id: 'A', label: 'A', x: 0, y: 0, z: -24, radius: 4.6 },
      { id: 'B', label: 'B', x: 0, y: 0, z: 0, radius: 5.2 },
      { id: 'C', label: 'C', x: 0, y: 0, z: 24, radius: 4.6 },
    ],
    bombSites: [
      { id: 'A', label: 'SITE A', x: -24, y: 0, z: -10, radius: 4.0 },
      { id: 'B', label: 'SITE B', x: 24, y: 0, z: 10, radius: 4.0 },
    ],
    jumpPads: [
      { id: 'pad_aiub_w', x: -34, y: 0.1, z: -16, radius: 1.8, boostY: 17.0, boostX: 6.0, boostZ: 4.0 },
      { id: 'pad_aiub_e', x: 34, y: 0.1, z: 16, radius: 1.8, boostY: 17.0, boostX: -6.0, boostZ: -4.0 },
    ],
    pickups: [
      { id: 'pk_aiub_field', type: 'shield', x: 0, y: 0.9, z: 0, value: 50, respawnTime: 20 },
      { id: 'pk_aiub_globe', type: 'health', x: 0, y: 4.5, z: -24, value: 40, respawnTime: 14 },
      { id: 'pk_aiub_annex', type: 'health', x: 0, y: 4.5, z: 24, value: 40, respawnTime: 14 },
      { id: 'pk_aiub_bridge', type: 'health', x: -26, y: 3.9, z: 0, value: 40, respawnTime: 14 },
      { id: 'pk_aiub_gate', type: 'health', x: 28, y: 0.9, z: 0, value: 40, respawnTime: 14 },
      { id: 'pk_aiub_ammo_n', type: 'ammo', x: -14, y: 0.9, z: -14, value: 2, respawnTime: 18 },
      { id: 'pk_aiub_ammo_s', type: 'ammo', x: 14, y: 0.9, z: 14, value: 2, respawnTime: 18 },
    ],
    spawns: [
      { x: -36, y: 0.1, z: -36, yaw: -Math.PI * 0.75 },
      { x: 0, y: 0.1, z: -40, yaw: Math.PI },
      { x: 36, y: 0.1, z: -36, yaw: Math.PI * 0.75 },
      { x: -36, y: 0.1, z: 36, yaw: -Math.PI * 0.25 },
      { x: 0, y: 0.1, z: 40, yaw: 0 },
      { x: 36, y: 0.1, z: 36, yaw: Math.PI * 0.25 },
      { x: -38, y: 0.1, z: -10, yaw: -Math.PI * 0.5 },
      { x: 38, y: 0.1, z: -10, yaw: Math.PI * 0.5 },
      { x: -38, y: 0.1, z: 10, yaw: -Math.PI * 0.5 },
      { x: 38, y: 0.1, z: 10, yaw: Math.PI * 0.5 },
      { x: -18, y: 0.1, z: -36, yaw: Math.PI },
      { x: 18, y: 0.1, z: 36, yaw: 0 },
    ],
    boxes: [
      ...makePerimeter(46, 9),
      ...makeEnterableBuilding('aiub_d', 0, -24, 14, 10, 4.0),
      ...makeEnterableBuilding('aiub_annex', 0, 24, 14, 10, 4.0),
      makeBox('aiub_bridge_plat_n', -26, 1.7, -11, 6.4, 3.4, 6.0, 'platform'),
      makeBox('aiub_bridge_plat_s', -26, 1.7, 11, 6.4, 3.4, 6.0, 'platform'),
      makeBox('aiub_sky_bridge', -26, 3.15, 0, 4.0, 0.5, 16.4, 'bridge'),
      makeBox('aiub_bramp_n1', -26, 0.55, -16.8, 3.4, 1.1, 2.0, 'ramp'),
      makeBox('aiub_bramp_n2', -26, 1.15, -15.0, 3.4, 2.3, 2.0, 'ramp'),
      makeBox('aiub_bramp_n3', -26, 1.65, -13.6, 3.4, 3.3, 1.4, 'ramp'),
      makeBox('aiub_bramp_s1', -26, 0.55, 16.8, 3.4, 1.1, 2.0, 'ramp'),
      makeBox('aiub_bramp_s2', -26, 1.15, 15.0, 3.4, 2.3, 2.0, 'ramp'),
      makeBox('aiub_bramp_s3', -26, 1.65, 13.6, 3.4, 3.3, 1.4, 'ramp'),
      makeBox('aiub_field_bench_n', 0, 0.55, -8.5, 5.2, 1.1, 1.1, 'cover'),
      makeBox('aiub_field_bench_s', 0, 0.55, 8.5, 5.2, 1.1, 1.1, 'cover'),
      makeBox('aiub_field_step_w', -10.5, 0.55, 0, 1.2, 1.1, 5.4, 'cover'),
      makeBox('aiub_field_step_e', 10.5, 0.55, 0, 1.2, 1.1, 5.4, 'cover'),
      makeBox('aiub_plaza_cov_ne', 20, 0.9, -12, 4.2, 1.8, 1.4, 'cover'),
      makeBox('aiub_plaza_cov_se', 20, 0.9, 12, 4.2, 1.8, 1.4, 'cover'),
      makeBox('aiub_gate_pil_n', 32, 3.2, -5.5, 2.6, 6.4, 2.6, 'pillar'),
      makeBox('aiub_gate_pil_s', 32, 3.2, 5.5, 2.6, 6.4, 2.6, 'pillar'),
      makeBox('aiub_acad_pil_nw', -16, 3.0, -30, 3.0, 6.0, 3.0, 'pillar'),
      makeBox('aiub_acad_pil_ne', 16, 3.0, -30, 3.0, 6.0, 3.0, 'pillar'),
      makeBox('aiub_acad_pil_sw', -16, 3.0, 30, 3.0, 6.0, 3.0, 'pillar'),
      makeBox('aiub_acad_pil_se', 16, 3.0, 30, 3.0, 6.0, 3.0, 'pillar'),
    ],
  },
  killhouse: {
    id: 'killhouse',
    name: 'KILLHOUSE (64m — Night-Ops CQB)',
    half: 32,
    wallHeight: 8,
    timeOfDay: 'night_ops',
    callouts: [
      { id: 'cqb_house', label: 'SHOOTHOUSE', x: 0, z: 0 },
      { id: 'office', label: 'OVERWATCH OFFICE', x: 0, z: -18 },
      { id: 'cargo_w', label: 'WEST CONTAINERS', x: -18, z: 0 },
      { id: 'cargo_e', label: 'EAST CONTAINERS', x: 18, z: 0 },
      { id: 'courtyard', label: 'SOUTH BREACH', x: 0, z: 18 },
    ],
    domZones: [
      { id: 'A', label: 'A', x: -18, y: 0, z: -12, radius: 3.8 },
      { id: 'B', label: 'B', x: 0, y: 0, z: 0, radius: 4.0 },
      { id: 'C', label: 'C', x: 18, y: 0, z: 12, radius: 3.8 },
    ],
    bombSites: [
      { id: 'A', label: 'SITE A (SHOOTHOUSE)', x: 0, y: 0, z: 0, radius: 3.6 },
      { id: 'B', label: 'SITE B (EAST CARGO)', x: 18, y: 0, z: 8, radius: 3.6 },
    ],
    jumpPads: [
      { id: 'kh_pad_w', x: -24, y: 0.08, z: -18, radius: 1.5, boostY: 13.8, boostX: 3.5, boostZ: 0 },
      { id: 'kh_pad_e', x: 24, y: 0.08, z: 18, radius: 1.5, boostY: 13.8, boostX: -3.5, boostZ: 0 },
    ],
    pickups: [
      { id: 'kh_hp_mid', type: 'health', x: 0, y: 0.9, z: 0, value: 45, respawnTime: 14 },
      { id: 'kh_shd_office', type: 'shield', x: 0, y: 4.75, z: -18, value: 50, respawnTime: 18 },
      { id: 'kh_hp_w', type: 'health', x: -20, y: 0.9, z: 12, value: 40, respawnTime: 15 },
      { id: 'kh_shd_e', type: 'shield', x: 20, y: 0.9, z: -12, value: 45, respawnTime: 16 },
      { id: 'kh_ammo_nw', type: 'ammo', x: -12, y: 0.9, z: -10, value: 2, respawnTime: 18 },
      { id: 'kh_ammo_se', type: 'ammo', x: 12, y: 0.9, z: 10, value: 2, respawnTime: 18 },
    ],
    spawns: [
      { x: -26, y: 0.1, z: -26, yaw: -Math.PI * 0.75 },
      { x: 0, y: 0.1, z: -27, yaw: Math.PI },
      { x: 26, y: 0.1, z: -26, yaw: Math.PI * 0.75 },
      { x: -26, y: 0.1, z: 26, yaw: -Math.PI * 0.25 },
      { x: 0, y: 0.1, z: 27, yaw: 0 },
      { x: 26, y: 0.1, z: 26, yaw: Math.PI * 0.25 },
      { x: -27, y: 0.1, z: -6, yaw: -Math.PI * 0.5 },
      { x: 27, y: 0.1, z: 6, yaw: Math.PI * 0.5 },
      { x: -12, y: 0.1, z: -26, yaw: Math.PI },
      { x: 12, y: 0.1, z: 26, yaw: 0 },
    ],
    boxes: [
      ...makePerimeter(32, 8),
      ...makeEnterableBuilding('kh_office', 0, -18, 12, 8, 3.8),
      makeBox('kh_sh_wall_nw', -5.5, 1.5, -5.5, 4.5, 3.0, 0.7, 'wall'),
      makeBox('kh_sh_wall_ne', 5.5, 1.5, -5.5, 4.5, 3.0, 0.7, 'wall'),
      makeBox('kh_sh_wall_sw', -5.5, 1.5, 5.5, 4.5, 3.0, 0.7, 'wall'),
      makeBox('kh_sh_wall_se', 5.5, 1.5, 5.5, 4.5, 3.0, 0.7, 'wall'),
      makeBox('kh_sh_mid_w', -7.4, 1.5, 0, 0.7, 3.0, 5.0, 'wall'),
      makeBox('kh_sh_mid_e', 7.4, 1.5, 0, 0.7, 3.0, 5.0, 'wall'),
      makeBox('kh_sh_cover_c', 0, 0.6, 0, 2.8, 1.2, 1.0, 'cover'),
      makeBox('kh_cont_w1', -18, 1.4, -7, 3.0, 2.8, 7.2, 'cover'),
      makeBox('kh_cont_w2', -18, 1.4, 7, 3.0, 2.8, 7.2, 'cover'),
      makeBox('kh_cont_e1', 18, 1.4, -7, 3.0, 2.8, 7.2, 'cover'),
      makeBox('kh_cont_e2', 18, 1.4, 7, 3.0, 2.8, 7.2, 'cover'),
      makeBox('kh_barricade_s1', -7, 0.65, 16, 4.0, 1.3, 1.0, 'cover'),
      makeBox('kh_barricade_s2', 7, 0.65, 16, 4.0, 1.3, 1.0, 'cover'),
      makeBox('kh_tower_sw', -16, 2.2, 20, 4.2, 4.4, 4.2, 'pillar'),
      makeBox('kh_tower_se', 16, 2.2, 20, 4.2, 4.4, 4.2, 'pillar'),
    ],
  },
};

export function normalizeMapId(id) {
  const clean = String(id || 'compound').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(MAPS, clean) ? clean : 'compound';
}
