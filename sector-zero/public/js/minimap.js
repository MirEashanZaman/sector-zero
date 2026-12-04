import { getArenaHalf, ARENA_BOXES, BOMB_SITES, MAP_CALLOUTS } from '/shared/arena.js';

export class MinimapRadar {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
  }

  render({ player, players = [], radarPings = [], domZones = [], snd = null, mode = 'tdm' }) {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const half = w * 0.5;
    const scale = (w * 0.44) / Math.max(1, getArenaHalf());

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(14, 16, 18, 0.82)';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(214, 210, 198, 0.14)';
    ctx.lineWidth = 1;
    for (let g = 1; g < 4; g++) {
      const pos = (w / 4) * g;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(w, pos);
      ctx.stroke();
    }

    const toMap = (x, z) => [half + x * scale, half + z * scale];

    ctx.fillStyle = 'rgba(154, 151, 143, 0.34)';
    for (const b of ARENA_BOXES) {
      if (b.style === 'wall') continue;
      const [bx, bz] = toMap(b.min[0], b.min[2]);
      ctx.fillRect(bx, bz, b.size[0] * scale, b.size[2] * scale);
    }

    if (MAP_CALLOUTS && MAP_CALLOUTS.length > 0) {
      ctx.fillStyle = 'rgba(220, 216, 204, 0.55)';
      ctx.font = 'bold 7px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const co of MAP_CALLOUTS) {
        const [cx, cz] = toMap(co.x, co.z);
        ctx.fillText(co.label, cx, cz);
      }
    }

    if (mode === 'domination') {
      for (const z of domZones) {
        const [zx, zy] = toMap(z.x, z.z);
        ctx.beginPath();
        ctx.arc(zx, zy, 8, 0, Math.PI * 2);
        ctx.fillStyle =
          z.owner === 'alpha'
            ? 'rgba(104, 168, 218, 0.7)'
            : z.owner === 'bravo'
              ? 'rgba(196, 82, 74, 0.7)'
              : 'rgba(214, 210, 198, 0.38)';
        ctx.fill();
        ctx.fillStyle = '#f2efe6';
        ctx.font = 'bold 9px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.id, zx, zy);
      }
    }

    if (mode === 'snd') {
      for (const s of BOMB_SITES) {
        const [sx, sy] = toMap(s.x, s.z);
        const plantedHere = snd?.bomb?.state === 'planted' && snd.bomb.siteId === s.id;
        ctx.beginPath();
        ctx.arc(sx, sy, plantedHere ? 9 : 7, 0, Math.PI * 2);
        ctx.fillStyle = plantedHere ? 'rgba(217, 76, 68, 0.88)' : 'rgba(201, 151, 72, 0.65)';
        ctx.fill();
        ctx.fillStyle = '#f2efe6';
        ctx.font = 'bold 9px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.id, sx, sy);
      }
    }

    for (const p of players) {
      if (!p.alive || p.id === player.id) continue;
      if ((mode === 'tdm' || mode === 'domination' || mode === 'snd') && player.team && p.team === player.team) {
        const [tx, ty] = toMap(p.x, p.z);
        ctx.beginPath();
        ctx.arc(tx, ty, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = '#6db5e8';
        ctx.fill();
      }
    }

    for (const rp of radarPings) {
      if (rp.id === player.id) continue;
      if ((mode === 'tdm' || mode === 'domination' || mode === 'snd') && player.team && rp.team === player.team) continue;
      const [rx, ry] = toMap(rp.x, rp.z);
      ctx.beginPath();
      ctx.arc(rx, ry, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(217, 76, 68, 0.92)';
      ctx.fill();
    }

    const [px, py] = toMap(player.x, player.z);
    const angle = -player.yaw - Math.PI * 0.5;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 18, -0.45, 0.45);
    ctx.closePath();
    ctx.fillStyle = 'rgba(200, 182, 142, 0.22)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-4, -4);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fillStyle = '#eae6dc';
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = 'rgba(214, 210, 198, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  }
}
