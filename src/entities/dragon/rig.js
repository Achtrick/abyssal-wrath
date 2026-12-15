import * as THREE from 'three';

/**
 * Auto-rig for the static CC0 "Red Dragon" sculpt (Grab3D).
 *
 * The source mesh has no skeleton, so at load time we:
 *   1. rotate the geometry into a body frame (+Z forward along the spine, +Y up, +X = the dragon's left),
 *   2. place ~30 bones at anatomical landmarks measured from the mesh (spine, neck, jaw, tail, wings, legs),
 *   3. give every vertex skin weights by projecting it onto the nearest bone chain.
 * The result is a THREE.SkinnedMesh that the Dragon entity poses procedurally (wing beats, bites,
 * tail whips, breath, take-off, death...).
 */

// Body frame of the source sculpt, measured in its model space (metres):
// forward F (hips -> chest) and lateral N, origin O, all on the XZ plane.
const F = [-0.648, 0.762], N = [0.762, 0.648], O = [-0.075, -0.05];

// Joint landmarks in the body frame as [s (lateral, +X), y (up), u (forward, +Z)].
export const J = {
  root: [0, 0, 0],
  hips: [-0.1, 1.25, -0.6],
  spine: [-0.15, 1.5, 0.0],
  chest: [-0.05, 1.75, 0.55],
  neck1: [0.1, 1.95, 0.75],
  neck2: [0.3, 2.25, 0.85],
  neck3: [0.5, 2.5, 0.92],
  head: [0.68, 2.72, 0.98],
  snout: [1.27, 2.5, 1.05],
  jaw: [0.86, 2.55, 0.98],
  tail1: [-0.2, 1.1, -1.0],
  tail2: [-0.1, 0.85, -1.5],
  tail3: [0.15, 0.6, -1.95],
  tail4: [0.6, 0.5, -2.3],
  tail5: [1.0, 0.9, -2.55],
  tailEnd: [1.15, 1.35, -2.6],
  wingL1: [-0.45, 2.0, 0.45], // the dragon's left = -s in the source (X < 0 after baking)
  wingL2: [-1.0, 3.5, 0.9],
  wingL3: [-2.4, 1.8, 0.5],
  wingR1: [0.4, 2.0, 0.15],
  wingR2: [1.0, 3.5, 0.3],
  wingR3: [2.0, 1.6, -0.6],
  legFL: [-0.3, 1.3, 1.0], legFLfoot: [-0.3, 0.05, 1.3],
  legFR: [0.35, 1.35, 0.8], legFRfoot: [0.61, 0.05, 0.87],
  legBL: [-0.35, 1.15, -0.75], legBLfoot: [-0.5, 0.05, -0.9],
  legBR: [0.3, 1.15, -0.7], legBRfoot: [0.4, 0.05, -0.9],
};

const PARENT = {
  hips: 'root', spine: 'hips', chest: 'spine', neck1: 'chest', neck2: 'neck1', neck3: 'neck2', head: 'neck3', jaw: 'head',
  tail1: 'hips', tail2: 'tail1', tail3: 'tail2', tail4: 'tail3', tail5: 'tail4',
  wingL1: 'chest', wingL2: 'wingL1', wingL3: 'wingL2', wingR1: 'chest', wingR2: 'wingR1', wingR3: 'wingR2',
  legFL: 'chest', legFR: 'chest', legBL: 'hips', legBR: 'hips',
};
export const BONE_NAMES = ['root', ...Object.keys(PARENT)];

// Chains used for weighting: a polyline of [point, boneName]. The first point is the parent bone,
// so vertices near a joint blend smoothly into the region they grow out of.
// `r` scales distance (bigger = claims a thicker volume); `ok(s,y,u)` restricts the region.
const CHAINS = [
  { name: 'body', r: 1.0, pts: [['tail1', 'hips'], ['hips', 'hips'], ['spine', 'spine'], ['chest', 'chest'], ['neck1', 'chest']] },
  { name: 'neck', r: 0.5, ok: (s, y, u) => y > 1.85 && u > 0.45, pts: [['chest', 'chest'], ['neck1', 'neck1'], ['neck2', 'neck2'], ['neck3', 'neck3'], ['head', 'head'], ['snout', 'head']] },
  { name: 'tail', r: 0.5, ok: (s, y, u) => u < -0.75, pts: [['hips', 'hips'], ['tail1', 'tail1'], ['tail2', 'tail2'], ['tail3', 'tail3'], ['tail4', 'tail4'], ['tail5', 'tail5'], ['tailEnd', 'tail5']] },
  { name: 'wingL', r: 0.55, ok: (s, y) => s < -0.45 && (y > 1.15 || s < -1.05), pts: [['chest', 'chest'], ['wingL1', 'wingL1'], ['wingL2', 'wingL2'], ['wingL3', 'wingL3']] },
  { name: 'wingL-m', r: 0.55, ok: (s, y) => s < -0.45 && (y > 1.15 || s < -1.05), pts: [['wingL1', 'wingL1'], ['wingL3', 'wingL3']] },
  { name: 'wingR', r: 0.55, ok: (s, y, u) => s > 0.4 && u < 0.55 && (y > 1.15 || (s > 1.05 && u > -1.6)), pts: [['chest', 'chest'], ['wingR1', 'wingR1'], ['wingR2', 'wingR2'], ['wingR3', 'wingR3']] },
  { name: 'wingR-m', r: 0.55, ok: (s, y, u) => s > 0.4 && u < 0.55 && (y > 1.15 || (s > 1.05 && u > -1.6)), pts: [['wingR1', 'wingR1'], ['wingR3', 'wingR3']] },
  { name: 'legFL', r: 0.45, ok: (s, y, u) => y < 1.35 && u > 0.35 && s < 0.05, pts: [['chest', 'chest'], ['legFL', 'legFL'], ['legFLfoot', 'legFL']] },
  { name: 'legFR', r: 0.45, ok: (s, y, u) => y < 1.35 && u > 0.35 && s >= 0.05, pts: [['chest', 'chest'], ['legFR', 'legFR'], ['legFRfoot', 'legFR']] },
  { name: 'legBL', r: 0.45, ok: (s, y, u) => y < 1.15 && u < 0.2 && u > -1.25 && s < 0.0, pts: [['hips', 'hips'], ['legBL', 'legBL'], ['legBLfoot', 'legBL']] },
  { name: 'legBR', r: 0.45, ok: (s, y, u) => y < 1.15 && u < 0.2 && u > -1.25 && s >= 0.0, pts: [['hips', 'hips'], ['legBR', 'legBR'], ['legBRfoot', 'legBR']] },
];

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

/** Nearest point on segment ab to p: returns {d, t}. */
function segDist(p, a, b, out) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const l2 = abx * abx + aby * aby + abz * abz || 1e-9;
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2;
  t = Math.max(0, Math.min(1, t));
  const dx = p.x - (a.x + abx * t), dy = p.y - (a.y + aby * t), dz = p.z - (a.z + abz * t);
  out.d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  out.t = t;
  return out;
}

let prepared = null;

/** One-time: bake the source geometry into the body frame and compute skin weights. */
function prepareGeometry(srcGeo) {
  const geo = srcGeo.clone();
  // bake into body frame: x' = s, z' = u
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) - O[0], z = pos.getZ(i) - O[1];
    pos.setXYZ(i, x * N[0] + z * N[1], pos.getY(i), x * F[0] + z * F[1]);
    if (nor) {
      const nx = nor.getX(i), nz = nor.getZ(i);
      nor.setXYZ(i, nx * N[0] + nz * N[1], nor.getY(i), nx * F[0] + nz * F[1]);
    }
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const index = Object.fromEntries(BONE_NAMES.map((n, i) => [n, i]));
  const chains = CHAINS.map((c) => ({ ...c, P: c.pts.map(([p, b]) => ({ v: v3(J[p]), bone: index[b] })) }));
  const skinIndex = new Uint16Array(pos.count * 4);
  const skinWeight = new Float32Array(pos.count * 4);
  const p = new THREE.Vector3(), r = { d: 0, t: 0 };
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    let best = null, bestScore = Infinity, bestSeg = 0, bestT = 0;
    for (const c of chains) {
      if (c.ok && !c.ok(p.x, p.y, p.z)) continue;
      for (let k = 0; k < c.P.length - 1; k++) {
        segDist(p, c.P[k].v, c.P[k + 1].v, r);
        const score = r.d / c.r;
        if (score < bestScore) { bestScore = score; best = c; bestSeg = k; bestT = r.t; }
      }
    }
    // lower jaw: head vertices below the mouth line (measured from the sculpt), ahead of the hinge
    if (best.name === 'neck' && bestSeg >= 3 && p.x > 0.84 && p.z > 0.62 && p.z < 1.4) {
      const mouthY = 2.535 - (p.x - 0.88) * 0.38;
      if (p.y < mouthY) {
        const w = Math.min(1, Math.max(0, (p.x - 0.84) / 0.12));
        skinIndex[i * 4] = index.jaw; skinWeight[i * 4] = w;
        skinIndex[i * 4 + 1] = index.head; skinWeight[i * 4 + 1] = 1 - w;
        continue;
      }
    }
    const a = best.P[bestSeg].bone, b = best.P[bestSeg + 1].bone;
    // smoothstep the blend so joints bend like flesh rather than folding
    const t = bestT * bestT * (3 - 2 * bestT);
    if (a === b) { skinIndex[i * 4] = a; skinWeight[i * 4] = 1; }
    else { skinIndex[i * 4] = a; skinWeight[i * 4] = 1 - t; skinIndex[i * 4 + 1] = b; skinWeight[i * 4 + 1] = t; }
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  return geo;
}

/**
 * Build a posable dragon from the loaded source mesh.
 * Returns { root, mesh, bones, rest } where `root` stands on y=0 facing +Z, scaled by `scale`.
 */
export function buildDragonRig(srcMesh, scale = 1) {
  if (!prepared || prepared.src !== srcMesh.geometry) prepared = { src: srcMesh.geometry, geo: prepareGeometry(srcMesh.geometry) };
  const geo = prepared.geo;
  const bones = {};
  const world = {};
  for (const n of BONE_NAMES) {
    const b = new THREE.Bone();
    b.name = n;
    bones[n] = b;
    world[n] = v3(J[n]);
  }
  for (const n of BONE_NAMES) {
    if (n === 'root') continue;
    const par = PARENT[n];
    bones[par].add(bones[n]);
    bones[n].position.copy(world[n]).sub(world[par]);
  }
  const material = srcMesh.material.clone();
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.add(bones.root);
  mesh.bind(new THREE.Skeleton(BONE_NAMES.map((n) => bones[n])));
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const root = new THREE.Group();
  root.add(mesh);
  root.scale.setScalar(scale);
  const rest = {};
  for (const n of BONE_NAMES) rest[n] = bones[n].position.clone();
  return { root, mesh, bones, rest, material };
}

/** Debug: colour each vertex by its dominant bone (used by the rig viewer). */
export function weightColors(geo) {
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const col = new Float32Array(si.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < si.count; i++) {
    const b = sw.getX(i) >= sw.getY(i) ? si.getX(i) : si.getY(i);
    c.setHSL((b * 0.137) % 1, 0.85, 0.55);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}
