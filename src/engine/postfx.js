import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';

/**
 * Quality tiers. Phones/tablets (coarse pointer) get a lighter pipeline.
 * Override with ?quality=low|mobile|high in the URL for testing.
 */
export function detectQuality() {
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  let tier = coarse ? 'mobile' : 'high';
  try {
    const q = new URLSearchParams(location.search).get('quality');
    if (q === 'low' || q === 'mobile' || q === 'high') tier = q;
  } catch (e) { /* ignore */ }
  const dpr = window.devicePixelRatio || 1;
  const T = {
    high: { pixelRatio: Math.min(dpr, 2), msaa: 4, shadowMapSize: 2048, shadowExtent: 26, bloomScale: 0.5, ao: true, fireLights: 5, grain: 0.045 },
    mobile: { pixelRatio: Math.min(dpr, 1.5), msaa: 2, shadowMapSize: 1024, shadowExtent: 20, bloomScale: 0.35, ao: false, fireLights: 3, grain: 0.035 },
    low: { pixelRatio: Math.min(dpr, 1), msaa: 0, shadowMapSize: 512, shadowExtent: 18, bloomScale: 0.25, ao: false, fireLights: 2, grain: 0.03 },
  }[tier];
  return { tier, mobile: tier !== 'high', adaptive: coarse, ...T };
}

/** Final pass: subtle chromatic aberration, colour grading, vignette and film grain. */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uGrain: { value: 0.045 },
    uVignette: { value: 0.3 },
    uDread: { value: 0 },
    uRage: { value: 0 },
    uHurt: { value: 0 },
    uSlow: { value: 0 },       // slow motion: drained colour, cold shadows, radial streaks
    uBlur: { value: 0 },       // radial zoom blur strength
    uBlurCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uFlash: { value: 0 },      // impact flash
    uFlashColor: { value: new THREE.Color(1, 0.75, 0.5) },
    uLetterbox: { value: 0 },  // cinematic bars 0..1
    uHeat: { value: 0 },       // fire breath heat haze
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime, uGrain, uVignette, uDread, uRage, uHurt, uSlow, uBlur, uFlash, uLetterbox, uHeat;
    uniform vec2 uRes, uBlurCenter;
    uniform vec3 uFlashColor;
    varying vec2 vUv;
    float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    void main() {
      vec2 uv = vUv;
      // heat shimmer near the bottom of the frame while fire breath rages
      if (uHeat > 0.001) {
        uv.x += sin(uv.y * 60.0 + uTime * 14.0) * 0.0025 * uHeat * (1.2 - uv.y);
        uv.y += cos(uv.x * 50.0 + uTime * 11.0) * 0.0018 * uHeat * (1.2 - uv.y);
      }
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);
      float ca = (0.0025 + uHurt * 0.006 + uRage * 0.004 + uSlow * 0.006) * r2 * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ca).b;
      // radial zoom blur (slow motion, dashes, the dragon's dive)
      if (uBlur > 0.001) {
        vec2 d = (uv - uBlurCenter) * uBlur * 0.022;
        vec3 acc = col;
        for (int i = 1; i < 7; i++) acc += texture2D(tDiffuse, uv - d * float(i)).rgb;
        col = acc / 7.0;
      }
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // slow motion: bleached, cold, with the highlights kept hot
      col = mix(col, mix(vec3(l) * vec3(0.9, 0.96, 1.08), col, smoothstep(0.5, 1.0, l)), uSlow * 0.42);
      // split toning: cold shadows, warm (ember) highlights
      col += vec3(-0.006, 0.002, 0.018) * (1.0 - smoothstep(0.0, 0.35, l));
      col *= mix(vec3(1.0), vec3(1.07, 0.97, 0.9), smoothstep(0.35, 1.0, l));
      // saturation: a little richer, drained under dread
      col = mix(vec3(l), col, 1.08 - uDread * 0.35);
      // gentle S-curve contrast
      col = clamp(col, 0.0, 1.0);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);
      // wrath / dread push toward blood red
      col = mix(col, col * vec3(1.3, 0.7, 0.65), uRage * 0.45 + uDread * 0.12);
      // vignette (the HUD adds its own darker one on top)
      float v = smoothstep(0.95, 0.3, sqrt(r2) * 1.3);
      col *= mix(1.0 - uVignette, 1.0, v);
      col = mix(col, vec3(0.3, 0.0, 0.0), (1.0 - v) * uHurt * 0.5);
      // film grain, stronger in the shadows
      float n = hash(vUv * uRes + fract(uTime * 7.31) * 113.0) - 0.5;
      col += n * uGrain * (1.2 - l);
      col += uFlashColor * uFlash;
      // letterbox bars slide in from the edges
      float bar = uLetterbox * 0.115;
      col *= step(bar, vUv.y) * step(vUv.y, 1.0 - bar);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostFX {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.q = quality;
    this.enabled = true;
    this.pixelRatio = quality.pixelRatio;
    this._frameTimes = [];
    this._adaptT = 0;

    const size = renderer.getSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: quality.msaa });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(this.pixelRatio);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    if (quality.ao) {
      try {
        this.ao = new GTAOPass(scene, camera, size.x, size.y);
        this.ao.output = GTAOPass.OUTPUT.Default;
        this.ao.blendIntensity = 0.75;
        this.ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1, scale: 1, samples: 12 });
        this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
        this.composer.addPass(this.ao);
      } catch (e) {
        console.warn('[postfx] AO disabled:', e);
        this.ao = null;
      }
    }

    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x * quality.bloomScale, size.y * quality.bloomScale), 0.6, 0.5, 0.9);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.grade.uniforms.uGrain.value = quality.grain;
    this.composer.addPass(this.grade);
  }

  setSize(w, h) {
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);
    // bloom runs at a fraction of the screen resolution
    this.bloom.resolution.set(w * this.q.bloomScale, h * this.q.bloomScale);
    this.bloom.setSize(w * this.pixelRatio * this.q.bloomScale, h * this.pixelRatio * this.q.bloomScale);
    this.grade.uniforms.uRes.value.set(w * this.pixelRatio, h * this.pixelRatio);
  }

  /** mood: {dread, rage, hurt, slow, blur, flash, letterbox, heat} in 0..1 */
  render(dt, mood = {}) {
    if (!this.enabled) { this.renderer.render(this.scene, this.camera); return; }
    const u = this.grade.uniforms;
    u.uTime.value += dt;
    u.uDread.value = mood.dread || 0;
    u.uRage.value = mood.rage || 0;
    u.uHurt.value = mood.hurt || 0;
    u.uSlow.value = mood.slow || 0;
    u.uBlur.value = mood.blur || 0;
    u.uFlash.value = mood.flash || 0;
    u.uLetterbox.value = mood.letterbox || 0;
    u.uHeat.value = mood.heat || 0;
    if (mood.blurCenter) u.uBlurCenter.value.copy(mood.blurCenter);
    // big fires are already bright: keep their bloom from washing the whole frame out
    const fire = Math.min(1, (mood.heat || 0) + (mood.fire || 0));
    this.bloom.strength = (0.58 + (mood.rage || 0) * 0.35 + (mood.dread || 0) * 0.15 + (mood.slow || 0) * 0.25 + (mood.flash || 0) * 0.6) * (1 - fire * 0.6);
    this.bloom.threshold = 0.9 + fire * 0.9;
    this.composer.render(dt);
    this._adapt(dt);
  }

  /** On phones: lower the resolution if we are consistently slow. */
  _adapt(dt) {
    if (!this.q.adaptive) return;
    this._frameTimes.push(dt);
    if (this._frameTimes.length < 90) return;
    const avg = this._frameTimes.reduce((a, b) => a + b, 0) / this._frameTimes.length;
    this._frameTimes.length = 0;
    let pr = this.pixelRatio;
    if (avg > 1 / 40 && pr > 0.75) pr = Math.max(0.75, pr - 0.15);
    else if (avg < 1 / 57 && pr < this.q.pixelRatio) pr = Math.min(this.q.pixelRatio, pr + 0.1);
    if (pr !== this.pixelRatio) {
      this.pixelRatio = pr;
      this.setSize(window.innerWidth, window.innerHeight);
    }
  }
}
