import { Hollowed, Gravebound, Shriekwraith } from '../entities/creatures.js';
import { WeepingColossus, MotherOfMaws } from '../entities/bosses.js';
import { Dragon } from '../entities/dragon/dragon.js';
import { ARENA_RADIUS } from '../world/arena.js';
import { rand, pick, roman } from '../utils.js';

const H = Hollowed, G = Gravebound, W = Shriekwraith;
const SCRIPTED = {
  1: [H, H, H],
  2: [H, H, H, H, H],
  3: [H, H, G, H, H],
  4: [H, W, H, H, W, G],
};
const BOSSES = [WeepingColossus, MotherOfMaws, Dragon];

export const OMENS = [
  'The ash remembers every scream.',
  'Something beneath the stones is laughing.',
  'Your gods are dead. Theirs are hungry.',
  'Do not look at the moon.',
  'They wear the faces of those you failed.',
  'The ground is warm. It is breathing.',
  'Every wound you give, the abyss feels.',
  'You hear your own name, whispered backwards.',
  'There is no dawn here. There never was.',
];

export class Waves {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    this.wave = 0;
    this.queue = [];
    this.state = 'idle';
    this.timer = 0;
  }

  get isBossWave() { return this.wave % 5 === 0; }

  startNext() {
    const g = this.game;
    this.wave++;
    const n = this.wave;
    g.hpScale = 1 + Math.max(0, n - 4) * 0.09;
    this.queue = [];
    if (n % 5 === 0) {
      const Boss = BOSSES[(n / 5 - 1) % BOSSES.length];
      this.queue.push(Boss);
      if (n > 10 && Boss !== Dragon) this.queue.push(H, H);
      g.hpScale = 1 + Math.max(0, n / 5 - 2) * 0.35;
      g.hud.announce(`WAVE ${roman(n)}`, Boss === Dragon ? 'The sky is burning...' : 'The earth splits open...', 2.4);
      this.timer = 2.6;
    } else {
      if (SCRIPTED[n]) this.queue = [...SCRIPTED[n]];
      else {
        let budget = 6 + n * 1.5;
        while (budget > 0) {
          const t = pick([H, H, H, W, W, G]);
          const cost = t === H ? 1 : t === W ? 2 : 4;
          this.queue.push(t);
          budget -= cost;
        }
      }
      g.hud.announce(`WAVE ${roman(n)}`, pick(OMENS), 2.4);
      this.timer = 1.8;
    }
    this.state = 'spawning';
  }

  aliveCount() { return this.game.enemies.filter((e) => !e.dead).length; }

  update(dt) {
    const g = this.game;
    if (this.state === 'idle') return;
    this.timer -= dt;
    if (this.state === 'spawning') {
      if (this.timer <= 0 && this.queue.length) {
        const maxAlive = 6 + Math.min(4, Math.floor(this.wave / 3));
        if (this.aliveCount() < maxAlive) {
          const T = this.queue.shift();
          this._spawn(T);
          this.timer = this.queue.length && this.queue[0] === T ? rand(0.35, 0.9) : rand(0.8, 1.5);
        }
      }
      if (!this.queue.length) this.state = 'fighting';
    } else if (this.state === 'fighting') {
      if (this.aliveCount() === 0) {
        this.state = 'cleared';
        this.timer = 4;
        g.onWaveCleared(this.wave);
      }
    } else if (this.state === 'cleared') {
      if (this.timer <= 0) this.startNext();
    }
  }

  _spawn(T) {
    const g = this.game;
    const p = g.player.pos;
    const world = g.arena;
    if (T === Dragon) { g.spawnDragon(); return; }
    if (T === WeepingColossus || T === MotherOfMaws) {
      // Rise directly in front of the camera so the reveal is seen (13 m ahead, nudged to open ground).
      const fx = Math.sin(g.camYaw), fz = Math.cos(g.camYaw);
      let x = p.x + fx * 13, z = p.z + fz * 13;
      const r = Math.hypot(x, z), max = ARENA_RADIUS - 6;
      if (r > max) { x *= max / r; z *= max / r; }
      ({ x, z } = world.nearestFree(x, z, 3));
      const boss = g.spawnEnemy(T, x, z);
      g.onBossSpawn(boss);
      return;
    }
    let x, z;
    // Jump-scare: sometimes a Hollowed claws out of the ground right behind you.
    if (T === Hollowed && Math.random() < 0.15 && this.wave > 1) {
      const a = g.player.yaw + Math.PI + rand(-0.5, 0.5);
      x = p.x + Math.sin(a) * 3.2; z = p.z + Math.cos(a) * 3.2;
      ({ x, z } = world.nearestFree(x, z, 0.7));
      g.audio.screech(0.9);
      g.audio.stinger?.();
      g.arena.lightning(0.8);
    } else {
      // Around the player, 10-25 m away, on open ground; most of them where the camera can see them rise.
      const radius = T === G ? 1.2 : 0.7;
      let spot = null;
      for (let i = 0; i < 30 && !spot; i++) {
        const a = Math.random() < 0.65 ? g.camYaw + rand(-1.7, 1.7) : rand(0, Math.PI * 2);
        const d = rand(10, 25);
        const px = p.x + Math.sin(a) * d, pz = p.z + Math.cos(a) * d;
        if (world.isFree(px, pz, radius, 0.4)) spot = { x: px, z: pz };
      }
      if (!spot) spot = world.findSpawn(p.x, p.z, 10, 25, radius);
      ({ x, z } = spot);
    }
    g.spawnEnemy(T, x, z);
    g.audio.spawnRise();
  }
}
