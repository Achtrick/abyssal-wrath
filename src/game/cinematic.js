import * as THREE from 'three';

/**
 * Cinematic director: plays a list of camera "shots" with hard cuts or blends, optional slow motion,
 * letterboxing and title cards, then hands the camera back to the gameplay rig with a smooth blend.
 *
 * A shot:
 *   {
 *     dur: seconds (real time),
 *     cam: (k, t, g) => ({ pos: Vector3, look: Vector3, fov?: number, roll?: number }),  k = 0..1 progress
 *     ts?: number | (k) => number      game time scale while the shot runs (1 = normal, 0.2 = slow motion)
 *     blend?: seconds                  ease from the previous shot instead of cutting
 *     onStart?: (g) => void, onUpdate?: (k, t, g) => void, onEnd?: (g) => void
 *   }
 * play(shots, { lock, letterbox, hud, skippable, onEnd, onSkip })
 *   lock: the player cannot act (and cannot be hurt) while it plays
 */
const _p = new THREE.Vector3();
const _l = new THREE.Vector3();

export class Cinematic {
  constructor(game) {
    this.g = game;
    this.shots = null;
    this.i = 0;
    this.t = 0;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.fov = 50;
    this.roll = 0;
    this._prevPos = new THREE.Vector3();
    this._prevLook = new THREE.Vector3();
    this._prevFov = 50;
    this.opts = {};
    this.timeScale = 1;
  }

  get active() { return !!this.shots; }
  get locked() { return !!this.shots && this.opts.lock !== false; }
  get letterbox() { return this.shots ? (this.opts.letterbox ?? 1) : 0; }

  play(shots, opts = {}) {
    if (this.shots) this._finish(false);
    this.shots = shots;
    this.opts = opts;
    this.i = 0;
    this.t = 0;
    const g = this.g;
    if (this.locked) {
      g.input.clear();
      g.hud.cinematic(true, !!opts.skippable);
    }
    this._prevPos.copy(g.camera.position);
    g.camera.getWorldDirection(_l);
    this._prevLook.copy(g.camera.position).addScaledVector(_l, 10);
    this._prevFov = g.camera.fov;
    this._startShot();
  }

  /** Jump to the end (title-screen "skip"). */
  skip() {
    if (!this.shots || !this.opts.skippable) return;
    this.opts.onSkip?.(this.g);
    this._finish(true);
  }

  stop() { if (this.shots) this._finish(true); }

  _startShot() {
    const s = this.shots[this.i];
    s.onStart?.(this.g);
    this.t = 0;
  }

  _finish(callEnd) {
    const g = this.g;
    const opts = this.opts;
    this.shots = null;
    this.timeScale = 1;
    g.hud.cinematic(false);
    g.camRig.blendFrom(g.camera, opts.blendOut ?? 0.9);
    if (callEnd) opts.onEnd?.(g);
  }

  /** Advance with real (unscaled) time. */
  update(dt) {
    if (!this.shots) return;
    const g = this.g;
    let s = this.shots[this.i];
    this.t += dt;
    if (this.t >= s.dur) {
      s.onEnd?.(g);
      // keep the last pose of this shot as the blend source for the next
      this._prevPos.copy(this.pos);
      this._prevLook.copy(this.look);
      this._prevFov = this.fov;
      this.i++;
      if (this.i >= this.shots.length) { this._finish(true); return; }
      this._startShot();
      s = this.shots[this.i];
    }
    const k = Math.min(1, this.t / s.dur);
    s.onUpdate?.(k, this.t, g);
    this.timeScale = typeof s.ts === 'function' ? s.ts(k) : (s.ts ?? 1);
    const c = s.cam(k, this.t, g);
    _p.copy(c.pos);
    _l.copy(c.look);
    let fov = c.fov ?? 50;
    if (s.blend) {
      const b = Math.min(1, this.t / s.blend);
      const e = b * b * (3 - 2 * b);
      _p.lerpVectors(this._prevPos, _p, e);
      _l.lerpVectors(this._prevLook, _l, e);
      fov = this._prevFov + (fov - this._prevFov) * e;
    }
    this.pos.copy(_p);
    this.look.copy(_l);
    this.fov = fov;
    this.roll = c.roll || 0;
  }

  /** Write the current shot into the camera. */
  apply(cam) {
    cam.position.copy(this.pos);
    cam.lookAt(this.look);
    if (this.roll) cam.rotateZ(this.roll);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}

// ---- small helpers for writing shots ------------------------------------------------------------
export const ease = (k) => k * k * (3 - 2 * k);
export const easeOut = (k) => 1 - (1 - k) * (1 - k);
export const easeIn = (k) => k * k;

/** A point at distance `d`, height `h`, at angle `a` (radians, world yaw) around `c`. */
export function orbit(c, a, d, h, out = new THREE.Vector3()) {
  return out.set(c.x + Math.sin(a) * d, (c.y || 0) + h, c.z + Math.cos(a) * d);
}
