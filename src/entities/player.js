import * as THREE from 'three';
import { clamp, angleDiff, dampAngle, damp, smooth, yawTo, lerp } from '../utils.js';
import { ARENA_RADIUS } from '../world/arena.js';
import { hasModel, getModel, playClip, rotateBone } from '../engine/assets.js';
import { getSkin, savedSkinId } from './skins.js';

// Pose channels: ty torso yaw, tx torso pitch, rx/rz right arm, lx/lz left arm, jump height
const IDLE = { ty: 0, tx: 0.08, rx: -0.85, rz: 0.55, lx: 0.15, lz: -0.2, jump: 0 };

const COMBO = [
  { name: 'slashR', dur: 0.4, hitStart: 0.13, hitEnd: 0.24, dmg: 14, range: 3.4, arc: 2.2, lunge: 5, knock: 4,
    keys: [[0, IDLE], [0.3, { ty: -1.1, tx: 0.1, rx: -0.4, rz: 1.5, lx: -0.5, lz: -0.4, jump: 0 }], [0.6, { ty: 1.2, tx: 0.3, rx: -0.4, rz: 1.3, lx: 0.4, lz: -0.3, jump: 0 }], [1, IDLE]] },
  { name: 'slashL', dur: 0.4, hitStart: 0.13, hitEnd: 0.24, dmg: 16, range: 3.4, arc: 2.2, lunge: 5, knock: 4,
    keys: [[0, { ty: 1.2, tx: 0.3, rx: -0.4, rz: 1.3, lx: 0.4, lz: -0.3, jump: 0 }], [0.3, { ty: 1.3, tx: 0.1, rx: -0.5, rz: 1.4, lx: 0.3, lz: -0.3, jump: 0 }], [0.6, { ty: -1.1, tx: 0.3, rx: -0.4, rz: 1.5, lx: -0.5, lz: -0.4, jump: 0 }], [1, IDLE]] },
  { name: 'chop', dur: 0.58, hitStart: 0.24, hitEnd: 0.34, dmg: 28, range: 3.8, arc: 1.6, lunge: 8, knock: 10, finisher: true,
    keys: [[0, IDLE], [0.38, { ty: -0.25, tx: -0.35, rx: -3.0, rz: 0.15, lx: -2.6, lz: -0.2, jump: 0.35 }], [0.55, { ty: 0.1, tx: 0.65, rx: -0.85, rz: 0.1, lx: -0.6, lz: -0.2, jump: 0 }], [1, IDLE]] },
  // 4th: a full turn with the blade held out — hits everything around him
  { name: 'reave', title: "REAVER'S WHIRL", dur: 0.6, hitStart: 0.1, hitEnd: 0.45, dmg: 22, range: 3.9, arc: 7, lunge: 4, knock: 9, spin: 1,
    keys: [[0, IDLE], [0.2, { ty: -1.2, tx: 0.15, rx: -0.3, rz: 1.55, lx: -0.4, lz: -0.4, jump: 0.1 }], [0.8, { ty: -1.2, tx: 0.2, rx: -0.3, rz: 1.55, lx: -0.4, lz: -0.4, jump: 0.1 }], [1, IDLE]] },
  // 5th: leaping overhead crush that bursts into flame
  { name: 'crush', title: 'CINDER CRUSH', dur: 0.95, hitStart: 0.5, hitEnd: 0.56, dmg: 46, range: 4.4, arc: 7, lunge: 7, knock: 18, finisher: true, slam: true,
    keys: [[0, IDLE], [0.4, { ty: 0, tx: -0.45, rx: -3.1, rz: 0.1, lx: -3.0, lz: -0.1, jump: 1.4 }], [0.55, { ty: 0, tx: 0.8, rx: -0.6, rz: 0.1, lx: -0.6, lz: -0.1, jump: 0 }], [1, IDLE]] },
];

// Evade -> Strike: a lunging thrust out of the roll
const RIPOSTE = { name: 'riposte', title: 'RIPOSTE', dur: 0.5, hitStart: 0.1, hitEnd: 0.32, dmg: 34, range: 4.4, arc: 1.8, lunge: 24, knock: 12, finisher: true, clip: 'Run_swordAttack',
  keys: [[0, IDLE], [0.3, { ty: 0.4, tx: 0.4, rx: -1.6, rz: 0.2, lx: 0.2, lz: -0.2, jump: 0 }], [0.7, { ty: 0.3, tx: 0.35, rx: -1.5, rz: 0.2, lx: 0.2, lz: -0.2, jump: 0 }], [1, IDLE]] };

const SPIRAL = { dmg: 58, radius: 5.8, knock: 20 }; // Strike, Strike, Cleave: the Ember Spiral
const HEAVY = { dur: 1.0, hitStart: 0.55, hitEnd: 0.62, dmg: 40, radius: 4.6, knock: 16,
  keys: [[0, IDLE], [0.4, { ty: 0, tx: -0.45, rx: -3.1, rz: 0.1, lx: -3.0, lz: -0.1, jump: 1.6 }], [0.55, { ty: 0, tx: 0.8, rx: -0.6, rz: 0.1, lx: -0.6, lz: -0.1, jump: 0 }], [0.85, { ty: 0, tx: 0.7, rx: -0.6, rz: 0.1, lx: -0.6, lz: -0.1, jump: 0 }], [1, IDLE]] };

function samplePose(keys, p, out) {
  let i = 0;
  while (i < keys.length - 2 && p > keys[i + 1][0]) i++;
  const [t0, a] = keys[i], [t1, b] = keys[i + 1];
  const k = smooth(clamp((p - t0) / (t1 - t0 || 1), 0, 1));
  for (const key in IDLE) out[key] = lerp(a[key], b[key], k);
  return out;
}

export class Player {
  constructor(game) {
    this.game = game;
    this.mesh = new THREE.Group();
    this.parts = {};
    this.rig = null;
    this._makeMaterials();
    this._build();
    this.applySkin(savedSkinId());
    game.scene.add(this.mesh);
    this.pose = { ...IDLE };
    this._tip = new THREE.Vector3();
    this._initTrail();
    this.reset();
  }

  // ----------------------------------------------------------------------------
  /** Glowing ember ribbon that follows the blade through every swing. */
  _initTrail() {
    const N = 20;
    this.trailN = N;
    this.trail = [];
    const geo = new THREE.BufferGeometry();
    this.trailPos = new Float32Array(N * 2 * 3);
    this.trailCol = new Float32Array(N * 2 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.trailCol, 3).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });
    this.trailMesh = new THREE.Mesh(geo, mat);
    this.trailMesh.frustumCulled = false;
    this.trailMesh.visible = false;
    this.trailMesh.renderOrder = 4;
    this.game.scene.add(this.trailMesh);
    this._tc = new THREE.Color();
  }

  _updateTrail() {
    const swinging = (this.state === 'attack' && this.stateT < this.atk.dur * 0.85) || (this.state === 'heavy' && this.stateT < HEAVY.hitStart + 0.12);
    if (swinging && this.bladeMid) {
      const a = this.tip.getWorldPosition(new THREE.Vector3());
      const b = this.bladeMid.getWorldPosition(new THREE.Vector3());
      this.trail.push({ a, b });
      if (this.trail.length > this.trailN) this.trail.shift();
    } else if (this.trail.length) {
      this.trail.splice(0, Math.min(this.trail.length, 3));
    }
    const n = this.trail.length;
    this.trailMesh.visible = n >= 2;
    if (n < 2) return;
    const P = this.trailPos, C = this.trailCol;
    const c = this._tc.copy(this.raging > 0 ? new THREE.Color(1, 0.12, 0.02) : this.mats.ember.color);
    for (let i = 0; i < this.trailN; i++) {
      const s = this.trail[Math.max(0, n - this.trailN + i)] || this.trail[0];
      const j = i < this.trailN - n ? 0 : i;            // pad the unused head of the buffer
      const src = j === 0 ? this.trail[0] : s;
      P.set([src.a.x, src.a.y, src.a.z, src.b.x, src.b.y, src.b.z], i * 6);
      const k = j === 0 ? 0 : Math.pow((i - (this.trailN - n)) / (n - 1), 1.6);
      const outer = 2.4 * k, inner = 0.5 * k;
      C.set([c.r * outer, c.g * outer, c.b * outer, c.r * inner, c.g * inner, c.b * inner], i * 6);
    }
    this.trailMesh.geometry.attributes.position.needsUpdate = true;
    this.trailMesh.geometry.attributes.color.needsUpdate = true;
  }

  get pos() { return this.mesh.position; }

  reset() {
    this.mesh.position.set(0, 0, 4);
    this.yaw = Math.PI;
    this.maxHp = 100;
    this.hp = 100;
    this.rage = 0;
    this.raging = 0;
    this.state = 'idle';
    this.stateT = 0;
    this.comboIdx = 0;
    this.comboWindow = 0;
    this.buffer = null;
    this.bufferT = 0;
    this.invuln = 0;
    this.dodgeCd = 0;
    this.dead = false;
    this.hitSet = new Set();
    this.knock = new THREE.Vector3();
    this.walkPhase = 0;
    this.moveAmt = 0;
    this.body.rotation.set(0, 0, 0);
    this.body.position.y = 1;
    this.mesh.rotation.set(0, this.yaw, 0);
    this.mesh.visible = true;
    if (this.trail) { this.trail.length = 0; this.trailMesh.visible = false; }
    if (this.rig) {
      this.rig.mixer.stopAllAction();
      this.rig.current = null;
      playClip(this.rig, 'Idle_swordRight', { fade: 0 });
    }
  }

  // ----------------------------------------------------------------------------
  /** Shared materials: both the procedural fallback and the rigged model use these, so skins recolour either. */
  _makeMaterials() {
    const M = (o) => new THREE.MeshStandardMaterial(o);
    this.mats = {
      armor: M({ color: 0x3a332e, roughness: 0.42, metalness: 0.85 }),
      trim: M({ color: 0xcbbd9c, roughness: 0.55, metalness: 0.1 }),
      leather: M({ color: 0x2e1d14, roughness: 0.9 }),
      steel: M({ color: 0x4a4644, roughness: 0.28, metalness: 0.95 }),
      cape: M({ color: 0x4a0d0a, roughness: 0.95, side: THREE.DoubleSide }),
      mail: M({ color: 0x1c1a19, roughness: 0.6, metalness: 0.7 }),   // under-suit / gauntlets
      ember: M({ color: 0xff5a1a, emissive: 0xff3a08, emissiveIntensity: 2.2 }),
    };
    this.emberMat = this.mats.ember;
    this.skinMat = this.mats.armor; // gets a red emissive tint while raging
  }

  _build() {
    const { armor, leather, trim, steel, mail } = this.mats;
    const capeMat = this.mats.cape;

    const add = (parent, geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };

    // body pivots at hip-center height so dodge-rolls spin around the middle
    const body = new THREE.Group();
    body.position.y = 1;
    this.mesh.add(body);
    this.body = body;
    const model = new THREE.Group();
    model.position.y = -1;
    body.add(model);
    this.procModel = model;

    // legs
    const legs = [];
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(s * 0.22, 0.95, 0);
      model.add(leg);
      add(leg, new THREE.CapsuleGeometry(0.15, 0.35, 4, 10), leather, 0, -0.3, 0);
      add(leg, new THREE.CylinderGeometry(0.17, 0.15, 0.45, 10), armor, 0, -0.72, 0.02);
      add(leg, new THREE.BoxGeometry(0.34, 0.14, 0.46), armor, 0, -0.9, 0.08);
      legs.push(leg);
    }
    this.parts.legs = legs;

    add(model, new THREE.CylinderGeometry(0.4, 0.58, 0.55, 12), leather, 0, 0.88, 0); // war kilt

    const torso = new THREE.Group();
    torso.position.set(0, 1.12, 0);
    model.add(torso);
    this.parts.torso = torso;
    const chest = add(torso, new THREE.CylinderGeometry(0.5, 0.38, 0.95, 12), armor, 0, 0.5, 0);
    chest.scale.z = 0.62;
    add(torso, new THREE.BoxGeometry(1.0, 0.16, 0.6), leather, 0, 0.04, 0); // belt
    add(torso, new THREE.BoxGeometry(0.2, 0.2, 0.08), trim, 0, 0.05, 0.31); // skull buckle
    // glowing ember runes across the breastplate
    const scarGeo = new THREE.BoxGeometry(0.05, 0.5, 0.02);
    const s1 = add(torso, scarGeo, this.emberMat, -0.14, 0.55, 0.31); s1.rotation.z = 0.35; s1.castShadow = false;
    const s2 = add(torso, scarGeo, this.emberMat, 0.14, 0.55, 0.31); s2.rotation.z = -0.35; s2.castShadow = false;

    // pauldrons with spikes
    for (const sx of [-1, 1]) {
      const pd = add(torso, new THREE.SphereGeometry(0.32, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), armor, sx * 0.6, 0.9, 0);
      pd.scale.set(1.1, 0.8, 1.1);
      const spike = add(torso, new THREE.ConeGeometry(0.07, 0.4, 6), trim, sx * 0.68, 1.15, 0);
      spike.rotation.z = -sx * 0.5;
    }

    // head: a closed, horned war-helm (no face visible — only the ember eyes in the visor slit)
    const head = new THREE.Group();
    head.position.set(0, 1.08, 0.02);
    torso.add(head);
    this.parts.head = head;
    this._buildHelm(head, 0.18, 1);

    // tattered cape
    const capeGeo = new THREE.PlaneGeometry(0.95, 1.6, 4, 8);
    const cape = add(torso, capeGeo, capeMat, 0, 0.15, -0.3);
    cape.rotation.x = 0.12;
    this.parts.cape = cape;
    this.capeBase = capeGeo.attributes.position.array.slice();
    this.capeH = 1.6;

    // right arm + the Cinderfang — a jagged greatcleaver forged from a fallen god's tooth
    const armR = new THREE.Group();
    armR.position.set(0.62, 0.86, 0);
    torso.add(armR);
    this.parts.armR = armR;
    add(armR, new THREE.CapsuleGeometry(0.12, 0.5, 4, 8), mail, 0, -0.36, 0);
    add(armR, new THREE.CylinderGeometry(0.16, 0.14, 0.3, 8), armor, 0, -0.6, 0);
    const weapon = this._buildWeapon();
    weapon.position.set(0, -0.8, 0);
    weapon.rotation.x = -0.25;
    armR.add(weapon);
    this.weapon = weapon;

    // left arm, wrapped in chains
    const armL = new THREE.Group();
    armL.position.set(-0.62, 0.86, 0);
    torso.add(armL);
    this.parts.armL = armL;
    add(armL, new THREE.CapsuleGeometry(0.12, 0.5, 4, 8), mail, 0, -0.36, 0);
    for (let i = 0; i < 3; i++) {
      const ring = add(armL, new THREE.TorusGeometry(0.15, 0.03, 4, 10), steel, 0, -0.3 - i * 0.14, 0);
      ring.rotation.x = Math.PI / 2;
    }
    add(armL, new THREE.SphereGeometry(0.14, 8, 6), armor, 0, -0.78, 0);
  }

  /** Procedural horned helm (used by the fallback model, and as horns/eyes on top of the GLB helms). */
  _buildHelm(parent, y, k, { shell = true } = {}) {
    const { armor, trim } = this.mats;
    const add = (geo, mat, x, yy, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yy, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    if (shell) {
      const dome = add(new THREE.SphereGeometry(0.27 * k, 16, 12), armor, 0, y, 0);
      dome.scale.set(1, 1.12, 1.05);
      add(new THREE.CylinderGeometry(0.27 * k, 0.24 * k, 0.24 * k, 14), armor, 0, y - 0.12 * k, 0.01);
      const crest = add(new THREE.BoxGeometry(0.05 * k, 0.12 * k, 0.5 * k), trim, 0, y + 0.27 * k, -0.02);
      crest.rotation.x = 0.1;
      const slit = add(new THREE.BoxGeometry(0.34 * k, 0.04 * k, 0.05 * k), new THREE.MeshBasicMaterial({ color: 0x050302 }), 0, y + 0.01 * k, 0.27 * k);
      slit.castShadow = false;
    }
    // ember eyes glaring from the visor
    for (const sx of [-1, 1]) {
      const eye = add(new THREE.SphereGeometry(0.03 * k, 6, 6), this.emberMat, sx * 0.08 * k, y + 0.01 * k, 0.275 * k);
      eye.castShadow = false;
      // great curling horns
      const hornGeo = new THREE.ConeGeometry(0.065 * k, 0.6 * k, 8);
      hornGeo.translate(0, 0.3 * k, 0);
      const horn = add(hornGeo, trim, sx * 0.22 * k, y + 0.1 * k, -0.02 * k);
      horn.rotation.set(-0.45, 0, -sx * 1.05);
      const tip = add(new THREE.ConeGeometry(0.035 * k, 0.32 * k, 6), trim, sx * 0.62 * k, y + 0.42 * k, -0.17 * k);
      tip.rotation.set(-0.5, 0, -sx * 0.1);
    }
  }

  _buildWeapon() {
    const { leather, armor, steel } = this.mats;
    const add = (parent, geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    const weapon = new THREE.Group();
    add(weapon, new THREE.CylinderGeometry(0.05, 0.05, 0.42, 6), leather, 0, 0.0, 0);
    add(weapon, new THREE.BoxGeometry(0.42, 0.09, 0.14), armor, 0, -0.22, 0);
    add(weapon, new THREE.BoxGeometry(0.07, 1.55, 0.3), steel, 0, -1.0, 0.05);
    const edge = add(weapon, new THREE.BoxGeometry(0.075, 1.5, 0.05), this.emberMat, 0, -1.0, 0.22);
    edge.castShadow = false;
    // jagged teeth on the spine
    for (let i = 0; i < 5; i++) {
      const tooth = add(weapon, new THREE.ConeGeometry(0.05, 0.18, 4), steel, 0, -0.45 - i * 0.26, -0.14);
      tooth.rotation.x = Math.PI / 2 + 0.6;
    }
    const tip = add(weapon, new THREE.ConeGeometry(0.15, 0.4, 4), steel, 0, -1.95, 0.08);
    tip.rotation.x = Math.PI;
    tip.scale.set(0.5, 1, 1);
    this.tip = new THREE.Object3D();
    this.tip.position.set(0, -1.9, 0.1);
    weapon.add(this.tip);
    this.bladeMid = new THREE.Object3D();
    this.bladeMid.position.set(0, -1.1, 0.1);
    weapon.add(this.bladeMid);
    return weapon;
  }

  // ----------------------------------------------------------------------------
  // Rigged model (CC0 animated knight, dressed in our own helm, pauldrons, cape and the Cinderfang)

  /** Swap the procedural body for the rigged GLB if it was preloaded. Safe to call more than once. */
  upgradeModel() {
    if (this.rig || !hasModel('hero')) return !!this.rig;
    const rig = getModel('hero');
    if (!rig) return false;
    try {
      this._setupRig(rig);
    } catch (e) {
      console.warn('[player] rigged model failed, keeping the procedural one', e);
      if (rig.root.parent) rig.root.parent.remove(rig.root);
      this.rig = null;
      this.procModel.visible = true;
      return false;
    }
    if (this.skin) this.applySkin(this.skin.id);
    return true;
  }

  _setupRig(rig) {
    const B = rig.bones;
    const need = ['Torso', 'Head', 'PalmR', 'UpperArmR', 'UpperArmL', 'Hips'];
    for (const n of need) if (!B[n]) throw new Error('missing bone ' + n);
    const holder = new THREE.Group();
    holder.position.y = -1;
    this.body.add(holder);
    holder.add(rig.root);
    this.rigHolder = holder;

    // our materials replace the knight's flat colours
    for (const m of rig.meshes) {
      const src = (Array.isArray(m.material) ? m.material : [m.material]).map((x) => x.userData.srcName || x.name);
      const mapped = src.map((n) => (/armor/i.test(n) ? this.mats.armor : /boot/i.test(n) ? this.mats.leather : this.mats.mail));
      m.material = mapped.length === 1 ? mapped[0] : mapped;
    }
    // more heroic proportions: the source rig has a large head and hands
    this.boneScale = [[B.Head, 0.6], [B.PalmR, 0.72], [B.PalmL, 0.72]].filter(([b]) => b);
    for (const [b, s] of this.boneScale) b.scale.setScalar(s);
    this.mesh.updateMatrixWorld(true);

    const space = rig.root;
    const socket = (bone) => {
      const s = new THREE.Object3D();
      const qs = new THREE.Quaternion(), qb = new THREE.Quaternion();
      space.getWorldQuaternion(qs);
      bone.getWorldQuaternion(qb);
      s.quaternion.copy(qb.invert().multiply(qs));
      const ws = new THREE.Vector3(); bone.getWorldScale(ws);
      const ss = new THREE.Vector3(); space.parent.getWorldScale(ss);
      s.scale.setScalar(ss.x / ws.x);
      bone.add(s);
      return s;
    };
    const posIn = (obj) => space.worldToLocal(obj.getWorldPosition(new THREE.Vector3()));
    const rel = (a, b) => posIn(a).sub(posIn(b));

    // helm with horns and ember eyes
    const headTop = B.Head.children.find((c) => /end/i.test(c.name));
    const hs = socket(B.Head);
    const headLen = headTop ? rel(headTop, B.Head).length() : 0.3;
    const helmC = headTop ? rel(headTop, B.Head).multiplyScalar(0.48) : new THREE.Vector3(0, 0.14, 0);
    this.helmSocket = hs;
    this.helmCenter = helmC;
    this.helmSize = headLen;
    const horns = new THREE.Group();
    horns.position.copy(helmC);
    hs.add(horns);
    const hk = headLen / 0.5;
    this._buildHelm(horns, 0.02 * hk, hk * 1.08, { shell: false });
    this.hornGroup = horns;

    // pauldrons
    const { armor, trim, cape: capeMat, leather } = this.mats;
    for (const [bone, sx] of [[B.UpperArmR, -1], [B.UpperArmL, 1]]) {
      const ps = socket(bone);
      const pd = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), armor);
      pd.scale.set(1.1, 0.85, 1.15);
      pd.position.set(sx * 0.02, 0.04, 0);
      pd.rotation.z = sx * 0.35;
      pd.castShadow = true;
      ps.add(pd);
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.22, 6), trim);
      spike.position.set(sx * 0.07, 0.17, 0);
      spike.rotation.z = sx * 0.45;
      ps.add(spike);
    }
    // belt + skull buckle + leather tassets
    const hips = socket(B.Hips);
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.035, 6, 20), leather);
    belt.rotation.x = Math.PI / 2;
    belt.scale.set(1.05, 0.8, 1);
    belt.position.y = 0.08;
    hips.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.03), trim);
    buckle.position.set(0, 0.08, 0.17);
    hips.add(buckle);
    const kilt = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.29, 0.34, 12, 1, true), leather);
    kilt.material = leather;
    kilt.position.y = -0.08;
    kilt.scale.z = 0.85;
    hips.add(kilt);

    // tattered cape hanging from the shoulders
    const torsoS = socket(B.Torso);
    const neck = B.Neck || B.Head;
    const capeTop = rel(neck, B.Torso);
    const capeGeo = new THREE.PlaneGeometry(0.62, 1.15, 4, 8);
    capeGeo.translate(0, -0.575, 0);
    const cape = new THREE.Mesh(capeGeo, capeMat);
    cape.position.set(capeTop.x, capeTop.y - 0.04, capeTop.z - 0.13);
    cape.rotation.x = 0.08;
    cape.castShadow = true;
    torsoS.add(cape);
    this.rigCape = cape;
    this.rigCapeBase = capeGeo.attributes.position.array.slice();

    // the Cinderfang in the right fist
    const ws = new THREE.Vector3(); B.PalmR.getWorldScale(ws);
    const wSock = new THREE.Object3D();
    wSock.rotation.set(0, 0, -Math.PI / 2);
    wSock.scale.setScalar(1 / ws.x);
    B.PalmR.add(wSock);
    const grip = new THREE.Group();
    grip.position.set(0, -0.06, 0);
    grip.rotation.set(0, Math.PI / 2, 0);
    grip.scale.setScalar(0.66);
    wSock.add(grip);
    // move the procedural weapon (and its tip markers) into the fist
    this.weapon.parent.remove(this.weapon);
    this.weapon.position.set(0, 0.16, 0);
    this.weapon.rotation.set(0, 0, 0);
    grip.add(this.weapon);

    this.procModel.visible = false;
    this.rig = rig;
    this.rigBase = null;
    rig.mixer.timeScale = 1;
    playClip(rig, 'Idle_swordRight', { fade: 0 });
    rig.mixer.update(0);
  }

  /** Attach one of the GLB helms (or the procedural one) according to the skin. */
  _setHelm(key) {
    if (!this.rig) return;
    if (this.helmMesh) { this.helmMesh.parent.remove(this.helmMesh); this.helmMesh = null; }
    let helm = getModel(key, { cloneMaterials: false })?.root;
    if (helm) {
      helm.traverse((o) => {
        if (o.isMesh) {
          const n = o.material.name || '';
          o.material = /dark/i.test(n) || /_2$|_3$/.test(o.name) ? this.mats.trim : this.mats.armor;
          o.castShadow = true;
        }
      });
      // GLB helms are not height-normalised: fit to the head
      const box = new THREE.Box3().setFromObject(helm);
      const size = box.getSize(new THREE.Vector3());
      const k = (this.helmSize * 1.25) / size.y;
      helm.scale.setScalar(k);
      const c = box.getCenter(new THREE.Vector3()).multiplyScalar(k);
      const g = new THREE.Group();
      helm.position.sub(c);
      g.add(helm);
      g.position.copy(this.helmCenter);
      helm = g;
    } else {
      helm = new THREE.Group();
      helm.position.copy(this.helmCenter);
      this._buildHelm(helm, 0, this.helmSize / 0.5);
    }
    this.helmSocket.add(helm);
    this.helmMesh = helm;
  }

  /** Recolour armour, trim, cape, ember glow and weapon; swap the helm. */
  applySkin(id) {
    const s = getSkin(id);
    this.skin = s;
    const M = this.mats;
    const set = (m, o) => {
      if (!o) return;
      m.color.setHex(o.color);
      if (o.metalness !== undefined) m.metalness = o.metalness;
      if (o.roughness !== undefined) m.roughness = o.roughness;
    };
    set(M.armor, s.armor);
    set(M.trim, s.trim);
    set(M.leather, s.leather);
    set(M.steel, s.steel);
    M.cape.color.setHex(s.cape.color);
    M.ember.color.setHex(s.ember);
    M.ember.emissive.setHex(s.ember);
    M.mail.color.copy(M.armor.color).multiplyScalar(0.45);
    this._setHelm(s.helm);
  }

  // ----------------------------------------------------------------------------
  get damageMult() { return this.raging > 0 ? 2 : 1; }

  _setState(s) {
    this.state = s;
    this.stateT = 0;
    this.hitSet.clear();
  }

  _autoAim(maxDist, wantDir) {
    let best = null, bestScore = Infinity;
    for (const e of this.game.enemies) {
      if (!this._canHit(e)) continue;
      const dx = e.pos.x - this.pos.x, dz = e.pos.z - this.pos.z;
      const d = Math.hypot(dx, dz) - e.radius;
      if (d > maxDist) continue;
      const a = Math.atan2(dx, dz);
      const off = Math.abs(angleDiff(wantDir, a));
      if (off > 1.9) continue;
      const score = d + off * 2.2;
      if (score < bestScore) { bestScore = score; best = a; }
    }
    if (best !== null) this.yaw = best;
  }

  /** Enemies the blade can touch right now. */
  _canHit(e) { return !e.dead && e.state !== 'spawn' && !e.untargetable; }

  _moveDir(input, camYaw) {
    const m = input.getMove();
    if (m.len < 0.12) return null;
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    const rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
    const x = fx * -m.y + rx * m.x;
    const z = fz * -m.y + rz * m.x;
    return { x, z, len: m.len, yaw: Math.atan2(x, z) };
  }

  update(dt, input, camYaw) {
    const g = this.game;
    this.stateT += dt;
    this.invuln = Math.max(0, this.invuln - dt);
    this.dodgeCd = Math.max(0, this.dodgeCd - dt);
    this.comboWindow = Math.max(0, this.comboWindow - dt);
    if (this.raging > 0) {
      this.raging -= dt;
      if (this.raging <= 0) { this.raging = 0; g.onRageEnd(); }
      if (Math.random() < dt * 30) g.fx.embers.emit(this.pos.clone().setY(1.4), 1, { speed: 2, up: 3, color: 0xff3a10, life: 0.7, spread: 1 });
    }

    if (this.dead) { this._updateDeath(dt); return; }

    // input buffering — a press is remembered briefly so combos feel responsive on touch
    for (const a of ['attack', 'heavy', 'dodge', 'rage']) {
      if (input.consume(a)) { this.buffer = a; this.bufferT = 0.3; }
    }
    this.bufferT -= dt;
    if (this.bufferT <= 0 || this.locked) this.buffer = null;
    this.sinceDodge = (this.sinceDodge ?? 9) + dt;

    // a downed boss can be executed with CLEAVE
    if (this.buffer === 'heavy' && g.boss?.canExecute?.() && this.state !== 'dodge') {
      this.buffer = null;
      g.boss.execute();
    }

    if (this.buffer === 'rage') {
      this.buffer = null;
      if (this.rage >= 100 && this.raging <= 0) { this.rage = 0; this.raging = 9; g.onRageStart(); }
    }

    const dir = this.locked ? null : this._moveDir(input, camYaw);
    const busy = this.state === 'attack' || this.state === 'heavy' || this.state === 'dodge' || this.state === 'hurt';
    const canCancel = (this.state === 'attack' && this.stateT > this.atk.dur * 0.55) || (this.state === 'hurt' && this.stateT > 0.25)
      || (this.state === 'dodge' && this.stateT > 0.28 && this.buffer === 'attack');

    if (this.buffer && (!busy || canCancel || (this.buffer === 'dodge' && this.state !== 'dodge' && this.state !== 'heavy'))) {
      const b = this.buffer;
      this.buffer = null;
      const afterTwo = this.comboIdx === 1 && (this.state === 'attack' || this.comboWindow > 0);
      if (b === 'attack' && (this.state === 'dodge' || this.sinceDodge < 0.3)) this._startAttack(dir, RIPOSTE);
      else if (b === 'attack') this._startAttack(dir);
      else if (b === 'heavy') this._startHeavy(dir, afterTwo ? 'spiral' : null);
      else if (b === 'dodge' && this.dodgeCd <= 0) this._startDodge(dir);
    }

    let speed = 0;
    switch (this.state) {
      case 'idle':
      case 'move': {
        if (dir) {
          speed = 7.2 * dir.len * (this.raging > 0 ? 1.2 : 1);
          this.yaw = dampAngle(this.yaw, dir.yaw, 14, dt);
          this.pos.x += dir.x / dir.len * speed * dt;
          this.pos.z += dir.z / dir.len * speed * dt;
          this.state = 'move';
        } else this.state = 'idle';
        break;
      }
      case 'attack': {
        const a = this.atk, p = this.stateT / a.dur;
        if (p < 0.45) {
          const l = a.lunge * (1 - p / 0.45);
          this.pos.x += Math.sin(this.yaw) * l * dt;
          this.pos.z += Math.cos(this.yaw) * l * dt;
        }
        if (a.slam) {
          if (this.stateT >= a.hitStart && !this.heavyDone) { this.heavyDone = true; this._slamHit(a.range, a.dmg, a.knock, true); }
        } else if (this.stateT >= a.hitStart && this.stateT <= a.hitEnd) this._arcHit(a);
        if (this.stateT >= a.dur) { this.state = 'idle'; this.comboWindow = 0.35; }
        break;
      }
      case 'heavy': {
        const a = HEAVY, p = this.stateT / a.dur;
        if (p < 0.5) {
          const sp = this.heavyKind === 'spiral' ? 7 : 4.5;
          this.pos.x += Math.sin(this.yaw) * sp * dt;
          this.pos.z += Math.cos(this.yaw) * sp * dt;
        }
        if (this.stateT >= a.hitStart && !this.heavyDone) {
          this.heavyDone = true;
          if (this.heavyKind === 'spiral') this._slamHit(SPIRAL.radius, SPIRAL.dmg, SPIRAL.knock, true);
          else this._slamHit();
        }
        if (this.stateT >= a.dur) this.state = 'idle';
        break;
      }
      case 'dodge': {
        const p = this.stateT / 0.5;
        const s = 15 * (1 - p * 0.7);
        this.pos.x += Math.sin(this.dodgeYaw) * s * dt;
        this.pos.z += Math.cos(this.dodgeYaw) * s * dt;
        this.sinceDodge = 0;
        if (this.stateT >= 0.5) { this.state = 'idle'; this.body.rotation.x = 0; }
        break;
      }
      case 'hurt': {
        if (this.stateT >= 0.4) this.state = 'idle';
        break;
      }
    }

    // knockback
    this.pos.addScaledVector(this.knock, dt);
    this.knock.multiplyScalar(Math.exp(-8 * dt));

    // stay inside the ritual circle
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > ARENA_RADIUS - 0.8) {
      const k = (ARENA_RADIUS - 0.8) / r;
      this.pos.x *= k; this.pos.z *= k;
    }

    if (this.state === 'move') {
      this._stepDist = (this._stepDist || 0) + speed * dt;
      if (this._stepDist > 1.9) { this._stepDist = 0; this.game.audio.footstep?.(false); }
    }
    this.moveAmt = damp(this.moveAmt, speed / 7.2, 10, dt);
    this.mesh.rotation.y = this.yaw;
    this._animate(dt);
    this._updateTrail();
  }

  _startAttack(dir, special = null) {
    if (special) {
      this.atk = special;
      this.comboIdx = -1;
    } else {
      if ((this.state === 'attack' || this.comboWindow > 0) && this.comboIdx >= 0) this.comboIdx = (this.comboIdx + 1) % COMBO.length;
      else this.comboIdx = 0;
      this.atk = COMBO[this.comboIdx];
    }
    this._autoAim(special ? 9 : 6.5, dir ? dir.yaw : this.yaw);
    this._setState('attack');
    this.heavyDone = false;
    this.game.audio.swing(this.atk.finisher || !!this.atk.spin);
    if (this.atk.title) this.game.hud.comboName(this.atk.title, this.atk.slam || special === RIPOSTE);
    if (special === RIPOSTE) { this.game.camRig.kick(5); this.game.blur(0.35, 0.25); this.invuln = Math.max(this.invuln, 0.2); }
  }

  _startHeavy(dir, kind = null) {
    this._autoAim(kind ? 8 : 7, dir ? dir.yaw : this.yaw);
    this._setState('heavy');
    this.heavyDone = false;
    this.heavyKind = kind;
    this.comboIdx = -1;
    this.comboWindow = 0;
    this.game.audio.swing(true);
    if (kind === 'spiral') { this.game.hud.comboName('EMBER SPIRAL', true); this.game.camRig.kick(3); }
  }

  _startDodge(dir) {
    this.dodgeYaw = dir ? dir.yaw : this.yaw + Math.PI;
    if (dir) this.yaw = dir.yaw;
    this._setState('dodge');
    this.invuln = 0.42;
    this.dodgeCd = 0.15;
    this.game.audio.dodge();
  }

  _arcHit(a) {
    for (const e of this.game.enemies) {
      if (!this._canHit(e) || this.hitSet.has(e)) continue;
      const dx = e.pos.x - this.pos.x, dz = e.pos.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d - e.radius > a.range) continue;
      const off = Math.abs(angleDiff(this.yaw, Math.atan2(dx, dz)));
      if (off > a.arc / 2 && d > e.radius + 0.6) continue;
      this.hitSet.add(e);
      const dirv = new THREE.Vector3(dx / (d || 1), 0, dz / (d || 1));
      const dmg = a.dmg * this.damageMult;
      e.takeHit(dmg, dirv, a.knock, a.finisher);
      this.game.onPlayerHit(e, dmg, a.finisher);
    }
    this.tip.getWorldPosition(this._tip);
    this.game.fx.embers.emit(this._tip, 2, { speed: 1, up: 0, color: this.raging > 0 ? 0xff2a00 : 0xff8a3a, life: 0.3, spread: 0.2 });
  }

  _slamHit(radius = HEAVY.radius, baseDmg = HEAVY.dmg, knock = HEAVY.knock, fiery = false) {
    const g = this.game;
    g.audio.footstep?.(true);
    const fx = this.pos.x + Math.sin(this.yaw) * 1.6, fz = this.pos.z + Math.cos(this.yaw) * 1.6;
    const center = new THREE.Vector3(fx, 0.2, fz);
    g.onPlayerSlam(center, radius);
    if (fiery) {
      // a ring of flame bursts out of the ground
      const up = new THREE.Vector3();
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        up.set(Math.sin(a) * 7, 3, Math.cos(a) * 7);
        g.flames.emit(center, up, 2, { size: 1.5, life: 0.45, spread: 0.6, jitter: 1.2 });
      }
      g.camRig.kick(4);
      g.flash(0.2);
    }
    for (const e of g.enemies) {
      if (!this._canHit(e)) continue;
      const dx = e.pos.x - fx, dz = e.pos.z - fz;
      const d = Math.hypot(dx, dz);
      if (d - e.radius > radius) continue;
      const dirv = new THREE.Vector3(dx / (d || 1), 0, dz / (d || 1));
      const dmg = baseDmg * this.damageMult * (1 - Math.min(0.5, Math.max(0, d - e.radius) / radius * 0.5));
      e.takeHit(dmg, dirv, knock, true);
      g.onPlayerHit(e, dmg, true);
    }
  }

  /** Returns true if damage was applied. */
  takeDamage(dmg, fromX, fromZ, knock = 6) {
    if (this.dead) return false;
    if (this.invuln > 0) {
      // evaded at the last instant: Abyss Time
      if (this.state === 'dodge' && this.stateT < 0.3 && !this.locked) this.game.onPerfectDodge?.();
      return false;
    }
    const g = this.game;
    this.hp -= dmg * (this.raging > 0 ? 0.6 : 1);
    const d = Math.hypot(this.pos.x - fromX, this.pos.z - fromZ) || 1;
    this.knock.set((this.pos.x - fromX) / d * knock, 0, (this.pos.z - fromZ) / d * knock);
    this.invuln = 0.5;
    if (this.state !== 'heavy' || this.raging <= 0) {
      this._setState('hurt');
      this.body.rotation.x = 0;
    }
    g.onPlayerDamaged(dmg);
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this._setState('dead');
      g.onPlayerDeath();
    }
    return true;
  }

  heal(n) { this.hp = Math.min(this.maxHp, this.hp + n); }

  addRage(n) { if (this.raging <= 0) this.rage = Math.min(100, this.rage + n); }

  // ----------------------------------------------------------------------------
  _animate(dt) {
    if (this.rig) { this._animateRig(dt); return; }
    const P = this.parts;
    const pose = this.pose;
    const t = this.game.time;

    let target = IDLE;
    let jump = 0;
    if (this.state === 'attack') target = samplePose(this.atk.keys, this.stateT / this.atk.dur, {});
    else if (this.state === 'heavy') target = samplePose(HEAVY.keys, Math.min(1, this.stateT / HEAVY.dur), {});

    const snap = this.state === 'attack' || this.state === 'heavy';
    for (const k in IDLE) pose[k] = snap ? target[k] : damp(pose[k], target[k], 14, dt);
    jump = pose.jump;

    // breathing / walking
    const walk = this.moveAmt;
    this.walkPhase += dt * (4 + walk * 8);
    const sw = Math.sin(this.walkPhase);
    P.legs[0].rotation.x = sw * 0.8 * walk;
    P.legs[1].rotation.x = -sw * 0.8 * walk;
    const breathe = Math.sin(t * 2.2) * 0.03;

    P.torso.rotation.y = pose.ty;
    P.torso.rotation.x = pose.tx + walk * 0.15 + breathe;
    P.armR.rotation.x = pose.rx + (this.state === 'move' ? -sw * 0.2 * walk : 0);
    P.armR.rotation.z = pose.rz;
    P.armL.rotation.x = pose.lx + (this.state === 'move' ? sw * 0.6 * walk : 0);
    P.armL.rotation.z = pose.lz;
    P.head.rotation.x = -pose.tx * 0.5;

    let bodyY = 1 + Math.abs(Math.sin(this.walkPhase)) * 0.08 * walk + jump;
    if (this.state === 'dodge') {
      const p = Math.min(1, this.stateT / 0.5);
      this.body.rotation.x = smooth(p) * Math.PI * 2;
      bodyY = 0.75 + Math.sin(p * Math.PI) * 0.25;
      this.mesh.rotation.y = this.dodgeYaw;
    } else if (this.state === 'hurt') {
      this.body.rotation.x = -0.35 * Math.max(0, 1 - this.stateT / 0.3);
    } else {
      this.body.rotation.x = 0;
    }
    this.body.position.y = bodyY;
    this._spin();

    // cape flutter
    const cape = P.cape.geometry.attributes.position;
    const arr = cape.array, base = this.capeBase;
    for (let i = 0; i < arr.length; i += 3) {
      const y = base[i + 1];
      const down = (0.8 - y) / 1.6; // 0 at top, 1 at bottom
      arr[i + 2] = base[i + 2] - down * (0.2 + walk * 0.55) + Math.sin(t * 6 + base[i] * 3 + y * 4) * 0.06 * down;
    }
    cape.needsUpdate = true;

    // invulnerability flicker / rage glow
    this.emberMat.emissiveIntensity = this.raging > 0 ? 5 + Math.sin(t * 30) * 2 : 2.2;
    this.skinMat.emissive.setRGB(this.raging > 0 ? 0.35 : 0, 0, 0);
  }

  /** Whirling attacks turn the whole body (the hit arc covers all around him). */
  _spin() {
    if (this.state === 'attack' && this.atk.spin) {
      const p = clamp(this.stateT / this.atk.dur, 0, 1);
      this.mesh.rotation.y = this.yaw - smooth(p) * Math.PI * 2;
    } else if (this.state === 'heavy' && this.heavyKind === 'spiral') {
      const p = clamp(this.stateT / (HEAVY.hitStart), 0, 1);
      this.mesh.rotation.y = this.yaw - smooth(p) * Math.PI * 4;
    }
  }

  _tickRig(dt) {
    this.rig.mixer.update(dt);
    for (const [b, sc] of this.boneScale) b.scale.setScalar(sc);
  }

  _flutterCape(mesh, base, h, walk, t) {
    const arr = mesh.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      const y = base[i + 1];
      const down = Math.min(1, Math.max(0, -y / h)); // 0 at the shoulders, 1 at the hem
      arr[i + 2] = base[i + 2] - down * (0.12 + walk * 0.45) * h + Math.sin(t * 6 + base[i] * 4 + y * 4) * 0.05 * down;
    }
    mesh.geometry.attributes.position.needsUpdate = true;
  }

  /** Clip-driven animation for the rigged model, with the combo poses layered on top as bone offsets. */
  _animateRig(dt) {
    const rig = this.rig, B = rig.bones;
    const t = this.game.time;
    const st = this.state;
    let base = 'Idle_swordRight', ts = 1, loop = true, restart = false;
    if (st === 'move') {
      if (this.moveAmt > 0.55) { base = 'Run_swordRight'; ts = 0.75 + this.moveAmt * 0.45; }
      else { base = 'Walking'; ts = 0.8 + this.moveAmt; }
    } else if (st === 'dodge') {
      base = 'Roll_sword'; ts = (rig.clips.Roll_sword?.duration || 1.25) / 0.5; loop = false;
      restart = this.stateT < dt * 1.5;
    } else if (st === 'heavy') {
      base = 'swordAttackJump'; ts = (rig.clips.swordAttackJump?.duration || 1.17) / HEAVY.dur; loop = false;
      restart = this.stateT < dt * 1.5;
    } else if (st === 'attack' && this.atk.clip && rig.clips[this.atk.clip]) {
      base = this.atk.clip; ts = rig.clips[base].duration / this.atk.dur; loop = false;
      restart = this.stateT < dt * 1.5;
    } else if (st === 'attack' && this.atk.finisher) {
      base = 'swordAttackJump'; ts = (rig.clips.swordAttackJump?.duration || 1.17) / this.atk.dur; loop = false;
      restart = this.stateT < dt * 1.5;
    }
    playClip(rig, base, { fade: st === 'attack' || st === 'heavy' || st === 'dodge' ? 0.06 : 0.18, loop, timeScale: ts, restart });
    this._tickRig(dt);

    // combo swings: offsets from the neutral pose, applied on top of the clip
    const pose = this.pose;
    const target = st === 'attack' && !this.atk.finisher ? samplePose(this.atk.keys, this.stateT / this.atk.dur, {}) : IDLE;
    const snap = st === 'attack';
    for (const k in IDLE) pose[k] = snap ? target[k] : damp(pose[k], target[k], 14, dt);
    const space = rig.root;
    const dy = pose.ty - IDLE.ty, dx = pose.tx - IDLE.tx;
    if (Math.abs(dy) + Math.abs(dx) > 1e-3) {
      rotateBone(B.Torso, space, 0, 1, 0, dy * 0.7);
      rotateBone(B.Torso, space, 1, 0, 0, dx * 0.8);
      rotateBone(B.UpperArmR, space, 1, 0, 0, (pose.rx - IDLE.rx) * 0.9);
      rotateBone(B.UpperArmR, space, 0, 0, 1, -(pose.rz - IDLE.rz) * 0.9);
      rotateBone(B.UpperArmL, space, 1, 0, 0, (pose.lx - IDLE.lx) * 0.6);
    }

    // body: hurt flinch and the leap of the heavy slam come from the old pose channels
    let bodyY = 1;
    if (st === 'heavy') {
      const hp = samplePose(HEAVY.keys, Math.min(1, this.stateT / HEAVY.dur), {});
      bodyY += hp.jump * 0.5;
    }
    if (st === 'hurt') this.body.rotation.x = -0.3 * Math.max(0, 1 - this.stateT / 0.3);
    else this.body.rotation.x = 0;
    if (st === 'dodge') this.mesh.rotation.y = this.dodgeYaw;
    this._spin();
    this.body.position.y = bodyY;

    this._flutterCape(this.rigCape, this.rigCapeBase, 1.15, this.moveAmt, t);
    this.emberMat.emissiveIntensity = this.raging > 0 ? 5 + Math.sin(t * 30) * 2 : 2.2;
    this.skinMat.emissive.setRGB(this.raging > 0 ? 0.35 : 0, 0, 0);
  }

  _updateDeath(dt) {
    if (this.rig) {
      playClip(this.rig, 'Death', { loop: false, fade: 0.15 });
      this._tickRig(dt);
      this._flutterCape(this.rigCape, this.rigCapeBase, 1.15, 0, this.game.time);
      return;
    }
    const p = Math.min(1, this.stateT / 1.4);
    this.body.rotation.x = -smooth(p) * 1.45;
    this.body.position.y = 1 - smooth(p) * 0.65;
    this.parts.armR.rotation.x = lerp(-0.7, -2.6, p);
  }
}
