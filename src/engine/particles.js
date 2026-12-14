import * as THREE from 'three';

let _sprite = null;
function softSprite() {
  if (_sprite) return _sprite;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,.6)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  _sprite = new THREE.CanvasTexture(c);
  return _sprite;
}

/** Lightweight pooled point-particle system (one draw call per system). */
export class Particles {
  constructor(scene, { max = 500, size = 0.25, additive = false, gravity = -12, stick = false, drag = 1.5 } = {}) {
    this.max = max;
    this.gravity = gravity;
    this.stick = stick;
    this.drag = drag;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.base = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    for (let i = 0; i < max; i++) this.pos[i * 3 + 1] = -9999;
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.PointsMaterial({
      size, vertexColors: true, transparent: true, depthWrite: false, map: softSprite(),
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.cursor = 0;
    this.alive = 0;
  }

  emit(origin, count, { speed = 6, up = 3, color = 0xffffff, life = 0.8, spread = 0.2, dir = null, colorJitter = 0.15 } = {}) {
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      const i3 = i * 3;
      this.pos[i3] = origin.x + (Math.random() - 0.5) * spread;
      this.pos[i3 + 1] = origin.y + (Math.random() - 0.5) * spread;
      this.pos[i3 + 2] = origin.z + (Math.random() - 0.5) * spread;
      let vx = Math.random() * 2 - 1, vy = Math.random() * 2 - 1, vz = Math.random() * 2 - 1;
      const l = Math.hypot(vx, vy, vz) || 1;
      const s = speed * (0.3 + Math.random() * 0.7);
      vx = (vx / l) * s; vy = (vy / l) * s; vz = (vz / l) * s;
      if (dir) { vx += dir.x * speed; vy += dir.y * speed; vz += dir.z * speed; }
      this.vel[i3] = vx;
      this.vel[i3 + 1] = vy + up * (0.5 + Math.random() * 0.5);
      this.vel[i3 + 2] = vz;
      const j = 1 - Math.random() * colorJitter;
      this.base[i3] = c.r * j; this.base[i3 + 1] = c.g * j; this.base[i3 + 2] = c.b * j;
      this.maxLife[i] = this.life[i] = life * (0.6 + Math.random() * 0.6);
    }
  }

  update(dt) {
    const { pos, vel, life, maxLife, col, base } = this;
    const dragK = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) continue;
      const i3 = i * 3;
      life[i] -= dt;
      if (life[i] <= 0) { pos[i3 + 1] = -9999; continue; }
      vel[i3 + 1] += this.gravity * dt;
      vel[i3] *= dragK; vel[i3 + 2] *= dragK;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      if (this.stick && pos[i3 + 1] < 0.03) {
        pos[i3 + 1] = 0.03; vel[i3] = vel[i3 + 1] = vel[i3 + 2] = 0;
      }
      const k = Math.min(1, (life[i] / maxLife[i]) * 2);
      col[i3] = base[i3] * k; col[i3 + 1] = base[i3 + 1] * k; col[i3 + 2] = base[i3 + 2] * k;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    for (let i = 0; i < this.max; i++) this.pos[i * 3 + 1] = -9999;
    this.geo.attributes.position.needsUpdate = true;
  }
}
