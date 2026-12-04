export const BIN_OP_MOVE = 1;
export const BIN_OP_RECONCILE = 2;

const WEAPON_IDS = ['pulse', 'rail', 'plasma', 'pistol', 'smg', 'shotgun', 'lmg', 'scar'];
const STANCE_IDS = ['stand', 'crouch', 'prone'];

export function encodeMovePacket({
  seq = 0,
  x = 0,
  y = 0,
  z = 0,
  yaw = 0,
  pitch = 0,
  lean = 0,
  crouching = false,
  grounded = true,
  stance = 'stand',
  weapon = 'pulse',
}) {
  const buf = new ArrayBuffer(27);
  const dv = new DataView(buf);
  dv.setUint8(0, BIN_OP_MOVE);
  dv.setUint32(1, seq >>> 0, true);
  dv.setFloat32(5, x, true);
  dv.setFloat32(9, y, true);
  dv.setFloat32(13, z, true);
  dv.setFloat32(17, yaw, true);
  dv.setFloat32(21, pitch, true);
  dv.setInt8(25, Math.max(-100, Math.min(100, Math.round(lean * 100))));
  const stIdx = Math.max(0, STANCE_IDS.indexOf(stance)) & 0x03;
  const wpIdx = Math.max(0, WEAPON_IDS.indexOf(weapon)) & 0x07;
  const flags =
    (crouching ? 1 : 0) |
    (grounded ? 2 : 0) |
    (stIdx << 2) |
    (wpIdx << 4);
  dv.setUint8(26, flags);
  return buf;
}

export function decodeMovePacket(raw) {
  const dv =
    raw instanceof DataView
      ? raw
      : ArrayBuffer.isView(raw)
        ? new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
        : new DataView(raw);
  if (dv.byteLength < 27 || dv.getUint8(0) !== BIN_OP_MOVE) return null;
  const flags = dv.getUint8(26);
  return {
    type: 'move',
    seq: dv.getUint32(1, true),
    x: dv.getFloat32(5, true),
    y: dv.getFloat32(9, true),
    z: dv.getFloat32(13, true),
    yaw: dv.getFloat32(17, true),
    pitch: dv.getFloat32(21, true),
    lean: dv.getInt8(25) / 100,
    crouching: (flags & 1) !== 0,
    grounded: (flags & 2) !== 0,
    stance: STANCE_IDS[(flags >> 2) & 0x03] || 'stand',
    weapon: WEAPON_IDS[(flags >> 4) & 0x07] || 'pulse',
  };
}

export function encodeReconcilePacket({ ackSeq = 0, x = 0, y = 0, z = 0 }) {
  const buf = new ArrayBuffer(17);
  const dv = new DataView(buf);
  dv.setUint8(0, BIN_OP_RECONCILE);
  dv.setUint32(1, ackSeq >>> 0, true);
  dv.setFloat32(5, x, true);
  dv.setFloat32(9, y, true);
  dv.setFloat32(13, z, true);
  return buf;
}

export function decodeReconcilePacket(raw) {
  const dv =
    raw instanceof DataView
      ? raw
      : ArrayBuffer.isView(raw)
        ? new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
        : new DataView(raw);
  if (dv.byteLength < 17 || dv.getUint8(0) !== BIN_OP_RECONCILE) return null;
  return {
    type: 'reconcile',
    ackSeq: dv.getUint32(1, true),
    x: dv.getFloat32(5, true),
    y: dv.getFloat32(9, true),
    z: dv.getFloat32(13, true),
  };
}
