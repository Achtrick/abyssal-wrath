import * as THREE from 'three';
import { damp, angleDiff, clamp } from '../utils.js';

/**
 * Cinematic over-the-shoulder third-person camera.
 *  - sits ~6.5 m behind and ~3.4 m above Varn, looking a little ahead of him
 *  - right-side drag rotates it; after a short pause it recentres behind him while he moves
 *  - pulls out (and leans its framing toward the threat) for bosses and big enemies
 *  - collides with pillars, rocks and walls (snaps in fast, eases back out)
 *  - trauma-based screen shake
 * `game.camYaw` keeps its meaning: camera forward = (sin camYaw, cos camYaw).
 */
const V = new THREE.Vector3();

export class CameraRig {
  constructor(game) {
    this.g = game;
    this.pivot = new THREE.Vector3(0, 1.6, 0);
    this.look = new THREE.Vector3(0, 1.6, -2);
    this.framing = 0;        // 0 = close follow, 1 = full boss framing
    this.curLen = 7;         // collision-limited boom length
    this.sinceDrag = 10;
    this.shoulder = 0.55;
    this._desired = new THREE.Vector3();
    this._from = new THREE.Vector3();
    // dynamic angle shifts ("beats"): offsets eased in and out on top of the follow camera
    this.beatCur = { dist: 0, height: 0, side: 0, fov: 0, lookY: 0 };
    this.beatWant = { dist: 0, height: 0, side: 0, fov: 0, lookY: 0 };
    this.beatT = 0;
    this.beatRate = 2.5;
    // hand-off from a cinematic
    this.blendT = 0;
    this.blendDur = 1;
    this.blendPos = new THREE.Vector3();
    this.blendQuat = new THREE.Quaternion();
    this.blendFov = 58;
    this.fovKick = 0;
  }

  /** Shift the framing for a while: {dist, height, side, fov, lookY} in metres / degrees. */
  beat(p, dur = 2, rate = 2.5) {
    for (const k in this.beatWant) this.beatWant[k] = p[k] || 0;
    this.beatT = dur;
    this.beatRate = rate;
  }

  /** Quick FOV punch (impacts, dashes). Positive = wider. */
  kick(deg) { this.fovKick = Math.max(-12, Math.min(14, this.fovKick + deg)); }

  /** Start from the camera's current pose and ease into the gameplay camera. */
  blendFrom(cam, dur = 0.9) {
    this.blendPos.copy(cam.position);
    this.blendQuat.copy(cam.quaternion);
    this.blendFov = cam.fov;
    this.blendDur = Math.max(0.01, dur);
    this.blendT = dur;
  }

  reset() {
    const pl = this.g.player;
    this.pivot.set(pl.pos.x, 1.6, pl.pos.z);
    this.look.copy(this.pivot);
    this.framing = 0;
    this.curLen = 7;
    this.sinceDrag = 10;
    this.blendT = 0;
    this.beatT = 0;
    for (const k in this.beatWant) this.beatWant[k] = this.beatCur[k] = 0;
  }

  update(dt) {
    const g = this.g, cam = g.camera, pl = g.player;
    const t = performance.now() / 1000;

    const baseFov = g.baseFov || 58;
    if (g.cine?.active) {
      g.cine.apply(cam);
      this._shake(cam, dt, t);
      // keep the follow camera tracking underneath so the hand-off starts from a sensible place
      this.pivot.set(pl.pos.x, 1.6, pl.pos.z);
      this.look.set(pl.pos.x + Math.sin(g.camYaw) * 2.4, 1.75, pl.pos.z + Math.cos(g.camYaw) * 2.4);
      this.curLen = 7;
      return;
    }

    if (g.state === 'title') {
      if (cam.fov !== baseFov) { cam.fov = baseFov; cam.updateProjectionMatrix(); }
      // slow cinematic orbit around the ritual circle
      const d = 19, fx = Math.sin(g.camYaw), fz = Math.cos(g.camYaw);
      cam.position.set(-fx * d, 4.2, -fz * d);
      cam.lookAt(0, 2.2, 0);
      return;
    }

    // ---- yaw: user drag, then auto-recentre ------------------------------------
    let drag = 0;
    if (g.state === 'playing') drag = g.input.getCamDelta(dt);
    if (drag !== 0) { g.camYaw += drag; this.sinceDrag = 0; } else this.sinceDrag += dt;

    const boss = g.boss && !g.boss.dead ? g.boss : null;
    let big = null, bigD = 11;
    if (!boss) {
      for (const e of g.enemies) {
        if (e.dead || e.radius < 1) continue;
        const d = Math.hypot(e.pos.x - pl.pos.x, e.pos.z - pl.pos.z);
        if (d < bigD) { bigD = d; big = e; }
      }
    }
    const threat = boss || big;

    if (g.state === 'playing' && !pl.dead) {
      if (boss && this.sinceDrag > 2.2) {
        // keep the boss in front of us (soft lock)
        const want = Math.atan2(boss.pos.x - pl.pos.x, boss.pos.z - pl.pos.z);
        g.camYaw += angleDiff(g.camYaw, want) * (1 - Math.exp(-0.9 * dt));
      } else if (this.sinceDrag > 1.1 && pl.state === 'move' && pl.moveAmt > 0.25) {
        // lazily swing in behind the warrior; never when he runs toward the camera
        const diff = angleDiff(g.camYaw, pl.yaw);
        if (Math.abs(diff) < 2.2) {
          const ramp = clamp((this.sinceDrag - 1.1) / 0.8, 0, 1);
          g.camYaw += diff * (1 - Math.exp(-1.3 * pl.moveAmt * ramp * dt));
        }
      }
    }

    // ---- framing ----------------------------------------------------------------
    const want = boss ? 1 : big ? 0.45 : 0;
    this.framing = damp(this.framing, want, 1.4, dt);
    const fr = this.framing;
    const bossExtra = boss ? Math.max(0, (boss.height || 6) - 6) * 0.35 : 0;
    // beats ease toward their target while active, then back to neutral
    this.beatT -= dt;
    const bk = 1 - Math.exp(-(this.beatT > 0 ? this.beatRate : 1.6) * dt);
    for (const k in this.beatCur) this.beatCur[k] += ((this.beatT > 0 ? this.beatWant[k] : 0) - this.beatCur[k]) * bk;
    const B = this.beatCur;
    const dist = 6.3 + fr * (4.8 + bossExtra) + B.dist;
    const height = 3.1 + fr * (2.5 + bossExtra * 0.5) + B.height;
    const shoulder = this.shoulder * (1 - fr * 0.7) + B.side;

    const fx = Math.sin(g.camYaw), fz = Math.cos(g.camYaw);
    const rx = -Math.cos(g.camYaw), rz = Math.sin(g.camYaw); // camera right (matches Player._moveDir)

    // pivot follows the player smoothly (slightly ahead when he moves)
    V.set(pl.pos.x + rx * shoulder, 1.6, pl.pos.z + rz * shoulder);
    this.pivot.x = damp(this.pivot.x, V.x, 10, dt);
    this.pivot.z = damp(this.pivot.z, V.z, 10, dt);
    this.pivot.y = damp(this.pivot.y, V.y, 10, dt);

    // look target: a little ahead of the player, leaning toward the threat
    V.set(this.pivot.x + fx * 2.4, 1.75, this.pivot.z + fz * 2.4);
    V.y += B.lookY;
    if (threat) {
      const k = (boss ? 0.38 : 0.25) * fr;
      const ty = threat.camFocusY ?? Math.min((threat.height || 3) * 0.45, 4.5);
      V.x += (threat.pos.x - V.x) * k;
      V.y += (ty - V.y) * k;
      V.z += (threat.pos.z - V.z) * k;
    }
    this.look.lerp(V, 1 - Math.exp(-8 * dt));

    // desired position on the boom, then pull in if something is in the way
    const des = this._desired.set(this.pivot.x - fx * dist, height, this.pivot.z - fz * dist);
    const from = this._from.set(this.pivot.x, this.pivot.y + 0.4, this.pivot.z);
    const full = from.distanceTo(des);
    let clear = full;
    if (g.arena?.raycast) clear = g.arena.raycast(from, des, 0.35) * full;
    clear = Math.max(1.2, clear - 0.25);
    this.curLen = clear < this.curLen ? damp(this.curLen, clear, 22, dt) : damp(this.curLen, clear, 2.5, dt);
    V.subVectors(des, from).normalize();
    cam.position.copy(from).addScaledVector(V, Math.min(this.curLen, full));
    // never sink into the rising terrain at the edge of the map
    if (g.arena?.heightAt) {
      const gh = g.arena.heightAt(cam.position.x, cam.position.z) + 0.8;
      if (cam.position.y < gh) cam.position.y = gh;
    }

    cam.lookAt(this.look);

    // ---- field of view: base + beat + impact kicks --------------------------------------
    this.fovKick *= Math.exp(-5 * dt);
    let fov = baseFov + B.fov + this.fovKick;

    // ---- ease out of a cinematic --------------------------------------------------------
    if (this.blendT > 0) {
      this.blendT -= dt;
      const b = 1 - Math.max(0, this.blendT) / this.blendDur;
      const e = b * b * (3 - 2 * b);
      cam.position.lerpVectors(this.blendPos, cam.position, e);
      cam.quaternion.slerpQuaternions(this.blendQuat, cam.quaternion, e);
      fov = this.blendFov + (fov - this.blendFov) * e;
    }
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    this._shake(cam, dt, t);
  }

  /** Trauma-based shake (+ continuous rumble during boss reveals). */
  _shake(cam, dt, t) {
    const g = this.g;
    if (g.rumble > 0) { g.rumble -= dt; g.trauma = Math.max(g.trauma, 0.45); }
    g.trauma = Math.max(0, g.trauma - dt * 1.6);
    const s = g.trauma * g.trauma;
    if (s < 1e-4) return;
    cam.position.x += Math.sin(t * 61) * s * 0.5;
    cam.position.y += Math.sin(t * 47 + 1) * s * 0.4;
    cam.position.z += Math.sin(t * 53 + 2) * s * 0.5;
    cam.rotateZ(Math.sin(t * 37) * s * 0.04);
  }
}
