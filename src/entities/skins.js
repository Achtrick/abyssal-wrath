/**
 * Player skins. Each one recolours Varn's armour, trim, cape, the ember glow (eyes, scars, blade edge)
 * and the Cinderfang, and picks a helm. Some are locked until the player has reached a wave
 * (the best wave is stored in localStorage 'aw-best'); the chosen skin is stored in 'aw-skin'.
 */
export const SKINS = [
  {
    id: 'ashborn', name: 'Ashborn', desc: 'Soot-black iron, an ember heart',
    unlockWave: 0,
    armor: { color: 0x3a332e, metalness: 0.85, roughness: 0.42 },
    trim: { color: 0xcbbd9c, metalness: 0.1, roughness: 0.55 },     // horns, buckles, spikes
    leather: { color: 0x2e1d14, metalness: 0, roughness: 0.9 },
    cape: { color: 0x4a0d0a },
    ember: 0xff4a10,
    steel: { color: 0x4a4644, metalness: 0.95, roughness: 0.28 },
    helm: 'helmVisor',
    swatch: ['#3a332e', '#ff4a10'],
  },
  {
    id: 'bloodsworn', name: 'Bloodsworn', desc: 'Armour lacquered in the blood of saints',
    unlockWave: 3,
    armor: { color: 0x5c0a0a, metalness: 0.75, roughness: 0.32 },
    trim: { color: 0x1a1414, metalness: 0.9, roughness: 0.35 },
    leather: { color: 0x160a08, metalness: 0, roughness: 0.85 },
    cape: { color: 0x0e0505 },
    ember: 0xff1438,
    steel: { color: 0x2a1c1c, metalness: 0.95, roughness: 0.22 },
    helm: 'helmGreat',
    swatch: ['#5c0a0a', '#ff1438'],
  },
  {
    id: 'boneking', name: 'Bone King', desc: 'A crown of ribs, a mantle of gold',
    unlockWave: 5,
    armor: { color: 0xc9bc98, metalness: 0.05, roughness: 0.6 },
    trim: { color: 0xc8962a, metalness: 1, roughness: 0.3 },
    leather: { color: 0x3a2a14, metalness: 0, roughness: 0.85 },
    cape: { color: 0x3c2a0a },
    ember: 0xffb02a,
    steel: { color: 0xd8cfb6, metalness: 0.3, roughness: 0.45 },
    helm: 'helmCrusader',
    swatch: ['#c9bc98', '#c8962a'],
  },
  {
    id: 'voidwalker', name: 'Voidwalker', desc: 'Forged where the light gave up',
    unlockWave: 8,
    armor: { color: 0x0c0a12, metalness: 0.9, roughness: 0.28 },
    trim: { color: 0x3a2458, metalness: 0.8, roughness: 0.35 },
    leather: { color: 0x0a0810, metalness: 0, roughness: 0.9 },
    cape: { color: 0x170826 },
    ember: 0xa040ff,
    steel: { color: 0x14101c, metalness: 1, roughness: 0.18 },
    helm: 'helmGreat',
    swatch: ['#0c0a12', '#a040ff'],
  },
  {
    id: 'frostbitten', name: 'Frostbitten', desc: 'He walked out of the glacier alone',
    unlockWave: 10,
    armor: { color: 0x9cc0d4, metalness: 0.7, roughness: 0.22 },
    trim: { color: 0xeef6ff, metalness: 0.2, roughness: 0.3 },
    leather: { color: 0x1c2a38, metalness: 0, roughness: 0.8 },
    cape: { color: 0x0e2c48 },
    ember: 0x48d0ff,
    steel: { color: 0xbfe6ff, metalness: 0.6, roughness: 0.12 },
    helm: 'helmVisor',
    swatch: ['#9cc0d4', '#48d0ff'],
  },
];

export const DEFAULT_SKIN = 'ashborn';

export function getSkin(id) {
  return SKINS.find((s) => s.id === id) || SKINS[0];
}

export function bestWave() {
  try { return +(localStorage.getItem('aw-best') || 0); } catch { return 0; }
}

export function isUnlocked(skin, best = bestWave()) {
  return best >= skin.unlockWave;
}

/** The saved skin, falling back to the default if it is missing or still locked. */
export function savedSkinId() {
  let id = DEFAULT_SKIN;
  try { id = localStorage.getItem('aw-skin') || DEFAULT_SKIN; } catch { /* storage blocked */ }
  const s = getSkin(id);
  return isUnlocked(s) ? s.id : DEFAULT_SKIN;
}

export function saveSkinId(id) {
  try { localStorage.setItem('aw-skin', id); } catch { /* storage blocked */ }
}
