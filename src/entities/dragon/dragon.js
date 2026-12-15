import * as THREE from 'three';
import { Enemy } from '../enemy.js';
import { buildDragonRig, BONE_NAMES } from './rig.js';
import { getSource } from '../../engine/assets.js';
import { ARENA_RADIUS } from '../../world/arena.js';
import { angleDiff, dampAngle, clamp, rand, pick, smooth, lerp } from '../../utils.js';
import { ease, easeIn, easeOut, orbit } from '../../game/cinematic.js';

/**
 * VHORGRATH, THE CINDER WYRM — a ten-metre dragon of scorched red scale.
 *
 * Three phases:
 *   I   (100-70%)  on the ground: bite strings, claw swipes, a full-circle tail whip, sweeping fire breath,
 *                  wing buffets and charges.
 *   II  (70-35%)   takes to the sky between ground bouts: strafing fire runs, fireball volleys, and a
 *                  dive-bomb that leaves it stunned and vulnerable when it crashes down.
 *   III (35-0%)    enraged: magma veins, faster chained combos, an expanding inferno nova, meteor rain.
 * Breaking its poise drops it to the ground: CLEAVE near its head for a slow-motion execution.
 * Every phase change, the execution and the death are cinematics (see game/cinematic.js).
 *
 * The model is a static CC0 sculpt; rig.js gives it a skeleton and everything here is procedural animation.
 */

const SCALE = 3.0;
const PIVOT_Y = 4.4;               // body pivot height (metres) for pitch / roll in flight
const NECK = ['neck1', 'neck2', 'neck3', 'head'];
const NECK_FIX = [-0.4, -0.45, -0.4, -0.3]; // turns the sculpt's sideways-looking head to face forward
const NECK_YW = [0.18, 0.24, 0.26, 0.32];
const NECK_PW = [0.22, 0.26, 0.26, 0.26];
const TAIL = ['tail1', 'tail2', 'tail3', 'tail4', 'tail5'];

const DEF = { neckYaw: 0, neckPitch: 0, jaw: 0, wingBase: -0.35, wingAmp: 0.04, rear: 0, tailYaw: 0, tailLift: 0,
  legFL: 0, legFR: 0, legBL: 0, legBR: 0, crouch: 0, bank: 0, pitch: 0, look: 1, legsFly: 0 };

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _ax = new THREE.Vector3();

export class Dragon extends Enemy {
  static isDragon = true;

  constructor(game, x, z) {
    super(game, x, z, { name: 'VHORGRATH, THE CINDER WYRM', hp: 5600, radius: 3.3, speed: 4.6, mass: 90, height: 10, poise: 760, boss: true, riseTime: 0 });
    this.slainTitle = 'THE CINDER WYRM IS SLAIN';
    this.cinematicDeath = true;   // the death cinematic announces it
    this.subtitle = 'The last god-eater. Its fire remembers your name.';
    this.model.position.y = 0;
    this.phase = 1;
    this.mode = 'intro';
    this.state = 'spawn';       // untargetable until it lands
    this.alt = 0;
    this.act = null;
    this.queue = [];
    this.cool = 2;
    this.flyCd = 16;
    this.vulnT = 0;
    this.invulnerable = true;
    this.untargetable = true;
    this.noCollide = true;
    this.walk = 0;
    this.walkPh = 0;
    this.flapPh = 0;
    this.flapHz = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.balls = [];
    this.lastAct = '';
    this.P = { ...DEF };
    this.T = { ...DEF };
    this.rate = 7;
    this.veins = { value: 0 };
    this.timeU = { value: 0 };
    this.veinTarget = 0;
    this.camFocusY = 5;
    this.head = new THREE.Vector3();
    this.mouthW = new THREE.Vector3();
    this.mouthDir = new THREE.Vector3(0, 0, 1);
    this.chest = new THREE.Vector3();
    this.tailTip = new THREE.Vector3();
    this.light = game.fireLight;
    this.breathing = 0;
    this.heat = 0;
    this._prevFlap = 0;
    this._prevStep = 0;
  }

  // ---------------------------------------------------------------------------------------------
  build() {
    const src = getSource('dragon');
    let srcMesh = null;
    src?.traverse((o) => { if (o.isMesh && !srcMesh) srcMesh = o; });
    this.pivot = new THREE.Group();
    this.pivot.position.y = PIVOT_Y;
    this.model.add(this.pivot);
    if (!srcMesh) { this._buildFallback(); return; }
    const rig = buildDragonRig(srcMesh, SCALE);
    rig.root.position.y = -PIVOT_Y;
    this.pivot.add(rig.root);
    this.rig = rig;
    this.B = rig.bones;
    const m = rig.material;
    m.roughness = 0.62;
    if (!m.emissive) m.emissive = new THREE.Color(0);
    if (m.map) m.emissiveMap = m.map;
    // magma veins glowing through the creases of the scales + a hot rim so the silhouette reads at night
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uVein = this.veins;
      sh.uniforms.uTime = this.timeU;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uVein;\nuniform float uTime;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          { float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            float crack = smoothstep(0.03, 0.004, lum);
            float pulse = 0.55 + 0.45 * sin(uTime * 3.2 + vViewPosition.y * 0.7 + vViewPosition.x * 0.45);
            totalEmissiveRadiance += vec3(1.0, 0.28, 0.04) * crack * pulse * uVein * 2.2;
            float fr = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 3.0);
            totalEmissiveRadiance += vec3(0.6, 0.14, 0.05) * fr * (0.2 + uVein * 0.5); }`);
    };
    m.customProgramCacheKey = () => 'wyrm';
    m.needsUpdate = true;
    this.bodyMats.push(m);
    // the mouth: where breath and fireballs come from
    this.mouth = new THREE.Object3D();
    this.mouth.position.set(0.5, -0.2, 0.05);
    this.B.head.add(this.mouth);
    this.tailEnd = new THREE.Object3D();
    this.tailEnd.position.set(0.15, 0.45, -0.05);
    this.B.tail5.add(this.tailEnd);
  }

  /** If the model failed to load: a crude dark silhouette so the fight still works. */
  _buildFallback() {
    const mat = this.mat(0x3a0d08, { roughness: 0.7 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), mat);
    body.scale.set(1, 0.8, 1.8);
    body.position.y = 0;
    this.pivot.add(body);
    const headM = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.6, 8), mat);
    headM.rotation.x = Math.PI / 2;
    headM.position.set(0, 2.6, 4.6);
    this.pivot.add(headM);
    this.mouth = new THREE.Object3D();
    this.mouth.position.set(0, 2.4, 6);
    this.pivot.add(this.mouth);
    this.tailEnd = new THREE.Object3D();
    this.tailEnd.position.set(0, -2, -8);
    this.pivot.add(this.tailEnd);
  }

  // ---------------------------------------------------------------------------------------------
  // Helpers

  get g() { return this.game; }
  get pl() { return this.game.player; }

  angTo(x, z) { return Math.atan2(x - this.pos.x, z - this.pos.z); }

  /** Ground point in front of the jaws (for bites / execution framing). */
  headGround(out = new THREE.Vector3()) { return out.set(this.head.x, 0, this.head.z); }

  startAct(name, opts = {}) {
    const fn = this['act_' + name];
    if (!fn) return;
    this.act = { name, t: 0, step: 0, fn, hit: false, ...opts };
    this.lastAct = name;
    this.tele = 0;
  }

  endAct() {
    this.act = null;
    this.tele = 0;
    this.rate = 7;
    if (this.queue.length) { const n = this.queue.shift(); this.startAct(n, { chained: true }); return; }
    this.cool = this.phase === 3 ? rand(0.25, 0.6) : this.phase === 2 ? rand(0.5, 1.0) : rand(0.7, 1.3);
  }

  facePlayer(dt, rate = 5) { this.yaw = dampAngle(this.yaw, this.angleToPlayer(), rate, dt); }

  /** Is the player inside the circle at (x,z)? */
  near(x, z, r) { return !this.pl.dead && Math.hypot(this.pl.pos.x - x, this.pl.pos.z - z) < r + 0.35; }

  hurt(dmg, fromX, fromZ, knock) { return this.pl.takeDamage(dmg * (this.phase === 3 ? 1.12 : 1), fromX, fromZ, knock); }

  // ---------------------------------------------------------------------------------------------
  update(dt) {
    const g = this.game;
    this.stateT += dt;
    this.animT += dt;
    this.timeU.value = this.animT;
    this.flash = Math.max(0, this.flash - dt * 6);
    this.vulnT = Math.max(0, this.vulnT - dt);
    Object.assign(this.T, DEF);
    this.rate = this.act?.rate || 7;
    this.breathing = 0;

    if (this.mode === 'intro') this._intro(dt);
    else if (this.mode === 'dying') this._dying(dt);
    else if (this.mode === 'stagger') this._stagger(dt);
    else if (this.mode === 'cine') { if (this.act) { this.act.t += dt; this.act.fn.call(this, this.act, dt); } }
    else {
      this._checkPhase();
      if (this.act) {
        const a = this.act;
        const sp = this.phase === 3 ? 1.22 : 1;
        a.t += dt * sp;
        a.fn.call(this, a, dt * sp);
      } else if (this.mode === 'air') this._airIdle(dt);
      else this._groundIdle(dt);
    }

    // knockback barely moves it; stay inside the world while on the ground
    if (this.mode !== 'intro' && this.mode !== 'air') {
      const r = Math.hypot(this.pos.x, this.pos.z), max = ARENA_RADIUS - this.radius;
      if (r > max) { this.pos.x *= max / r; this.pos.z *= max / r; }
    }
    this.untargetable = this.mode === 'intro' || this.mode === 'cine' || this.alt > 3.2 || this.dead;
    this.noCollide = this.untargetable;
    this.camFocusY = clamp(this.alt * 0.85 + 4.5, 4.5, 20);
    this.mesh.rotation.y = this.yaw;
    this._pose(dt);
    this._fx(dt);
    this._applyVisuals();
  }

  _applyVisuals() {
    const f = this.flash * 0.9, t = this.tele * 0.7 + (this.vulnT > 0 ? 0.15 + Math.sin(this.animT * 12) * 0.1 : 0);
    for (const m of this.bodyMats) m.emissive.setRGB(f + t, f * 0.75 + t * 0.25, f * 0.6);
    this.veins.value += ((this.phase === 3 ? 1 : this.veinTarget) - this.veins.value) * 0.03;
  }

  // ---------------------------------------------------------------------------------------------
  // Pose: targets (this.T) are set by the behaviour every frame, damped into this.P, then written to the bones.

  _pose(dt) {
    const P = this.P, T = this.T;
    const k = 1 - Math.exp(-this.rate * dt);
    for (const key in T) P[key] += (T[key] - P[key]) * k;

    // head tracking
    const pl = this.pl;
    const d = this.distToPlayer();
    const wantYaw = clamp(angleDiff(this.yaw, this.angleToPlayer()), -1.15, 1.15);
    const headY = this.alt + 7.5 - P.crouch * 2;
    const wantPitch = clamp(Math.atan2(headY - 1.5, Math.max(2, d - 2)) - 0.45, -0.3, 0.75);
    this.lookYaw += (wantYaw - this.lookYaw) * (1 - Math.exp(-4 * dt));
    this.lookPitch += (wantPitch - this.lookPitch) * (1 - Math.exp(-3 * dt));

    // gait / flight cycles
    this.walkPh += dt * (2.2 + this.walk * 3.2);
    this.flapPh += dt * Math.PI * 2 * this.flapHz;
    const flapS = Math.sin(this.flapPh);
    // wingbeat sound at the top of each stroke
    if (this.flapHz > 0.2 && this._prevFlap > 0 && Math.cos(this.flapPh) <= 0 && Math.cos(this.flapPh - dt * Math.PI * 2 * this.flapHz) > 0) {
      g_flap(this, P.wingAmp);
    }
    this._prevFlap = this.flapHz;

    this.pivot.position.y = PIVOT_Y + this.alt - P.crouch;
    this.pivot.rotation.set(P.pitch, 0, P.bank);
    if (!this.B) return;
    const B = this.B;
    for (const n of BONE_NAMES) B[n].quaternion.identity();

    const t = this.animT;
    const breath = Math.sin(t * 1.7);
    const walk = this.walk, ws = Math.sin(this.walkPh);
    B.hips.rotation.set(P.rear + breath * 0.012, ws * 0.03 * walk, 0);
    B.spine.rotation.x = -P.rear * 0.25 + breath * 0.015;
    B.chest.rotation.x = -P.rear * 0.15 + breath * 0.02;

    // wings: base angle + flap, with the outer joints lagging behind for a whip-like stroke
    const wL = P.wingBase + flapS * P.wingAmp + breath * 0.025;
    const lag1 = Math.sin(this.flapPh - 0.9) * P.wingAmp * 0.45;
    const lag2 = Math.sin(this.flapPh - 1.6) * P.wingAmp * 0.35;
    B.wingL1.rotation.z = wL;
    B.wingR1.rotation.z = -wL;
    B.wingL2.rotation.z = lag1;
    B.wingR2.rotation.z = -lag1;
    B.wingL3.rotation.z = lag2;
    B.wingR3.rotation.z = -lag2;

    // legs: walk cycle (diagonal pairs) + manual lifts, tucked back in flight
    const fly = P.legsFly;
    B.legFL.rotation.x = ws * 0.42 * walk + P.legFL + fly * 0.7;
    B.legBR.rotation.x = ws * 0.42 * walk + P.legBR + fly * 0.9;
    B.legFR.rotation.x = -ws * 0.42 * walk + P.legFR + fly * 0.7;
    B.legBL.rotation.x = -ws * 0.42 * walk + P.legBL + fly * 0.9;
    if (walk > 0.3 && Math.sign(ws) !== Math.sign(this._prevStep) && this.alt < 0.5) {
      this.game.audio.stomp?.(1.6);
      if (d < 22) this.game.shake(0.07 * walk);
      this.game.fx.dust.emit(_v.set(this.pos.x, 0.3, this.pos.z), 6, { speed: 3, up: 1, color: 0x2a2220, life: 0.8, spread: 4 });
    }
    this._prevStep = ws;

    // tail: idle sway + steering
    for (let i = 0; i < TAIL.length; i++) {
      const w = (i + 1) / TAIL.length;
      B[TAIL[i]].rotation.y = P.tailYaw * (0.3 + w * 0.5) + Math.sin(t * 1.3 - i * 0.7) * 0.07 * (1 + walk * 1.5);
      B[TAIL[i]].rotation.x = P.tailLift * 0.35 + Math.sin(t * 0.9 - i * 0.5) * 0.02;
    }

    // neck: corrective rest rotation, then pitch / yaw in the body frame
    for (let i = 0; i < 4; i++) B[NECK[i]].rotation.set(0, NECK_FIX[i], 0);
    const yaw = clamp(P.neckYaw + this.lookYaw * P.look, -1.4, 1.4);
    const pitch = P.neckPitch + this.lookPitch * P.look + breath * 0.015;
    const space = this.rig.root;
    for (let i = 0; i < 4; i++) {
      rotIn(B[NECK[i]], space, 1, 0, 0, pitch * NECK_PW[i]);
      rotIn(B[NECK[i]], space, 0, 1, 0, yaw * NECK_YW[i]);
    }
    B.jaw.rotation.z = -0.62 * clamp(P.jaw + (this.mode === 'air' ? 0.05 : 0), 0, 1.15);

    this.mesh.updateMatrixWorld(true);
    B.head.getWorldPosition(this.head);
    this.mouth.getWorldPosition(this.mouthW);
    this.mouthDir.subVectors(this.mouthW, this.head).normalize();
    B.chest.getWorldPosition(this.chest);
    this.tailEnd.getWorldPosition(this.tailTip);
  }

  // ---------------------------------------------------------------------------------------------
  // Ambient effects: smoke from the nostrils, embers, the mouth light

  _fx(dt) {
    const g = this.game;
    if (this.mode === 'dying' && this.stateT > 6) { this.light.intensity *= 0.95; return; }
    // mouth glow (one shared light, created at startup so no shader recompiles)
    const glow = this.breathing > 0 ? 22 + Math.random() * 10 : (this.tele > 0 && this.act?.name === 'breath' ? this.tele * 14 : 2 + this.veins.value * 4);
    this.light.position.copy(this.mouthW).addScaledVector(this.mouthDir, 1.2);
    this.light.intensity += (glow - this.light.intensity) * Math.min(1, dt * 12);
    this.light.distance = 26;
    if (Math.random() < dt * (3 + this.veins.value * 10)) {
      g.smoke.emit(this.mouthW, _v.copy(this.mouthDir).multiplyScalar(1.5).setY(1.2), 1, { size: 1.4, life: 1.6, spread: 0.3, jitter: 0.4 });
    }
    if (this.veins.value > 0.3 && Math.random() < dt * 20) {
      g.fx.embers.emit(_v.set(this.pos.x + rand(-3, 3), this.alt + rand(2, 7), this.pos.z + rand(-3, 3)), 1, { speed: 1, up: 2, color: 0xff5a10, life: 1 });
    }
    this.heat += ((this.breathing > 0 ? 1 : 0) - this.heat) * Math.min(1, dt * 4);
    g.heat = Math.max(g.heat || 0, this.heat * clamp(1 - (this.distToPlayer() - 6) / 30, 0.3, 1));
    this._updateBalls(dt);
  }

  // ---------------------------------------------------------------------------------------------
  // Intro: flies in over the warrior, banks around and lands with a roar (camera: cinematicIntro())

  /** Pick the flight path. `land` is the landing point. */
  setupIntro(land) {
    const pl = this.pl;
    const f = new THREE.Vector3(land.x - pl.pos.x, 0, land.z - pl.pos.z).normalize();
    const s = new THREE.Vector3(-f.z, 0, f.x);
    const P = (base, df, ds, y) => new THREE.Vector3(base.x + f.x * df + s.x * ds, y, base.z + f.z * df + s.z * ds);
    const p0 = pl.pos.clone();
    this.land = land.clone();
    this.path = new THREE.CatmullRomCurve3([
      P(p0, 120, 40, 40), P(p0, 55, 12, 24), P(p0, 4, -2, 15), P(p0, -30, -20, 20),
      P(p0, -14, -42, 22), P(land, -4, -26, 16), P(land, -2, -9, 7.5),
    ], false, 'centripetal', 0.5);
    this.introT = 0;
    this.pos.copy(this.path.getPointAt(0)).setY(0);
    this.alt = 40;
  }

  _intro(dt) {
    const g = this.game;
    this.introT += dt;
    const t = this.introT;
    const FLY = 6.2, FLARE = 1.3;
    this.T.look = 0.4;
    if (t < FLY) {
      const u = easeOut(Math.min(1, t / FLY) * 0.92 + 0.08) * 1.0;
      const k = Math.min(1, t / FLY);
      const uu = Math.min(1, 0.04 + k * 0.96);
      const p = this.path.getPointAt(uu), p2 = this.path.getPointAt(Math.min(1, uu + 0.01));
      const prevYaw = this.yaw;
      this.pos.set(p.x, 0, p.z);
      this.alt = p.y;
      if (p2.distanceTo(p) > 1e-3) this.yaw = Math.atan2(p2.x - p.x, p2.z - p.z);
      const turn = angleDiff(prevYaw, this.yaw) / Math.max(dt, 1e-3);
      this.T.bank = clamp(-turn * 0.35, -0.7, 0.7);
      this.T.pitch = clamp(-(p2.y - p.y) * 2.5, -0.35, 0.35);
      this.flapHz = 0.9;
      this.T.wingBase = 0.1; this.T.wingAmp = 0.8; this.T.legsFly = 1; this.T.tailLift = 0.4;
      void u;
      if (!this._introRoar && t > 2.9) { this._introRoar = true; g.audio.dragonRoar(1, 2.8); g.shake(0.4); }
    } else if (t < FLY + FLARE) {
      // flare: wings beat hard, the body rears and it drops onto the ground
      const k = (t - FLY) / FLARE;
      const from = this.path.getPointAt(1);
      this.pos.x = lerp(from.x, this.land.x, easeOut(k));
      this.pos.z = lerp(from.z, this.land.z, easeOut(k));
      this.alt = lerp(from.y, 0, easeIn(k));
      this.yaw = dampAngle(this.yaw, this.angleToPlayer(), 3, dt);
      this.flapHz = 1.5;
      this.T.wingBase = 0.15; this.T.wingAmp = 0.95; this.T.pitch = -0.4 * (1 - k * 0.6); this.T.rear = -0.25;
      this.T.legsFly = 1 - k; this.T.tailLift = 0.2;
      this.rate = 5;
      if (Math.random() < 0.6) g.fx.dust.emit(_v.set(this.pos.x, 0.4, this.pos.z), 6, { speed: 14 * k, up: 1, color: 0x2e2420, life: 1.2, spread: 8 });
    } else {
      if (!this._landed) {
        this._landed = true;
        this.alt = 0;
        this.flapHz = 0;
        this.P.pitch = 0;
        this.P.crouch = 1.3;
        g.shake(1.1);
        g.audio.slam();
        g.audio.stomp?.(2);
        g._shockwave(this.pos.x, this.pos.z, 14, 0xff6a20);
        g.fx.dust.emit(_v.set(this.pos.x, 0.5, this.pos.z), 120, { speed: 22, up: 2, color: 0x2e2420, life: 1.8, spread: 6 });
        g.flash(0.25);
        if (this.near(this.pos.x, this.pos.z, 12)) this.pl.knock.set(0, 0, 0);
      }
      const k = t - FLY - FLARE;
      this.yaw = dampAngle(this.yaw, this.angleToPlayer(), 2, dt);
      // roar
      if (k > 0.35 && !this._roared) { this._roared = true; g.audio.dragonRoar(1.4, 3.2); g.rumble = 2.4; g.arena.lightning(1.4); }
      if (k > 0.35 && k < 3.2) {
        this.T.rear = -0.35; this.T.neckPitch = -0.55; this.T.jaw = 1.05; this.T.wingBase = 0.35; this.T.wingAmp = 0.1; this.flapHz = 2.5;
        this.T.look = 0.3;
        if (Math.random() < 0.5) g.smoke.emit(this.mouthW, _v.copy(this.mouthDir).multiplyScalar(6), 1, { size: 1.8, life: 1.2, spread: 0.4 });
      } else this.flapHz = 0;
      if (k > 3.6) this.finishIntro();
    }
  }

  finishIntro() {
    const g = this.game;
    if (this.mode !== 'intro') return;
    if (this.land) { this.pos.set(this.land.x, 0, this.land.z); }
    this.alt = 0;
    this.flapHz = 0;
    this.mode = 'ground';
    this.state = 'chase';
    this.invulnerable = false;
    this.cool = 1.2;
    this.yaw = this.angleToPlayer();
    g.hud.showBoss(this);
  }

  // ---------------------------------------------------------------------------------------------
  // Ground behaviour

  _groundIdle(dt) {
    const d = this.distToPlayer();
    this.cool -= dt;
    this.flyCd -= dt;
    this.flapHz = 0;
    if (this.vulnT > 0) {
      // stunned after a crash landing: head on the ground, wide open
      this.T.crouch = 1.9; this.T.rear = 0.15; this.T.neckPitch = 1.05; this.T.jaw = 0.35; this.T.wingBase = -0.9; this.T.look = 0.2;
      this.walk = Math.max(0, this.walk - dt * 3);
      return;
    }
    this.facePlayer(dt, 2.2);
    const want = d > 9 ? 1 : 0;
    this.walk += (want - this.walk) * Math.min(1, dt * 3);
    if (this.walk > 0.05) this.moveForward(this.speed * (this.phase === 3 ? 1.35 : 1) * this.walk, dt);
    this.T.neckPitch = 0.05;
    this.T.jaw = 0.08 + Math.max(0, Math.sin(this.animT * 0.8)) * 0.1;
    if (this.cool <= 0 && !this.pl.dead) this._choose(d);
  }

  _choose(d) {
    const ph = this.phase;
    if (ph >= 2 && this.flyCd <= 0) { this.startAct('takeoff'); return; }
    const opts = [];
    const behind = Math.abs(angleDiff(this.yaw, this.angleToPlayer())) > 1.5;
    if (d < 10) opts.push(['bite', 3], ['claw', 2.5], ['tail', behind ? 5 : 1.5], ['buffet', 0.8], ['hopback', 1.4]);
    else if (d < 18) opts.push(['breath', 3], ['charge', 1.6], ['bite', 1.2], ['buffet', 1]);
    else opts.push(['breath', 2], ['charge', 3]);
    if (ph === 3) opts.push(['nova', 1.6], ['meteor', d > 8 ? 1.6 : 0.8]);
    if (ph >= 2 && d > 8) opts.push(['breath', 1]);
    const pool = opts.filter(([n]) => n !== this.lastAct || n === 'bite');
    let total = pool.reduce((s, [, w]) => s + w, 0), r = Math.random() * total, name = pool[0][0];
    for (const [n, w] of pool) { r -= w; if (r <= 0) { name = n; break; } }
    // combo strings
    this.queue = [];
    if (name === 'bite') {
      this.startAct('bite', { n: 0, of: ph === 3 ? 4 : 3 });
      if (ph === 3 && Math.random() < 0.6) this.queue.push(pick(['tail', 'breath']));
      return;
    }
    if (name === 'claw') {
      this.startAct('claw', { side: 1 });
      this.queue.push('claw2');
      if (ph >= 2 && Math.random() < 0.5) this.queue.push(ph === 3 ? 'breath' : 'tail');
      return;
    }
    if (name === 'tail' && ph === 3 && Math.random() < 0.5) this.queue.push('bite');
    if (name === 'hopback') this.queue.push(ph === 1 || Math.random() < 0.6 ? 'breath' : 'charge');
    if (name === 'charge' && ph >= 2 && Math.random() < 0.5) this.queue.push('tail');
    this.startAct(name);
  }

  _checkPhase() {
    const g = this.game;
    if (this.mode !== 'ground' || this.dead) return;
    const f = this.hp / this.maxHp;
    if (this.phase === 1 && f <= 0.7) {
      this.phase = 2;
      this.queue = [];
      this.act = null;
      this.vulnT = 0;
      g.cinePhase2(this);
    } else if (this.phase === 2 && f <= 0.35) {
      this.phase = 3;
      this.queue = [];
      this.act = null;
      this.vulnT = 0;
      this.speed = 5.6;
      this.flyCd = 26;
      g.cinePhase3(this);
    }
  }

  // ---- acts --------------------------------------------------------------------------------------
  // Each act is a function of its clock (a.t), called every frame until it calls endAct().

  /** One lunging bite; repeats `of` times as a string (last one is a heavier snap). */
  act_bite(a, dt) {
    const g = this.game;
    const last = a.n === a.of - 1;
    const wind = a.n === 0 ? 0.55 : 0.32;
    const T = this.T;
    if (a.t < wind) {
      this.facePlayer(dt, 6);
      this.tele = a.t / wind;
      T.neckPitch = -0.35; T.jaw = 0.55; T.rear = -0.12; T.crouch = 0.3; T.look = 0.6;
      if (!a.snd) { a.snd = true; g.audio.growl(0.45); }
    } else if (a.t < wind + 0.24) {
      this.tele = 0;
      this.rate = 20;
      const d = this.distToPlayer();
      if (d > 5) this.moveForward(last ? 18 : 14, dt);
      T.neckPitch = 0.55; T.jaw = a.t < wind + 0.11 ? 1.1 : 0; T.rear = 0.12; T.look = 0.8;
      if (!a.hit && a.t > wind + 0.08) {
        if (Math.hypot(this.mouthW.x - this.pl.pos.x, this.mouthW.z - this.pl.pos.z) < (last ? 3.3 : 2.8)) {
          a.hit = this.hurt(last ? 26 : 18, this.pos.x, this.pos.z, last ? 18 : 10) || true;
        }
      }
      if (!a.snap && a.t > wind + 0.11) {
        a.snap = true;
        g.audio.hit(true);
        g.shake(last ? 0.4 : 0.2);
        g.camRig.kick(last ? 4 : 2);
      }
    } else if (a.t < wind + 0.24 + (last ? 0.7 : 0.18)) {
      T.neckPitch = 0.2; T.jaw = 0.1;
    } else {
      if (!last) { this.startAct('bite', { n: a.n + 1, of: a.of, chained: true }); return; }
      this.endAct();
    }
  }

  /** Rear up on the hind legs and rake a foreleg through the ground. */
  act_claw(a, dt) { this._claw(a, dt, 1); }
  act_claw2(a, dt) { this._claw(a, dt, -1); }

  _claw(a, dt, side) {
    const g = this.game;
    const T = this.T;
    const W = a.chained ? 0.45 : 0.6;
    const leg = side > 0 ? 'legFL' : 'legFR';
    if (a.t < W) {
      this.facePlayer(dt, 4);
      this.yaw += side * 0.5 * dt;
      this.tele = a.t / W;
      T.rear = -0.38; T[leg] = -1.5; T.neckPitch = -0.2; T.jaw = 0.4; T.wingBase = 0.1;
      if (!a.snd) { a.snd = true; g.audio.growl(0.4); g.audio.wingFlap(0.5); }
    } else if (a.t < W + 0.22) {
      this.rate = 16;
      this.tele = 0;
      this.yaw -= side * 2.4 * dt;
      this.moveForward(6, dt);
      T.rear = 0.1; T[leg] = -0.2; T.neckPitch = 0.3; T.jaw = 0.8;
      if (!a.hit) {
        a.hit = true;
        const fx = this.pos.x + Math.sin(this.yaw) * 6 + Math.cos(this.yaw) * side * 1.5;
        const fz = this.pos.z + Math.cos(this.yaw) * 6 - Math.sin(this.yaw) * side * 1.5;
        const d = this.distToPlayer();
        if (d < 9.5 && Math.abs(angleDiff(this.yaw, this.angleToPlayer())) < 1.0) this.hurt(24, this.pos.x, this.pos.z, 16);
        g.shake(0.45);
        g.audio.slam();
        g._shockwave(fx, fz, 4, 0xff5a20);
        g.fx.dust.emit(_v.set(fx, 0.4, fz), 40, { speed: 10, up: 2, color: 0x2e2420, life: 1, spread: 2 });
        for (let i = 0; i < 3; i++) g.fx.embers.emit(_v.set(fx, 0.3, fz), 10, { speed: 8, up: 5, color: 0xff6a20, life: 0.6, spread: 2 });
      }
    } else if (a.t > W + 0.75) this.endAct();
  }

  /** Telegraphed full-circle tail whip. */
  act_tail(a, dt) {
    const g = this.game;
    const T = this.T;
    if (a.t < 0.75) {
      if (!a.ring) {
        a.ring = g.addHazard({ x: this.pos.x, z: this.pos.z, radius: 11.5, delay: 0.75, dmg: 0, color: 0xff2a00, visualOnly: true });
        g.audio.growl(0.4);
      }
      this.tele = a.t / 0.75;
      this.yaw += 1.1 * dt;          // wind up by turning the other way
      T.crouch = 0.5; T.tailLift = 0.5; T.tailYaw = 0.8; T.neckPitch = 0.2; T.wingBase = -0.6; T.look = 0.4;
    } else if (a.t < 1.45) {
      this.tele = 0;
      this.rate = 14;
      if (!a.go) { a.go = true; g.audio.swing(true); g.audio.wingFlap(0.6); g.camRig.kick(5); a.prev = this.yaw + Math.PI; }
      const spin = -9.5 * dt;
      this.yaw += spin;
      T.crouch = 0.4; T.tailLift = 0.15; T.tailYaw = -0.9; T.look = 0;
      const tailDir = this.yaw + Math.PI;
      const pd = this.distToPlayer();
      if (!a.hit && pd < 12 && pd > 1 && Math.abs(angleDiff(tailDir, this.angleToPlayer())) < 0.55) {
        a.hit = this.hurt(26, this.pos.x, this.pos.z, 24) || true;
        if (a.hit) { g.shake(0.6); g.audio.hit(true); }
      }
      g.fx.dust.emit(_v.set(this.tailTip.x, 0.4, this.tailTip.z), 3, { speed: 4, up: 1, color: 0x2e2420, life: 0.7, spread: 1 });
    } else if (a.t > 2.1) this.endAct();
    else { T.crouch = 0.2; T.tailYaw = -0.3; }
  }

  /** Rear back, inhale, then sweep a torrent of fire across the arena. */
  act_breath(a, dt) {
    const g = this.game;
    const T = this.T;
    const W = 1.15, B = 2.6;
    if (a.t < W) {
      if (!a.snd) {
        a.snd = true;
        g.audio.fireInhale(1.0);
        g.camRig.beat({ dist: 3.5, height: -1.6, side: 2.6, fov: 9, lookY: 2.2 }, W + B + 0.4, 1.6);
        // aim the sweep so it crosses the player
        a.dir = Math.random() < 0.5 ? 1 : -1;
      }
      this.facePlayer(dt, 3);
      this.tele = a.t / W;
      T.rear = -0.32; T.neckPitch = -0.55; T.jaw = 0.35; T.crouch = 0; T.look = 0; T.neckYaw = -a.dir * 0.75 * this.tele + this.lookYaw * (1 - this.tele);
      // embers sucked into the maw
      if (Math.random() < 0.7) {
        const o = _v.copy(this.mouthW).add(_w.set(rand(-5, 5), rand(-3, 3), rand(-5, 5)));
        g.fx.embers.emit(o, 1, { speed: 0.5, up: 0, color: 0xffa040, life: 0.4, dir: _w.subVectors(this.mouthW, o).multiplyScalar(0.25) });
      }
    } else if (a.t < W + B) {
      const k = (a.t - W) / B;
      if (!a.fire) { a.fire = true; g.audio.fireBreath(B); g.audio.dragonRoar(0.6, B); g.shake(0.3); }
      this.tele = 0;
      this.breathing = 1;
      this.rate = 6;
      T.rear = -0.1; T.neckPitch = 0.42; T.jaw = 1.1; T.look = 0;
      T.neckYaw = a.dir * lerp(-0.85, 0.85, smooth(k));
      this.yaw = dampAngle(this.yaw, this.angleToPlayer(), 0.6, dt);
      this._breathe(dt, 34, 1);
    } else if (a.t < W + B + 0.8) {
      T.neckPitch = 0.1; T.jaw = 0.2;
      if (Math.random() < 0.5) g.smoke.emit(this.mouthW, _w.copy(this.mouthDir).multiplyScalar(3), 1, { size: 2, life: 1.5, spread: 0.5 });
    } else this.endAct();
  }

  /**
   * The torrent: fire particles + damage along the stream + burning ground where it lands.
   * `speed` m/s of the flames, `width` scale.
   */
  _breathe(dt, speed, width) {
    const g = this.game;
    const dir = this.mouthDir;
    const o = this.mouthW;
    const n = Math.ceil(dt * 260);
    for (let i = 0; i < n; i++) {
      g.flames.emit(o, _v.copy(dir).multiplyScalar(speed * rand(0.75, 1.1)), 1, { size: 1.6 * width, life: rand(0.55, 0.8), spread: 0.4, jitter: 2.4 * width });
    }
    if (Math.random() < dt * 30) g.smoke.emit(_v.copy(o).addScaledVector(dir, 6), _w.copy(dir).multiplyScalar(speed * 0.4).setY(3), 1, { size: 3, life: 1.6, spread: 2, jitter: 1.5 });
    // where the stream meets the ground (or its reach)
    let reach = 17;
    if (dir.y < -0.05) reach = Math.min(reach, o.y / -dir.y);
    const gx = o.x + dir.x * reach, gz = o.z + dir.z * reach;
    // damage along the stream (capsule from the mouth to the landing point, projected on the ground)
    const pl = this.pl;
    const sx = o.x, sz = o.z, ex = gx - sx, ez = gz - sz;
    const l2 = ex * ex + ez * ez || 1;
    const tt = clamp(((pl.pos.x - sx) * ex + (pl.pos.z - sz) * ez) / l2, 0, 1);
    const cx = sx + ex * tt, cz = sz + ez * tt;
    const r = (1.0 + tt * 2.6) * width;
    // high above the ground the stream can't reach a man: only its lower part burns
    const sy = o.y + dir.y * reach * tt;
    if (sy < 5 && Math.hypot(pl.pos.x - cx, pl.pos.z - cz) < r) this.hurt(9, cx, cz, 4);
    this._patchT = (this._patchT || 0) - dt;
    if (this._patchT <= 0 && reach < 17.5) {
      this._patchT = 0.16;
      g.addFirePatch({ x: gx + rand(-0.8, 0.8), z: gz + rand(-0.8, 0.8), radius: 2.2 * width, dur: this.phase === 3 ? 6 : 4.5, dmg: 7 });
    }
  }

  /** Rear up and beat the wings: gusts hurl the warrior back. */
  act_buffet(a, dt) {
    const g = this.game;
    const T = this.T;
    if (a.t < 0.55) {
      this.facePlayer(dt, 3);
      this.tele = a.t / 0.55;
      T.rear = -0.42; T.wingBase = 0.45; T.wingAmp = 0.05; T.neckPitch = -0.3; T.jaw = 0.5;
      if (!a.snd) { a.snd = true; g.audio.growl(0.4); }
    } else if (a.t < 2.35) {
      this.tele = 0;
      this.flapHz = 1.7;
      T.rear = -0.35; T.wingBase = 0.05; T.wingAmp = 0.95; T.neckPitch = -0.1; T.jaw = 0.6;
      this.alt = Math.sin(Math.min(1, (a.t - 0.55) / 1.8) * Math.PI) * 1.4;
      const beat = Math.floor((a.t - 0.55) * 1.7);
      if (beat !== a.beat) {
        a.beat = beat;
        g.camRig.kick(2);
        g.shake(0.25);
        const d = this.distToPlayer();
        if (d < 18) {
          const pl = this.pl;
          const nx = (pl.pos.x - this.pos.x) / (d || 1), nz = (pl.pos.z - this.pos.z) / (d || 1);
          pl.knock.x += nx * 16 * (1 - d / 22); pl.knock.z += nz * 16 * (1 - d / 22);
          if (d < 9) this.hurt(6, this.pos.x, this.pos.z, 8);
        }
        for (let i = 0; i < 24; i++) {
          const ang = (i / 24) * Math.PI * 2;
          g.fx.dust.emit(_v.set(this.pos.x + Math.sin(ang) * 6, 0.4, this.pos.z + Math.cos(ang) * 6), 1, { speed: 12, up: 1, color: 0x2e2420, life: 1, dir: _w.set(Math.sin(ang), 0, Math.cos(ang)) });
        }
      }
    } else if (a.t < 2.9) {
      this.flapHz = 0;
      this.alt = Math.max(0, this.alt - dt * 6);
      T.rear = 0; T.wingBase = -0.3;
      if (!a.land && this.alt <= 0.01) { a.land = true; g.audio.stomp?.(2); g.shake(0.4); g._shockwave(this.pos.x, this.pos.z, 7, 0xff6a20); }
    } else this.endAct();
  }

  /** A great wingbeat that carries it backwards, out of the warrior's reach. */
  act_hopback(a, dt) {
    const g = this.game;
    const T = this.T;
    this.facePlayer(dt, 4);
    if (a.t < 0.35) {
      T.crouch = 0.8; T.wingBase = 0.5; T.wingAmp = 0.05; T.neckPitch = -0.2;
    } else if (a.t < 1.25) {
      const k = (a.t - 0.35) / 0.9;
      if (!a.go) {
        a.go = true;
        g.audio.wingFlap(1);
        g.audio.growl(0.4);
        for (let i = 0; i < 20; i++) {
          const ang = (i / 20) * Math.PI * 2;
          g.fx.dust.emit(_v.set(this.pos.x + Math.sin(ang) * 5, 0.4, this.pos.z + Math.cos(ang) * 5), 1, { speed: 12, up: 1, color: 0x2e2420, life: 1, dir: _w.set(Math.sin(ang), 0, Math.cos(ang)) });
        }
      }
      this.flapHz = 1.4;
      T.wingBase = 0.1; T.wingAmp = 0.9; T.pitch = -0.2; T.legsFly = 0.6;
      this.alt = Math.sin(k * Math.PI) * 3.2;
      this.moveForward(-15 * (1 - k * 0.5), dt);
    } else if (a.t < 1.6) {
      this.flapHz = 0;
      this.alt = 0;
      if (!a.land) { a.land = true; g.audio.stomp?.(2); g.shake(0.35); g._shockwave(this.pos.x, this.pos.z, 7, 0xff6a20); }
      T.crouch = 0.6;
    } else this.endAct();
  }

  /** Lower the head and stampede. */
  act_charge(a, dt) {
    const g = this.game;
    const T = this.T;
    if (a.t < 0.7) {
      this.facePlayer(dt, 5);
      this.tele = a.t / 0.7;
      T.crouch = 0.8; T.neckPitch = 0.45; T.jaw = 0.6; T.wingBase = -0.7;
      if (!a.snd) { a.snd = true; g.audio.dragonRoar(0.6, 1.2); }
      if (Math.random() < 0.4) g.fx.dust.emit(_v.set(this.pos.x, 0.3, this.pos.z), 3, { speed: 3, up: 1, color: 0x2e2420, life: 0.7, spread: 3 });
    } else if (a.t < 2.0) {
      this.tele = 0;
      this.facePlayer(dt, 1.1);
      this.walk = 1.6;
      T.crouch = 0.5; T.neckPitch = 0.35; T.jaw = 0.8; T.wingBase = -0.5; T.look = 0;
      this.moveForward(18, dt);
      if (!a.hit && this.distToPlayer() < this.radius + 2.2) {
        a.hit = this.hurt(28, this.pos.x, this.pos.z, 24) || true;
        if (a.hit) { g.shake(0.7); g.audio.hit(true); g.camRig.kick(5); }
      }
      if (Math.hypot(this.pos.x, this.pos.z) > ARENA_RADIUS - this.radius - 1 || (a.hit && a.t > 1.2)) a.t = Math.max(a.t, 2.0);
    } else if (a.t < 2.6) {
      this.walk = Math.max(0, this.walk - dt * 4);
      T.rear = -0.15;
    } else { this.walk = 0; this.endAct(); }
  }

  /** Phase III: gathers its fire and releases an expanding ring of flame (roll through it). */
  act_nova(a, dt) {
    const g = this.game;
    const T = this.T;
    if (a.t < 1.3) {
      if (!a.snd) { a.snd = true; g.audio.fireInhale(1.3); g.camRig.beat({ dist: 6, height: 2, fov: 8 }, 3, 2); }
      this.tele = a.t / 1.3;
      T.rear = -0.45; T.wingBase = 0.5; T.neckPitch = -0.6; T.jaw = 0.7; T.look = 0;
      this.veinTarget = 1;
      if (Math.random() < 0.8) g.fx.embers.emit(_v.set(this.pos.x + rand(-8, 8), rand(0, 3), this.pos.z + rand(-8, 8)), 1, { speed: 0.5, up: 3, color: 0xff6a20, life: 0.6 });
    } else if (!a.ring) {
      a.ring = { r: 3, hit: false };
      g.audio.dragonRoar(1, 2);
      g.audio.fireBreath(1.2);
      g.shake(0.8);
      g.flash(0.35);
      g._shockwave(this.pos.x, this.pos.z, 8, 0xffa040);
    } else if (a.ring.r < 30) {
      const R = a.ring;
      R.r += dt * 13;
      T.rear = 0.05; T.wingBase = -0.2; T.jaw = 0.9; T.neckPitch = -0.2; T.look = 0;
      const n = Math.ceil(R.r * dt * 22);
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        g.flames.emit(_v.set(this.pos.x + Math.sin(ang) * R.r, 0.6, this.pos.z + Math.cos(ang) * R.r), _w.set(Math.sin(ang) * 4, 3, Math.cos(ang) * 4), 1, { size: 2.2, life: 0.55, spread: 0.6, jitter: 1 });
      }
      const d = this.distToPlayer();
      if (!R.hit && Math.abs(d - R.r) < 1.3) { R.hit = this.hurt(24, this.pos.x, this.pos.z, 12) || false; }
    } else this.endAct();
  }

  /** Phase III: roars at the sky and calls down burning rock around the warrior. */
  act_meteor(a, dt) {
    const g = this.game;
    const T = this.T;
    if (a.t < 1.0) {
      this.tele = a.t;
      T.rear = -0.5; T.neckPitch = -0.85; T.jaw = 1.1; T.wingBase = 0.5; T.look = 0;
      if (!a.snd) { a.snd = true; g.audio.dragonRoar(1.1, 2.4); g.arena.lightning(1.3); g.rumble = 1.5; }
    } else if (a.t < 3.4) {
      this.tele = 0;
      T.rear = -0.3; T.neckPitch = -0.5; T.jaw = 0.6; T.look = 0;
      a.next = (a.next ?? 1.0) - 0;
      if (a.t >= a.next) {
        a.next = a.t + 0.22;
        const p = this.pl.pos;
        const r = a.count ? rand(1.5, 9) : 0;
        const ang = rand(0, Math.PI * 2);
        this._meteor(p.x + Math.sin(ang) * r, p.z + Math.cos(ang) * r);
        a.count = (a.count || 0) + 1;
      }
    } else this.endAct();
  }

  // ---- phase II: flight ----------------------------------------------------------------------------

  act_takeoff(a, dt) {
    const g = this.game;
    const T = this.T;
    if (a.t < 0.6) {
      T.crouch = 1.0; T.wingBase = 0.5; T.wingAmp = 0.05; T.neckPitch = -0.2;
      if (!a.snd) { a.snd = true; g.audio.dragonRoar(0.8, 1.5); }
    } else if (a.t < 2.4) {
      const k = (a.t - 0.6) / 1.8;
      this.flapHz = 1.6;
      this.alt = 15 * easeIn(k);
      T.wingBase = 0.05; T.wingAmp = 1.0; T.legsFly = k; T.pitch = -0.25; T.tailLift = 0.3;
      if (!a.go) { a.go = true; g.shake(0.6); g._shockwave(this.pos.x, this.pos.z, 10, 0xff6a20); g.audio.stomp?.(2); }
      if (Math.random() < 0.8) g.fx.dust.emit(_v.set(this.pos.x, 0.4, this.pos.z), 5, { speed: 16 * (1 - k), up: 1, color: 0x2e2420, life: 1.2, spread: 8 });
    } else {
      this.mode = 'air';
      this.airLeft = this.phase === 3 ? 3 : 2;
      this.hover = 1.2;
      this.orbitA = Math.atan2(this.pos.x - this.pl.pos.x, this.pos.z - this.pl.pos.z);
      this.act = null;
    }
  }

  _airIdle(dt) {
    const g = this.game;
    const T = this.T;
    // circle the warrior at altitude, then pick an attack
    this.orbitA += dt * 0.45;
    const pl = this.pl.pos;
    const tx = pl.x + Math.sin(this.orbitA) * 22, tz = pl.z + Math.cos(this.orbitA) * 22;
    this._flyTo(tx, tz, 15, 16, dt);
    g.camRig.beat({ dist: 7, height: 3.5, fov: 9, lookY: 3 }, 0.5, 1.5);
    this.hover -= dt;
    if (this.hover <= 0 && !this.pl.dead) {
      if (this.airLeft <= 0) this.startAct('dive');
      else { this.airLeft--; this.startAct(Math.random() < 0.5 ? 'strafe' : 'volley'); }
    }
  }

  /** Steer through the air toward (x,z) at altitude `alt`, banking into turns. */
  _flyTo(x, z, alt, speed, dt, face = null) {
    const T = this.T;
    const dx = x - this.pos.x, dz = z - this.pos.z, d = Math.hypot(dx, dz);
    const want = face ?? Math.atan2(dx, dz);
    const prev = this.yaw;
    this.yaw = dampAngle(this.yaw, want, 2.2, dt);
    const turn = angleDiff(prev, this.yaw) / Math.max(dt, 1e-3);
    if (d > 0.5) { const s = Math.min(speed, d * 2); this.pos.x += dx / d * s * dt; this.pos.z += dz / d * s * dt; }
    this.alt += (alt - this.alt) * Math.min(1, dt * 1.5);
    this.flapHz = 1.1;
    T.wingBase = 0.1; T.wingAmp = 0.8; T.legsFly = 1; T.tailLift = 0.35;
    T.bank = clamp(-turn * 0.45, -0.6, 0.6);
    T.pitch = -0.08;
    return d;
  }

  /** Strafing run: flies a straight line over the warrior, breathing fire down onto it. */
  act_strafe(a, dt) {
    const g = this.game;
    const T = this.T;
    if (!a.line) {
      const pl = this.pl.pos;
      const ang = this.angTo(pl.x, pl.z);
      a.line = { ax: pl.x - Math.sin(ang) * 30, az: pl.z - Math.cos(ang) * 30, bx: pl.x + Math.sin(ang) * 30, bz: pl.z + Math.cos(ang) * 30, ang };
      a.stage = 0;
    }
    const L = a.line;
    if (a.stage === 0) {
      const d = this._flyTo(L.ax, L.az, 12, 26, dt);
      if (d < 3 || a.t > 3.5) {
        a.stage = 1; a.t0 = a.t;
        g.audio.dragonRoar(0.7, 1.4);
        // telegraph the burning line
        for (let i = 2; i < 12; i++) {
          const s = i / 12;
          g.addHazard({ x: lerp(L.ax, L.bx, s), z: lerp(L.az, L.bz, s), radius: 2.4, delay: s * 60 / 22 * 0.95, dmg: 0, color: 0xff3300, visualOnly: true });
        }
        g.camRig.beat({ dist: 9, height: 4, side: 4, fov: 10, lookY: 3 }, 3.2, 1.8);
      }
    } else if (a.stage === 1) {
      const d = this._flyTo(L.bx, L.bz, 8.5, 22, dt, L.ang);
      T.neckPitch = 0.75; T.jaw = 1.05; T.look = 0; T.pitch = 0.12;
      this.breathing = 1;
      if (!a.snd) { a.snd = true; g.audio.fireBreath(2.6); }
      this._breathe(dt, 30, 1.0);
      if (d < 3 || a.t - a.t0 > 3.2) { a.stage = 2; a.t0 = a.t; }
    } else {
      this._flyTo(L.bx + Math.sin(L.ang) * 15, L.bz + Math.cos(L.ang) * 15, 15, 20, dt);
      if (a.t - a.t0 > 1.2) { this.hover = 0.8; this.endAct(); }
    }
  }

  /** Hover and spit arcing fireballs. */
  act_volley(a, dt) {
    const g = this.game;
    const T = this.T;
    const pl = this.pl.pos;
    this._flyTo(this.pos.x, this.pos.z, 13, 0, dt, this.angleToPlayer());
    this.flapHz = 1.4;
    T.wingAmp = 0.7; T.pitch = -0.15;
    const n = this.phase === 3 ? 6 : 4;
    a.next = a.next ?? 0.7;
    T.jaw = 0.25;
    if (a.t > a.next - 0.3 && a.t < a.next) { T.jaw = 0.1; T.neckPitch = -0.3; this.tele = 0.6; }
    if (a.t >= a.next && (a.shot || 0) < n) {
      a.shot = (a.shot || 0) + 1;
      a.next = a.t + (this.phase === 3 ? 0.38 : 0.55);
      this.tele = 0;
      T.jaw = 1;
      this.P.jaw = 1;
      const lead = a.shot === 1 ? 0 : rand(1, 4);
      const la = rand(0, Math.PI * 2);
      this._fireball(pl.x + Math.sin(la) * lead, pl.z + Math.cos(la) * lead, 1.05);
    }
    if ((a.shot || 0) >= n && a.t > a.next + 0.6) { this.hover = 0.9; this.endAct(); }
  }

  /** Climb above the warrior, then fall like a meteor. Crashing leaves it stunned and vulnerable. */
  act_dive(a, dt) {
    const g = this.game;
    const T = this.T;
    const pl = this.pl.pos;
    if (!a.stage) {
      a.stage = 1;
      a.mark = g.addHazard({ x: pl.x, z: pl.z, radius: 7, delay: 2.3, dmg: 0, color: 0xff1a00, visualOnly: true });
      g.audio.dragonRoar(0.9, 2);
    }
    if (a.stage === 1) {
      // rise high over the mark, which follows the player for a moment, then locks
      if (a.t < 1.5) { a.mark.x = pl.x; a.mark.z = pl.z; }
      const ox = a.mark.x - Math.sin(this.yaw) * 12, oz = a.mark.z - Math.cos(this.yaw) * 12;
      this._flyTo(ox, oz, 24, 22, dt, this.angTo(a.mark.x, a.mark.z));
      T.neckPitch = 0.6; T.look = 0; T.jaw = 0.4; T.pitch = 0.15;
      if (a.t > 2.0) {
        a.stage = 2; a.t0 = a.t;
        a.from = { x: this.pos.x, z: this.pos.z, alt: this.alt };
        g.audio.slowIn();
        g.blur(0.45, 0.9);
        g.cineDive(this, a.mark);
      }
    } else if (a.stage === 2) {
      const k = Math.min(1, (a.t - a.t0) / 0.42);
      const e = easeIn(k);
      this.pos.x = lerp(a.from.x, a.mark.x, e);
      this.pos.z = lerp(a.from.z, a.mark.z, e);
      this.alt = lerp(a.from.alt, 0, e);
      this.flapHz = 0.2;
      T.wingBase = 0.55; T.wingAmp = 0.05; T.pitch = 0.6; T.neckPitch = 0.5; T.jaw = 1; T.legsFly = 0.3;
      this.rate = 12;
      if (Math.random() < 0.9) g.flames.emit(this.chest, _w.set(0, 8, 0), 3, { size: 2.5, life: 0.4, spread: 3, jitter: 2 });
      if (k >= 1) {
        a.stage = 3; a.t0 = a.t;
        this.alt = 0;
        g.groundImpact(a.mark.x, a.mark.z, 7, 36, 1.3, 24);
        g._shockwave(a.mark.x, a.mark.z, 16, 0xff7a20);
        g.flash(0.6);
        g.camRig.kick(10);
        g.audio.stomp?.(2.2);
        g.fx.dust.emit(_v.set(a.mark.x, 0.5, a.mark.z), 150, { speed: 26, up: 3, color: 0x2e2420, life: 2, spread: 6 });
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2 + rand(0, 0.5);
          g.addFirePatch({ x: a.mark.x + Math.sin(ang) * 5, z: a.mark.z + Math.cos(ang) * 5, radius: 2.4, dur: 5, dmg: 7 });
        }
        a.mark.cancel = true;
      }
    } else {
      // crash-landed: stunned and vulnerable
      this.mode = 'ground';
      this.flapHz = 0;
      this.vulnT = 4.5;
      this.flyCd = this.phase === 3 ? 20 : 24;
      this.cool = 4.6;
      this.P.crouch = 1.4;
      this.act = null;
      g.hud.announce('', 'IT IS WOUNDED — STRIKE NOW', 2.2);
    }
  }

  // ---- projectiles -----------------------------------------------------------------------------

  _fireball(tx, tz, T = 1.1, from = null) {
    const g = this.game;
    const o = from || this.mouthW;
    const G = -14;
    const v = new THREE.Vector3((tx - o.x) / T, (0.3 - o.y - 0.5 * G * T * T) / T, (tz - o.z) / T);
    const mesh = new THREE.Mesh(g._projGeo, g.fireballMat);
    mesh.scale.setScalar(0.9);
    mesh.position.copy(o);
    g.scene.add(mesh);
    this.balls.push({ mesh, vel: v, G, r: 3.2, mark: g.addHazard({ x: tx, z: tz, radius: 3.2, delay: T, dmg: 0, color: 0xff3a00, visualOnly: true }) });
    g.audio.fireball();
  }

  _meteor(x, z) {
    const sky = new THREE.Vector3(x + rand(-12, 12), 42, z + rand(-12, 12));
    this._fireball(x, z, 1.25, sky);
  }

  _updateBalls(dt) {
    const g = this.game;
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      b.vel.y += b.G * dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      const p = b.mesh.position;
      g.flames.emit(p, _v.copy(b.vel).multiplyScalar(-0.15), 3, { size: 1.6, life: 0.35, spread: 0.5, jitter: 1 });
      if (Math.random() < 0.4) g.smoke.emit(p, _v.set(0, 1, 0), 1, { size: 1.6, life: 1.0, spread: 0.4 });
      if (p.y <= 0.3) {
        g.scene.remove(b.mesh);
        if (b.mark) b.mark.cancel = true;
        if (this.near(p.x, p.z, b.r)) this.hurt(20, p.x, p.z, 12);
        g.shake(0.3);
        g.audio.eruption();
        g._shockwave(p.x, p.z, b.r, 0xff7a20);
        g.flames.emit(_v.set(p.x, 0.5, p.z), _w.set(0, 6, 0), 26, { size: 2.6, life: 0.6, spread: 2.2, jitter: 5 });
        g.fx.embers.emit(_v.set(p.x, 0.5, p.z), 20, { speed: 9, up: 6, color: 0xff6a20, life: 0.8 });
        g.addFirePatch({ x: p.x, z: p.z, radius: 2.4, dur: 4, dmg: 7 });
        this.balls.splice(i, 1);
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Damage, stagger, execution

  takeHit(dmg, dir, force, heavy = false) {
    if (this.dead || this.invulnerable || this.untargetable) return;
    const g = this.game;
    const mult = this.vulnT > 0 || this.mode === 'stagger' ? 1.5 : 1;
    this.hp -= dmg * mult;
    this.flash = 1;
    // molten blood
    g.fx.embers.emit(_v.set(this.pos.x + dir.x * -2, 3, this.pos.z + dir.z * -2), 6, { speed: 6, up: 3, color: 0xff6a20, life: 0.5 });
    if (this.hp <= 0) { this.hp = 0; this.die(); return; }
    if (this.mode !== 'ground' || this.vulnT > 0) return;
    this.poiseDmg += dmg * (heavy ? 1.6 : 1);
    if (this.poiseDmg >= this.poise && !(this.act && ['takeoff', 'dive', 'nova'].includes(this.act.name))) {
      this.poiseDmg = 0;
      this._startStagger();
    }
  }

  _startStagger() {
    const g = this.game;
    this.poise *= 1.3;            // it learns: each break is harder than the last
    this.mode = 'stagger';
    this.stateT = 0;
    this.act = null;
    this.queue = [];
    this.tele = 0;
    this.walk = 0;
    this.alt = 0;
    this.flapHz = 0;
    g.audio.dragonRoar(0.5, 1.4);
    g.audio.stomp?.(2.2);
    g.shake(0.8);
    g.camRig.kick(4);
    g.fx.dust.emit(_v.set(this.pos.x, 0.5, this.pos.z), 60, { speed: 12, up: 2, color: 0x2e2420, life: 1.4, spread: 6 });
    g.hud.comboName('POISE BROKEN', true);
  }

  _stagger(dt) {
    const g = this.game;
    const T = this.T;
    // collapsed: belly on the ground, snout in the dirt, skull at sword height
    T.crouch = 2.6; T.rear = 0.3; T.neckPitch = 1.45; T.jaw = 0.45; T.wingBase = -1.0; T.look = 0; T.tailYaw = Math.sin(this.animT * 2) * 0.2;
    T.neckYaw = Math.sin(this.animT * 1.3) * 0.12;
    this.rate = 5;
    const can = this.canExecute();
    g.hud.execute(can);
    document.body.classList.toggle('execute', can);
    if (this.stateT > 5.2) {
      g.hud.execute(false);
      document.body.classList.remove('execute');
      this.mode = 'ground';
      this.state = 'chase';
      this.queue = ['buffet'];
      this.cool = 0;
    }
  }

  canExecute() {
    if (this.mode !== 'stagger' || this.dead || this.pl.dead) return false;
    return Math.hypot(this.pl.pos.x - this.head.x, this.pl.pos.z - this.head.z) < 9 || this.distToPlayer() < this.radius + 4;
  }

  /** Called by the player on CLEAVE while the prompt is up. */
  execute() {
    const g = this.game;
    g.hud.execute(false);
    document.body.classList.remove('execute');
    this.mode = 'cine';
    this.act = { name: 'exec', t: 0, fn: (a) => this._execPose(a) };
    g.cineExecute(this);
  }

  _execPose(a) {
    const T = this.T;
    T.crouch = 2.6; T.rear = 0.3; T.neckPitch = 1.45; T.jaw = 0.5; T.wingBase = -1.0; T.look = 0;
    if (a.hit) { T.neckPitch = 1.65; T.jaw = 1.1; T.rear = 0.4; this.rate = 18; }
  }

  /** The killing blow of the execution lands (called by the cinematic). */
  executeHit() {
    const g = this.game;
    if (this.act) this.act.hit = true;
    const dmg = this.maxHp * 0.06 + 90;
    this.hp -= dmg;
    this.flash = 1;
    g.flash(0.28);
    g.audio.execute();
    g.shake(1.2);
    const h = _v.copy(this.head);
    g.fx.blood.emit(h, 160, { speed: 14, up: 6, color: 0x6a0000, life: 3, spread: 1 });
    g.fx.embers.emit(h, 80, { speed: 12, up: 6, color: 0xff7a20, life: 1, spread: 1 });
    g.flames.emit(h, _w.set(0, 5, 0), 40, { size: 2.5, life: 0.6, spread: 1.5, jitter: 6 });
    g._shockwave(this.head.x, this.head.z, 9, 0xffa040);
    g.hud.hit(); g.hud.hit(); g.hud.hit();
  }

  /** After the execution cinematic: back on its feet (or dead). */
  executeEnd() {
    if (this.hp <= 0) { this.hp = 0; this.mode = 'ground'; this.die(); return; }
    this.mode = 'ground';
    this.state = 'chase';
    this.act = null;
    this.queue = [];
    this.startAct('roarback');
  }

  /** Rises with a roar that throws the warrior back. */
  act_roarback(a, dt) {
    const g = this.game;
    const T = this.T;
    T.rear = -0.4; T.neckPitch = -0.6; T.jaw = 1.1; T.wingBase = 0.4; T.look = 0;
    if (!a.snd && a.t > 0.3) {
      a.snd = true;
      g.audio.dragonRoar(1.2, 2);
      g.shake(0.7);
      g._shockwave(this.pos.x, this.pos.z, 12, 0xff6a20);
      const d = this.distToPlayer();
      if (d < 14) { const pl = this.pl; pl.knock.x += (pl.pos.x - this.pos.x) / d * 20; pl.knock.z += (pl.pos.z - this.pos.z) / d * 20; }
    }
    if (a.t > 1.9) this.endAct();
  }

  /** Phase-change roar (used during the phase cinematics). */
  act_phaseRoar(a, dt) {
    const g = this.game;
    const T = this.T;
    this.facePlayer(dt, 2);
    T.rear = -0.45; T.neckPitch = -0.7; T.jaw = 1.1; T.wingBase = 0.5; T.wingAmp = 0.1; T.look = 0;
    this.flapHz = 2.4;
    if (!a.snd && a.t > 0.2) { a.snd = true; g.audio.dragonRoar(1.3, 3); g.rumble = 2; g.arena.lightning(1.4); }
    if (Math.random() < 0.6) g.smoke.emit(this.mouthW, _w.copy(this.mouthDir).multiplyScalar(5), 1, { size: 2, life: 1.2, spread: 0.5 });
    if (a.flames && a.t > 0.3 && a.t < 2.2) { this.breathing = 1; this._breatheUp(dt); }
  }

  /** Fire into the sky (enrage). */
  _breatheUp(dt) {
    const g = this.game;
    const n = Math.ceil(dt * 160);
    for (let i = 0; i < n; i++) g.flames.emit(this.mouthW, _v.copy(this.mouthDir).multiplyScalar(26), 1, { size: 1.8, life: 0.7, spread: 0.4, jitter: 2.5 });
  }

  die() {
    if (this.dead) return;
    const g = this.game;
    this.dead = true;
    this.state = 'dying';
    this.mode = 'dying';
    this.stateT = 0;
    this.tele = 0;
    this.act = null;
    this.queue = [];
    this.untargetable = true;
    g.hud.execute(false);
    document.body.classList.remove('execute');
    // fall out of the sky if it dies up there
    this.fallFrom = this.alt;
    g.onEnemyDeath(this);
    g.cineDragonDeath(this);
  }

  _dying(dt) {
    const g = this.game;
    const T = this.T;
    const t = this.stateT;
    this.rate = 3;
    this.flapHz = 0;
    if (this.alt > 0) this.alt = Math.max(0, this.alt - dt * (4 + t * 10));
    if (t < 1.8) {
      // last defiant roar
      T.rear = -0.4; T.neckPitch = -0.75; T.jaw = 1.1; T.wingBase = 0.45; T.look = 0;
      if (!this._dr) { this._dr = true; g.audio.dragonDeath(); }
      if (Math.random() < 0.7) g.smoke.emit(this.mouthW, _w.copy(this.mouthDir).multiplyScalar(4), 1, { size: 2, life: 1.4, spread: 0.6 });
    } else {
      const k = Math.min(1, (t - 1.8) / 2.6);
      T.rear = 0.15 * k; T.crouch = 2.4 * easeIn(k); T.bank = 0.55 * easeIn(k); T.neckPitch = 0.9; T.jaw = 0.55; T.wingBase = -1.05; T.look = 0;
      T.tailYaw = 0.4;
      this.veinTarget = 0;
      if (k >= 1 && !this._thud) {
        this._thud = true;
        g.shake(1.2);
        g.audio.slam();
        g.audio.stomp?.(2.2);
        g._shockwave(this.pos.x, this.pos.z, 16, 0xff6a20);
        g.fx.dust.emit(_v.set(this.pos.x, 0.6, this.pos.z), 140, { speed: 18, up: 2, color: 0x2e2420, life: 2, spread: 8 });
      }
    }
    this.veins.value = Math.max(0, this.veins.value - dt * 0.12);
    if (t > 4.4 && Math.random() < dt * 6) g.smoke.emit(_v.set(this.pos.x + rand(-4, 4), 2, this.pos.z + rand(-4, 4)), _w.set(0, 1.5, 0), 1, { size: 3, life: 3, spread: 2 });
    if (t > 60) this.remove = true;
  }

  dispose() {
    const g = this.game;
    for (const b of this.balls) { g.scene.remove(b.mesh); if (b.mark) b.mark.cancel = true; }
    this.balls = [];
    if (this.light) this.light.intensity = 0;
    g.hud.execute(false);
    document.body.classList.remove('execute');
    g.scene.remove(this.mesh);
    this.mesh.traverse((o) => {
      if (o.isMesh && !o.isSkinnedMesh) { o.geometry.dispose(); }
      if (o.material && o.material !== g.fireballMat) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
    });
    this.rig?.mesh?.skeleton?.dispose?.();
  }
}

/** Rotate `bone` around an axis given in `space` (the rig root): like rotateBone but without the matrix update. */
function rotIn(bone, space, ax, ay, az, angle) {
  if (!angle) return;
  // axis expressed in the bone's parent frame: walk the parents up to `space` accumulating their local rotations
  _q.identity();
  for (let p = bone.parent; p && p !== space; p = p.parent) _q.premultiply(p.quaternion);
  _ax.set(ax, ay, az).applyQuaternion(_q.invert());
  bone.quaternion.premultiply(_q.setFromAxisAngle(_ax, angle));
}

function g_flap(d, amp) {
  if (amp < 0.3) return;
  d.game.audio.wingFlap(clamp(amp, 0.5, 1));
  if (d.alt < 8) {
    const g = d.game;
    g.fx.dust.emit(_v.set(d.pos.x, 0.4, d.pos.z), 12, { speed: 12 * (1 - d.alt / 10), up: 1, color: 0x2e2420, life: 1, spread: 6 });
  }
}

export { SCALE as DRAGON_SCALE, orbit, ease };
