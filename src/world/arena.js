import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { rand } from '../utils.js';
import { Colliders } from './collision.js';
import { patchHeightFog } from './fog.js';
import { pbrMaterial, setAnisotropy } from './textures.js';
import { createSplatMask, groundMaterial, createTerrainRing, terrainHeight } from './ground.js';
import { flameMaterial, lavaMaterial, mistMaterial, setFireTime, QUAD } from './fire.js';
import { mulberry32, rockGeometry, scaleUV } from './wutil.js';

/**
 * THE MAW OF ASH — a large ruined battlefield beneath a blood moon.
 *
 *   north : ruined temple colonnade and altar (stone flagstones)
 *   centre: the ritual circle with braziers and standing stones
 *   east  : the bone field (giant ribcages, impaled corpses, blood)
 *   west  : the dead forest (dead trees, fallen logs, graves)
 *   south : lava pools and blood pools among rock spires
 *   edge  : rising cliffs and boulders wall everything in
 *
 * Exposes simple ground-plane collision for entities, the camera and projectiles.
 */
export const ARENA_RADIUS = 56;           // playable radius (entities are clamped inside it)
const CLIFF_INNER = 57.5;                 // where the rock terrain starts to rise
const MOON_DIR = new THREE.Vector3(-0.42, 0.3, -0.86).normalize();

const ZONES = {
  ritual: { x: 0, z: 0, r: 10 },
  temple: { x: 0, z: -36 },
  bones: { x: 34, z: 4, r: 16 },
  forest: { x: -34, z: 4, r: 18 },
  lava: { x: 0, z: 34 },
};

const LAVA_POOLS = [
  { x: -10, z: 31, r: 4.6 },
  { x: 9, z: 37, r: 5.2 },
  { x: -1, z: 47, r: 3.4 },
];
const BLOOD_POOLS = [
  { x: 24, z: 28, r: 3.2 }, { x: 33, z: -2, r: 2.4 }, { x: 18, z: 12, r: 1.8 }, { x: -14, z: -20, r: 2.0 }, { x: 4, z: 14, r: 1.5 },
];

export class Arena {
  /**
   * @param {THREE.Scene} scene
   * @param {{renderer?: THREE.WebGLRenderer, quality?: object}} opts
   */
  constructor(scene, opts = {}) {
    patchHeightFog();
    this.scene = scene;
    this.renderer = opts.renderer || null;
    this.q = opts.quality || { tier: 'high', mobile: false, fireLights: 5, shadowMapSize: 2048, shadowExtent: 24 };
    if (this.renderer) setAnisotropy(Math.min(this.q.mobile ? 4 : 8, this.renderer.capabilities.getMaxAnisotropy()));
    this.group = new THREE.Group();
    scene.add(this.group);
    this.colliders = new Colliders(6);
    this.rng = mulberry32(666);
    this.braziers = [];
    this.fireSources = [];
    this.flash = 0;
    this.time = 0;
    this.focus = new THREE.Vector3();

    this._materials();
    this._buildSky();
    this._buildGround();
    this._buildRitualCircle();
    this._buildTemple();
    this._buildBoneField();
    this._buildForest();
    this._buildLavaFields();
    this._buildRocks();
    this._buildLandmark();
    this._buildLights();
    this._buildMist();
  }

  // ---------------------------------------------------------------------------
  // Public API used by the game
  resolveCollision(pos, radius) {
    const moved = this.colliders.resolve(pos, radius);
    const r = Math.hypot(pos.x, pos.z), max = ARENA_RADIUS - radius * 0.5;
    if (r > max) { pos.x *= max / r; pos.z *= max / r; }
    return moved;
  }

  isFree(x, z, radius, margin = 0) {
    return Math.hypot(x, z) < ARENA_RADIUS - radius - 1 && this.colliders.isFree(x, z, radius, margin);
  }

  blocksPoint(x, z, y = 0) { return this.colliders.blocksPoint(x, z, y); }

  /** Fraction (0..1) of the segment from->to that is clear of obstacles (for the camera). */
  raycast(from, to, pad = 0.3) {
    return this.colliders.raycast(from.x, from.y, from.z, to.x, to.y, to.z, pad);
  }

  heightAt(x, z) { return terrainHeight(x, z, CLIFF_INNER); }

  /** A free spot between minR and maxR from (cx,cz), or the best fallback. */
  findSpawn(cx, cz, minR, maxR, radius = 0.6, tries = 40) {
    for (let i = 0; i < tries; i++) {
      const a = Math.random() * Math.PI * 2, r = rand(minR, maxR);
      const x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r;
      if (this.isFree(x, z, radius, 0.4)) return { x, z };
    }
    // fall back: shrink toward the arena centre until free
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * Math.PI * 2, r = rand(4, ARENA_RADIUS - 8);
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      if (this.isFree(x, z, radius, 0.4) && Math.hypot(x - cx, z - cz) > minR * 0.6) return { x, z };
    }
    return { x: cx + minR, z: cz };
  }

  /** Nearest free spot to (x,z) (spiral search), kept inside the arena. */
  nearestFree(x, z, radius) {
    const r0 = Math.hypot(x, z), max = ARENA_RADIUS - radius - 2;
    if (r0 > max) { x *= max / r0; z *= max / r0; }
    if (this.isFree(x, z, radius, 0.5)) return { x, z };
    for (let ring = 1; ring < 12; ring++) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + ring;
        const px = x + Math.sin(a) * ring * 1.5, pz = z + Math.cos(a) * ring * 1.5;
        if (this.isFree(px, pz, radius, 0.5)) return { x: px, z: pz };
      }
    }
    return { x, z };
  }

  // ---------------------------------------------------------------------------
  _materials() {
    const M = this.mat = {};
    M.stone = pbrMaterial('medieval_blocks_05', { color: 0x5a524c, tint: 0x9a8f86 });
    M.rock = pbrMaterial('lichen_rock', { color: 0x3a3330, tint: 0x9a8c84, normalScale: 1.3 });
    M.cliff = pbrMaterial('lichen_rock', { color: 0x2a2422, tint: 0x6e625c, normalScale: 1.5 });
    M.bone = new THREE.MeshStandardMaterial({ color: 0xc9bca0, roughness: 0.62 });
    M.boneDark = new THREE.MeshStandardMaterial({ color: 0x8a7e68, roughness: 0.8 });
    M.hole = new THREE.MeshBasicMaterial({ color: 0x050202 });
    M.wood = new THREE.MeshStandardMaterial({ color: 0x2a1d16, roughness: 0.95 });
    M.branch = pbrMaterial('lichen_rock', { color: 0x2a1d16, tint: 0x4a3a30, normalScale: 1 });
    M.flesh = new THREE.MeshStandardMaterial({ color: 0x5a2420, roughness: 0.55 });
    M.iron = new THREE.MeshStandardMaterial({ color: 0x1b1715, metalness: 0.85, roughness: 0.45 });
    M.blood = new THREE.MeshStandardMaterial({ color: 0x3a0202, roughness: 0.08, metalness: 0.1 });
    M.sigil = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 0.06, 0.02), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
    for (const k in M) M[k]._shared = true;
  }

  _buildSky() {
    const s = this.scene;
    this.fogColor = new THREE.Color(0x2e100e);
    s.background = new THREE.Color(0x070203);
    s.fog = new THREE.FogExp2(this.fogColor.clone(), 0.0175);
    this.baseFogDensity = 0.0175;
    s.backgroundIntensity = 1;
    s.environmentIntensity = 0.55;

    new THREE.TextureLoader().load('./assets/env/blood_sky.jpg', (tex) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      s.background = tex;
      // the sky's glow sits at azimuth ~36deg; turn it to sit behind the moon
      s.backgroundRotation.set(0, Math.atan2(0.586, 0.81) - Math.atan2(MOON_DIR.z, MOON_DIR.x) , 0);
      if (this.renderer) {
        const pm = new THREE.PMREMGenerator(this.renderer);
        const rt = pm.fromEquirectangular(tex);
        s.environment = rt.texture;
        s.environmentRotation.copy(s.backgroundRotation);
        pm.dispose();
      }
    }, undefined, () => console.warn('[world] sky failed to load; using flat colour'));

    // Blood moon (HDR colour so it blooms) and its halo
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(13, 32, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.25, 0.16, 0.07), fog: false }),
    );
    moon.position.copy(MOON_DIR).multiplyScalar(250);
    this.group.add(moon);
    const hc = document.createElement('canvas');
    hc.width = hc.height = 128;
    const hg = hc.getContext('2d');
    const grd = hg.createRadialGradient(64, 64, 10, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,60,30,0.9)');
    grd.addColorStop(0.35, 'rgba(160,20,10,0.35)');
    grd.addColorStop(1, 'rgba(80,0,0,0)');
    hg.fillStyle = grd; hg.fillRect(0, 0, 128, 128);
    // A flat glow disc turned toward the arena (a Sprite rendered as a dark rectangle through the post-FX chain)
    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(55, 48),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(hc), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true, toneMapped: false })
    );
    halo.position.copy(moon.position).multiplyScalar(0.99);
    halo.lookAt(0, 0, 0);
    this.group.add(halo);
    this.moon = moon;
  }

  _buildGround() {
    const mask = createSplatMask(({ blob, line, rect }) => {
      // R = flagstones
      blob(0, 0, 12.5, '255,0,0', 1, 0.25);
      line(0, -8, 0, -20, 5, '255,0,0', 0.9);
      rect(0, -37, 19, 40, '255,0,0', 0.95);
      rect(0, -52, 26, 8, '255,0,0', 0.8);
      // G = dead leaves (forest)
      blob(ZONES.forest.x, ZONES.forest.z, 22, '0,255,0', 1, 0.7);
      blob(-24, -18, 10, '0,200,0', 0.7, 0.8);
      blob(-28, 24, 10, '0,200,0', 0.7, 0.8);
      // B = blood
      for (const b of BLOOD_POOLS) blob(b.x, b.z, b.r * 2.4, '0,0,255', 0.85, 0.85);
      for (let i = 0; i < 26; i++) blob(ZONES.bones.x + rand(-14, 14), ZONES.bones.z + rand(-14, 14), rand(0.8, 3), '0,0,255', rand(0.3, 0.7), 0.9);
      for (let i = 0; i < 10; i++) blob(rand(-6, 6), rand(-6, 6), rand(0.5, 1.6), '0,0,255', rand(0.3, 0.6), 0.9);
      blob(0, -50, 3, '0,0,255', 0.7, 0.8);
      // scorched ground around the lava (reads as dark crust)
      for (const p of LAVA_POOLS) blob(p.x, p.z, p.r * 1.8, '0,0,255', 0.25, 0.8);
    });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(CLIFF_INNER + 2, 72), groundMaterial(mask, { lowQuality: this.q.tier === 'low' }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.group.add(ground);
    this.ground = ground;

    const terrain = createTerrainRing(CLIFF_INNER, 150, this.mat.cliff, this.q.mobile ? 110 : 170, this.q.mobile ? 20 : 30);
    this.group.add(terrain);
  }

  // ---------------------------------------------------------------------------
  _instanced(geo, mat, transforms, { cast = true, receive = true } = {}) {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, transforms.length));
    m.count = transforms.length;
    const o = new THREE.Object3D();
    transforms.forEach((t, i) => {
      o.position.set(t.x, t.y ?? 0, t.z);
      o.rotation.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
      if (typeof t.s === 'number') o.scale.setScalar(t.s); else o.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.group.add(m);
    return m;
  }

  _brazier(x, z, scale = 1, lightBoost = 1) {
    const M = this.mat;
    const g = new THREE.Group();
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.28, 1.6, 8), M.iron);
    leg.position.y = 0.8;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.35, 0.55, 12, 1, true), M.iron);
    bowl.position.y = 1.8;
    const coals = new THREE.Mesh(new THREE.CircleGeometry(0.7, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 0.5, 0.1) }));
    coals.rotation.x = -Math.PI / 2; coals.position.y = 1.95;
    for (const m of [leg, bowl]) { m.castShadow = true; }
    const flame = new THREE.Mesh(QUAD, flameMaterial(1.3));
    flame.position.y = 1.85;
    flame.scale.set(1.5, 2.2, 1);
    flame.frustumCulled = false;
    g.add(leg, bowl, coals, flame);
    g.position.set(x, 0, z);
    g.scale.setScalar(scale);
    this.group.add(g);
    this.colliders.addCircle(x, z, 0.5 * scale, 2.2 * scale);
    const pos = new THREE.Vector3(x, 2.4 * scale, z);
    const b = { group: g, fire: flame, pos, phase: Math.random() * 10 };
    this.braziers.push(b);
    this.fireSources.push({ pos: new THREE.Vector3(x, 2.9 * scale, z), color: 0xff6a22, power: 42 * lightBoost, range: 22, phase: b.phase, flicker: 1 });
    return b;
  }

  _buildRitualCircle() {
    const M = this.mat;
    const rings = [
      new THREE.Mesh(new THREE.RingGeometry(9.3, 9.6, 128), M.sigil),
      new THREE.Mesh(new THREE.RingGeometry(10.6, 10.75, 128), M.sigil),
      new THREE.Mesh(new THREE.RingGeometry(2.6, 2.8, 64), M.sigil),
    ];
    for (const r of rings) { r.rotation.x = -Math.PI / 2; r.position.y = 0.025; this.group.add(r); }
    // seven-pointed star
    const pts = [];
    for (let i = 0; i <= 7; i++) {
      const a = (((i * 3) % 7) / 7) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.sin(a) * 9.4, 0.03, Math.cos(a) * 9.4));
    }
    const starGeo = [];
    for (let i = 0; i < 7; i++) {
      const a = pts[i], b = pts[i + 1];
      const len = a.distanceTo(b);
      const seg = new THREE.PlaneGeometry(len, 0.12);
      seg.rotateX(-Math.PI / 2);
      seg.rotateY(-Math.atan2(b.z - a.z, b.x - a.x));
      seg.translate((a.x + b.x) / 2, 0.03, (a.z + b.z) / 2);
      starGeo.push(seg);
    }
    this.star = new THREE.Mesh(mergeGeometries(starGeo), M.sigil);
    this.group.add(this.star);
    this.sigilMat = M.sigil;

    // braziers on the circle
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      this._brazier(Math.sin(a) * 11.6, Math.cos(a) * 11.6);
    }
    // standing stones (menhirs) — cover and silhouette
    const geo = rockGeometry(3, 2);
    const t = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.17;
      if (Math.abs(Math.sin(a)) < 0.25 && Math.cos(a) < 0) continue; // keep the path to the temple open
      const r = 15.5 + this.rng() * 1.5;
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      const h = 2.2 + this.rng() * 1.6;
      t.push({ x, z, y: h * 0.8, sx: 0.85, sy: h, sz: 0.6, ry: a + Math.PI / 2, rz: (this.rng() - 0.5) * 0.15 });
      this.colliders.addCircle(x, z, 0.85, h * 1.4);
    }
    this._instanced(geo, M.rock, t);
  }

  _buildTemple() {
    const M = this.mat;
    const shaftGeo = scaleUV(new THREE.CylinderGeometry(0.95, 1.08, 1, 14, 1), 3, 2.2);
    const baseGeo = scaleUV(new THREE.BoxGeometry(2.6, 0.8, 2.6), 1, 0.35);
    const capGeo = scaleUV(new THREE.BoxGeometry(2.5, 0.65, 2.5), 1, 0.3);
    const shafts = [], bases = [], caps = [], rubble = [];
    const rubbleGeo = rockGeometry(7, 1);
    const pillar = (x, z, h, broken) => {
      shafts.push({ x, z, y: 0.8 + h / 2, sy: h, ry: this.rng() * 6 });
      bases.push({ x, z, y: 0.4 });
      if (!broken) caps.push({ x, z, y: 0.8 + h + 0.32 });
      else for (let k = 0; k < 4; k++) rubble.push({ x: x + rand(-2.4, 2.4), z: z + rand(-2.4, 2.4), y: 0.15, s: rand(0.25, 0.6), ry: rand(0, 6) });
      this.colliders.addCircle(x, z, 1.25, 0.8 + h);
    };
    // colonnade avenue
    for (let i = 0; i < 6; i++) {
      const z = -20 - i * 6.2;
      for (const s of [-1, 1]) {
        const broken = (i * 2 + (s > 0 ? 1 : 0)) % 3 === 1;
        pillar(s * 6.8, z, broken ? 2.2 + this.rng() * 2.5 : 8.5, broken);
      }
    }
    // outer pillars, more ruined
    for (const [x, z] of [[-13, -24], [13, -30], [-14, -44], [14, -46], [-9, -12], [9, -13]]) pillar(x, z, 1.5 + this.rng() * 3, true);
    // lintel across the first pair (a gate)
    const lintel = new THREE.Mesh(scaleUV(new THREE.BoxGeometry(16.5, 1.1, 2.2), 5, 0.4), M.stone);
    lintel.position.set(0, 0.8 + 8.5 + 0.65 + 0.55, -20);
    lintel.castShadow = true; lintel.receiveShadow = true;
    this.group.add(lintel);
    // fallen columns (lying shafts)
    const fallen = [];
    for (const [x, z, ry] of [[-9.5, -33, 0.4], [10, -41, -0.9], [3, -27, 1.3]]) {
      fallen.push({ x, z, y: 0.85, sy: 7, rz: Math.PI / 2, ry });
      // the lying shaft runs along its local Y -> after rz=90deg it lies along world X rotated by ry
      this.colliders.addBox(x, z, 3.5, 0.95, ry, 1.8);
    }
    this._instanced(shaftGeo, M.stone, [...shafts, ...fallen]);
    this._instanced(baseGeo, M.stone, bases);
    this._instanced(capGeo, M.stone, caps);
    this._instanced(rubbleGeo, M.stone, rubble);

    // altar and back walls
    const altar = new THREE.Mesh(scaleUV(new THREE.BoxGeometry(3.6, 1.25, 2), 1.5, 0.6), M.stone);
    altar.position.set(0, 0.62, -50);
    altar.castShadow = altar.receiveShadow = true;
    this.group.add(altar);
    this.colliders.addBox(0, -50, 1.8, 1, 0, 1.25);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 1.2), M.boneDark);
    slab.position.set(0, 1.3, -50);
    this.group.add(slab);
    const walls = [[-8, -56.5, 7, 5.5], [8.5, -56.5, 6, 4.2], [-13, -47, 1.2, 3.2, 10], [13.5, -40, 1.2, 2.4, 8]];
    for (const [x, z, w, h, d = 1.2] of walls) {
      const geo = scaleUV(new THREE.BoxGeometry(w, h, d), w / 3, h / 3);
      const m = new THREE.Mesh(geo, M.stone);
      m.position.set(x, h / 2, z);
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
      this.colliders.addBox(x, z, w / 2, d / 2, 0, h);
    }
    // two braziers flanking the altar
    this._brazier(-3.6, -48.5, 0.9, 0.8);
    this._brazier(3.6, -48.5, 0.9, 0.8);
  }

  _buildBoneField() {
    const M = this.mat;
    const Z = ZONES.bones;
    // long bones (shaft + knobs)
    const shaft = new THREE.CylinderGeometry(0.045, 0.05, 0.8, 6);
    const k1 = new THREE.SphereGeometry(0.075, 6, 4).translate(0, 0.4, 0);
    const k2 = new THREE.SphereGeometry(0.075, 6, 4).translate(0, -0.4, 0);
    const boneGeo = mergeGeometries([shaft, k1, k2]);
    const bones = [];
    const n = this.q.mobile ? 160 : 280;
    for (let i = 0; i < n; i++) {
      const inField = i < n * 0.75;
      const a = this.rng() * Math.PI * 2, r = inField ? Math.sqrt(this.rng()) * Z.r : 6 + this.rng() * 46;
      const x = inField ? Z.x + Math.sin(a) * r : Math.sin(a) * r, z = inField ? Z.z + Math.cos(a) * r : Math.cos(a) * r;
      bones.push({ x, z, y: 0.06, rz: Math.PI / 2, ry: this.rng() * 6, s: 0.8 + this.rng() * 0.8 });
    }
    this._instanced(boneGeo, M.bone, bones, { cast: false });

    // skulls (+ dark sockets)
    const skullGeo = mergeGeometries([
      new THREE.SphereGeometry(0.2, 10, 8).scale(1, 0.95, 1.15),
      new THREE.BoxGeometry(0.2, 0.1, 0.16).translate(0, -0.15, 0.1),
    ]);
    const sockGeo = mergeGeometries([
      new THREE.SphereGeometry(0.055, 6, 4).translate(-0.075, 0.0, 0.19),
      new THREE.SphereGeometry(0.055, 6, 4).translate(0.075, 0.0, 0.19),
    ]);
    const skulls = [];
    for (let i = 0; i < (this.q.mobile ? 40 : 70); i++) {
      const a = this.rng() * Math.PI * 2, r = Math.sqrt(this.rng()) * (Z.r + 4);
      skulls.push({ x: Z.x + Math.sin(a) * r, z: Z.z + Math.cos(a) * r, y: 0.16, ry: this.rng() * 6, rx: (this.rng() - 0.5) * 0.6, s: 0.9 + this.rng() * 0.6 });
    }
    // skull piles
    for (const [px, pz] of [[28, 16], [44, -6], [20, -8]]) {
      for (let i = 0; i < 14; i++) {
        const layer = Math.floor(i / 6);
        skulls.push({ x: px + rand(-0.9, 0.9) * (1 - layer * 0.3), z: pz + rand(-0.9, 0.9) * (1 - layer * 0.3), y: 0.18 + layer * 0.3, ry: rand(0, 6), rx: rand(-0.5, 0.3), s: 1.1 });
      }
      this.colliders.addCircle(px, pz, 1.2, 0.9);
    }
    this._instanced(skullGeo, M.bone, skulls);
    this._instanced(sockGeo, M.hole, skulls, { cast: false, receive: false });

    // giant ribcages of something that died here
    const cage = (cx, cz, rot, len = 12, size = 4) => {
      const geos = [];
      const spine = new THREE.CylinderGeometry(0.35, 0.3, len, 8).rotateZ(Math.PI / 2).translate(0, size * 0.92, 0);
      geos.push(spine);
      const nRibs = 7;
      for (let i = 0; i < nRibs; i++) {
        const lx = -len / 2 + 1 + (i / (nRibs - 1)) * (len - 2);
        const sc = 0.75 + 0.35 * Math.sin((i / (nRibs - 1)) * Math.PI);
        const rib = new THREE.TorusGeometry(size * sc, 0.16 + sc * 0.06, 6, 18, Math.PI)
          .rotateY(Math.PI / 2)
          .translate(lx, size * 0.92 - size * sc, 0);
        geos.push(rib);
        // colliders at both rib ends (where they meet the ground)
        for (const s of [-1, 1]) {
          const wx = cx + lx * Math.cos(rot) + s * size * sc * Math.sin(rot) * 0.98;
          const wz = cz - lx * Math.sin(rot) + s * size * sc * Math.cos(rot) * 0.98;
          this.colliders.addCircle(wx, wz, 0.5, size);
        }
      }
      // giant skull at one end
      geos.push(new THREE.SphereGeometry(2, 14, 10).scale(1.3, 0.9, 1).translate(len / 2 + 1.6, size * 0.6, 0));
      this.colliders.addCircle(cx + (len / 2 + 1.6) * Math.cos(rot), cz - (len / 2 + 1.6) * Math.sin(rot), 2.3, size);
      const m = new THREE.Mesh(mergeGeometries(geos), M.bone);
      m.position.set(cx, -0.6, cz);
      m.rotation.y = rot;
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    };
    cage(33, -9, 0.35);
    cage(38, 15, -0.6, 10, 3.4);

    // impaled corpses on stakes
    const stakes = [], bodies = [], heads = [];
    const ring = [[22, -16], [26, 24], [46, 4], [40, -18], [17, 6], [48, 18], [30, 32], [20, -26], [44, -26], [12, 20]];
    for (const [x, z] of ring) {
      const lean = rand(-0.12, 0.12), body = rand(-0.5, 0.5);
      stakes.push({ x, z, y: 3, rz: lean });
      bodies.push({ x: x - Math.sin(lean) * 1.2, z, y: 4.2, rz: body, ry: rand(0, 6) });
      heads.push({ x: x + 0.15, z, y: 4.95, s: 1 });
      this.colliders.addCircle(x, z, 0.35, 5);
    }
    this._instanced(new THREE.CylinderGeometry(0.05, 0.14, 6, 6), M.wood, stakes);
    const bodyGeo = mergeGeometries([
      new THREE.CapsuleGeometry(0.25, 0.9, 4, 8),
      new THREE.CylinderGeometry(0.06, 0.05, 0.9, 5).rotateZ(0.25).translate(0.25, -0.5, 0),
      new THREE.CylinderGeometry(0.06, 0.05, 0.9, 5).rotateZ(-0.25).translate(-0.25, -0.5, 0),
    ]);
    this._instanced(bodyGeo, M.flesh, bodies);
    this._instanced(new THREE.SphereGeometry(0.2, 8, 6), M.bone, heads);
  }

  _buildForest() {
    const M = this.mat;
    const Z = ZONES.forest;
    const trees = [];
    const tries = this.q.mobile ? 60 : 90;
    for (let i = 0; i < tries && trees.length < (this.q.mobile ? 26 : 38); i++) {
      // most trees in the forest, a few stragglers elsewhere along the rim
      let x, z;
      if (i % 5 !== 4) {
        const a = this.rng() * Math.PI * 2, r = Math.sqrt(this.rng()) * (Z.r + 4);
        x = Z.x + Math.sin(a) * r; z = Z.z + Math.cos(a) * r;
      } else {
        const a = this.rng() * Math.PI * 2, r = 40 + this.rng() * 12;
        x = Math.sin(a) * r; z = Math.cos(a) * r;
      }
      if (!this.isFree(x, z, 0.6, 2.2) || Math.hypot(x, z) < 18) continue;
      const h = 6.5 + this.rng() * 4;
      trees.push({ x, z, h, ry: this.rng() * 6, lean: (this.rng() - 0.5) * 0.12 });
      this.colliders.addCircle(x, z, 0.6, h);
    }
    // branch clusters (procedural, 3 variants), authored for a unit-height tree and scaled by its height
    const variants = [0, 1, 2].map((v) => {
      const r = mulberry32(100 + v);
      const geos = [];
      const nb = 5 + v;
      const zAxis = new THREE.Vector3(0, 0, 1), yAxis = new THREE.Vector3(0, 1, 0);
      for (let b = 0; b < nb; b++) {
        const len = 0.2 + r() * 0.26;
        const y = 0.5 + r() * 0.42;
        const tilt = 0.55 + r() * 0.7, turn = r() * Math.PI * 2;
        const g = new THREE.CylinderGeometry(0.0035, 0.014, len, 5).translate(0, len / 2, 0);
        g.rotateZ(tilt); g.rotateY(turn); g.translate(0, y, 0);
        geos.push(g);
        // a twig off the branch
        const tl = len * 0.55;
        const tip = new THREE.Vector3(0, len * 0.75, 0).applyAxisAngle(zAxis, tilt).applyAxisAngle(yAxis, turn);
        const t = new THREE.CylinderGeometry(0.002, 0.006, tl, 4).translate(0, tl / 2, 0);
        t.rotateZ(tilt - 0.7 + r() * 0.4); t.rotateY(turn + (r() - 0.5) * 1.2);
        t.translate(tip.x, y + tip.y, tip.z);
        geos.push(t);
      }
      return mergeGeometries(geos);
    });
    for (let v = 0; v < 3; v++) {
      const list = trees.filter((_, i) => i % 3 === v).map((t) => ({ x: t.x, z: t.z, y: 0, s: t.h, ry: t.ry, rz: t.lean }));
      this._instanced(variants[v], M.branch, list);
    }
    // fallback trunks (replaced by the scanned trunk model when it loads)
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.55, 1, 8).translate(0, 0.5, 0);
    const trunks = this._instanced(trunkGeo, M.wood, trees.map((t) => ({ x: t.x, z: t.z, sy: t.h, ry: t.ry, rz: t.lean })));

    // fallen logs
    const logs = [];
    for (const [x, z, ry] of [[-30, -6, 0.6], [-40, 12, -0.4], [-24, 14, 1.9], [-44, -4, 1.1], [-33, 22, 0.2], [-20, -12, -1.2]]) {
      if (!this.isFree(x, z, 1, 0.5)) continue;
      logs.push({ x, z, ry });
      this.colliders.addBox(x, z, 3.1, 0.65, ry, 1.1);
    }
    const logFallback = this._instanced(new THREE.CylinderGeometry(0.55, 0.65, 6.4, 8).rotateZ(Math.PI / 2), M.wood, logs.map((l) => ({ ...l, y: 0.45 })));

    // gravestones
    const graveGeo = mergeGeometries([
      new THREE.BoxGeometry(0.9, 1.1, 0.24).translate(0, 0.55, 0),
      new THREE.CylinderGeometry(0.45, 0.45, 0.24, 12, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(0, 1.1, 0),
    ]);
    const graves = [];
    for (let i = 0; i < 60 && graves.length < 18; i++) {
      const x = -22 - this.rng() * 22, z = -24 + this.rng() * 18;
      if (!this.isFree(x, z, 0.6, 0.6)) continue;
      graves.push({ x, z, y: -0.1, ry: -Math.PI / 2 + (this.rng() - 0.5) * 0.5, rz: (this.rng() - 0.5) * 0.35, rx: (this.rng() - 0.5) * 0.3, s: 0.9 + this.rng() * 0.4 });
      this.colliders.addCircle(x, z, 0.45, 1.3);
    }
    this._instanced(graveGeo, M.rock, graves);

    // scanned models (CC0, Poly Haven) replace the fallbacks when they arrive
    const loader = new GLTFLoader();
    const swap = (url, list, fallback, place) => {
      loader.load(url, (gltf) => {
        let src = null;
        gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
        if (!src) return;
        gltf.scene.updateMatrixWorld(true);
        const geo = src.geometry.clone().applyMatrix4(src.matrixWorld);
        const mat = src.material;
        mat.color?.multiplyScalar(0.38); // darker, burnt
        this._instanced(geo, mat, list.map(place));
        fallback.visible = false;
      }, undefined, () => console.warn('[world] model failed to load:', url));
    };
    swap('./assets/models/world/dead_quiver_trunk.glb', trees, trunks, (t) => ({ x: t.x, z: t.z, y: -0.1, sx: 3.4, sy: t.h / 1.95, sz: 3.4, ry: t.ry, rz: t.lean }));
    swap('./assets/models/world/dead_tree_trunk_02.glb', logs, logFallback, (l) => ({ x: l.x, z: l.z, y: 0.42, s: 1.55, ry: l.ry }));
  }

  _buildLavaFields() {
    const M = this.mat;
    this.lavaMats = [];
    const blob = (r, seed, seg = 40) => {
      const g = new THREE.CircleGeometry(r, seg);
      const p = g.attributes.position;
      for (let i = 1; i < p.count; i++) {
        const a = Math.atan2(p.getY(i), p.getX(i));
        const k = 1 + Math.sin(a * 3 + seed) * 0.12 + Math.sin(a * 5 + seed * 2) * 0.07;
        p.setXY(i, p.getX(i) * k, p.getY(i) * k);
      }
      g.rotateX(-Math.PI / 2);
      return g;
    };
    const rim = [];
    LAVA_POOLS.forEach((p, i) => {
      const mat = lavaMaterial();
      this.lavaMats.push(mat);
      const m = new THREE.Mesh(blob(p.r, i * 3.1), mat);
      m.position.set(p.x, 0.04, p.z);
      this.group.add(m);
      this.colliders.addCircle(p.x, p.z, p.r * 0.9, 0.2);
      this.fireSources.push({ pos: new THREE.Vector3(p.x, 1.6, p.z), color: 0xff3a0a, power: 55 + p.r * 6, range: p.r * 4 + 8, phase: i, flicker: 0.4, lava: p });
      // crust rocks around the rim
      const n = Math.round(p.r * 2.2);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + this.rng();
        const rr = p.r * (1.02 + this.rng() * 0.15);
        rim.push({ x: p.x + Math.cos(a) * rr, z: p.z + Math.sin(a) * rr, y: 0.05, sx: 0.5 + this.rng() * 0.7, sy: 0.25 + this.rng() * 0.4, sz: 0.5 + this.rng() * 0.7, ry: this.rng() * 6 });
      }
    });
    this._instanced(rockGeometry(11, 1), M.rock, rim);

    BLOOD_POOLS.forEach((b, i) => {
      const m = new THREE.Mesh(blob(b.r, i * 7.7 + 1), M.blood);
      m.position.set(b.x, 0.025, b.z);
      m.receiveShadow = true;
      this.group.add(m);
    });
  }

  _buildRocks() {
    const M = this.mat;
    const variants = [0, 1, 2, 3].map((i) => rockGeometry(20 + i, this.q.mobile ? 2 : 3));
    const lists = [[], [], [], []];
    const add = (x, z, s, sy, opts = {}) => {
      const v = Math.floor(this.rng() * 4);
      lists[v].push({ x, z, y: sy * 0.25, sx: s * (0.9 + this.rng() * 0.3), sy, sz: s * (0.8 + this.rng() * 0.3), ry: this.rng() * 6, rx: (this.rng() - 0.5) * 0.2 });
      if (!opts.noCollide) this.colliders.addCircle(x, z, s * 0.78, sy * 1.1);
    };
    // the rim: big boulders against the cliffs
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + this.rng() * 0.08;
      const x = Math.sin(a) * (53 + this.rng() * 5), z = Math.cos(a) * (53 + this.rng() * 5);
      if (z < -48 && Math.abs(x) < 16) continue; // temple back is walled already
      const s = 2.8 + this.rng() * 3.2;
      add(x, z, s, s * (0.7 + this.rng() * 0.7));
    }
    // rock spires around the lava field
    for (const [x, z, s] of [[-17, 38, 2.2], [17, 28, 2.6], [-4, 38, 1.4], [16, 46, 3], [-18, 24, 1.6]]) {
      add(x, z, s, s * 2.4);
    }
    // scattered rocks for cover (kept away from the ritual circle and the avenue)
    let placed = 0;
    for (let i = 0; i < 200 && placed < (this.q.mobile ? 26 : 36); i++) {
      const a = this.rng() * Math.PI * 2, r = 16 + this.rng() * 34;
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      if (Math.abs(x) < 10 && z < -10 && z > -58) continue;
      const big = this.rng() < 0.35;
      const s = big ? 1.4 + this.rng() * 1.2 : 0.5 + this.rng() * 0.6;
      if (!this.isFree(x, z, s, 2.5)) continue;
      add(x, z, s, s * (0.6 + this.rng() * 0.6), { noCollide: !big && s < 0.7 });
      placed++;
    }
    lists.forEach((l, i) => this._instanced(variants[i], M.rock, l));
  }

  _buildLandmark() {
    // Colossal half-buried skull of a dead god, looming over the northern cliffs
    const M = this.mat;
    const skull = new THREE.Group();
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(9, 28, 18), M.bone);
    cranium.scale.set(1, 0.85, 1.1);
    skull.add(cranium);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(2.4, 12, 10), M.hole);
      eye.position.set(s * 3.6, -0.5, 8.2);
      skull.add(eye);
      const ember = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.4, 0.05) }));
      ember.position.set(s * 3.6, -0.5, 9.4);
      skull.add(ember);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(1.2, 2.6, 3), M.hole);
    nose.position.set(0, -3.8, 8.6); nose.rotation.x = Math.PI;
    skull.add(nose);
    for (let i = 0; i < 2; i++) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(1.5, 11, 8), M.boneDark);
      horn.position.set(i ? 8.5 : -8.5, 6.5, 0);
      horn.rotation.z = i ? -0.45 : 0.45;
      skull.add(horn);
    }
    skull.position.set(44, 4, -112);
    skull.scale.setScalar(1.7);
    skull.rotation.set(0.2, -0.4, 0.05);
    this.group.add(skull);
  }

  _buildLights() {
    const q = this.q;
    const hemi = new THREE.HemisphereLight(0x8a6a78, 0x2a0e0a, 1.6);
    this.scene.add(hemi);
    this.hemi = hemi;
    this.hemiBase = 1.6;

    // Warm torch-like light that follows the warrior so he is always readable
    this.heroLight = new THREE.PointLight(0xffa060, 30, 14, 1.6);
    this.scene.add(this.heroLight);

    const moonLight = new THREE.DirectionalLight(0xe88a78, 2.4);
    moonLight.castShadow = true;
    moonLight.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    const sc = moonLight.shadow.camera;
    const e = q.shadowExtent;
    sc.left = -e; sc.right = e; sc.top = e; sc.bottom = -e; sc.near = 1; sc.far = 120;
    moonLight.shadow.bias = -0.0005;
    moonLight.shadow.normalBias = 0.03;
    moonLight.shadow.radius = q.tier === 'high' ? 3 : 1.5;
    this.scene.add(moonLight);
    this.scene.add(moonLight.target);
    this.moonLight = moonLight;
    this.moonBase = 2.4;
    // faint cold rim light from the opposite side, so silhouettes separate from the fog
    const rim = new THREE.DirectionalLight(0x6a78a0, 0.5);
    rim.position.set(30, 20, 40);
    this.scene.add(rim);

    // pooled fire lights: the N fire sources nearest the action get a real light
    this.fireLights = [];
    for (let i = 0; i < q.fireLights; i++) {
      const l = new THREE.PointLight(0xff6a22, 0, 20, 1.7);
      this.scene.add(l);
      this.fireLights.push(l);
    }
    this._lightTimer = 0;
  }

  _buildMist() {
    this.mist = [];
    const n = this.q.mobile ? 8 : 14;
    for (let i = 0; i < n; i++) {
      const mat = mistMaterial(0x8a4a40);
      mat.uniforms.uOpacity.value = 0.12 + Math.random() * 0.1;
      const m = new THREE.Mesh(QUAD, mat);
      m.frustumCulled = false;
      m.renderOrder = 2;
      const s = 9 + Math.random() * 8;
      m.scale.set(s * 1.5, s * 0.35, 1);
      m.position.set(rand(-25, 25), rand(-0.6, 0.4), rand(-25, 25));
      m.userData.v = new THREE.Vector2(rand(-0.4, 0.4), rand(-0.4, 0.4));
      this.group.add(m);
      this.mist.push(m);
    }
  }

  // ---------------------------------------------------------------------------
  /** Red lightning — horror beat. */
  lightning(strength = 1) { this.flash = Math.max(this.flash, strength); }

  update(dt, t, embers, dread = 0) {
    this.time = t;
    setFireTime(t);
    for (const m of this.lavaMats) m.uniforms.uTime.value = t;
    const f0 = this.focus;

    for (const b of this.braziers) {
      const f = 0.85 + Math.sin(t * 11 + b.phase) * 0.1 + Math.sin(t * 23.7 + b.phase * 2) * 0.06;
      b.fire.scale.y = 2.2 * f * (1 - dread * 0.3);
      if (Math.random() < dt * 14 && b.pos.distanceToSquared(f0) < 900) {
        embers.emit(b.pos, 1, { speed: 0.6, up: 2.5, color: 0xff7a2a, life: 1.6, spread: 0.6 });
      }
    }
    // lava embers near the player
    for (const s of this.fireSources) {
      if (!s.lava || s.pos.distanceToSquared(f0) > 1600) continue;
      if (Math.random() < dt * 6) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * s.lava.r * 0.8;
        embers.emit(new THREE.Vector3(s.lava.x + Math.cos(a) * r, 0.2, s.lava.z + Math.sin(a) * r), 1, { speed: 0.4, up: 3, color: 0xff5014, life: 2, spread: 0.2 });
      }
    }

    // assign pooled lights to the nearest fire sources (re-sorted a few times a second)
    this._lightTimer -= dt;
    if (this._lightTimer <= 0) {
      this._lightTimer = 0.3;
      this._nearFires = [...this.fireSources].sort((a, b) => a.pos.distanceToSquared(f0) - b.pos.distanceToSquared(f0)).slice(0, this.fireLights.length);
      this._nearFires.forEach((s, i) => {
        const l = this.fireLights[i];
        l.position.copy(s.pos);
        l.color.set(s.color);
        l.distance = s.range;
      });
    }
    if (this._nearFires) {
      this._nearFires.forEach((s, i) => {
        const f = 0.8 + (Math.sin(t * 11 + s.phase) * 0.12 + Math.sin(t * 23.7 + s.phase * 2) * 0.08 + (Math.random() - 0.5) * 0.12) * s.flicker;
        const gutter = !s.lava && dread > 0 && Math.random() < 0.02 * dread ? 0.1 : 1;
        this.fireLights[i].intensity = s.power * f * gutter * (1 - dread * 0.3);
      });
    }

    // drifting mist that stays around the player
    for (const m of this.mist) {
      m.position.x += m.userData.v.x * dt;
      m.position.z += m.userData.v.y * dt;
      const dx = m.position.x - f0.x, dz = m.position.z - f0.z;
      if (dx * dx + dz * dz > 30 * 30) {
        const a = Math.random() * Math.PI * 2, r = rand(8, 26);
        m.position.set(f0.x + Math.sin(a) * r, rand(-0.6, 0.4), f0.z + Math.cos(a) * r);
      }
    }

    // Occasional random lightning for atmosphere
    if (Math.random() < dt * (0.03 + dread * 0.08)) this.lightning(0.6 + Math.random() * 0.6);
    const fog = this.scene.fog;
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 2.5);
      const flick = this.flash * (Math.random() > 0.3 ? 1 : 0.2);
      this.hemi.intensity = this.hemiBase + flick * 7;
      this.moonLight.intensity = this.moonBase + flick * 6;
      this.scene.backgroundIntensity = 1 + flick * 2.5;
      fog.color.copy(this.fogColor).multiplyScalar(1 + flick * 2.5);
    } else {
      this.hemi.intensity = this.hemiBase - dread * 0.45;
      this.moonLight.intensity = this.moonBase;
      this.scene.backgroundIntensity = 1 - dread * 0.3;
      fog.color.copy(this.fogColor);
    }
    fog.density = this.baseFogDensity * (1 + dread * 0.35);
    this.sigilMat.opacity = 0.3 + Math.sin(t * 1.3) * 0.12 + dread * 0.3;
  }

  followShadow(target) {
    this.focus.copy(target);
    this.heroLight.position.set(target.x, 4.2, target.z + 0.5);
    // snap the shadow frustum to texels to avoid shimmering
    const e = this.q.shadowExtent, step = (2 * e) / this.q.shadowMapSize;
    const tx = Math.round(target.x / step) * step, tz = Math.round(target.z / step) * step;
    this.moonLight.position.set(tx + MOON_DIR.x * 50, MOON_DIR.y * 50 + 10, tz + MOON_DIR.z * 50);
    this.moonLight.target.position.set(tx, 0, tz);
  }
}
