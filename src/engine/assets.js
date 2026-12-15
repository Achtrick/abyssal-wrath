import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * Character model registry and preloader.
 *
 * Every model is optional: if a file fails to load (or WebGL/wasm is unavailable) `getModel()`
 * returns null and the entities fall back to their procedural meshes.
 *
 * Paths are relative to the page because the packaged app is served from the app bundle.
 * The GLBs are meshopt-compressed; the decoder is bundled JS (no CDN, no extra files).
 */
const BASE = './assets/models/characters/';

/** name -> { file, height } ; height = the size (metres) the model's bind pose is normalised to. */
export const MODEL_DEFS = {
  hero: { file: 'hero_knight.glb', height: 1.95 },
  helmGreat: { file: 'helm_great.glb' },
  helmVisor: { file: 'helm_visor.glb' },
  helmCrusader: { file: 'helm_crusader.glb' },
  hollowed: { file: 'hollowed_zombie.glb', height: 2.05 },
  gravebound: { file: 'gravebound_orc.glb', height: 4.1 },
  wraith: { file: 'wraith_horror.glb', height: 2.7 },
  colossus: { file: 'colossus_werewolf.glb', height: 9.2 },
  maws: { file: 'maws_kraken.glb', height: 6.2 },
  dragon: { file: '../dragon/dragon.glb' },   // static sculpt: auto-rigged at runtime (entities/dragon/rig.js)
};

const cache = new Map();
let preloadPromise = null;

/**
 * Load every model once. `onProgress(fraction, label)` is called as files arrive.
 * Never rejects: failures are logged and the procedural fallback is used.
 */
export function preloadAssets(onProgress = () => {}) {
  if (preloadPromise) return preloadPromise;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const names = Object.keys(MODEL_DEFS);
  const progress = Object.fromEntries(names.map((n) => [n, 0]));
  const report = (label) => {
    const f = names.reduce((s, n) => s + progress[n], 0) / names.length;
    onProgress(Math.min(1, f), label);
  };
  report('');
  preloadPromise = Promise.all(names.map((name) => new Promise((resolve) => {
    const def = MODEL_DEFS[name];
    loader.load(BASE + def.file, (gltf) => {
      try {
        cache.set(name, prepare(gltf, def));
      } catch (e) {
        console.warn('[assets] could not prepare', name, e);
      }
      progress[name] = 1;
      report(name);
      resolve();
    }, (ev) => {
      if (ev.lengthComputable && ev.total) { progress[name] = Math.min(0.99, ev.loaded / ev.total); report(name); }
    }, (err) => {
      console.warn('[assets] failed to load', def.file, '- using procedural model.', err?.message || err);
      progress[name] = 1;
      report(name);
      resolve();
    });
  }))).then(() => { onProgress(1, 'done'); return cache; });
  return preloadPromise;
}

/** Normalise scale so the bind pose stands `def.height` tall with feet at y=0, centred on x/z. */
function prepare(gltf, def) {
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const geoms = new Set();
  root.traverse((o) => {
    if (o.isMesh) {
      geoms.add(o.geometry);
      o.geometry.userData.shared = true; // never dispose: all clones share it
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.userData.shared = true; });
    }
  });
  let scale = 1;
  const offset = new THREE.Vector3();
  if (def.height) {
    const box = new THREE.Box3().setFromObject(root, true);
    const size = box.getSize(new THREE.Vector3());
    if (size.y > 0) scale = def.height / size.y;
    const c = box.getCenter(new THREE.Vector3());
    offset.set(-c.x * scale, -box.min.y * scale, -c.z * scale);
  }
  return { scene: root, animations: gltf.animations, scale, offset, tris: [...geoms].reduce((s, g) => s + (g.index ? g.index.count : g.attributes.position.count) / 3, 0) };
}

export function hasModel(name) { return cache.has(name); }

/** The loaded glTF scene itself (not a clone): for code that builds its own meshes from the source data. */
export function getSource(name) { return cache.get(name)?.scene || null; }

/**
 * Returns a new, independent instance of a loaded model:
 *   { root, clips: {name: AnimationClip}, mixer, bones: {name: Bone}, meshes: [Mesh] }
 * `root` is a Group already scaled/offset so its feet rest at y=0 and it faces +Z.
 * Materials are cloned per instance (so hit-flash and skins never leak between enemies);
 * geometry and textures stay shared.
 */
export function getModel(name, { cloneMaterials = true } = {}) {
  const src = cache.get(name);
  if (!src) return null;
  const inner = SkeletonUtils.clone(src.scene);
  inner.scale.multiplyScalar(src.scale);
  inner.position.copy(src.offset);
  const root = new THREE.Group();
  root.name = name + '-model';
  root.add(inner);
  const bones = {};
  const meshes = [];
  const matMap = new Map();
  inner.traverse((o) => {
    if (o.isBone) bones[o.name] = o;
    if (o.isMesh) {
      meshes.push(o);
      o.castShadow = true;
      o.receiveShadow = false;
      if (o.isSkinnedMesh) o.frustumCulled = false; // animated bounds are not tracked
      if (cloneMaterials) {
        const clone = (m) => {
          if (!matMap.has(m)) { const c = m.clone(); c.userData = { srcName: m.name }; matMap.set(m, c); }
          return matMap.get(m);
        };
        o.material = Array.isArray(o.material) ? o.material.map(clone) : clone(o.material);
      }
    }
  });
  const clips = {};
  for (const c of src.animations) {
    const short = c.name.includes('|') ? c.name.split('|').pop() : c.name;
    clips[short] = c;
  }
  const mixer = src.animations.length ? new THREE.AnimationMixer(inner) : null;
  return { root, inner, clips, mixer, bones, meshes, materials: [...matMap.values()] };
}

// ---------------------------------------------------------------------------------------------
// Small helpers used by the entities to layer procedural motion on top of clips.

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qc = new THREE.Quaternion();
const _axis = new THREE.Vector3();

/**
 * Rotate `bone` by `angle` around an axis expressed in the space of `space` (normally the
 * entity's model root, where +Z is forward, +Y up and +X the model's left).
 * Call after mixer.update(); the rotation is applied on top of the current pose.
 */
export function rotateBone(bone, space, ax, ay, az, angle) {
  if (!bone || !angle) return;
  const parent = bone.parent;
  // orientation of the parent relative to `space`
  space.getWorldQuaternion(_qa);
  parent.getWorldQuaternion(_qb);
  _qc.copy(_qa).invert().multiply(_qb); // parent in space
  _axis.set(ax, ay, az).normalize().applyQuaternion(_qc.clone().invert());
  _qa.setFromAxisAngle(_axis, angle);
  bone.quaternion.premultiply(_qa);
  bone.updateMatrixWorld(true);
}

/** Fade the mixer to a clip (no-op if it is already the active clip). Returns the action. */
export function playClip(rig, name, { fade = 0.2, loop = true, timeScale = 1, restart = false, clamp = false } = {}) {
  if (!rig?.mixer) return null;
  const clip = rig.clips[name];
  if (!clip) return null;
  const action = rig.mixer.clipAction(clip);
  if (rig.current === action && !restart) { action.timeScale = timeScale; return action; }
  action.reset();
  action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  action.clampWhenFinished = clamp || !loop;
  action.timeScale = timeScale;
  action.enabled = true;
  action.setEffectiveWeight(1);
  if (rig.current && rig.current !== action) {
    action.crossFadeFrom(rig.current, fade, false);
  }
  action.play();
  rig.current = action;
  return action;
}

/** Collect the materials of a rig whose names match, for recolouring. */
export function findMaterials(rig, test) {
  return rig.materials.filter((m) => test(m.userData.srcName || m.name || ''));
}

const _v = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();

/**
 * An Object3D parented to `bone` whose axes match `space` (the entity's model root) in the current
 * pose and whose scale cancels the bone's, so children can be placed in metres, +Y up, +Z forward.
 */
export function alignedSocket(bone, space) {
  space.updateWorldMatrix(true, true);
  const s = new THREE.Object3D();
  space.getWorldQuaternion(_q1);
  bone.getWorldQuaternion(_q2);
  s.quaternion.copy(_q2.invert().multiply(_q1));
  bone.getWorldScale(_v);
  const bs = _v.x;
  space.parent ? space.parent.getWorldScale(_v) : _v.set(1, 1, 1);
  s.scale.setScalar(_v.x / bs);
  bone.add(s);
  return s;
}

/** Position of `obj` expressed in `space` (metres in the entity's model frame). */
export function posIn(space, obj) {
  space.updateWorldMatrix(true, true);
  return space.worldToLocal(obj.getWorldPosition(new THREE.Vector3()));
}

/**
 * Make a PBR material look dead: desaturate its texture, tint it, darken it, and optionally add a
 * fresnel rim glow. Programs are shared between materials with the same settings.
 */
export function horrorize(mat, { desat = 0.5, tint = 0xffffff, dark = 1, rim = null, rimPower = 2.5, rimStrength = 1 } = {}) {
  const tintC = new THREE.Color(tint).multiplyScalar(dark);
  const rimC = rim !== null ? new THREE.Color(rim) : null;
  mat.userData.horror = { desat, tint: tintC, rim: rimC };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDesat = { value: desat };
    shader.uniforms.uTint = { value: tintC };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uDesat;\nuniform vec3 uTint;' + (rimC ? '\nuniform vec3 uRim;\nuniform float uRimStrength;' : ''))
      .replace('#include <map_fragment>', `#include <map_fragment>
        { float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(l), uDesat) * uTint; }`);
    if (rimC) {
      shader.uniforms.uRim = { value: rimC };
      shader.uniforms.uRimStrength = { value: rimStrength };
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float fr = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), ${rimPower.toFixed(2)});
          totalEmissiveRadiance += uRim * fr * uRimStrength; }`);
    }
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => `horror-${desat}-${rimC ? rimPower : 'n'}`;
  mat.needsUpdate = true;
  return mat;
}
