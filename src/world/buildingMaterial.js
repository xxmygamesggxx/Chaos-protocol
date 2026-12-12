// PBR facade material for voxel buildings: atlas-mapped per instance, with
// night-time window lights, damage darkening and shattered windows.
import * as THREE from 'three';
import { ATLAS_TILES } from '../engine/textures.js';

export const buildingUniforms = {
  uNight: { value: 0 },
  uMask: { value: null },
  uTime: { value: 0 },
  uWet: { value: 0 },
};

export function createBuildingMaterial(atlas, opts = {}) {
  buildingUniforms.uMask.value = atlas.mask;
  const m = new THREE.MeshStandardMaterial({
    map: atlas.albedo,
    normalMap: atlas.normal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 1,
    metalness: 1,
    envMapIntensity: 1.25,
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, buildingUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aInfo;
        varying vec4 vInfo;
        varying vec3 vFUV;
        varying vec3 vCell;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vInfo = aInfo;
        #ifdef USE_INSTANCING
          vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vCell = instanceMatrix[3].xyz;
        #else
          vec3 sc = vec3(1.0); vCell = vec3(0.0);
        #endif
        vec3 pp = position + 0.5;
        vec3 an = abs(normal);
        float repV = max(1.0, floor(sc.y / 3.4 + 0.5));
        if (an.y > 0.5) {
          vFUV = vec3(pp.x * sc.x / 8.0, pp.z * sc.z / 8.0, normal.y > 0.0 ? 1.0 : 2.0);
        } else if (an.x > 0.5) {
          float repU = max(1.0, floor(sc.z / 4.0 + 0.5));
          vFUV = vec3(pp.z * repU, pp.y * repV, 0.0);
        } else {
          float repU = max(1.0, floor(sc.x / 4.0 + 0.5));
          vFUV = vec3(pp.x * repU, pp.y * repV, 0.0);
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uMask; uniform float uNight; uniform float uTime; uniform float uWet;
        varying vec4 vInfo; varying vec3 vFUV; varying vec3 vCell;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        vec2 gTuv; vec2 gGx; vec2 gGy; vec4 gMask; float gBroken; float gStyle;`)
      .replace('#include <map_fragment>', `
        float flags = vInfo.w;
        gStyle = vInfo.x;
        if (vFUV.z > 0.5) {
          gStyle = vFUV.z < 1.5 ? (mod(floor(flags / 2.0), 2.0) > 0.5 ? 9.0 : (gStyle == 13.0 ? 13.0 : 7.0)) : 8.0;
        } else if (mod(flags, 2.0) > 0.5) {
          gStyle = 6.0;
        }
        float fu = clamp(fract(vFUV.x), 0.004, 0.996);
        gTuv = vec2((gStyle + fu) / ${ATLAS_TILES.toFixed(1)}, fract(vFUV.y));
        gGx = dFdx(vFUV.xy) * vec2(1.0 / ${ATLAS_TILES.toFixed(1)}, 1.0);
        gGy = dFdy(vFUV.xy) * vec2(1.0 / ${ATLAS_TILES.toFixed(1)}, 1.0);
        vec4 texelColor = textureGrad(map, gTuv, gGx, gGy);
        gMask = textureGrad(uMask, gTuv, gGx, gGy);
        float seed = vInfo.y;
        float tint = 0.86 + 0.28 * h21(vec2(seed, 7.0));
        texelColor.rgb *= mix(vec3(1.0), vec3(tint, tint * 0.98, tint * 0.95), 1.0 - gMask.b);
        float dmg = vInfo.z;
        float dn = h21(floor(vFUV.xy * 6.0) + vCell.xz);
        gBroken = (dmg > 0.22 && gMask.r > 0.5 && vFUV.z < 0.5 && h21(floor(vFUV.xy) + vCell.xy) < dmg * 1.6) ? 1.0 : 0.0;
        texelColor.rgb *= 1.0 - smoothstep(0.1, 1.0, dmg) * (0.45 + 0.4 * dn);
        texelColor.rgb = mix(texelColor.rgb, vec3(0.018, 0.016, 0.014), gBroken);
        diffuseColor *= texelColor;
      `)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = mix(gMask.g, 0.95, gBroken);
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.35, uWet * step(0.5, 1.0 - abs(vFUV.z - 1.0)));
      `)
      .replace('#include <metalnessmap_fragment>', `
        float metalnessFactor = mix(gMask.b, 0.0, gBroken);
      `)
      .replace('#include <normal_fragment_maps>', `
        vec3 mapN = textureGrad(normalMap, gTuv, gGx, gGy).xyz * 2.0 - 1.0;
        mapN.xy *= normalScale;
        normal = normalize(tbn * mapN);
      `)
      .replace('#include <emissivemap_fragment>', `
        if (vFUV.z < 0.5 && gBroken < 0.5) {
          vec2 win = floor(vFUV.xy * vec2(2.0, 1.0));
          float r = h21(win + vCell.xz * 0.37 + vCell.y * 1.7 + seed);
          float on = step(0.42, r) * smoothstep(0.0, 1.0, uNight);
          vec3 wc = mix(vec3(1.0, 0.72, 0.42), vec3(0.75, 0.86, 1.0), step(0.8, r));
          float flick = 0.85 + 0.15 * sin(uTime * 0.7 + r * 30.0);
          float isSign = (gStyle == 6.0 && gTuv.y > 0.8) ? 1.0 : 0.0;
          totalEmissiveRadiance += gMask.r * on * wc * 1.5 * flick * (1.0 - isSign) * (1.0 - vInfo.z);
          totalEmissiveRadiance += isSign * texelColor.rgb * 2.5 * smoothstep(0.2, 1.0, uNight);
        }
      `);
    m.userData.shader = shader;
  };
  m.customProgramCacheKey = () => 'chaos-building-v2';
  return m;
}
