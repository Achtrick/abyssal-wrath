import * as THREE from 'three';
import { angleDiff, dampAngle, rand, clamp } from '../utils.js';
import { ARENA_RADIUS } from '../world/arena.js';
import { getModel, playClip, rotateBone, alignedSocket, posIn, horrorize } from '../engine/assets.js';

/**
 * Base enemy: spawning (rising out of the ground), chasing, telegraphed attacks,
 * hit-flash, stagger, knockback and a death sequence. Subclasses build a mesh and define `think`.
 */
export class Enemy {
  constructor(game, x, z, cfg) {
    this.game = game;
    this.name = cfg.name || 'Enemy';
    this.maxHp = this.hp = cfg.hp * (game.hpScale || 1);
    this.radius = cfg.radius ?? 0.6;
    this.speed = cfg.speed ?? 3;
    this.mass = cfg.mass ?? 1;
    this.height = cfg.height ?? 2;
    this.poise = cfg.poise ?? 0;          // damage absorbed before staggering
    this.isBoss = !!cfg.boss;
    this.riseTime = cfg.riseTime ?? 1.1;
    this.bodyMats = [];
    this.eyeMats = [];
    this.rig = null;
    this.mesh = new THREE.Group();
    this.model = new THREE.Group();
    this.mesh.add(this.model);
    this.build();
    this.mesh.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.mesh.position.set(x, 0, z);
    this.model.position.y = -this.height * 1.1;
    this.yaw = Math.atan2(game.player.pos.x - x, game.player.pos.z - z);
    this.mesh.rotation.y = this.yaw;
    game.scene.add(this.mesh);

    this.state = 'spawn';
    this.stateT = 0;
    this.cooldown = rand(0.5, 1.5);
    this.flash = 0;
    this.tele = 0;
    this.knock = new THREE.Vector3();
    this.dead = false;
    this.remove = false;
    this.poiseDmg = 0;
    this.animT = Math.random() * 10;
    this.atk = null;
  }

  get pos() { return this.mesh.position; }

  /** Helpers for subclasses' build(). */
  mat(color, opts = {}) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...opts });
    if (!opts.emissive) this.bodyMats.push(m);
    return m;
  }

  eyeMat(color) {
    const m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2 });
    this.eyeMats.push(m);
    return m;
  }

  /**
   * Load a rigged/static GLB into this.model (see engine/assets.js). Returns the rig, or null if the
   * model is unavailable, in which case the subclass builds its procedural fallback.
   * The rig's materials join bodyMats so the hit-flash and attack telegraph glow keep working.
   */
  useRig(name, look = {}) {
    const rig = getModel(name);
    if (!rig) return null;
    this.rig = rig;
    (look.parent || this.model).add(rig.root);
    for (const m of rig.materials) {
      if (look.desat !== undefined || look.tint !== undefined || look.rim !== undefined) horrorize(m, look);
      if (look.roughness !== undefined) m.roughness = look.roughness;
      if (look.metalness !== undefined) m.metalness = look.metalness;
      if (!m.emissive) m.emissive = new THREE.Color(0);
      // the hit-flash / telegraph glow is modulated by the albedo so the sculpt stays readable
      if (m.map && !m.emissiveMap) { m.emissiveMap = m.map; m.needsUpdate = true; }
      this.bodyMats.push(m);
    }
    return rig;
  }

  /** Attach `obj` to a bone, placed in metres in the model frame relative to the bone's origin. */
  attachToBone(boneName, obj, offset = null) {
    const bone = this.rig?.bones[boneName];
    if (!bone) return null;
    const s = alignedSocket(bone, this.rig.root);
    if (offset) obj.position.copy(offset);
    s.add(obj);
    return s;
  }

  /** Where a bone is, in the rig's model frame (metres). */
  bonePos(boneName) {
    const b = this.rig?.bones[boneName];
    return b ? posIn(this.rig.root, b) : null;
  }

  clip(name, opts) { return playClip(this.rig, name, opts); }

  /** Rotate a bone around an axis of the model frame (x: left, y: up, z: forward) on top of the clip. */
  bend(boneName, ax, ay, az, angle) {
    const b = this.rig?.bones[boneName];
    if (b) rotateBone(b, this.rig.root, ax, ay, az, angle);
  }

  part(parent, geo, mat, x = 0, y = 0, z = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  // ----------------------------------------------------------------------------
  distToPlayer() {
    const p = this.game.player.pos;
    return Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
  }

  angleToPlayer() {
    const p = this.game.player.pos;
    return Math.atan2(p.x - this.pos.x, p.z - this.pos.z);
  }

  facePlayer(dt, rate = 8) { this.yaw = dampAngle(this.yaw, this.angleToPlayer(), rate, dt); }

  moveForward(speed, dt) {
    this.pos.x += Math.sin(this.yaw) * speed * dt;
    this.pos.z += Math.cos(this.yaw) * speed * dt;
  }

  /** Begin a telegraphed attack: {windup, recover, cooldown, execute(enemy), onWindup?(enemy, p, dt), track?} */
  beginAttack(atk) {
    this.atk = atk;
    this.state = 'attack';
    this.stateT = 0;
    this.atkDone = false;
    atk.onStart?.(this);
  }

  /** Melee check in front of the enemy. */
  meleeCheck(range, arc, dmg, knock = 6) {
    const pl = this.game.player;
    const dx = pl.pos.x - this.pos.x, dz = pl.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > range + this.radius) return false;
    if (Math.abs(angleDiff(this.yaw, Math.atan2(dx, dz))) > arc / 2) return false;
    return pl.takeDamage(dmg, this.pos.x, this.pos.z, knock);
  }

  // ----------------------------------------------------------------------------
  update(dt) {
    this.stateT += dt;
    this.animT += dt;
    this.cooldown -= dt;
    this.flash = Math.max(0, this.flash - dt * 6);

    if (this.state === 'spawn') {
      const p = Math.min(1, this.stateT / this.riseTime);
      this.model.position.y = -this.height * 1.1 * (1 - p) * (1 - p);
      if (Math.random() < 0.5) this.game.fx.dust.emit(this.pos, 2, { speed: 2, up: 2, color: 0x2a2220, life: 0.8, spread: this.radius * 2 });
      this.facePlayer(dt, 3);
      if (p >= 1) { this.state = 'chase'; this.stateT = 0; this.model.position.y = 0; }
    } else if (this.state === 'dying') {
      this._updateDying(dt);
    } else if (this.state === 'stagger') {
      if (this.stateT > this.staggerTime) { this.state = 'chase'; this.stateT = 0; }
    } else if (this.state === 'attack') {
      const a = this.atk;
      if (this.stateT < a.windup) {
        this.tele = this.stateT / a.windup;
        if (a.track !== false) this.facePlayer(dt, a.trackRate ?? 6);
        a.onWindup?.(this, this.tele, dt);
      } else {
        this.tele = 0;
        if (!this.atkDone) { this.atkDone = true; a.execute(this); }
        a.onActive?.(this, this.stateT - a.windup, dt);
        if (this.stateT >= a.windup + a.recover) {
          this.state = 'chase';
          this.stateT = 0;
          this.cooldown = a.cooldown ?? 1;
          this.atk = null;
        }
      }
    } else {
      this.tele = 0;
      if (!this.game.player.dead) this.think(dt);
      else this.idleWander(dt);
    }

    // knockback & arena bounds
    this.pos.addScaledVector(this.knock, dt);
    this.knock.multiplyScalar(Math.exp(-7 * dt));
    const r = Math.hypot(this.pos.x, this.pos.z), max = ARENA_RADIUS - this.radius * 0.5;
    if (r > max) { this.pos.x *= max / r; this.pos.z *= max / r; }

    this.mesh.rotation.y = this.yaw;
    if (this.rig?.mixer) this.rig.mixer.update(this.state === 'dying' && !this.keepAnimWhenDying ? 0 : dt);
    this.animate(dt);
    this._applyVisuals();
  }

  idleWander(dt) {
    this.yaw += dt * 0.3;
  }

  _applyVisuals() {
    // textured GLB materials need a gentler glow than the flat procedural ones
    const f = this.flash * (this.rig ? 1.1 : 1), t = this.tele * (this.rig ? 0.9 : 0.5);
    for (const m of this.bodyMats) m.emissive.setRGB(f + t, f * 0.9, f * 0.85);
    for (const m of this.eyeMats) m.emissiveIntensity = 2 + t * 6 + (this.state === 'dying' ? -2 : 0);
  }

  takeHit(dmg, dir, force, heavy = false) {
    if (this.dead) return;
    this.hp -= dmg;
    this.flash = 1;
    this.knock.addScaledVector(dir, force / this.mass);
    this.poiseDmg += dmg;
    if (this.hp <= 0) { this.die(); return; }
    // Stagger when poise broken — heavy hits break poise faster
    if (this.poiseDmg * (heavy ? 1.6 : 1) >= this.poise && this.state !== 'spawn') {
      this.poiseDmg = 0;
      if (!(this.isBoss && this.state === 'attack')) {
        this.state = 'stagger';
        this.stateT = 0;
        this.staggerTime = heavy ? 0.6 : 0.32;
        this.atk = null;
        this.tele = 0;
        this.onStagger?.();
      }
    }
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    this.state = 'dying';
    this.stateT = 0;
    this.tele = 0;
    this.game.onEnemyDeath(this);
  }

  _updateDying(dt) {
    const p = this.stateT;
    this.model.rotation.x = Math.min(1, p / 0.5) * -1.4;
    this.model.position.y = Math.min(0, -(p - 1.2) * 0.8);
    if (p > 3.5) this.remove = true;
  }

  dispose() {
    this.game.scene.remove(this.mesh);
    if (this.rig?.mixer) { this.rig.mixer.stopAllAction(); this.rig.mixer.uncacheRoot(this.rig.mixer.getRoot()); }
    this.mesh.traverse((o) => {
      if (o.isMesh) {
        // GLB geometry/materials are shared by every clone: only dispose what this enemy owns
        if (!o.geometry.userData.shared) o.geometry.dispose();
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { if (!m.userData.shared) m.dispose(); });
      }
    });
  }

  // overridden
  build() {}
  think() {}
  animate() {}
}
