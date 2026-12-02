// Data-driven playable Operator Characters (fps-shooter + game-ui-ux).
// Shared between client, authoritative server, and TTK verification tests.

export const CHARACTERS = {
  vanguard: {
    id: 'vanguard',
    name: 'VANGUARD',
    role: 'Assault Trooper',
    color: '#00f0ff',
    maxHp: 100,
    maxShield: 50,
    moveSpeed: 9.8,
    dashCooldown: 2.4,
    blastResist: 1.0,
    shieldRegenDelay: 0,
    shieldRegenRate: 0,
    defaultWeapon: 'pulse',
    perk: 'Balanced armor & all-range precision',
  },
  spectre: {
    id: 'spectre',
    name: 'SPECTRE',
    role: 'Recon Assassin',
    color: '#ff2a85',
    maxHp: 85,
    maxShield: 40,
    moveSpeed: 11.4,
    dashCooldown: 1.5,
    blastResist: 1.0,
    shieldRegenDelay: 0,
    shieldRegenRate: 0,
    defaultWeapon: 'rail',
    perk: '11.4 m/s sprint • 1.5s fast Dash cooldown',
  },
  titan: {
    id: 'titan',
    name: 'TITAN',
    role: 'Heavy Juggernaut',
    color: '#ffaa00',
    maxHp: 135,
    maxShield: 75,
    moveSpeed: 8.5,
    dashCooldown: 3.0,
    blastResist: 0.72,
    shieldRegenDelay: 0,
    shieldRegenRate: 0,
    defaultWeapon: 'plasma',
    perk: '210 total EHP • 28% explosive resistance',
  },
  chrono: {
    id: 'chrono',
    name: 'CHRONO',
    role: 'Shield Specialist',
    color: '#39ff14',
    maxHp: 100,
    maxShield: 65,
    moveSpeed: 9.6,
    dashCooldown: 2.2,
    blastResist: 1.0,
    shieldRegenDelay: 3.2,
    shieldRegenRate: 5.5,
    defaultWeapon: 'pulse',
    perk: 'Auto-regenerates shield out of combat',
  },
};

export const CHARACTER_ORDER = ['vanguard', 'spectre', 'titan', 'chrono'];

export function getCharacter(id) {
  return CHARACTERS[id] || CHARACTERS.vanguard;
}
