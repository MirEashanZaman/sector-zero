export const OPERATOR_SKINS = Object.freeze({
  standard: {
    id: 'standard',
    name: 'STANDARD ISSUE',
    unlockLevel: 1,
    cloth: '#3c4538',
    camo: '#2c3329',
    vest: '#333830',
    helmet: '#2f342d',
    tintHex: '#ffffff',
  },
  urban_slate: {
    id: 'urban_slate',
    name: 'URBAN SLATE',
    unlockLevel: 2,
    cloth: '#465261',
    camo: '#27313d',
    vest: '#2b333d',
    helmet: '#222831',
    tintHex: '#8ba4bf',
  },
  desert_viper: {
    id: 'desert_viper',
    name: 'DESERT VIPER',
    unlockLevel: 4,
    cloth: '#b89f72',
    camo: '#6f5b3c',
    vest: '#5e4f36',
    helmet: '#4e422e',
    tintHex: '#e3c798',
  },
  night_obsidian: {
    id: 'night_obsidian',
    name: 'NIGHT OBSIDIAN',
    unlockLevel: 6,
    cloth: '#1d2026',
    camo: '#0f1116',
    vest: '#14171c',
    helmet: '#101216',
    tintHex: '#5b616e',
  },
  arctic_phantom: {
    id: 'arctic_phantom',
    name: 'ARCTIC PHANTOM',
    unlockLevel: 8,
    cloth: '#cbd5e1',
    camo: '#7e8fa3',
    vest: '#94a3b8',
    helmet: '#e2e8f0',
    tintHex: '#e6eff8',
  },
});

export const OPERATOR_SKIN_ORDER = Object.freeze([
  'standard',
  'urban_slate',
  'desert_viper',
  'night_obsidian',
  'arctic_phantom',
]);

export const WEAPON_CAMOS = Object.freeze({
  matte_black: {
    id: 'matte_black',
    name: 'FACTORY MATTE',
    unlockLevel: 1,
    primary: '#1f2226',
    secondary: '#2c3035',
    metalness: 0.72,
    roughness: 0.36,
  },
  woodland_tac: {
    id: 'woodland_tac',
    name: 'WOODLAND DIGITAL',
    unlockLevel: 2,
    primary: '#42573a',
    secondary: '#273620',
    metalness: 0.38,
    roughness: 0.52,
  },
  sandstorm: {
    id: 'sandstorm',
    name: 'SAHARA TAN',
    unlockLevel: 3,
    primary: '#b89a67',
    secondary: '#6b5638',
    metalness: 0.36,
    roughness: 0.5,
  },
  tiger_crimson: {
    id: 'tiger_crimson',
    name: 'CRIMSON TIGER',
    unlockLevel: 5,
    primary: '#9e2a3b',
    secondary: '#261217',
    metalness: 0.55,
    roughness: 0.34,
  },
  carbon_gold: {
    id: 'carbon_gold',
    name: 'CARBON GOLD',
    unlockLevel: 7,
    primary: '#d4a638',
    secondary: '#1b1d22',
    metalness: 0.88,
    roughness: 0.24,
  },
});

export const WEAPON_CAMO_ORDER = Object.freeze([
  'matte_black',
  'woodland_tac',
  'sandstorm',
  'tiger_crimson',
  'carbon_gold',
]);

export function isCosmeticUnlocked(item, level = 1) {
  if (!item) return false;
  return Math.max(1, Number(level) || 1) >= (item.unlockLevel || 1);
}

export function resolveCosmetic(table, fallbackId, requestedId, level = 99) {
  const item = table[requestedId];
  if (item && isCosmeticUnlocked(item, level)) return item;
  return table[fallbackId];
}
