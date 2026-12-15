import * as THREE from 'three';

/**
 * Asynchronous PBR texture loading with graceful fallback: every material is created
 * immediately with a flat colour and upgraded in place when (and if) its maps arrive.
 * Paths are page-relative so they work from file:// inside Capacitor.
 */
const BASE = './assets/textures/';
const loader = new THREE.TextureLoader();
const cache = new Map();
let maxAniso = 4;

export function setAnisotropy(n) { maxAniso = n; }

export function loadTexture(url, { srgb = false, repeat = true } = {}) {
  const key = url + (srgb ? '|s' : '');
  if (cache.has(key)) return cache.get(key);
  const p = new Promise((resolve) => {
    loader.load(
      url,
      (t) => {
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = maxAniso;
        resolve(t);
      },
      undefined,
      () => { console.warn('[world] texture failed to load:', url); resolve(null); },
    );
  });
  cache.set(key, p);
  return p;
}

/** Loads <name>_diff / _nor_gl / _arm.webp. Resolves to {map, normalMap, arm} (entries may be null). */
export function loadSet(name) {
  return Promise.all([
    loadTexture(`${BASE}${name}_diff.webp`, { srgb: true }),
    loadTexture(`${BASE}${name}_nor_gl.webp`),
    loadTexture(`${BASE}${name}_arm.webp`),
  ]).then(([map, normalMap, arm]) => ({ map, normalMap, arm }));
}

/**
 * A MeshStandardMaterial that starts as a flat colour and receives PBR maps when they load.
 * `tint` multiplies the albedo (keeps the scene's grim palette).
 */
export function pbrMaterial(name, { color = 0x6a625c, tint = 0xffffff, roughness = 1, normalScale = 1, ...rest } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...rest });
  loadSet(name).then(({ map, normalMap, arm }) => {
    if (map) { mat.map = map; mat.color.set(tint); }
    if (normalMap) { mat.normalMap = normalMap; mat.normalScale.set(normalScale, normalScale); }
    if (arm) { mat.roughnessMap = arm; mat.aoMap = arm; mat.aoMapIntensity = 0.8; }
    mat.needsUpdate = true;
  });
  return mat;
}

/** 1x1 placeholder textures so custom shaders always have something bound. */
export function solidTexture(r, g, b, srgb = false) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
