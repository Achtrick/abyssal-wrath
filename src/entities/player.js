import * as THREE from 'three';
import { clamp, angleDiff, dampAngle, damp, smooth, yawTo, lerp } from '../utils.js';
import { ARENA_RADIUS } from '../world/arena.js';

// Pose channels: ty torso yaw, tx torso pitch, rx/rz right arm, lx/lz left arm, jump height
const IDLE = { ty: 0, tx: 0.08, rx: -0.85, rz: 0.55, lx: 0.15, lz: -0.2, jump: 0 };

const COMBO = [
  { name: 'slashR', dur: 0.4, hitStart: 0.13, hitEnd: 0.24, dmg: 14, range: 3.4, arc: 2.2, lunge: 5, knock: 4,
    keys: [[0, IDLE], [0.3, { ty: -1.1, tx: 0.1, rx: -0.4, rz: 1.5, lx: -0.5, lz: -0.4, jump: 0 }], [0.6, { ty: 1.2, tx: 0.3, rx: -0.4, rz: 1.3, lx: 0.4, lz: -0.3, jump: 0 }], [1, IDLE]] },
  { name: 'slashL', dur: 0.4, hitStart: 0.13, hitEnd: 0.24, dmg: 16, range: 3.4, arc: 2.2, lunge: 5, knock: 4,
    keys: [[0, { ty: 1.2, tx: 0.3, rx: -0.4, rz: 1.3, lx: 0.4, lz: -0.3, jump: 0 }], [0.3, { ty: 1.3, tx: 0.1, rx: -0.5, rz: 1.4, lx: 0.3, lz: -0.3, jump: 0 }], [0.6, { ty: -1.1, tx: 0.3, rx: -0.4, rz: 1.5, lx: -0.5, lz: -0.4, jump: 0 }], [1, IDLE]] },
  { name: 'chop', dur: 0.58, hitStart: 0.24, hitEnd: 0.34, dmg: 28, range: 3.8, arc: 1.6, lunge: 8, knock: 10, finisher: true,
    keys: [[0, IDLE], [0.38, { ty: -0.25, tx: -0.35, rx: -3.0, rz: 0.15, lx: -2.6, lz: -0.2, jump: 0.35 }], [0.55, { ty: 0.1, tx: 0.65, rx: -0.85, rz: 0.1, lx: -0.6, lz: -0.2, jump: 0 }], [1, IDLE]] },
];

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
    this._build();
    game.scene.add(this.mesh);
    this.pose = { ...IDLE };
    this._tip = new THREE.Vector3();
    this.reset();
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
  }

  // ----------------------------------------------------------------------------
  _build() {
    const ash = new THREE.MeshStandardMaterial({ color: 0x9a928a, roughness: 0.8 });
    const armor = new THREE.MeshStandardMaterial({ color: 0x2f2724, roughness: 0.4, metalness: 0.8 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x3a2418, roughness: 0.9 });
    const boneMat = new THREE.MeshStandardMaterial({ color: 0xd9cdb2, roughness: 0.6 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x3c3a3a, roughness: 0.25, metalness: 0.95 });
    this.emberMat = new THREE.MeshStandardMaterial({ color: 0xff5a1a, emissive: 0xff3a08, emissiveIntensity: 2.2 });
    const capeMat = new THREE.MeshStandardMaterial({ color: 0x500c0a, roughness: 1, side: THREE.DoubleSide });
    this.skinMat = ash;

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

    // legs
    const legs = [];
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(s * 0.22, 0.95, 0);
      model.add(leg);
      add(leg, new THREE.BoxGeometry(0.3, 0.6, 0.32), leather, 0, -0.3, 0);
      add(leg, new THREE.BoxGeometry(0.32, 0.45, 0.34), armor, 0, -0.72, 0.02);
      add(leg, new THREE.BoxGeometry(0.34, 0.14, 0.46), armor, 0, -0.9, 0.08);
      legs.push(leg);
    }
    this.parts.legs = legs;

    add(model, new THREE.CylinderGeometry(0.4, 0.58, 0.55, 8), leather, 0, 0.88, 0); // war kilt

    const torso = new THREE.Group();
    torso.position.set(0, 1.12, 0);
    model.add(torso);
    this.parts.torso = torso;
    add(torso, new THREE.BoxGeometry(0.92, 0.95, 0.52), ash, 0, 0.5, 0);
    add(torso, new THREE.BoxGeometry(1.0, 0.16, 0.6), armor, 0, 0.04, 0); // belt
    add(torso, new THREE.BoxGeometry(0.2, 0.2, 0.08), boneMat, 0, 0.05, 0.31); // skull buckle
    // glowing ember scars across the chest
    const scarGeo = new THREE.BoxGeometry(0.05, 0.75, 0.02);
    const s1 = add(torso, scarGeo, this.emberMat, -0.18, 0.55, 0.265); s1.rotation.z = 0.35; s1.castShadow = false;
    const s2 = add(torso, scarGeo, this.emberMat, 0.2, 0.5, 0.265); s2.rotation.z = -0.5; s2.castShadow = false;
    const s3 = add(torso, new THREE.BoxGeometry(0.4, 0.04, 0.02), this.emberMat, 0, 0.78, 0.265); s3.castShadow = false;

    // pauldrons with spikes
    for (const sx of [-1, 1]) {
      const pd = add(torso, new THREE.SphereGeometry(0.32, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), armor, sx * 0.6, 0.9, 0);
      pd.scale.set(1.1, 0.8, 1.1);
      const spike = add(torso, new THREE.ConeGeometry(0.07, 0.4, 6), boneMat, sx * 0.68, 1.15, 0);
      spike.rotation.z = -sx * 0.5;
    }

    // head with bone crown and horns
    const head = new THREE.Group();
    head.position.set(0, 1.08, 0.02);
    torso.add(head);
    this.parts.head = head;
    add(head, new THREE.SphereGeometry(0.25, 14, 12), ash, 0, 0.18, 0);
    const jaw = add(head, new THREE.BoxGeometry(0.3, 0.16, 0.26), ash, 0, 0.04, 0.05);
    jaw.scale.set(1, 1, 1);
    add(head, new THREE.BoxGeometry(0.32, 0.1, 0.26), new THREE.MeshStandardMaterial({ color: 0x1a120e, roughness: 1 }), 0, -0.02, 0.06); // beard
    const crown = add(head, new THREE.SphereGeometry(0.27, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2.3), boneMat, 0, 0.22, -0.01);
    crown.scale.set(1.05, 1, 1.05);
    for (const sx of [-1, 1]) {
      const horn = add(head, new THREE.ConeGeometry(0.06, 0.55, 8), boneMat, sx * 0.24, 0.48, -0.05);
      horn.rotation.set(-0.35, 0, -sx * 0.55);
      const eye = add(head, new THREE.SphereGeometry(0.035, 6, 6), this.emberMat, sx * 0.09, 0.2, 0.225);
      eye.castShadow = false;
    }
    // red war paint stripe
    const paint = add(head, new THREE.BoxGeometry(0.05, 0.36, 0.02), new THREE.MeshStandardMaterial({ color: 0x8a0d08, roughness: 0.6 }), 0.0, 0.18, 0.25);
    paint.castShadow = false;

    // tattered cape
    const capeGeo = new THREE.PlaneGeometry(0.95, 1.6, 4, 8);
    const cape = add(torso, capeGeo, capeMat, 0, 0.15, -0.3);
    cape.rotation.x = 0.12;
    this.parts.cape = cape;
    this.capeBase = capeGeo.attributes.position.array.slice();

    // right arm + the Cinderfang — a jagged greatcleaver forged from a fallen god's tooth
    const armR = new THREE.Group();
    armR.position.set(0.62, 0.86, 0);
    torso.add(armR);
    this.parts.armR = armR;
    add(armR, new THREE.BoxGeometry(0.24, 0.72, 0.24), ash, 0, -0.36, 0);
    add(armR, new THREE.BoxGeometry(0.29, 0.3, 0.29), armor, 0, -0.6, 0);
    const weapon = new THREE.Group();
    weapon.position.set(0, -0.8, 0);
    weapon.rotation.x = -0.25;
    armR.add(weapon);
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

    // left arm, wrapped in chains
    const armL = new THREE.Group();
    armL.position.set(-0.62, 0.86, 0);
    torso.add(armL);
    this.parts.armL = armL;
    add(armL, new THREE.BoxGeometry(0.24, 0.72, 0.24), ash, 0, -0.36, 0);
    for (let i = 0; i < 3; i++) {
      const ring = add(armL, new THREE.TorusGeometry(0.15, 0.03, 4, 10), steel, 0, -0.3 - i * 0.14, 0);
      ring.rotation.x = Math.PI / 2;
    }
    add(armL, new THREE.SphereGeometry(0.14, 8, 6), ash, 0, -0.78, 0);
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
      if (e.dead || e.state === 'spawn') continue;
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
    if (this.bufferT <= 0) this.buffer = null;

    if (this.buffer === 'rage') {
      this.buffer = null;
      if (this.rage >= 100 && this.raging <= 0) { this.rage = 0; this.raging = 9; g.onRageStart(); }
    }

    const dir = this._moveDir(input, camYaw);
    const busy = this.state === 'attack' || this.state === 'heavy' || this.state === 'dodge' || this.state === 'hurt';
    const canCancel = (this.state === 'attack' && this.stateT > this.atk.dur * 0.55) || (this.state === 'hurt' && this.stateT > 0.25);

    if (this.buffer && (!busy || canCancel || (this.buffer === 'dodge' && this.state !== 'dodge' && this.state !== 'heavy'))) {
      const b = this.buffer;
      this.buffer = null;
      if (b === 'attack') this._startAttack(dir);
      else if (b === 'heavy') this._startHeavy(dir);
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
        if (this.stateT >= a.hitStart && this.stateT <= a.hitEnd) this._arcHit(a);
        if (this.stateT >= a.dur) { this.state = 'idle'; this.comboWindow = 0.35; }
        break;
      }
      case 'heavy': {
        const a = HEAVY, p = this.stateT / a.dur;
        if (p < 0.5) {
          this.pos.x += Math.sin(this.yaw) * 4.5 * dt;
          this.pos.z += Math.cos(this.yaw) * 4.5 * dt;
        }
        if (this.stateT >= a.hitStart && !this.heavyDone) {
          this.heavyDone = true;
          this._slamHit();
        }
        if (this.stateT >= a.dur) this.state = 'idle';
        break;
      }
      case 'dodge': {
        const p = this.stateT / 0.5;
        const s = 15 * (1 - p * 0.7);
        this.pos.x += Math.sin(this.dodgeYaw) * s * dt;
        this.pos.z += Math.cos(this.dodgeYaw) * s * dt;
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

    this.moveAmt = damp(this.moveAmt, speed / 7.2, 10, dt);
    this.mesh.rotation.y = this.yaw;
    this._animate(dt);
  }

  _startAttack(dir) {
    if (this.state === 'attack' || this.comboWindow > 0) this.comboIdx = (this.comboIdx + 1) % COMBO.length;
    else this.comboIdx = 0;
    this.atk = COMBO[this.comboIdx];
    this._autoAim(6.5, dir ? dir.yaw : this.yaw);
    this._setState('attack');
    this.game.audio.swing(this.atk.finisher);
  }

  _startHeavy(dir) {
    this._autoAim(7, dir ? dir.yaw : this.yaw);
    this._setState('heavy');
    this.heavyDone = false;
    this.game.audio.swing(true);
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
      if (e.dead || e.state === 'spawn' || this.hitSet.has(e)) continue;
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

  _slamHit() {
    const g = this.game;
    const fx = this.pos.x + Math.sin(this.yaw) * 1.6, fz = this.pos.z + Math.cos(this.yaw) * 1.6;
    const center = new THREE.Vector3(fx, 0.2, fz);
    g.onPlayerSlam(center, HEAVY.radius);
    for (const e of g.enemies) {
      if (e.dead || e.state === 'spawn') continue;
      const dx = e.pos.x - fx, dz = e.pos.z - fz;
      const d = Math.hypot(dx, dz);
      if (d - e.radius > HEAVY.radius) continue;
      const dirv = new THREE.Vector3(dx / (d || 1), 0, dz / (d || 1));
      const dmg = HEAVY.dmg * this.damageMult * (1 - Math.min(0.5, d / HEAVY.radius * 0.5));
      e.takeHit(dmg, dirv, HEAVY.knock, true);
      g.onPlayerHit(e, dmg, true);
    }
  }

  /** Returns true if damage was applied. */
  takeDamage(dmg, fromX, fromZ, knock = 6) {
    if (this.dead || this.invuln > 0) return false;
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

  _updateDeath(dt) {
    const p = Math.min(1, this.stateT / 1.4);
    this.body.rotation.x = -smooth(p) * 1.45;
    this.body.position.y = 1 - smooth(p) * 0.65;
    this.parts.armR.rotation.x = lerp(-0.7, -2.6, p);
  }
}
