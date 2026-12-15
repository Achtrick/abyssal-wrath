import * as THREE from 'three';

/** Small deterministic RNG so the world layout (and its colliders) is the same every run. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 2D value noise + fbm (cheap, used for terrain and rock shapes). */
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm2(x, y, oct = 4) {
  let f = 0, amp = 0.5, fr = 1;
  for (let i = 0; i < oct; i++) { f += amp * noise2(x * fr, y * fr); fr *= 2.03; amp *= 0.5; }
  return f;
}
export function noise3(x, y, z) {
  // cheap pseudo-3D noise from two 2D lookups
  return (noise2(x + z * 1.7, y - z * 0.9) + noise2(y * 1.3 - z, x + 4.1)) * 0.5;
}

/** Multiply a geometry's UVs so textures keep a sensible texel density. */
export function scaleUV(geo, su, sv = su) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geo;
}

/** A lumpy rock: a displaced icosphere. */
export function rockGeometry(seed, detail = 3) {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const o = seed * 13.37;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = noise3(v.x * 1.3 + o, v.y * 1.3, v.z * 1.3 - o) * 0.6
      + Math.abs(noise3(v.x * 3.1 - o, v.y * 3.1, v.z * 3.1 + o) - 0.5) * 0.45
      + noise3(v.x * 7.3 + o, v.y * 7.3 - o, v.z * 7.3) * 0.1;
    let k = 0.66 + n;
    // a few flat cleavage planes make it read as broken stone rather than a blob
    const cut = Math.max(0, v.x * 0.7 + v.z * 0.5 + v.y * 0.3 - 0.55 - (seed % 3) * 0.1);
    k -= cut * 0.6;
    // flatten the bottom so rocks sit on the ground
    if (v.y < -0.2) k *= 0.85;
    v.multiplyScalar(k);
    if (v.y < -0.35) v.y = -0.35 + (v.y + 0.35) * 0.2;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  scaleUV(geo, 2, 1);
  return geo;
}
