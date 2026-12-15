import * as THREE from 'three';
import { loadSet, solidTexture } from './textures.js';
import { fbm2 } from './wutil.js';

/**
 * The floor: one big disc with a splat-mapped PBR material (cracked dirt, temple flagstones,
 * dead leaves and blood) driven by a painted mask, plus a ring of rising rock terrain
 * that walls the playable area in.
 */
export const GROUND_EXTENT = 110; // half-size covered by the splat mask

export function createSplatMask(paint, size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';
  const k = size / (GROUND_EXTENT * 2);
  // world (x,z) -> canvas px. Canvas y grows with world z.
  const P = (x, z) => [(x + GROUND_EXTENT) * k, (z + GROUND_EXTENT) * k];
  const blob = (x, z, r, rgb, a = 1, soft = 0.5) => {
    const [px, py] = P(x, z);
    const pr = r * k;
    const grd = g.createRadialGradient(px, py, pr * (1 - soft), px, py, pr);
    grd.addColorStop(0, `rgba(${rgb},${a})`);
    grd.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grd;
    g.beginPath(); g.arc(px, py, pr, 0, Math.PI * 2); g.fill();
  };
  const line = (x0, z0, x1, z1, w, rgb, a = 1) => {
    const [ax, ay] = P(x0, z0), [bx, by] = P(x1, z1);
    g.strokeStyle = `rgba(${rgb},${a})`;
    g.lineWidth = w * k;
    g.lineCap = 'round';
    g.filter = `blur(${Math.max(1, w * k * 0.25)}px)`;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
    g.filter = 'none';
  };
  const rect = (x, z, w, d, rgb, a = 1) => {
    const [px, py] = P(x - w / 2, z - d / 2);
    g.filter = `blur(${Math.max(1, k * 0.8)}px)`;
    g.fillStyle = `rgba(${rgb},${a})`;
    g.fillRect(px, py, w * k, d * k);
    g.filter = 'none';
  };
  paint({ blob, line, rect, g, P, k, size });
  const t = new THREE.CanvasTexture(c);
  t.flipY = false; // we sample with world coordinates directly
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function groundMaterial(mask, { lowQuality = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x2a2220, roughness: 0.95, metalness: 0 });
  const grey = solidTexture(110, 100, 95, true), flatN = solidTexture(128, 128, 255), armDef = solidTexture(255, 230, 0);
  const u = {
    tMask: { value: mask },
    tStoneD: { value: grey }, tStoneN: { value: flatN }, tStoneR: { value: armDef },
    tLeafD: { value: grey }, tLeafN: { value: flatN }, tLeafR: { value: armDef },
    uExtent: { value: GROUND_EXTENT },
  };
  mat.userData.uniforms = u;
  mat.customProgramCacheKey = () => 'aw-ground' + (lowQuality ? '-lq' : '');
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    const leaf = !lowQuality;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        varying vec2 vWXZ;
        uniform sampler2D tMask, tStoneD, tStoneN, tStoneR, tLeafD, tLeafN, tLeafR;
        uniform float uExtent;
      `)
      .replace('void main() {', /* glsl */`
        #ifdef USE_MAP
        vec4 gW; // splat weights: x stone, y leaf, z blood
        vec2 dirtUv() { return vec2(vWXZ.x, -vWXZ.y) * 0.22; }
        vec2 stoneUv() { return vec2(vWXZ.x, -vWXZ.y) * 0.3; }
        vec2 leafUv() { return vec2(vWXZ.x, -vWXZ.y) * 0.33; }
        void computeWeights(float stoneH) {
          vec3 m = texture2D(tMask, vWXZ / (uExtent * 2.0) + 0.5).rgb;
          float s = smoothstep(0.3, 0.6, m.r + (stoneH - 0.45) * 0.6);
          float l = ${leaf ? 'smoothstep(0.25, 0.7, m.g)' : '0.0'};
          gW = vec4(s, l * (1.0 - s), m.b, 0.0);
        }
        vec4 groundDiffuse() {
          vec4 d = texture2D(map, dirtUv());
          // macro variation to hide tiling
          float macro = texture2D(map, dirtUv() * 0.071).g;
          d.rgb *= 0.65 + macro * 0.9;
          vec4 s = texture2D(tStoneD, stoneUv());
          computeWeights(dot(s.rgb, vec3(0.33)));
          vec3 c = mix(d.rgb, s.rgb * 0.85, gW.x);
          ${leaf ? 'c = mix(c, texture2D(tLeafD, leafUv()).rgb * vec3(0.55, 0.4, 0.35), gW.y);' : ''}
          c = mix(c, c * vec3(0.55, 0.06, 0.05), gW.z * 0.9);
          return vec4(c, 1.0);
        }
        vec4 groundARM() {
          vec4 a = texture2D(roughnessMap, dirtUv());
          a = mix(a, texture2D(tStoneR, stoneUv()), gW.x);
          ${leaf ? 'a = mix(a, texture2D(tLeafR, leafUv()), gW.y);' : ''}
          a.g = mix(a.g, 0.18, gW.z * 0.85); // wet blood
          return a;
        }
        vec3 groundNormal() {
          vec3 n = texture2D(normalMap, dirtUv()).xyz;
          n = mix(n, texture2D(tStoneN, stoneUv()).xyz, gW.x);
          ${leaf ? 'n = mix(n, texture2D(tLeafN, leafUv()).xyz, gW.y);' : ''}
          n = mix(n, vec3(0.5, 0.5, 1.0), gW.z * 0.7);
          return n;
        }
        #endif
        void main() {`)
      .replace('vec4 sampledDiffuseColor = texture2D( map, vMapUv );', 'vec4 sampledDiffuseColor = groundDiffuse();')
      .replace('vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );', 'vec4 texelRoughness = groundARM();\n diffuseColor.rgb *= mix(1.0, texelRoughness.r, 0.7);')
      .replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', 'vec3 mapN = groundNormal() * 2.0 - 1.0;');
  };

  Promise.all([loadSet('dry_mud_field_001'), loadSet('monastery_stone_floor'), lowQuality ? null : loadSet('forest_floor')]).then(([dirt, stone, leafs]) => {
    if (stone?.map) u.tStoneD.value = stone.map;
    if (stone?.normalMap) u.tStoneN.value = stone.normalMap;
    if (stone?.arm) u.tStoneR.value = stone.arm;
    if (leafs?.map) u.tLeafD.value = leafs.map;
    if (leafs?.normalMap) u.tLeafN.value = leafs.normalMap;
    if (leafs?.arm) u.tLeafR.value = leafs.arm;
    // The splat shader hooks the standard map/normal/roughness lookups, so it only switches on
    // when the base dirt set is present; otherwise the ground stays a flat colour.
    if (dirt.map && dirt.normalMap && dirt.arm) {
      mat.map = dirt.map;
      mat.normalMap = dirt.normalMap;
      mat.normalScale.set(1.2, 1.2);
      mat.roughnessMap = dirt.arm;
      mat.color.set(0xa89890);
      mat.needsUpdate = true;
    }
  });
  return mat;
}

/** Height of the rising rock terrain that encloses the map (0 inside the playable disc). */
export function terrainHeight(x, z, inner) {
  const r = Math.hypot(x, z);
  if (r <= inner) return 0;
  const a = Math.atan2(z, x);
  const n = fbm2(Math.cos(a) * 3 + 10, Math.sin(a) * 3 + r * 0.04, 5);
  const ridge = 1 - Math.abs(fbm2(a * 4 + 3, r * 0.06, 3) * 2 - 1);
  const t = Math.min(1, (r - inner) / 22);
  const rise = t * t * (3 - 2 * t);
  return rise * (3 + n * 11 + ridge * 4) + Math.max(0, r - inner - 22) * 0.12;
}

export function createTerrainRing(inner, outer, material, segA = 160, segR = 28) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= segR; j++) {
    const f = j / segR;
    const r = inner - 3 + (outer - inner + 3) * Math.pow(f, 1.35);
    for (let i = 0; i <= segA; i++) {
      const a = (i / segA) * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = terrainHeight(x, z, inner) - (j === 0 ? 0.05 : 0);
      pos.push(x, y, z);
      uv.push((i / segA) * 64, (r + y) / 7);
    }
  }
  const row = segA + 1;
  for (let j = 0; j < segR; j++) {
    for (let i = 0; i < segA; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  return mesh;
}
