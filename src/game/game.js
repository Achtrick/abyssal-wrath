import * as THREE from 'three';
import { Audio } from '../engine/audio.js';
import { Input } from '../engine/input.js';
import { Particles } from '../engine/particles.js';
import { Arena, ARENA_RADIUS } from '../world/arena.js';
import { Player } from '../entities/player.js';
import { Waves } from './waves.js';
import { HUD } from '../ui/hud.js';
import { damp, rand, pick, roman } from '../utils.js';

const DEATH_QUOTES = [
  'The abyss does not mourn. It digests.',
  'Your ashes will feed what you could not kill.',
  'Even gods were not enough to fill it.',
  'Somewhere, something is wearing your face.',
  'The ritual circle drinks you in.',
];

export class Game {
  constructor(container) {
    this.container = container;
    const isMobile = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: !isMobile || devicePixelRatio < 2, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.75 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.35;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 300);
    this.camYaw = Math.PI;
    this.camDist = 10;
    this.camHeight = 7;
    this.camTarget = new THREE.Vector3();
    this.trauma = 0;
    this.rumble = 0;

    this.audio = new Audio();
    this.input = new Input();
    this.hud = new HUD();
    this.arena = new Arena(this.scene);

    this.fx = {
      blood: new Particles(this.scene, { max: 900, size: 0.22, gravity: -16, stick: true, drag: 0.6 }),
      tar: new Particles(this.scene, { max: 200, size: 0.2, gravity: -9, stick: true, drag: 0.5 }),
      embers: new Particles(this.scene, { max: 500, size: 0.18, additive: true, gravity: 1.5, drag: 1 }),
      souls: new Particles(this.scene, { max: 400, size: 0.3, additive: true, gravity: 0.5, drag: 2 }),
      dust: new Particles(this.scene, { max: 500, size: 0.6, gravity: -2, drag: 2.5 }),
    };

    this.player = new Player(this);
    this.waves = new Waves(this);
    this.enemies = [];
    this.projectiles = [];
    this.hazards = [];
    this.effects = [];
    this.boss = null;
    this.dread = 0;
    this.kills = 0;
    this.time = 0;
    this.hitStop = 0;
    this.slowMo = 0;
    this.heartT = 0;
    this.hpScale = 1;
    this.state = 'title';

    this._projGeo = new THREE.SphereGeometry(1, 10, 8);
    this._spikeGeo = new THREE.ConeGeometry(0.28, 2.4, 6);
    this._spikeMat = new THREE.MeshStandardMaterial({ color: 0x5a1414, roughness: 0.5 });
    this._ringGeo = new THREE.RingGeometry(0.92, 1, 48);
    this._discGeo = new THREE.CircleGeometry(1, 40);

    this.onDeath = null;
    this._resize = this._resize.bind(this);
    window.addEventListener('resize', this._resize);
    this._resize();
    this.last = performance.now();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // Portrait screens need a wider view.
    this.camera.fov = w < h ? 70 : 55;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------------------
  start() {
    this.audio.init();
    this.clearWorld();
    this.player.reset();
    this.waves.reset();
    this.kills = 0;
    this.time = 0;
    this.camYaw = Math.PI;
    this.state = 'playing';
    this.input.enabled = true;
    this.hud.show(true);
    this.hud.showBoss(null);
    this.hud.setRage(false);
    this.waves.startNext();
  }

  clearWorld() {
    for (const e of this.enemies) e.dispose();
    this.enemies = [];
    for (const p of this.projectiles) this._disposeObj(p.mesh);
    this.projectiles = [];
    for (const h of this.hazards) this._disposeObj(h.group);
    this.hazards = [];
    for (const f of this.effects) f.dispose?.();
    this.effects = [];
    for (const k in this.fx) this.fx[k].clear();
    this.boss = null;
    this.dread = 0;
  }

  _disposeObj(o) {
    this.scene.remove(o);
    o.traverse((c) => { if (c.material && !c.material._shared) c.material.dispose(); });
  }

  pause(on) {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    this.state = on ? 'paused' : 'playing';
    this.input.enabled = !on;
    this.input.clear();
    if (on) this.audio.suspend(); else this.audio.resume();
  }

  // ---------------------------------------------------------------------------
  spawnEnemy(T, x, z) {
    const e = new T(this, x, z);
    this.enemies.push(e);
    return e;
  }

  spawnProjectile({ x, y, z, vx, vz, vy = 0, dmg, color, radius = 0.3, life = 3, gravity = 0 }) {
    const mat = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(this._projGeo, mat);
    mesh.scale.setScalar(radius);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.projectiles.push({ mesh, vel: new THREE.Vector3(vx, vy, vz), dmg, color: new THREE.Color(color), radius, life, gravity });
  }

  /** A telegraphed danger zone on the ground. */
  addHazard({ x, z, radius, delay, dmg, color = 0xff2200, visualOnly = false, spikes = false, fire = false }) {
    const group = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    const discMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(this._ringGeo, ringMat);
    const disc = new THREE.Mesh(this._discGeo, discMat);
    ring.rotation.x = disc.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(radius);
    disc.scale.setScalar(0.01);
    disc.position.y = 0.06; ring.position.y = 0.07;
    group.add(ring, disc);
    group.position.set(x, 0, z);
    this.scene.add(group);
    const h = { x, z, radius, delay, t: 0, dmg, visualOnly, spikes, fire, group, ring, disc, ringMat, discMat, cancel: false, done: false };
    this.hazards.push(h);
    return h;
  }

  /** Heavy ground impact used by enemies. */
  groundImpact(x, z, radius, dmg, shake = 0.8, knock = 10) {
    const pl = this.player;
    if (Math.hypot(pl.pos.x - x, pl.pos.z - z) < radius + 0.35) pl.takeDamage(dmg, x, z, knock);
    this.shake(shake);
    this.audio.slam();
    const c = new THREE.Vector3(x, 0.3, z);
    this.fx.dust.emit(c, 50, { speed: radius * 3, up: 2, color: 0x2e2420, life: 1.1, spread: radius });
    this.fx.embers.emit(c, 20, { speed: 6, up: 6, color: 0xff5a1a, life: 0.8, spread: radius * 0.5 });
    this._shockwave(x, z, radius, 0xff5a20);
  }

  _shockwave(x, z, radius, color) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const m = new THREE.Mesh(this._ringGeo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.15, z);
    this.scene.add(m);
    let t = 0;
    this.effects.push({
      update: (dt) => {
        t += dt;
        const p = t / 0.45;
        m.scale.setScalar(radius * (0.3 + p * 1.2));
        mat.opacity = 0.9 * (1 - p);
        return p < 1;
      },
      dispose: () => { this.scene.remove(m); mat.dispose(); },
    });
  }

  _spikeBurst(x, z, radius) {
    const spikes = [];
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(this._spikeGeo, this._spikeMat);
      const a = rand(0, Math.PI * 2), r = i === 0 ? 0 : rand(0.3, radius * 0.8);
      s.position.set(x + Math.sin(a) * r, -1.2, z + Math.cos(a) * r);
      s.rotation.set(rand(-0.3, 0.3), 0, rand(-0.3, 0.3));
      s.scale.set(1, rand(0.8, 1.4), 1);
      s.castShadow = true;
      this.scene.add(s);
      spikes.push(s);
    }
    let t = 0;
    this.effects.push({
      update: (dt) => {
        t += dt;
        const y = t < 0.1 ? -1.2 + (t / 0.1) * 2.2 : t < 0.7 ? 1.0 : 1.0 - (t - 0.7) * 4;
        for (const s of spikes) s.position.y = y;
        return t < 1.2;
      },
      dispose: () => spikes.forEach((s) => this.scene.remove(s)),
    });
  }

  shake(amount) { this.trauma = Math.min(1.2, this.trauma + amount); }

  // ---------------------------------------------------------------------------
  // Events
  onPlayerHit(enemy, dmg, heavy) {
    this.hitStop = Math.max(this.hitStop, heavy ? 0.09 : 0.045);
    this.shake(heavy ? 0.35 : 0.16);
    const pl = this.player;
    const h = Math.min(enemy.height * 0.55, 3.5);
    const p = new THREE.Vector3(enemy.pos.x, h, enemy.pos.z);
    const dir = new THREE.Vector3(enemy.pos.x - pl.pos.x, 0.2, enemy.pos.z - pl.pos.z).normalize();
    this.fx.blood.emit(p, heavy ? 40 : 22, { speed: 7, up: 3, color: 0x7a0000, life: 2.5, spread: 0.4, dir: dir.multiplyScalar(0.6) });
    this.fx.embers.emit(p, 6, { speed: 5, up: 1, color: 0xffa040, life: 0.25 });
    this.audio.hit(heavy);
    pl.addRage(dmg * 0.55);
    if (pl.raging > 0) pl.heal(dmg * 0.1);
    navigator.vibrate?.(heavy ? 30 : 12);
  }

  onPlayerSlam(center, radius) {
    this.shake(0.55);
    this.hitStop = Math.max(this.hitStop, 0.05);
    this.audio.slam();
    this.fx.dust.emit(center, 40, { speed: 9, up: 2, color: 0x2e2420, life: 0.9, spread: 1 });
    this.fx.embers.emit(center, 40, { speed: 8, up: 5, color: this.player.raging > 0 ? 0xff2a00 : 0xff7a2a, life: 0.6, spread: 1 });
    this._shockwave(center.x, center.z, radius, 0xff7a2a);
  }

  onPlayerDamaged(dmg) {
    this.shake(0.45 + dmg * 0.01);
    this.hud.damageFlash();
    this.audio.playerHurt();
    const p = this.player.pos.clone().setY(1.4);
    this.fx.blood.emit(p, 18, { speed: 5, up: 3, color: 0x8a0000, life: 2, spread: 0.3 });
    navigator.vibrate?.(60);
  }

  onPlayerDeath() {
    this.state = 'dead';
    this.input.enabled = false;
    this.slowMo = 2.5;
    this.audio.playerDeath();
    this.arena.lightning(1.2);
    this.hud.setRage(false);
    this.hud.show(false);
    const best = Math.max(this.waves.wave, +(localStorage.getItem('aw-best') || 0));
    localStorage.setItem('aw-best', best);
    setTimeout(() => this.onDeath?.({ wave: this.waves.wave, kills: this.kills, best, quote: pick(DEATH_QUOTES) }), 2600);
  }

  onEnemyDeath(e) {
    this.kills++;
    const p = new THREE.Vector3(e.pos.x, Math.min(e.height * 0.5, 3), e.pos.z);
    this.fx.blood.emit(p, e.isBoss ? 200 : 45, { speed: e.isBoss ? 14 : 8, up: 5, color: 0x6a0000, life: 3, spread: e.radius });
    this.audio.enemyDeath(e.isBoss ? 0.4 : e.radius > 1 ? 0.6 : 1.2);
    this.player.addRage(8);
    if (e.isBoss) {
      this.slowMo = 2.2;
      this.shake(1.2);
      this.arena.lightning(1.5);
      this.audio.roar(0.4, 3);
      this.audio.victory();
      this.hud.announce(`${e.name.replace(/^THE /, '')} IS SLAIN`, 'The abyss shudders. It will send worse.', 4);
      this.hud.showBoss(null);
      this.player.heal(60);
      this.boss = null;
      // the rest of its brood dies with it
      for (const o of this.enemies) if (!o.dead && o !== e) o.die();
    }
  }

  onBossSpawn(boss) {
    this.boss = boss;
    this.hud.showBoss(boss);
    this.hud.announce(boss.name, boss.subtitle, 4, true);
    this.audio.bossIntro();
    this.arena.lightning(1.5);
    this.rumble = 3;
  }

  onBossPhase(boss, line) {
    this.hud.announce('', line, 2.5, true);
    this.audio.roar(0.5, 2.4);
    this.arena.lightning(1.2);
    this.rumble = 1.5;
  }

  onRageStart() {
    this.audio.rage();
    this.hud.setRage(true);
    this.shake(0.8);
    this.hitStop = 0.15;
    const p = this.player.pos;
    this._shockwave(p.x, p.z, 6, 0xff2a00);
    this.fx.embers.emit(p.clone().setY(1.2), 80, { speed: 10, up: 4, color: 0xff3a10, life: 0.9, spread: 1 });
    for (const e of this.enemies) {
      if (e.dead || e.state === 'spawn') continue;
      const dx = e.pos.x - p.x, dz = e.pos.z - p.z, d = Math.hypot(dx, dz);
      if (d < 6 + e.radius) {
        e.takeHit(20, new THREE.Vector3(dx / (d || 1), 0, dz / (d || 1)), 18, true);
      }
    }
    this.hud.announce('', 'WRATH OF THE ASHBORN', 1.4);
  }

  onRageEnd() { this.hud.setRage(false); }

  onWaveCleared(n) {
    this.player.heal(20);
    if (n % 5 !== 0) this.hud.announce('THE DEAD ARE STILL', 'for now...', 2.5);
  }

  // ---------------------------------------------------------------------------
  _frame() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;

    if (this.state === 'playing' || this.state === 'dead') {
      let scale = 1;
      if (this.slowMo > 0) { this.slowMo -= dt; scale = 0.3; }
      let sdt = dt * scale;
      if (this.hitStop > 0) { this.hitStop -= dt; sdt = 0; }
      if (sdt > 0) this._simulate(sdt);
      this.hud.update(dt, this.player, this.boss, this.waves.wave, this.kills);
    } else if (this.state === 'title') {
      // slow cinematic orbit behind the title screen
      this.camYaw += dt * 0.08;
      this.arena.update(dt, this.time += dt, this.fx.embers, 0);
      this.fx.embers.update(dt);
    }
    this._updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
  }

  _simulate(dt) {
    const pl = this.player;
    pl.update(dt, this.input, this.camYaw);
    this.input.endFrame();

    for (const e of this.enemies) e.update(dt);
    this._separate();
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      if (this.enemies[i].remove) { this.enemies[i].dispose(); this.enemies.splice(i, 1); }
    }

    this._updateProjectiles(dt);
    this._updateHazards(dt);
    for (let i = this.effects.length - 1; i >= 0; i--) {
      if (!this.effects[i].update(dt)) { this.effects[i].dispose(); this.effects.splice(i, 1); }
    }
    for (const k in this.fx) this.fx[k].update(dt);

    if (this.state === 'playing') this.waves.update(dt);

    this.dread = damp(this.dread, this.boss ? 1 : 0, 1.5, dt);
    this.arena.update(dt, this.time, this.fx.embers, this.dread);
    this.arena.followShadow(pl.pos);
    const alive = this.enemies.filter((e) => !e.dead).length;
    this.audio.setTension(Math.min(1, alive / 8 + this.dread * 0.6));

    // heartbeat when near death
    if (!pl.dead && pl.hp / pl.maxHp < 0.3) {
      this.heartT -= dt;
      if (this.heartT <= 0) { this.audio.heartbeat(); this.heartT = 0.85; }
    }
  }

  _separate() {
    const list = this.enemies;
    const pl = this.player;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.dead || a.state === 'spawn') continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.dead || b.state === 'spawn') continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz), min = a.radius + b.radius;
        if (d < min && d > 0.0001) {
          const push = (min - d), wa = b.mass / (a.mass + b.mass), wb = 1 - wa;
          a.pos.x -= (dx / d) * push * wa; a.pos.z -= (dz / d) * push * wa;
          b.pos.x += (dx / d) * push * wb; b.pos.z += (dz / d) * push * wb;
        }
      }
      if (!pl.dead) {
        const dx = pl.pos.x - a.pos.x, dz = pl.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz), min = a.radius + 0.45;
        if (d < min && d > 0.0001) {
          const push = min - d;
          const wp = a.mass / (a.mass + 1.5);
          pl.pos.x += (dx / d) * push * wp; pl.pos.z += (dz / d) * push * wp;
          a.pos.x -= (dx / d) * push * (1 - wp); a.pos.z -= (dz / d) * push * (1 - wp);
        }
      }
    }
  }

  _updateProjectiles(dt) {
    const pl = this.player;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.vel.y += p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      const pos = p.mesh.position;
      p.mesh.scale.setScalar(p.radius * (1 + Math.sin(this.time * 30 + i) * 0.15));
      if (Math.random() < 0.7) this.fx.souls.emit(pos, 1, { speed: 0.4, up: 0, color: p.color, life: 0.4, spread: 0.2 });
      let dead = p.life <= 0 || pos.y < 0.1 || Math.hypot(pos.x, pos.z) > ARENA_RADIUS + 4;
      if (!dead && !pl.dead && Math.hypot(pos.x - pl.pos.x, pos.z - pl.pos.z) < p.radius + 0.5 && pos.y < 2.6) {
        if (pl.takeDamage(p.dmg, pos.x - p.vel.x, pos.z - p.vel.z, 5)) dead = true;
      }
      if (dead) {
        this.fx.souls.emit(pos, 14, { speed: 3, up: 1, color: p.color, life: 0.5 });
        this._disposeObj(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  _updateHazards(dt) {
    const pl = this.player;
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      h.t += dt;
      h.group.position.set(h.x, 0, h.z);
      const p = Math.min(1, h.t / h.delay);
      h.disc.scale.setScalar(Math.max(0.01, h.radius * p));
      h.ringMat.opacity = 0.5 + Math.sin(h.t * 25) * 0.3 + p * 0.2;
      if (h.cancel) { this._disposeObj(h.group); this.hazards.splice(i, 1); continue; }
      if (p >= 1) {
        if (!h.visualOnly) {
          if (!pl.dead && Math.hypot(pl.pos.x - h.x, pl.pos.z - h.z) < h.radius + 0.35) pl.takeDamage(h.dmg, h.x, h.z, 8);
          const c = new THREE.Vector3(h.x, 0.3, h.z);
          if (h.spikes) {
            this._spikeBurst(h.x, h.z, h.radius);
            this.fx.blood.emit(c, 20, { speed: 5, up: 6, color: 0x5a0000, life: 1.5, spread: h.radius });
            this.audio.eruption();
          } else if (h.fire) {
            this.fx.embers.emit(c, 35, { speed: 3, up: 9, color: 0xff4a10, life: 0.8, spread: h.radius });
            this.audio.eruption();
          } else {
            this.fx.dust.emit(c, 20, { speed: 5, up: 2, color: 0x2e2420, life: 0.8, spread: h.radius });
          }
          this.shake(0.2);
        }
        this._disposeObj(h.group);
        this.hazards.splice(i, 1);
      }
    }
  }

  _updateCamera(dt) {
    const pl = this.player;
    if (this.state === 'playing') this.camYaw += this.input.getCamDelta(dt);
    const bossNear = this.boss && !this.boss.dead;
    const wantDist = bossNear ? 14 : 10.5;
    const wantH = bossNear ? 9.5 : 7;
    this.camDist = damp(this.camDist, wantDist, 2, dt);
    this.camHeight = damp(this.camHeight, wantH, 2, dt);

    const target = new THREE.Vector3(pl.pos.x, 1.4, pl.pos.z);
    if (bossNear) {
      // pull the framing slightly toward the boss so both are visible
      target.lerp(new THREE.Vector3(this.boss.pos.x, 2.5, this.boss.pos.z), 0.25);
    }
    this.camTarget.lerp(target, 1 - Math.exp(-10 * dt));
    if (this.state === 'title') this.camTarget.set(0, 2, 0);

    const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
    const cam = this.camera;
    const dist = this.state === 'title' ? 16 : this.camDist;
    const height = this.state === 'title' ? 5 : this.camHeight;
    cam.position.set(this.camTarget.x - fx * dist, this.camTarget.y + height, this.camTarget.z - fz * dist);

    // trauma-based screen shake (+ continuous rumble during boss reveals)
    if (this.rumble > 0) { this.rumble -= dt; this.trauma = Math.max(this.trauma, 0.45); }
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.trauma * this.trauma;
    const t = performance.now() / 1000;
    cam.position.x += Math.sin(t * 61) * s * 0.6;
    cam.position.y += Math.sin(t * 47 + 1) * s * 0.5;
    cam.position.z += Math.sin(t * 53 + 2) * s * 0.6;
    cam.lookAt(this.camTarget.x, this.camTarget.y + 0.5, this.camTarget.z);
    cam.rotateZ(Math.sin(t * 37) * s * 0.04);
  }
}
