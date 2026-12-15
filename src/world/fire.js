import * as THREE from 'three';

/** Shared GLSL noise. */
const NOISE = /* glsl */`
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float f = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { f += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
    return f;
  }
`;

/** Camera-facing billboard: the quad is expanded in view space around the object's origin. */
const BILLBOARD_VERT = /* glsl */`
  varying vec2 vUv;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vec3 scale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), 1.0);
    vec4 mvPosition = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mvPosition.xy += position.xy * scale.xy;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const timeUniform = { value: 0 };
export function setFireTime(t) { timeUniform.value = t; }

/** Procedural flame (additive, HDR so it blooms). */
export function flameMaterial(intensity = 3.2) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: timeUniform, uIntensity: { value: intensity }, uSeed: { value: Math.random() * 10 } },
    vertexShader: BILLBOARD_VERT.replace(/#include <fog_\w+>/g, ''),
    fragmentShader: /* glsl */`
      uniform float uTime, uIntensity, uSeed;
      varying vec2 vUv;
      ${NOISE}
      void main() {
        vec2 uv = vUv;
        float t = uTime * 1.6 + uSeed;
        // rising turbulence
        float n = fbm(vec2(uv.x * 3.0, uv.y * 2.2 - t * 2.0));
        float n2 = fbm(vec2(uv.x * 6.0 + 3.0, uv.y * 4.0 - t * 3.3));
        float x = (uv.x - 0.5) * 2.0;
        x += (n - 0.5) * 0.7 * uv.y;
        float shape = 1.0 - smoothstep(0.0, 1.0, abs(x) / max(0.05, (1.0 - uv.y) * 0.95));
        shape *= smoothstep(0.0, 0.12, uv.y);
        float body = shape * (0.55 + n2 * 0.9) - uv.y * 0.55;
        body = clamp(body * 1.8, 0.0, 1.0);
        vec3 col = mix(vec3(0.9, 0.12, 0.02), vec3(1.0, 0.55, 0.12), body);
        col = mix(col, vec3(1.0, 0.8, 0.5), smoothstep(0.85, 1.0, body) * 0.7);
        gl_FragColor = vec4(col * body * uIntensity, body);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Molten pool surface: crusted lava with glowing cracks that crawl. */
export function lavaMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
    vertexShader: /* glsl */`
      varying vec2 vXZ;
      varying vec2 vUv;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vXZ = wp.xz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      varying vec2 vXZ;
      varying vec2 vUv;
      #include <fog_pars_fragment>
      ${NOISE}
      void main() {
        vec2 p = vXZ * 0.35;
        float t = uTime * 0.15;
        float n = fbm(p + vec2(t, -t * 0.7));
        float n2 = fbm(p * 2.3 - vec2(t * 1.3, t * 0.4) + n);
        float crack = smoothstep(0.42, 0.5, n2) * (1.0 - smoothstep(0.5, 0.6, n2));
        float heat = smoothstep(0.35, 0.75, n) ;
        float edge = smoothstep(0.0, 0.35, 1.0 - length(vUv - 0.5) * 2.0); // cooler crust at the rim
        vec3 crust = vec3(0.05, 0.015, 0.01);
        vec3 glow = mix(vec3(1.2, 0.18, 0.02), vec3(2.6, 0.9, 0.2), heat);
        float g = clamp(heat * 0.7 + crack * 1.2, 0.0, 1.0) * edge;
        float pulse = 0.85 + 0.15 * sin(uTime * 1.7 + n * 6.0);
        vec3 col = mix(crust, glow * pulse, g);
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }
    `,
    fog: true,
  });
}

/** Soft drifting mist card (normal blending, very low alpha, fades out near the camera). */
export function mistMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: timeUniform, uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0.2 }, uSeed: { value: Math.random() * 50 } },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      varying float vDepth;
      void main() {
        vUv = uv;
        vec3 scale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), 1.0);
        vec4 mvPosition = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvPosition.xy += position.xy * scale.xy;
        vDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime, uOpacity, uSeed;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vDepth;
      ${NOISE}
      void main() {
        vec2 c = vUv - vec2(0.5, 0.35);
        float r = length(c * vec2(1.0, 1.7));
        float n = fbm(vUv * vec2(3.0, 1.5) + vec2(uTime * 0.03 + uSeed, uSeed));
        float a = smoothstep(0.5, 0.05, r) * smoothstep(0.3, 0.75, n);
        a *= smoothstep(5.0, 14.0, vDepth) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
        gl_FragColor = vec4(uColor, a * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
}

export const QUAD = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
export const QUAD_C = new THREE.PlaneGeometry(1, 1);
