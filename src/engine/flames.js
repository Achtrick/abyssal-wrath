import * as THREE from 'three';

/**
 * Volumetric-looking fire and smoke built from soft, rotating, growing point sprites.
 *  - `fire`: additive, HDR colour ramp (white-hot core -> orange -> deep red -> nothing) so bloom picks it up
 *  - `smoke`: normal-blended dark billows that grow and fade
 * One draw call per system; everything is CPU-simulated in typed arrays (no allocation per frame).
 */

let _flameTex = null;
function flameTexture() {
  if (_flameTex) return _flameTex;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  // value noise, a few octaves, masked by a soft radial falloff: a wispy flame tongue
  const rnd = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = rnd(xi, yi), b = rnd(xi + 1, yi), cc = rnd(xi, yi + 1), d = rnd(xi + 1, yi + 1);
    return a + (b - a) * u + (cc - a) * v + (a - b - cc + d) * u * v;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = x / S - 0.5, ny = y / S - 0.5;
      const r = Math.sqrt(nx * nx + ny * ny) * 2;
      let n = 0, amp = 0.55, f = 3;
      for (let o = 0; o < 4; o++) { n += noise(nx * f + 9.1, ny * f + 3.7) * amp; amp *= 0.5; f *= 2.1; }
      const fall = Math.max(0, 1 - r);
      const a = Math.max(0, Math.min(1, (fall * fall * (0.55 + n) - 0.08) * 1.6));
      const i = (y * S + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = a * 255;
    }
  }
  g.putImageData(img, 0, 0);
  _flameTex = new THREE.CanvasTexture(c);
  _flameTex.colorSpace = THREE.NoColorSpace;
  return _flameTex;
}

const VERT = /* glsl */`
  attribute float aAge;     // 0..1 (>=1 = dead)
  attribute float aSize;
  attribute float aSeed;
  uniform float uScale;
  uniform float uGrow;
  varying float vAge;
  varying float vSeed;
  varying float vNear;
  void main() {
    vAge = aAge;
    vSeed = aSeed;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = aSize * (1.0 + uGrow * aAge);
    // sprites right in front of the lens fade out instead of filling the screen
    vNear = smoothstep(1.2, 5.0, -mv.z);
    gl_PointSize = aAge >= 1.0 ? 0.0 : min(s * uScale / max(0.1, -mv.z), 260.0);
  }
`;

const FIRE_FRAG = /* glsl */`
  uniform sampler2D uTex;
  uniform float uIntensity;
  varying float vAge;
  varying float vSeed;
  varying float vNear;
  void main() {
    // rotate the sprite over its life so the flame "licks"
    float a = vSeed * 6.2831 + vAge * (vSeed - 0.5) * 5.0;
    vec2 p = gl_PointCoord - 0.5;
    p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
    float tex = texture2D(uTex, p + 0.5).a;
    vec3 hot = vec3(1.15, 0.8, 0.42);
    vec3 mid = vec3(0.95, 0.27, 0.04);
    vec3 cool = vec3(0.28, 0.035, 0.008);
    vec3 col = vAge < 0.18 ? mix(hot, mid, vAge / 0.18) : mix(mid, cool, smoothstep(0.18, 0.75, vAge));
    float alpha = tex * pow(1.0 - vAge, 1.3) * smoothstep(0.0, 0.06, vAge + 0.02) * vNear * 0.32;
    gl_FragColor = vec4(col * alpha * uIntensity, alpha);
  }
`;

const SMOKE_FRAG = /* glsl */`
  uniform sampler2D uTex;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAge;
  varying float vSeed;
  varying float vNear;
  void main() {
    float a = vSeed * 6.2831 + vAge * 1.5;
    vec2 p = gl_PointCoord - 0.5;
    p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
    float tex = texture2D(uTex, p + 0.5).a;
    float alpha = tex * sin(3.14159 * min(1.0, vAge * 1.15)) * uOpacity * vNear;
    gl_FragColor = vec4(uColor * (0.6 + vSeed * 0.5), alpha);
  }
`;

export class Flames {
  /**
   * @param {THREE.Scene} scene
   * @param {{max?: number, smoke?: boolean, grow?: number, gravity?: number, drag?: number}} o
   */
  constructor(scene, { max = 900, smoke = false, grow = 1.6, gravity = 3, drag = 2.2 } = {}) {
    this.max = max;
    this.gravity = gravity;
    this.drag = drag;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.age = new Float32Array(max).fill(1);
    this.life = new Float32Array(max).fill(1);
    this.size = new Float32Array(max);
    this.seed = new Float32Array(max);
    for (let i = 0; i < max; i++) this.seed[i] = Math.random();
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAge', new THREE.BufferAttribute(this.age, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1));
    this.uniforms = {
      uTex: { value: flameTexture() },
      uScale: { value: 600 },
      uGrow: { value: grow },
      uIntensity: { value: 1 },
      uColor: { value: new THREE.Color(0x0c0a09) },
      uOpacity: { value: 0.55 },
    };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: smoke ? SMOKE_FRAG : FIRE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: smoke ? THREE.NormalBlending : THREE.CustomBlending,
    });
    if (!smoke) {
      // premultiplied additive: colour adds, alpha does nothing to what is behind
      this.mat.blendSrc = THREE.OneFactor;
      this.mat.blendDst = THREE.OneFactor;
      this.mat.blendEquation = THREE.AddEquation;
    }
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = smoke ? 2 : 3;
    scene.add(this.points);
    this.cursor = 0;
    this.active = 0;
  }

  /** Point-size scale follows the viewport height so sprites keep their world size on every screen. */
  setViewport(heightPx, fovDeg) {
    this.uniforms.uScale.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  /**
   * Emit `count` particles at `p` with base velocity `v` (both {x,y,z}).
   * opts: size, life, spread (position jitter), jitter (velocity jitter), up (extra rise)
   */
  emit(p, v, count = 1, { size = 1, life = 0.8, spread = 0.2, jitter = 1, up = 0 } = {}) {
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      const i3 = i * 3;
      this.pos[i3] = p.x + (Math.random() - 0.5) * spread;
      this.pos[i3 + 1] = p.y + (Math.random() - 0.5) * spread;
      this.pos[i3 + 2] = p.z + (Math.random() - 0.5) * spread;
      this.vel[i3] = v.x + (Math.random() - 0.5) * 2 * jitter;
      this.vel[i3 + 1] = v.y + (Math.random() - 0.5) * 2 * jitter + up;
      this.vel[i3 + 2] = v.z + (Math.random() - 0.5) * 2 * jitter;
      this.size[i] = size * (0.65 + Math.random() * 0.7);
      this.life[i] = life * (0.7 + Math.random() * 0.6);
      this.age[i] = 0;
    }
    this.active = this.max;
  }

  update(dt) {
    if (!this.active) return;
    const { pos, vel, age, life } = this;
    const k = Math.exp(-this.drag * dt);
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (age[i] >= 1) continue;
      age[i] += dt / life[i];
      if (age[i] >= 1) { age[i] = 1; continue; }
      alive++;
      const i3 = i * 3;
      vel[i3] *= k; vel[i3 + 2] *= k;
      vel[i3 + 1] = vel[i3 + 1] * k + this.gravity * dt;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      if (pos[i3 + 1] < 0.1) { pos[i3 + 1] = 0.1; vel[i3 + 1] = Math.abs(vel[i3 + 1]) * 0.3; }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aAge.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    if (!alive) this.active = 0;
  }

  clear() {
    this.age.fill(1);
    this.geo.attributes.aAge.needsUpdate = true;
    this.active = 0;
  }
}

let _scorchTex = null;
/** Burnt ground decal: charred black blotch with a ragged edge. */
export function scorchTexture() {
  if (_scorchTex) return _scorchTex;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * S * 0.3;
    const x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r, rr = S * (0.08 + Math.random() * 0.16);
    const grd = g.createRadialGradient(x, y, 0, x, y, rr);
    grd.addColorStop(0, 'rgba(8,5,4,0.5)');
    grd.addColorStop(1, 'rgba(8,5,4,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, S, S);
  }
  _scorchTex = new THREE.CanvasTexture(c);
  return _scorchTex;
}
