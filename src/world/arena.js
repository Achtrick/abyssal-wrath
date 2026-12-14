import * as THREE from 'three';
import { rand } from '../utils.js';

export const ARENA_RADIUS = 24;

function noiseTexture(size, fn) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, gg, b] = fn(x, y);
      const i = (y * size + x) * 4;
      img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // cracks
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  for (let k = 0; k < 40; k++) {
    g.lineWidth = Math.random() * 2 + 0.5;
    g.beginPath();
    let x = Math.random() * size, y = Math.random() * size;
    g.moveTo(x, y);
    for (let s = 0; s < 8; s++) { x += rand(-25, 25); y += rand(-25, 25); g.lineTo(x, y); }
    g.stroke();
  }
  // dried blood
  for (let k = 0; k < 18; k++) {
    g.fillStyle = `rgba(${60 + Math.random() * 40},0,0,${0.25 + Math.random() * 0.3})`;
    g.beginPath();
    g.ellipse(Math.random() * size, Math.random() * size, rand(5, 30), rand(5, 20), Math.random() * 3, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Arena {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.braziers = [];
    this.flash = 0;
    this._buildSky();
    this._buildGround();
    this._buildPillars();
    this._buildProps();
    this._buildLights();
  }

  _buildSky() {
    const s = this.scene;
    s.background = new THREE.Color(0x050203);
    s.fog = new THREE.FogExp2(0x120607, 0.027);
    // Blood moon
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(9, 32, 16),
      new THREE.MeshBasicMaterial({ color: 0xa3120a, fog: false })
    );
    moon.position.set(-60, 48, -110);
    this.group.add(moon);
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(14, 32, 16),
      new THREE.MeshBasicMaterial({ color: 0x5a0400, transparent: true, opacity: 0.25, fog: false, depthWrite: false })
    );
    halo.position.copy(moon.position);
    this.group.add(halo);
    this.moon = moon;
  }

  _buildGround() {
    const tex = noiseTexture(256, () => {
      const v = 28 + Math.random() * 22;
      return [v + 6, v - 2, v - 4];
    });
    tex.repeat.set(10, 10);
    const geo = new THREE.CircleGeometry(80, 64);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0.05 });
    const ground = new THREE.Mesh(geo, mat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.group.add(ground);

    // Ritual circle carved into the floor (glowing faintly)
    this.sigilMat = new THREE.MeshBasicMaterial({ color: 0x6a0a04, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
    const ring1 = new THREE.Mesh(new THREE.RingGeometry(ARENA_RADIUS - 0.4, ARENA_RADIUS, 96), this.sigilMat);
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(7.6, 7.9, 64), this.sigilMat);
    for (const r of [ring1, ring2]) { r.rotation.x = -Math.PI / 2; r.position.y = 0.02; this.group.add(r); }
    // Pentagram-like star
    const pts = [];
    for (let i = 0; i <= 7; i++) {
      const a = ((i * 3) % 7) / 7 * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.sin(a) * 7.7, 0.03, Math.cos(a) * 7.7));
    }
    const star = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x8a1006, transparent: true, opacity: 0.6 }));
    this.group.add(star);
    this.star = star;

    // Outer cliffs ring so the world feels enclosed
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x1a1312, roughness: 1, flatShading: true });
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2 + rand(-0.05, 0.05);
      const r = rand(36, 46);
      const h = rand(8, 26);
      const rock = new THREE.Mesh(new THREE.ConeGeometry(rand(4, 8), h, 5), rockMat);
      rock.position.set(Math.sin(a) * r, h / 2 - 1, Math.cos(a) * r);
      rock.rotation.set(rand(-0.2, 0.2), rand(0, 6), rand(-0.2, 0.2));
      this.group.add(rock);
    }
  }

  _buildPillars() {
    const stone = new THREE.MeshStandardMaterial({ color: 0x4a4440, roughness: 0.9, flatShading: true });
    const n = 8;
    this.pillars = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.PI / n;
      const r = ARENA_RADIUS + 1.8;
      const h = i % 3 === 0 ? rand(3, 5) : rand(7, 11); // some broken
      const p = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, h, 7), stone);
      shaft.position.y = h / 2;
      shaft.castShadow = true; shaft.receiveShadow = true;
      p.add(shaft);
      const base = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.7, 2.6), stone);
      base.position.y = 0.35;
      p.add(base);
      if (h > 6) {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.6, 2.4), stone);
        cap.position.y = h + 0.3;
        p.add(cap);
      } else {
        // rubble
        for (let k = 0; k < 4; k++) {
          const rb = new THREE.Mesh(new THREE.DodecahedronGeometry(rand(0.3, 0.7), 0), stone);
          rb.position.set(rand(-2, 2), 0.3, rand(-2, 2));
          p.add(rb);
        }
      }
      p.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
      this.group.add(p);
      this.pillars.push({ x: p.position.x, z: p.position.z, h });
    }
  }

  _buildProps() {
    const bone = new THREE.MeshStandardMaterial({ color: 0xcfc3a8, roughness: 0.8 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x241712, roughness: 1 });
    const flesh = new THREE.MeshStandardMaterial({ color: 0x5a2420, roughness: 0.7 });

    // Scattered bones and skulls
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * Math.PI * 2, r = rand(3, ARENA_RADIUS + 6);
      let m;
      if (Math.random() < 0.3) {
        m = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), bone);
        m.scale.set(1, 0.9, 1.15);
        m.position.y = 0.12;
      } else {
        m = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, rand(0.5, 1), 5), bone);
        m.rotation.set(Math.PI / 2, 0, Math.random() * 6);
        m.position.y = 0.05;
      }
      m.position.x = Math.sin(a) * r; m.position.z = Math.cos(a) * r;
      this.group.add(m);
    }

    // Impaled corpses on stakes around the edge
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.2;
      const r = ARENA_RADIUS + rand(4, 7);
      const g = new THREE.Group();
      const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.14, 6, 6), wood);
      stake.position.y = 3;
      stake.rotation.z = rand(-0.15, 0.15);
      g.add(stake);
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 0.9, 4, 8), flesh);
      body.position.y = 4.2; body.rotation.z = rand(-0.5, 0.5);
      g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), bone);
      head.position.set(0.15, 4.95, 0); head.rotation.z = 0.9;
      g.add(head);
      for (const s of [-1, 1]) {
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.9, 5), flesh);
        arm.position.set(s * 0.25, 3.7, 0); arm.rotation.z = s * 0.25;
        g.add(arm);
      }
      g.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
      this.group.add(g);
    }

    // Dead trees
    for (let i = 0; i < 12; i++) {
      const a = rand(0, Math.PI * 2), r = rand(30, 38);
      const tree = new THREE.Group();
      const h = rand(6, 12);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.5, h, 6), wood);
      trunk.position.y = h / 2;
      tree.add(trunk);
      for (let b = 0; b < 5; b++) {
        const bl = rand(2, 4);
        const br = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.12, bl, 4), wood);
        br.position.y = rand(h * 0.4, h * 0.9);
        br.rotation.set(rand(-1.2, 1.2), rand(0, 6), rand(-1.2, 1.2));
        br.translateY(bl / 2);
        tree.add(br);
      }
      tree.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
      this.group.add(tree);
    }

    // Colossal half-buried skull of a dead god — landmark on the horizon
    const skull = new THREE.Group();
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(9, 24, 16), bone);
    cranium.scale.set(1, 0.85, 1.1);
    skull.add(cranium);
    const holeMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(2.4, 12, 10), holeMat);
      eye.position.set(s * 3.6, -0.5, 8.2);
      skull.add(eye);
      const ember = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2200 }));
      ember.position.set(s * 3.6, -0.5, 9.4);
      skull.add(ember);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(1.2, 2.6, 3), holeMat);
    nose.position.set(0, -3.8, 8.6); nose.rotation.x = Math.PI;
    skull.add(nose);
    for (let i = 0; i < 2; i++) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(1.6, 16, 8), bone);
      horn.position.set(i ? 8 : -8, 6, 0);
      horn.rotation.z = i ? -0.7 : 0.7;
      skull.add(horn);
    }
    skull.position.set(0, 2, -52);
    skull.rotation.x = 0.15;
    this.group.add(skull);
  }

  _buildLights() {
    const hemi = new THREE.HemisphereLight(0x7a5a68, 0x1a0806, 2.0);
    this.scene.add(hemi);
    this.hemi = hemi;

    // Warm torch-like light that follows the warrior so he is always readable
    this.heroLight = new THREE.PointLight(0xffa060, 35, 16, 1.6);
    this.scene.add(this.heroLight);

    const moonLight = new THREE.DirectionalLight(0xff6a55, 2.2);
    moonLight.position.set(-14, 26, -18);
    moonLight.castShadow = true;
    moonLight.shadow.mapSize.set(1024, 1024);
    const sc = moonLight.shadow.camera;
    sc.left = -30; sc.right = 30; sc.top = 30; sc.bottom = -30; sc.near = 1; sc.far = 80;
    moonLight.shadow.bias = -0.0008;
    this.scene.add(moonLight);
    this.scene.add(moonLight.target);
    this.moonLight = moonLight;

    // Braziers with flickering fire
    const iron = new THREE.MeshStandardMaterial({ color: 0x1b1715, metalness: 0.8, roughness: 0.5 });
    const fireMat = new THREE.MeshBasicMaterial({ color: 0xff6a1a });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const r = ARENA_RADIUS - 2;
      const g = new THREE.Group();
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.25, 1.6, 6), iron);
      leg.position.y = 0.8;
      g.add(leg);
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.35, 0.5, 8, 1, true), iron);
      bowl.position.y = 1.75;
      g.add(bowl);
      const fire = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.2, 7), fireMat);
      fire.position.y = 2.3;
      g.add(fire);
      const light = new THREE.PointLight(0xff6a22, 40, 22, 1.6);
      light.position.y = 2.8;
      g.add(light);
      g.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
      this.group.add(g);
      this.braziers.push({ group: g, fire, light, phase: Math.random() * 10, pos: new THREE.Vector3(g.position.x, 2.4, g.position.z) });
    }
  }

  /** Red lightning — horror beat. */
  lightning(strength = 1) { this.flash = Math.max(this.flash, strength); }

  update(dt, t, embers, dread = 0) {
    for (const b of this.braziers) {
      const f = 0.75 + Math.sin(t * 11 + b.phase) * 0.12 + Math.sin(t * 23.7 + b.phase * 2) * 0.08 + (Math.random() - 0.5) * 0.15;
      // Under dread (boss present) fires gutter and almost die
      const gutter = dread > 0 && Math.random() < 0.02 * dread ? 0.1 : 1;
      b.light.intensity = 40 * f * gutter * (1 - dread * 0.35);
      b.fire.scale.set(1, f * 1.2, 1);
      if (Math.random() < dt * 14) embers.emit(b.pos, 1, { speed: 0.6, up: 2.5, color: 0xff7a2a, life: 1.6, spread: 0.6 });
    }
    // Occasional random lightning for atmosphere
    if (Math.random() < dt * (0.03 + dread * 0.08)) this.lightning(0.6 + Math.random() * 0.6);
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 2.5);
      const flick = this.flash * (Math.random() > 0.3 ? 1 : 0.2);
      this.hemi.intensity = 2.0 + flick * 8;
      this.moonLight.intensity = 2.2 + flick * 6;
    } else {
      this.hemi.intensity = 2.0 - dread * 0.5;
      this.moonLight.intensity = 2.2;
    }
    this.sigilMat.opacity = 0.35 + Math.sin(t * 1.3) * 0.15 + dread * 0.3;
  }

  followShadow(target) {
    this.heroLight.position.set(target.x, 4.5, target.z + 0.5);
    this.moonLight.position.set(target.x - 14, 26, target.z - 18);
    this.moonLight.target.position.copy(target);
  }
}
