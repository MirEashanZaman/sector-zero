import { WEAPON_ORDER, WEAPON_UNLOCK_LEVELS, isWeaponUnlocked } from './weapons.js';
import {
  OPERATOR_SKINS,
  OPERATOR_SKIN_ORDER,
  WEAPON_CAMOS,
  WEAPON_CAMO_ORDER,
  isCosmeticUnlocked,
} from './cosmetics.js';

export const XP_REWARDS = Object.freeze({
  participation: 75,
  win: 200,
  loss: 40,
  kill: 50,
  headshotBonus: 25,
});

export function computeLevelFromXp(xp) {
  const safeXp = Math.max(0, Math.floor(Number(xp) || 0));
  return Math.floor(Math.sqrt(safeXp / 100)) + 1;
}

export function computeLevelProgress(xp) {
  const safeXp = Math.max(0, Math.floor(Number(xp) || 0));
  const level = computeLevelFromXp(safeXp);
  const currentLevelXp = (level - 1) * (level - 1) * 100;
  const nextLevelXp = level * level * 100;
  const span = Math.max(1, nextLevelXp - currentLevelXp);
  return {
    level,
    xp: safeXp,
    currentLevelXp,
    nextLevelXp,
    progressRatio: Math.max(0, Math.min(1, (safeXp - currentLevelXp) / span)),
  };
}

/**
 * Server-authoritative end-of-match XP calculation.
 * Kill/headshot XP is already awarded live on verified server hit registration;
 * end-of-match awards participation + win/loss bonus.
 */
export function calculateMatchCompletionXp({ won = false, participated = true } = {}) {
  if (!participated) return 0;
  return XP_REWARDS.participation + (won ? XP_REWARDS.win : XP_REWARDS.loss);
}

export function getUnlockedInventory(level = 1) {
  const safeLevel = Math.max(1, Math.floor(Number(level) || 1));
  const unlockedWeapons = WEAPON_ORDER.filter((id) => isWeaponUnlocked(id, safeLevel));
  const unlockedSkins = OPERATOR_SKIN_ORDER.filter((id) => isCosmeticUnlocked(OPERATOR_SKINS[id], safeLevel));
  const unlockedCamos = WEAPON_CAMO_ORDER.filter((id) => isCosmeticUnlocked(WEAPON_CAMOS[id], safeLevel));
  return {
    weapons: unlockedWeapons,
    skins: unlockedSkins,
    camos: unlockedCamos,
  };
}

export function getNewlyUnlockedItems(prevLevel = 1, newLevel = 1) {
  const p = Math.max(1, Math.floor(Number(prevLevel) || 1));
  const n = Math.max(p, Math.floor(Number(newLevel) || p));
  if (n <= p) return [];
  const items = [];
  for (const id of WEAPON_ORDER) {
    const req = WEAPON_UNLOCK_LEVELS[id] || 1;
    if (req > p && req <= n) {
      items.push({ kind: 'weapon', id, name: id.toUpperCase(), unlockLevel: req });
    }
  }
  for (const id of OPERATOR_SKIN_ORDER) {
    const item = OPERATOR_SKINS[id];
    if (item && item.unlockLevel > p && item.unlockLevel <= n) {
      items.push({ kind: 'skin', id, name: item.name, unlockLevel: item.unlockLevel });
    }
  }
  for (const id of WEAPON_CAMO_ORDER) {
    const item = WEAPON_CAMOS[id];
    if (item && item.unlockLevel > p && item.unlockLevel <= n) {
      items.push({ kind: 'camo', id, name: item.name, unlockLevel: item.unlockLevel });
    }
  }
  return items;
}
