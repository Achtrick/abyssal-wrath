import * as THREE from 'three';
import { Enemy } from './enemy.js';
import { rand, angleDiff } from '../utils.js';

/** THE HOLLOWED — emaciated, too-long limbs, jaw unhinged. Fast, twitchy, attacks in packs. */
export class Hollowed extends Enemy {
  constructor(game, x, z) {
    super(game, x, z, { name: 'Hollowed', hp: 38, radius: 0.5, speed: 5.2, mass: 1, height: 2, poise: 0, riseTime: 0.9 });
    this.zig = rand(0, 10);
    this.twitchT = 0;
    if (Math.random() < 0.5) game.audio.screech(1.1);
  }

  build() {
    const skin = this.mat(0x8f9792, { roughness: 0.9 });
    const dark = new THREE.MeshBasicMaterial({ color: 0x0a0000 });
    const eye = this.eyeMat(0xdff3ff);
    const claw = this.mat(0x2a2420, { roughness: 0.4 });
    const m = this.model;
    const torso = this.part(m, new THREE.BoxGeometry(0.46, 0.8, 0.26), skin, 0, 1.15, 0.05);
    torso.rotation.x = 0.55;
    // visible ribs
    for (let i = 0; i < 4; i++) {
      const rib = this.part(torso, new THREE.BoxGeometry(0.48, 0.03, 0.03), dark, 0, 0.2 - i * 0.12, 0.14);
      rib.scale.x = 1 - i * 0.08;
    }
    const head = new THREE.Group();
    head.position.set(0, 1.55, 0.42);
    m.add(head);
    this.head = head;
    const skull = this.part(head, new THREE.SphereGeometry(0.2, 10, 8), skin, 0, 0, 0);
    skull.scale.set(0.95, 1.3, 1.05);
    const mouth = this.part(head, new THREE.BoxGeometry(0.14, 0.32, 0.06), dark, 0, -0.16, 0.17); // unhinged jaw
    mouth.rotation.x = 0.2;
    for (const s of [-1, 1]) this.part(head, new THREE.SphereGeometry(0.035, 6, 6), eye, s * 0.075, 0.07, 0.18);
    // too-long arms with claws
    this.arms = [];
    for (const s of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(s * 0.3, 1.4, 0.25);
      m.add(arm);
      this.part(arm, new THREE.BoxGeometry(0.09, 1.25, 0.09), skin, 0, -0.62, 0);
      for (let c = -1; c <= 1; c++) {
        const cl = this.part(arm, new THREE.ConeGeometry(0.025, 0.28, 4), claw, c * 0.04, -1.35, 0.03);
        cl.rotation.x = Math.PI + 0.3;
      }
      this.arms.push(arm);
    }
    this.legs = [];
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(s * 0.14, 0.78, 0);
      m.add(leg);
      this.part(leg, new THREE.BoxGeometry(0.1, 0.8, 0.1), skin, 0, -0.4, 0);
      this.legs.push(leg);
    }
  }

  think(dt) {
    const d = this.distToPlayer();
    this.facePlayer(dt, 7);
    if (d < 2.4 && this.cooldown <= 0) {
      this.beginAttack({
        windup: 0.42, recover: 0.5, cooldown: rand(0.8, 1.6), trackRate: 10,
        onStart: (e) => this.game.audio.screech(1.3),
        execute: (e) => { e.lunge = 0.18; e.meleeCheck(1.9, 1.8, 9, 5); },
        onActive: (e, t, dt2) => { if (t < 0.18) e.moveForward(9, dt2); },
      });
      return;
    }
    // erratic skittering approach
    this.zig += dt * 3;
    const side = Math.sin(this.zig) * 0.6;
    const yaw = this.yaw + (d > 4 ? side : 0);
    const sp = d > 1.6 ? this.speed : 0;
    this.pos.x += Math.sin(yaw) * sp * dt;
    this.pos.z += Math.cos(yaw) * sp * dt;
    this.moving = sp > 0;
  }

  animate(dt) {
    const t = this.animT;
    const walk = this.state === 'chase' && this.moving ? 1 : 0.2;
    const s = Math.sin(t * 14) * walk;
    this.legs[0].rotation.x = s * 0.9;
    this.legs[1].rotation.x = -s * 0.9;
    let armX = -0.3 + Math.sin(t * 7) * 0.2;
    if (this.state === 'attack') {
      armX = this.stateT < this.atk.windup ? -0.3 - this.tele * 2.4 : -2.7 + Math.min(1, (this.stateT - this.atk.windup) * 6) * 2.6;
    }
    this.arms[0].rotation.x = armX;
    this.arms[1].rotation.x = this.state === 'attack' ? armX : -0.3 + Math.sin(t * 7 + 2) * 0.2;
    // horrible head twitches
    this.twitchT -= dt;
    if (this.twitchT <= 0) {
      this.twitchT = rand(0.08, 0.9);
      this.head.rotation.set(rand(-0.3, 0.4), rand(-0.6, 0.6), rand(-0.9, 0.9));
    }
    if (this.state === 'stagger') this.model.rotation.x = -0.4 * Math.max(0, 1 - this.stateT / 0.3);
    else if (this.state !== 'dying') this.model.rotation.x = 0;
  }
}

/** THE GRAVEBOUND — a hulking corpse-giant fused with iron, wielding its own tombstone. */
export class Gravebound extends Enemy {
  constructor(game, x, z) {
    super(game, x, z, { name: 'Gravebound', hp: 170, radius: 1.1, speed: 2.5, mass: 4, height: 4, poise: 45, riseTime: 1.6 });
    game.audio.growl(0.7);
  }

  build() {
    const skin = this.mat(0x5d6152);
    const rot = this.mat(0x3a2b22);
    const iron = this.mat(0x2a2522, { metalness: 0.8, roughness: 0.5 });
    const stone = this.mat(0x67645e, { roughness: 1, flatShading: true });
    const eye = this.eyeMat(0xff2a10);
    const m = this.model;
    this.legs = [];
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(s * 0.55, 1.5, 0);
      m.add(leg);
      this.part(leg, new THREE.CylinderGeometry(0.32, 0.26, 1.5, 7), skin, 0, -0.75, 0);
      this.part(leg, new THREE.BoxGeometry(0.6, 0.25, 0.8), iron, 0, -1.42, 0.1);
      this.legs.push(leg);
    }
    const torso = this.part(m, new THREE.BoxGeometry(1.7, 1.6, 1.1), skin, 0, 2.4, 0);
    torso.rotation.x = 0.25;
    this.torso = torso;
    const belly = this.part(m, new THREE.SphereGeometry(0.75, 10, 8), rot, 0, 1.9, 0.35);
    belly.scale.set(1.1, 0.9, 0.8);
    // iron cage over the head
    const head = new THREE.Group();
    head.position.set(0, 3.35, 0.45);
    m.add(head);
    this.head = head;
    this.part(head, new THREE.SphereGeometry(0.34, 10, 8), skin, 0, 0, 0);
    for (let i = 0; i < 5; i++) {
      const bar = this.part(head, new THREE.BoxGeometry(0.05, 0.85, 0.05), iron, -0.3 + i * 0.15, 0.02, 0.3);
      bar.rotation.x = 0.1;
    }
    this.part(head, new THREE.TorusGeometry(0.4, 0.04, 4, 12), iron, 0, 0.32, 0).rotation.x = Math.PI / 2;
    for (const s of [-1, 1]) this.part(head, new THREE.SphereGeometry(0.06, 6, 6), eye, s * 0.12, 0.05, 0.3);
    // hooks and chains through the back
    for (let i = 0; i < 3; i++) {
      const hook = this.part(m, new THREE.ConeGeometry(0.08, 0.7, 5), iron, -0.5 + i * 0.5, 3.4, -0.5);
      hook.rotation.x = -0.6;
    }
    // arms
    this.arms = [];
    for (const s of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(s * 1.05, 3.0, 0.1);
      m.add(arm);
      this.part(arm, new THREE.CylinderGeometry(0.3, 0.25, 1.7, 7), skin, 0, -0.85, 0);
      this.part(arm, new THREE.SphereGeometry(0.32, 8, 6), skin, 0, -1.8, 0);
      this.arms.push(arm);
    }
    // the tombstone club
    const club = new THREE.Group();
    club.position.set(0, -1.85, 0);
    club.rotation.x = -Math.PI / 2;
    this.arms[1].add(club);
    this.part(club, new THREE.BoxGeometry(0.15, 0.6, 0.15), iron, 0, 0.1, 0);
    this.part(club, new THREE.BoxGeometry(1.1, 1.6, 0.3), stone, 0, -1.1, 0);
    const top = this.part(club, new THREE.CylinderGeometry(0.55, 0.55, 0.3, 12, 1, false, -Math.PI / 2, Math.PI), stone, 0, -1.9, 0);
    top.rotation.x = Math.PI / 2;
  }

  think(dt) {
    const d = this.distToPlayer();
    this.facePlayer(dt, 2.5);
    if (d < 4.2 && this.cooldown <= 0) {
      const fx = () => this.pos.x + Math.sin(this.yaw) * 2.6;
      const fz = () => this.pos.z + Math.cos(this.yaw) * 2.6;
      this.beginAttack({
        windup: 1.0, recover: 1.0, cooldown: rand(1.2, 2), trackRate: 2.5,
        onStart: (e) => {
          this.game.audio.growl(0.6);
          this.hz = this.game.addHazard({ x: fx(), z: fz(), radius: 2.4, delay: 1.0, dmg: 0, color: 0xff2200, visualOnly: true });
        },
        onWindup: (e) => { if (this.hz) { this.hz.x = fx(); this.hz.z = fz(); } },
        execute: (e) => {
          const g = this.game;
          const x = fx(), z = fz();
          g.groundImpact(x, z, 2.4, 22, 1.0, 9);
        },
      });
      return;
    }
    if (d > 2.8) this.moveForward(this.speed, dt);
    this.moving = d > 2.8;
  }

  onStagger() { if (this.hz) this.hz.cancel = true; }

  animate(dt) {
    const t = this.animT;
    const walk = this.state === 'chase' && this.moving ? 1 : 0;
    const s = Math.sin(t * 4.5) * walk;
    this.legs[0].rotation.x = s * 0.5;
    this.legs[1].rotation.x = -s * 0.5;
    this.model.rotation.z = s * 0.06;
    let ax = -0.2;
    if (this.state === 'attack') {
      ax = this.stateT < this.atk.windup ? -0.2 - this.tele * 2.9 : -3.1 + Math.min(1, (this.stateT - this.atk.windup) * 10) * 2.6;
    }
    this.arms[1].rotation.x = ax;
    this.arms[0].rotation.x = this.state === 'attack' ? ax * 0.6 : Math.sin(t * 4.5) * 0.3 * walk;
    this.head.rotation.z = Math.sin(t * 1.3) * 0.15;
  }
}

/** THE SHRIEKWRAITH — a floating veil of rags around a weeping skull. Keeps its distance and hurls souls. */
export class Shriekwraith extends Enemy {
  constructor(game, x, z) {
    super(game, x, z, { name: 'Shriekwraith', hp: 46, radius: 0.6, speed: 3.6, mass: 0.8, height: 3, poise: 0, riseTime: 1.2 });
    this.orbit = Math.random() < 0.5 ? 1 : -1;
    this.blinkCd = 2;
    game.audio.distantScream();
  }

  build() {
    const rag = this.mat(0x0e0f10, { side: THREE.DoubleSide, roughness: 1 });
    const bone = this.mat(0xcfc6b4);
    const eye = this.eyeMat(0x4dff9a);
    const m = this.model;
    const float = new THREE.Group();
    float.position.y = 0.9;
    m.add(float);
    this.float = float;
    const robe = this.part(float, new THREE.ConeGeometry(0.75, 2.4, 9, 4, true), rag, 0, 1.1, 0);
    robe.rotation.x = Math.PI;
    robe.position.y = 1.0;
    this.robe = robe;
    // tattered strips
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const strip = this.part(float, new THREE.PlaneGeometry(0.2, rand(0.8, 1.4)), rag, Math.sin(a) * 0.5, -0.5, Math.cos(a) * 0.5);
      strip.rotation.y = a;
    }
    const hood = this.part(float, new THREE.SphereGeometry(0.42, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.6), rag, 0, 2.3, -0.05);
    hood.scale.set(1, 1.2, 1.1);
    const skull = this.part(float, new THREE.SphereGeometry(0.25, 10, 8), bone, 0, 2.15, 0.12);
    skull.scale.set(0.9, 1.15, 1);
    for (const s of [-1, 1]) this.part(float, new THREE.SphereGeometry(0.05, 6, 6), eye, s * 0.09, 2.2, 0.33);
    const jaw = this.part(float, new THREE.BoxGeometry(0.1, 0.22, 0.05), new THREE.MeshBasicMaterial({ color: 0x000000 }), 0, 1.98, 0.33);
    this.jaw = jaw;
    // long skeletal hands
    this.hands = [];
    for (const s of [-1, 1]) {
      const h = new THREE.Group();
      h.position.set(s * 0.55, 1.7, 0.2);
      float.add(h);
      this.part(h, new THREE.CylinderGeometry(0.03, 0.03, 0.9, 4), bone, 0, -0.45, 0);
      for (let f = -1; f <= 1; f++) {
        const fin = this.part(h, new THREE.CylinderGeometry(0.015, 0.01, 0.35, 3), bone, f * 0.04, -1.05, 0);
        fin.rotation.z = f * 0.2;
      }
      this.hands.push(h);
    }
  }

  think(dt) {
    const d = this.distToPlayer();
    this.facePlayer(dt, 5);
    this.blinkCd -= dt;
    // Too close? Vanish and reappear elsewhere.
    if (d < 3 && this.blinkCd <= 0) {
      this.blinkCd = 4;
      this.game.fx.souls.emit(this.pos.clone().setY(2), 30, { speed: 4, up: 1, color: 0x30ff90, life: 0.8, spread: 1 });
      const a = this.angleToPlayer() + Math.PI + rand(-1, 1);
      this.pos.x = this.game.player.pos.x + Math.sin(a) * 10;
      this.pos.z = this.game.player.pos.z + Math.cos(a) * 10;
      this.game.audio.whisper();
      return;
    }
    if (this.cooldown <= 0 && d < 16) {
      this.beginAttack({
        windup: 0.75, recover: 0.6, cooldown: rand(1.8, 3), trackRate: 6,
        onStart: () => this.game.audio.screech(1.6),
        onWindup: (e, p) => {
          if (Math.random() < 0.6) this.game.fx.souls.emit(this.handPos(), 1, { speed: 0.5, up: 0.5, color: 0x30ff90, life: 0.4 });
        },
        execute: () => {
          const g = this.game;
          const origin = this.handPos();
          const pl = g.player.pos;
          // lead the target slightly
          const tx = pl.x, tz = pl.z;
          const dx = tx - origin.x, dz = tz - origin.z;
          const len = Math.hypot(dx, dz) || 1;
          g.spawnProjectile({ x: origin.x, y: 1.4, z: origin.z, vx: (dx / len) * 11, vz: (dz / len) * 11, dmg: 11, color: 0x40ff9a, radius: 0.35, life: 3 });
          g.audio.bolt();
        },
      });
      return;
    }
    // keep a haunting distance, orbiting slowly
    const want = 9;
    const a = this.angleToPlayer();
    let mx = 0, mz = 0;
    if (d < want - 1.5) { mx -= Math.sin(a); mz -= Math.cos(a); }
    else if (d > want + 1.5) { mx += Math.sin(a); mz += Math.cos(a); }
    mx += Math.cos(a) * this.orbit * 0.6;
    mz -= Math.sin(a) * this.orbit * 0.6;
    const l = Math.hypot(mx, mz) || 1;
    this.pos.x += (mx / l) * this.speed * dt;
    this.pos.z += (mz / l) * this.speed * dt;
  }

  handPos() {
    const v = new THREE.Vector3();
    this.hands[1].getWorldPosition(v);
    return v;
  }

  animate(dt) {
    const t = this.animT;
    this.float.position.y = 0.9 + Math.sin(t * 2) * 0.25;
    this.float.rotation.z = Math.sin(t * 1.3) * 0.08;
    const raise = this.state === 'attack' && this.stateT < this.atk.windup ? this.tele : 0;
    this.hands[0].rotation.x = -0.4 + Math.sin(t * 3) * 0.2 - raise * 1.5;
    this.hands[1].rotation.x = -0.4 + Math.sin(t * 3 + 1) * 0.2 - raise * 2;
    this.jaw.scale.y = 1 + raise * 1.8 + (Math.sin(t * 9) > 0.9 ? 0.6 : 0);
    if (Math.random() < dt * 6) this.game.fx.souls.emit(this.pos.clone().setY(this.float.position.y + 0.4), 1, { speed: 0.3, up: -0.5, color: 0x1a8050, life: 1 });
  }
}
