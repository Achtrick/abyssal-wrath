import * as THREE from 'three';
import { Enemy } from './enemy.js';
import { Hollowed } from './creatures.js';
import { rand, pick } from '../utils.js';

/**
 * THE WEEPING COLOSSUS — a nine-metre giant of pale, stitched flesh. Seven eyes that never stop
 * crying black tar. It slams, sweeps, rains its tears, and calls the Hollowed from the ground.
 */
export class WeepingColossus extends Enemy {
  constructor(game, x, z) {
    super(game, x, z, { name: 'THE WEEPING COLOSSUS', hp: 1250, radius: 2.4, speed: 1.9, mass: 25, height: 9, poise: 220, boss: true, riseTime: 3.2 });
    this.subtitle = 'It cries for every god it has eaten';
    this.summonCd = 10;
    this.phase = 1;
  }

  build() {
    const skin = this.mat(0xb5ac9e, { roughness: 0.75 });
    const stitch = new THREE.MeshBasicMaterial({ color: 0x220606 });
    const tar = new THREE.MeshStandardMaterial({ color: 0x050202, roughness: 0.15, metalness: 0.4 });
    const eye = this.eyeMat(0xfff2b0);
    const m = this.model;
    // CC0 rigged beast, bleached corpse-pale, with seven weeping eyes bored into its skull
    const rig = this.useRig('colossus', { desat: 0.7, tint: 0xd9cfc2, dark: 0.82, roughness: 0.8 });
    if (rig) {
      this.clip('walk', { fade: 0 });
      const head = this.bonePos('Head'), front = this.bonePos('headfront') || head.clone().add(new THREE.Vector3(0, 0.3, 0.5));
      const face = new THREE.Group();
      this.attachToBone('Head', face, front.clone().sub(head));
      this.eyes = [];
      const spots = [[0, 0.33], [-0.2, 0.24], [0.2, 0.24], [-0.33, 0.1], [0.33, 0.1], [-0.13, 0.08], [0.13, 0.08]];
      for (const [ex, ey] of spots) {
        const e = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), eye);
        e.position.set(ex, ey, -0.12 - Math.abs(ex) * 0.5);
        face.add(e);
        this.eyes.push(e);
        const trail = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.5, 0.03), tar);
        trail.position.set(ex, ey - 0.27, -0.13 - Math.abs(ex) * 0.5);
        face.add(trail);
      }
      // stitched seam down the chest
      const chest = this.bonePos('Spine02') || this.bonePos('Spine01');
      if (chest) {
        const seam = new THREE.Group();
        seam.add(new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.8, 0.04), stitch));
        for (let i = 0; i < 8; i++) {
          const st = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.04), stitch);
          st.position.y = -0.8 + i * 0.23;
          st.rotation.z = 0.25;
          seam.add(st);
        }
        this.attachToBone(this.rig.bones.Spine02 ? 'Spine02' : 'Spine01', seam, new THREE.Vector3(0, 0, 0.62));
      }
      this.mouth = new THREE.Object3D();
      return;
    }
    m.scale.setScalar(1.0);

    this.legs = [];
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(s * 1.3, 3.4, 0);
      m.add(leg);
      this.part(leg, new THREE.CylinderGeometry(0.75, 0.55, 3.4, 8), skin, 0, -1.7, 0);
      this.part(leg, new THREE.SphereGeometry(0.75, 8, 6), skin, 0, -3.3, 0.2).scale.set(1, 0.5, 1.4);
      this.legs.push(leg);
    }
    const body = new THREE.Group();
    body.position.y = 3.4;
    m.add(body);
    this.body = body;
    const torso = this.part(body, new THREE.SphereGeometry(2.0, 14, 10), skin, 0, 2.2, 0);
    torso.scale.set(1.15, 1.35, 0.9);
    // crude stitches across the chest
    for (let i = 0; i < 9; i++) {
      const st = this.part(body, new THREE.BoxGeometry(0.35, 0.06, 0.06), stitch, 0, 1.2 + i * 0.38, 1.78 - Math.abs(i - 4) * 0.06);
      st.rotation.z = 0.2;
    }
    this.part(body, new THREE.BoxGeometry(0.05, 3.4, 0.05), stitch, 0, 2.7, 1.8);

    // head: a huge, low-hanging dome with seven weeping eyes
    const head = new THREE.Group();
    head.position.set(0, 4.6, 0.9);
    body.add(head);
    this.head = head;
    const dome = this.part(head, new THREE.SphereGeometry(1.25, 14, 10), skin, 0, 0, 0);
    dome.scale.set(1, 1.1, 1);
    this.eyes = [];
    const eyeSpots = [[0, 0.35], [-0.45, 0.2], [0.45, 0.2], [-0.75, -0.1], [0.75, -0.1], [-0.25, -0.15], [0.25, -0.15]];
    for (const [ex, ey] of eyeSpots) {
      const z = Math.sqrt(Math.max(0.01, 1.25 * 1.25 - ex * ex - ey * ey)) - 0.05;
      const e = this.part(head, new THREE.SphereGeometry(0.13, 8, 6), eye, ex, ey, z);
      this.eyes.push(e);
      const trail = this.part(head, new THREE.BoxGeometry(0.06, 0.9, 0.05), tar, ex, ey - 0.5, z - 0.05);
      trail.rotation.x = -0.25;
    }
    // vertical mouth
    this.mouth = this.part(head, new THREE.BoxGeometry(0.22, 0.7, 0.1), new THREE.MeshBasicMaterial({ color: 0x000000 }), 0, -0.6, 1.1);

    // long arms that almost drag on the ground
    this.arms = [];
    for (const s of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(s * 2.2, 4.0, 0.2);
      body.add(arm);
      this.part(arm, new THREE.CylinderGeometry(0.55, 0.45, 3.2, 8), skin, 0, -1.6, 0);
      const fore = new THREE.Group();
      fore.position.y = -3.2;
      arm.add(fore);
      this.part(fore, new THREE.CylinderGeometry(0.45, 0.6, 3.0, 8), skin, 0, -1.5, 0);
      const hand = this.part(fore, new THREE.SphereGeometry(0.9, 8, 6), skin, 0, -3.1, 0);
      hand.scale.set(1, 0.6, 1.3);
      for (let f = -1.5; f <= 1.5; f++) {
        const finger = this.part(fore, new THREE.ConeGeometry(0.14, 1.0, 5), skin, f * 0.3, -3.5, 0.6);
        finger.rotation.x = Math.PI * 0.75;
      }
      arm.userData.fore = fore;
      this.arms.push(arm);
    }
  }

  think(dt) {
    const d = this.distToPlayer();
    this.facePlayer(dt, 1.6);
    this.summonCd -= dt;
    if (this.phase === 1 && this.hp < this.maxHp * 0.5) {
      this.phase = 2;
      this.speed = 2.6;
      this.game.onBossPhase(this, 'Its tears turn to fire');
    }
    if (this.cooldown <= 0) {
      const opts = [];
      if (d < 7.5) opts.push('sweep', 'sweep');
      opts.push('slam', 'slam');
      if (this.phase === 2) opts.push('tears', 'tears');
      if (this.summonCd <= 0 && this.game.enemies.filter((e) => !e.dead && !e.isBoss).length < 4) opts.push('summon');
      this[pick(opts)]();
      return;
    }
    if (d > 5) this.moveForward(this.speed, dt);
    this.moving = d > 5;
  }

  slam() {
    const g = this.game;
    let hz;
    this.beginAttack({
      windup: this.phase === 2 ? 0.95 : 1.25, recover: 1.2, cooldown: rand(0.6, 1.4), trackRate: 2,
      onStart: () => {
        g.audio.growl(0.45);
        hz = g.addHazard({ x: g.player.pos.x, z: g.player.pos.z, radius: 3.6, delay: this.phase === 2 ? 0.95 : 1.25, dmg: 0, color: 0xff1a00, visualOnly: true });
        this.slamTarget = hz;
      },
      execute: () => {
        g.groundImpact(hz.x, hz.z, 3.6, 30, 1.6, 14);
        if (this.phase === 2) {
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            g.addHazard({ x: hz.x + Math.sin(a) * 5, z: hz.z + Math.cos(a) * 5, radius: 1.6, delay: 0.55, dmg: 16, color: 0xff5a00 });
          }
        }
      },
    });
    this.attackAnim = 'slam';
  }

  sweep() {
    const g = this.game;
    this.beginAttack({
      windup: 0.95, recover: 1.0, cooldown: rand(0.8, 1.5), trackRate: 1.5,
      onStart: () => {
        g.audio.roar(0.6, 1.1);
        g.addHazard({ x: this.pos.x, z: this.pos.z, radius: 7.2, delay: 0.95, dmg: 0, color: 0xff1a00, visualOnly: true, ring: true });
      },
      execute: () => {
        const pl = g.player;
        const d = this.distToPlayer();
        if (d < 7.2 + 0.3) pl.takeDamage(24, this.pos.x, this.pos.z, 16);
        g.shake(0.7);
        g.audio.slam();
        g.fx.dust.emit(this.pos.clone().setY(0.5), 60, { speed: 12, up: 1, color: 0x2a2220, life: 1, spread: 4 });
      },
    });
    this.attackAnim = 'sweep';
  }

  tears() {
    const g = this.game;
    this.beginAttack({
      windup: 0.8, recover: 1.6, cooldown: rand(1, 2), track: false,
      onStart: () => { g.audio.roar(0.8, 1.6); g.arena.lightning(1); },
      execute: () => {
        for (let i = 0; i < 9; i++) {
          const a = rand(0, Math.PI * 2), r = i === 0 ? 0 : rand(1.5, 7);
          g.addHazard({ x: g.player.pos.x + Math.sin(a) * r, z: g.player.pos.z + Math.cos(a) * r, radius: 1.9, delay: 0.9 + i * 0.12, dmg: 18, color: 0xff3300, fire: true });
        }
      },
    });
    this.attackAnim = 'roar';
  }

  summon() {
    const g = this.game;
    this.summonCd = 16;
    this.beginAttack({
      windup: 1.0, recover: 1.0, cooldown: 1, track: false,
      onStart: () => g.audio.roar(0.5, 2),
      execute: () => {
        g.shake(0.5);
        for (let i = 0; i < 3; i++) {
          const a = rand(0, Math.PI * 2);
          g.spawnEnemy(Hollowed, g.player.pos.x + Math.sin(a) * 6, g.player.pos.z + Math.cos(a) * 6);
        }
      },
    });
    this.attackAnim = 'roar';
  }

  animate(dt) {
    if (this.rig) { this._animateRig(dt); return; }
    const t = this.animT;
    const walk = this.state === 'chase' && this.moving ? 1 : 0;
    const s = Math.sin(t * 2.6) * walk;
    this.legs[0].rotation.x = s * 0.35;
    this.legs[1].rotation.x = -s * 0.35;
    this.body.rotation.z = s * 0.05;
    this.body.position.y = 3.4 + Math.abs(s) * 0.15;
    if (walk && Math.abs(Math.sin(t * 2.6)) > 0.98 && !this._stepped) { this._stepped = true; this.game.shake(0.15); this.game.audio.stomp?.(1.8); }
    if (Math.abs(Math.sin(t * 2.6)) < 0.9) this._stepped = false;

    let lA = Math.sin(t * 1.5) * 0.1, rA = -Math.sin(t * 1.5) * 0.1, bend = -0.3, lean = 0.15, mouth = 1;
    if (this.state === 'attack') {
      const w = this.atk.windup, st = this.stateT;
      const p = Math.min(1, st / w), q = Math.min(1, Math.max(0, (st - w) * 6));
      if (this.attackAnim === 'slam') {
        lA = rA = -2.9 * p + q * 2.9 * 0.85;
        bend = -0.2;
        lean = -0.3 * p + q * 0.9;
      } else if (this.attackAnim === 'sweep') {
        rA = -1.4 * p;
        this.arms[1].rotation.z = 1.2 * p - q * 2.4;
        lean = 0.1;
      } else {
        lA = rA = -1.2 * p;
        lean = -0.35 * p;
        mouth = 1 + p * 2;
      }
    } else {
      this.arms[1].rotation.z = 0;
    }
    if (this.state === 'stagger') lean = -0.25;
    this.arms[0].rotation.x = lA;
    this.arms[1].rotation.x = rA;
    this.arms[0].userData.fore.rotation.x = bend;
    this.arms[1].userData.fore.rotation.x = bend;
    if (this.state !== 'dying') this.body.rotation.x = lean;
    this.mouth.scale.y = mouth + Math.sin(t * 8) * 0.1;
    this.head.rotation.z = Math.sin(t * 0.7) * 0.12;

    // endless weeping
    if (this.state !== 'dying' && Math.random() < dt * 8) {
      const e = pick(this.eyes);
      const v = new THREE.Vector3();
      e.getWorldPosition(v);
      (this.phase === 2 ? this.game.fx.embers : this.game.fx.tar).emit(v, 1, { speed: 0.3, up: -1, color: this.phase === 2 ? 0xff4a10 : 0x080303, life: 1.5 });
    }
  }

  _animateRig(dt) {
    const t = this.animT;
    const st = this.state;
    const walk = st === 'chase' && this.moving;
    if (st === 'dying') return;
    this.clip('walk', { fade: 0.4, timeScale: walk ? 0.55 * (this.speed / 1.9) : 0.12 });
    // ground-shaking footfalls
    const a = this.rig.current;
    if (walk && a) {
      const ph = (a.time / a.getClip().duration * 2) % 1;
      if (ph < (this._ph ?? 0)) this.game.shake(0.15);
      this._ph = ph;
    }
    let lA = 0, rA = 0, sweepZ = 0, bend = 0, lean = 0, headX = Math.sin(t * 0.7) * 0.08;
    if (st === 'attack') {
      const w = this.atk.windup, s2 = this.stateT;
      const p = Math.min(1, s2 / w), q = Math.min(1, Math.max(0, (s2 - w) * 6));
      if (this.attackAnim === 'slam') {
        lA = rA = -2.9 * p + q * 2.9 * 0.85;
        bend = -0.5 * p;
        lean = -0.3 * p + q * 0.75;
      } else if (this.attackAnim === 'sweep') {
        rA = -1.4 * p + q * 0.6;
        sweepZ = -1.2 * p + q * 2.4;
        lean = 0.1;
      } else {
        lA = rA = -1.2 * p;
        lean = -0.35 * p;
        headX = -0.5 * p;
      }
    }
    if (st === 'stagger') lean = -0.25;
    this.bend('Spine01', 1, 0, 0, lean);
    this.bend('LeftArm', 1, 0, 0, lA);
    this.bend('RightArm', 1, 0, 0, rA);
    this.bend('RightArm', 0, 0, 1, sweepZ);
    this.bend('LeftForeArm', 1, 0, 0, bend);
    this.bend('RightForeArm', 1, 0, 0, bend);
    this.bend('Head', 1, 0, 0, headX);
    this.bend('Head', 0, 0, 1, Math.sin(t * 0.7) * 0.1);
    // endless weeping
    if (Math.random() < dt * 8) {
      const e = pick(this.eyes);
      const v = new THREE.Vector3();
      e.getWorldPosition(v);
      (this.phase === 2 ? this.game.fx.embers : this.game.fx.tar).emit(v, 1, { speed: 0.3, up: -1, color: this.phase === 2 ? 0xff4a10 : 0x080303, life: 1.5 });
    }
  }

  _updateDying(dt) {
    const p = this.stateT;
    this.model.rotation.x = Math.min(1, p / 2.5) * -1.5;
    this.model.position.y = Math.min(0, -(p - 3) * 1.5);
    if (Math.random() < 0.3) this.game.fx.blood.emit(this.pos.clone().setY(rand(2, 7)), 6, { speed: 6, up: 2, color: 0x4a0000, life: 1.5, spread: 3 });
    if (p > 7) this.remove = true;
  }
}

/**
 * THE MOTHER OF MAWS — a swollen, pulsing mass of flesh with too many mouths. Tendrils burst from the
 * ground beneath you; she spits bile, lunges to devour, and births the Hollowed.
 */
export class MotherOfMaws extends Enemy {
  constructor(game, x, z) {
    super(game, x, z, { name: 'THE MOTHER OF MAWS', hp: 1750, radius: 3.0, speed: 1.6, mass: 30, height: 6, poise: 260, boss: true, riseTime: 3.5 });
    this.subtitle = 'Every mouth is still hungry';
    this.birthCd = 8;
    this.phase = 1;
  }

  build() {
    const flesh = this.mat(0x6e2828, { roughness: 0.55 });
    const pale = this.mat(0xb08a80, { roughness: 0.6 });
    const gum = new THREE.MeshStandardMaterial({ color: 0x3a0505, roughness: 0.3 });
    const tooth = this.mat(0xe4dccb, { roughness: 0.4 });
    const eye = this.eyeMat(0xffd21a);
    const m = this.model;
    if (this._buildRig(gum, tooth, pale, eye)) return;

    const coreGeo = new THREE.SphereGeometry(2.8, 32, 24);
    const pos = coreGeo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = 1 + Math.sin(v.x * 2.1) * Math.cos(v.y * 1.7) * 0.12 + Math.sin(v.z * 3.3 + v.y) * 0.08;
      v.multiplyScalar(n);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    coreGeo.computeVertexNormals();
    const core = this.part(m, coreGeo, flesh, 0, 3.2, 0);
    core.scale.set(1, 0.85, 1.1);
    this.core = core;

    // the great front maw
    const maw = new THREE.Group();
    maw.position.set(0, 3.0, 2.85);
    m.add(maw);
    this.maw = maw;
    this.part(maw, new THREE.TorusGeometry(1.0, 0.3, 8, 18), gum, 0, 0, 0);
    this.part(maw, new THREE.CircleGeometry(1.0, 18), new THREE.MeshBasicMaterial({ color: 0x000000 }), 0, 0, -0.05);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const t = this.part(maw, new THREE.ConeGeometry(0.1, 0.45, 4), tooth, Math.cos(a) * 0.85, Math.sin(a) * 0.85, 0.1);
      t.rotation.z = a + Math.PI / 2;
    }
    // smaller mouths around the body
    this.mouths = [];
    for (const [x, y, z] of [[-2.2, 4.0, 1.0], [2.3, 3.6, 0.8], [0.6, 5.2, 1.0], [-1.4, 2.2, 1.9], [1.8, 2.0, -1.6]]) {
      const mm = new THREE.Group();
      mm.position.set(x, y, z);
      mm.lookAt(x * 2, y + (y - 3.2), z * 2);
      m.add(mm);
      this.part(mm, new THREE.TorusGeometry(0.4, 0.12, 6, 12), gum, 0, 0, 0);
      this.part(mm, new THREE.CircleGeometry(0.4, 12), new THREE.MeshBasicMaterial({ color: 0x000000 }), 0, 0, -0.02);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const t = this.part(mm, new THREE.ConeGeometry(0.05, 0.2, 4), tooth, Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0.05);
        t.rotation.z = a + Math.PI / 2;
      }
      this.mouths.push(mm);
    }
    // a scattering of yellow eyes
    for (let i = 0; i < 14; i++) {
      const a = rand(-1.4, 1.4), b = rand(-0.4, 1.0);
      const x = Math.sin(a) * Math.cos(b) * 2.75, y = 3.2 + Math.sin(b) * 2.4, z = Math.cos(a) * Math.cos(b) * 2.9;
      if (Math.abs(x) < 1.3 && Math.abs(y - 3.0) < 1.3) continue;
      this.part(m, new THREE.SphereGeometry(rand(0.08, 0.18), 6, 6), eye, x, y, z);
    }
    // a pale, half-born human torso emerging from the top — the "mother"
    const crone = new THREE.Group();
    crone.position.set(0, 5.6, 0.4);
    m.add(crone);
    this.crone = crone;
    this.part(crone, new THREE.CylinderGeometry(0.35, 0.55, 1.4, 8), pale, 0, 0.6, 0);
    this.part(crone, new THREE.SphereGeometry(0.32, 10, 8), pale, 0, 1.55, 0.05).scale.set(0.9, 1.2, 1);
    this.part(crone, new THREE.BoxGeometry(0.12, 0.45, 0.06), new THREE.MeshBasicMaterial({ color: 0x000000 }), 0, 1.4, 0.32);
    for (const s of [-1, 1]) {
      this.part(crone, new THREE.SphereGeometry(0.05, 6, 6), eye, s * 0.1, 1.62, 0.3);
      const arm = this.part(crone, new THREE.CylinderGeometry(0.06, 0.05, 1.5, 5), pale, s * 0.6, 1.2, 0.2);
      arm.rotation.z = -s * 2.4;
    }
    // writhing tendrils
    this.tendrils = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const root = new THREE.Group();
      root.position.set(Math.sin(a) * 2.4, 1.6, Math.cos(a) * 2.4);
      root.rotation.y = a;
      m.add(root);
      let parent = root;
      const segs = [];
      for (let s = 0; s < 6; s++) {
        const seg = new THREE.Group();
        seg.position.z = s === 0 ? 0 : 0.7;
        parent.add(seg);
        const r = 0.28 * (1 - s / 7);
        const mesh = this.part(seg, new THREE.CylinderGeometry(r * 0.8, r, 0.75, 6), flesh, 0, 0, 0.35);
        mesh.rotation.x = Math.PI / 2;
        segs.push(seg);
        parent = seg;
      }
      this.tendrils.push({ root, segs, phase: rand(0, 10) });
    }
  }

  /** CC0 sculpted kraken as the body: writhing tentacles (vertex shader), with our maws and crone grafted on. */
  _buildRig(gum, tooth, pale, eye) {
    const rig = this.useRig('maws', { desat: 0.35, tint: 0xb46a62, dark: 0.75, roughness: 0.45 });
    if (!rig) return false;
    const m = this.model;
    const mesh = rig.meshes[0];
    const geo = mesh.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const bb = geo.boundingBox;
    this.writhe = { value: 0 };
    for (const mat of rig.materials) {
      const prev = mat.onBeforeCompile;
      mat.onBeforeCompile = (sh, r) => {
        prev?.(sh, r);
        sh.uniforms.uTime = this.writhe;
        sh.uniforms.uY = { value: new THREE.Vector2(bb.min.y, bb.max.y) };
        sh.uniforms.uAmp = { value: (bb.max.y - bb.min.y) * 0.035 };
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec2 uY;\nuniform float uAmp;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            { float h = clamp((transformed.y - uY.x) / (uY.y - uY.x), 0.0, 1.0);
              float k = pow(1.0 - smoothstep(0.0, 0.7, h), 1.5);
              vec3 p = transformed / (uY.y - uY.x);
              transformed.x += sin(uTime * 2.1 + p.z * 9.0 + p.y * 6.0) * uAmp * k;
              transformed.z += cos(uTime * 1.7 + p.x * 9.0 + p.y * 5.0) * uAmp * k;
              transformed.y += sin(uTime * 2.6 + p.x * 7.0 + p.z * 7.0) * uAmp * 0.6 * k; }`);
      };
      mat.customProgramCacheKey = () => 'maws-writhe';
      mat.needsUpdate = true;
    }
    this.core = rig.root;
    rig.root.updateMatrixWorld(true);
    // find the surface by ray casting against the sculpt so the grafts sit on it
    const ray = new THREE.Raycaster();
    const hit = (ox, oy, oz, dx, dy, dz) => {
      m.updateMatrixWorld(true);
      const o = m.localToWorld(new THREE.Vector3(ox, oy, oz));
      const d = new THREE.Vector3(dx, dy, dz).transformDirection(m.matrixWorld);
      ray.set(o, d);
      const h = ray.intersectObject(mesh, false)[0];
      return h ? m.worldToLocal(h.point.clone()) : null;
    };
    const H = 6.2;
    const front = hit(0, H * 0.62, 20, 0, 0, -1) || new THREE.Vector3(0, H * 0.62, 2);
    const maw = new THREE.Group();
    maw.position.copy(front).add(new THREE.Vector3(0, 0, 0.05));
    maw.scale.setScalar(0.8);
    m.add(maw);
    this.maw = maw;
    this.part(maw, new THREE.TorusGeometry(1.0, 0.3, 8, 18), gum, 0, 0, 0);
    this.part(maw, new THREE.CircleGeometry(1.0, 18), new THREE.MeshBasicMaterial({ color: 0x000000 }), 0, 0, -0.05);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const t = this.part(maw, new THREE.ConeGeometry(0.1, 0.45, 4), tooth, Math.cos(a) * 0.85, Math.sin(a) * 0.85, 0.1);
      t.rotation.z = a + Math.PI / 2;
    }
    // smaller mouths opening across the mantle
    this.mouths = [];
    for (const [ax, ay] of [[-0.9, 0.78], [0.9, 0.72], [0.35, 0.9], [-0.5, 0.55], [2.6, 0.7]]) {
      const dir = new THREE.Vector3(Math.sin(ax), 0, Math.cos(ax));
      const p = hit(dir.x * 20, H * ay, dir.z * 20, -dir.x, 0, -dir.z);
      if (!p) continue;
      const mm = new THREE.Group();
      mm.position.copy(p);
      mm.lookAt(p.clone().add(dir));
      m.add(mm);
      this.part(mm, new THREE.TorusGeometry(0.34, 0.1, 6, 12), gum, 0, 0, 0);
      this.part(mm, new THREE.CircleGeometry(0.34, 12), new THREE.MeshBasicMaterial({ color: 0x000000 }), 0, 0, -0.02);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const t = this.part(mm, new THREE.ConeGeometry(0.045, 0.18, 4), tooth, Math.cos(a) * 0.29, Math.sin(a) * 0.29, 0.05);
        t.rotation.z = a + Math.PI / 2;
      }
      this.mouths.push(mm);
    }
    // a scattering of yellow eyes
    for (let i = 0; i < 12; i++) {
      const a = rand(-1.6, 1.6), y = rand(0.45, 0.95) * H;
      const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
      const p = hit(dir.x * 20, y, dir.z * 20, -dir.x, 0, -dir.z);
      if (!p || p.distanceTo(front) < 1.1) continue;
      this.part(m, new THREE.SphereGeometry(rand(0.07, 0.15), 6, 6), eye, p.x + dir.x * 0.03, p.y, p.z + dir.z * 0.03);
    }
    // the pale, half-born "mother" rising from the crown
    const top = hit(0, 30, -0.3, 0, -1, 0) || new THREE.Vector3(0, H, 0);
    const crone = new THREE.Group();
    crone.position.copy(top).add(new THREE.Vector3(0, -0.25, 0));
    m.add(crone);
    this.crone = crone;
    this.part(crone, new THREE.CylinderGeometry(0.3, 0.5, 1.4, 8), pale, 0, 0.6, 0);
    this.part(crone, new THREE.SphereGeometry(0.3, 10, 8), pale, 0, 1.5, 0.05).scale.set(0.9, 1.2, 1);
    this.part(crone, new THREE.BoxGeometry(0.11, 0.42, 0.06), new THREE.MeshBasicMaterial({ color: 0x000000 }), 0, 1.36, 0.3);
    for (const s of [-1, 1]) {
      this.part(crone, new THREE.SphereGeometry(0.05, 6, 6), eye, s * 0.1, 1.58, 0.28);
      const arm = this.part(crone, new THREE.CylinderGeometry(0.06, 0.05, 1.5, 5), pale, s * 0.6, 1.2, 0.2);
      arm.rotation.z = -s * 2.4;
    }
    this.tendrils = [];
    return true;
  }

  think(dt) {
    const d = this.distToPlayer();
    this.facePlayer(dt, 1.4);
    this.birthCd -= dt;
    if (this.phase === 1 && this.hp < this.maxHp * 0.5) {
      this.phase = 2;
      this.speed = 2.2;
      this.game.onBossPhase(this, 'She screams with every mouth');
    }
    if (this.cooldown <= 0) {
      const opts = ['spit', 'spit', 'erupt', 'erupt'];
      if (d < 11) opts.push('lunge', 'lunge');
      if (this.birthCd <= 0 && this.game.enemies.filter((e) => !e.dead && !e.isBoss).length < 4) opts.push('birth');
      this[pick(opts)]();
      return;
    }
    if (d > 6) this.moveForward(this.speed, dt);
    this.moving = d > 6;
  }

  spit() {
    const g = this.game;
    const n = this.phase === 2 ? 9 : 5;
    this.beginAttack({
      windup: 0.75, recover: 0.9, cooldown: rand(0.6, 1.2), trackRate: 3,
      onStart: () => g.audio.growl(0.9),
      execute: () => {
        g.audio.spit();
        const spread = this.phase === 2 ? 1.6 : 1.0;
        for (let i = 0; i < n; i++) {
          const a = this.yaw + (i / (n - 1) - 0.5) * spread;
          g.spawnProjectile({ x: this.pos.x + Math.sin(this.yaw) * 3, y: 2.2, z: this.pos.z + Math.cos(this.yaw) * 3,
            vx: Math.sin(a) * 10, vz: Math.cos(a) * 10, dmg: 14, color: 0xc8e01a, radius: 0.45, life: 3, gravity: -1.2 });
        }
      },
    });
    this.attackAnim = 'spit';
  }

  erupt() {
    const g = this.game;
    this.beginAttack({
      windup: 0.6, recover: 1.4, cooldown: rand(0.8, 1.6), track: false,
      onStart: () => { g.audio.roar(1.1, 1.2); },
      execute: () => {
        const px = g.player.pos.x, pz = g.player.pos.z;
        const count = this.phase === 2 ? 8 : 5;
        g.addHazard({ x: px, z: pz, radius: 1.8, delay: 0.9, dmg: 22, color: 0xff0040, spikes: true });
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + rand(0, 0.5);
          const r = rand(2.5, 5);
          g.addHazard({ x: px + Math.sin(a) * r, z: pz + Math.cos(a) * r, radius: 1.5, delay: 1.0 + i * 0.07, dmg: 18, color: 0xff0040, spikes: true });
        }
      },
    });
    this.attackAnim = 'roar';
  }

  lunge() {
    const g = this.game;
    this.beginAttack({
      windup: 0.85, recover: 1.4, cooldown: rand(1, 2), trackRate: 4,
      onStart: () => { g.audio.roar(0.9, 1.0); this.lungeHit = false; },
      execute: () => { g.audio.growl(0.6); },
      onActive: (e, t, dt) => {
        if (t < 0.45) {
          this.moveForward(22, dt);
          if (!this.lungeHit && this.distToPlayer() < this.radius + 1.4) {
            this.lungeHit = g.player.takeDamage(30, this.pos.x, this.pos.z, 18) || true;
            g.shake(0.6);
          }
        }
      },
    });
    this.attackAnim = 'lunge';
  }

  birth() {
    const g = this.game;
    this.birthCd = 14;
    this.beginAttack({
      windup: 1.2, recover: 0.8, cooldown: 1, track: false,
      onStart: () => g.audio.screech(0.6),
      execute: () => {
        for (let i = 0; i < (this.phase === 2 ? 3 : 2); i++) {
          const a = this.yaw + rand(-1, 1);
          const x = this.pos.x + Math.sin(a) * 4, z = this.pos.z + Math.cos(a) * 4;
          g.fx.blood.emit(new THREE.Vector3(x, 1, z), 40, { speed: 5, up: 4, color: 0x5a0000, life: 1.2, spread: 1 });
          g.spawnEnemy(Hollowed, x, z);
        }
      },
    });
    this.attackAnim = 'roar';
  }

  animate(dt) {
    const t = this.animT;
    const pulse = 1 + Math.sin(t * 3) * 0.035 + (this.state === 'attack' ? this.tele * 0.1 : 0);
    if (this.rig) {
      this.core.scale.set(pulse, 2 - pulse, pulse);
      this.writhe.value = t * (this.state === 'chase' && this.moving ? 1.6 : 1) + (this.state === 'attack' ? this.tele * 2 : 0);
    } else this.core.scale.set(pulse, 0.85 * (2 - pulse), 1.1 * pulse);
    const open = this.state === 'attack' ? (this.stateT < this.atk.windup ? this.tele : Math.max(0, 1 - (this.stateT - this.atk.windup) * 2)) : 0;
    this.maw.scale.setScalar(1 + open * 0.6 + Math.sin(t * 5) * 0.05);
    for (let i = 0; i < this.mouths.length; i++) this.mouths[i].scale.setScalar(1 + Math.sin(t * 4 + i * 1.7) * 0.25 + open * 0.4);
    this.crone.rotation.z = Math.sin(t * 1.7) * 0.25;
    this.crone.rotation.x = -0.2 + Math.sin(t * 2.3) * 0.15 - open * 0.4;
    const crawl = this.state === 'chase' && this.moving ? 1 : 0.3;
    for (const td of this.tendrils) {
      for (let s = 0; s < td.segs.length; s++) {
        td.segs[s].rotation.x = 0.35 + Math.sin(t * (2 + crawl * 3) + td.phase + s * 0.8) * 0.25;
        td.segs[s].rotation.y = Math.sin(t * 1.5 + td.phase + s) * 0.2;
      }
    }
    if (this.state === 'attack' && this.attackAnim === 'lunge' && this.stateT < this.atk.windup) this.model.position.z = -this.tele * 0.8;
    else if (this.state !== 'dying') this.model.position.z = 0;
  }

  _updateDying(dt) {
    const p = this.stateT;
    this.model.scale.setScalar(Math.max(0.01, 1 - Math.max(0, p - 2) * 0.25));
    this.model.position.y = -Math.max(0, p - 2) * 0.6;
    if (Math.random() < 0.5) this.game.fx.blood.emit(this.pos.clone().setY(rand(1, 6)), 8, { speed: 8, up: 4, color: 0x5a0000, life: 1.5, spread: 4 });
    if (p > 6) this.remove = true;
  }
}
