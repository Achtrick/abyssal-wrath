import * as THREE from 'three';

/**
 * Patches three's fog chunks (before any material compiles) to add a low, ground-hugging
 * height fog on top of the usual exponential distance fog. It reads the scene's FogExp2
 * colour/density, so lightning and dread can still drive it. Costs two varyings, no textures.
 */
let patched = false;
export function patchHeightFog() {
  if (patched) return;
  patched = true;
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying float vFogDepth;
  varying float vFogWorldY;
#endif
`;
  C.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // world-space height without needing a world matrix: rotate the view-space position back
  vFogWorldY = cameraPosition.y + ( transpose( mat3( viewMatrix ) ) * mvPosition.xyz ).y;
#endif
`;
  C.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying float vFogWorldY;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`;
  C.fog_fragment = /* glsl */`
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    // thick ground mist that thins out with height
    float hFog = exp( - max( vFogWorldY, 0.0 ) * 0.55 ) * ( 1.0 - exp( - vFogDepth * fogDensity * 2.2 ) );
    fogFactor = clamp( fogFactor + hFog * 0.55 * ( 1.0 - fogFactor ), 0.0, 1.0 );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;
}
