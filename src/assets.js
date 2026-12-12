// Loads the Blender-built GLB assets and prepares them for rendering.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FILES = [
  'chaos_gun', 'sedan', 'taxi', 'police', 'bus', 'truck', 'firetruck', 'ambulance', 'airplane',
  'streetlight', 'trafficlight', 'tree', 'pine', 'hydrant', 'cone', 'barrier', 'barrel', 'container',
  'bench', 'crate', 'gaspump', 'dumpster', 'pedestrian',
];

export const assets = { models: {}, merged: {} };

// The Blender GLBs are bundled into the script (base64) so the game runs from a
// single page wherever it is hosted, with no extra file requests.
const SOURCES = import.meta.glob('./models/*.glb', { query: '?inline', import: 'default', eager: true });

function decode(dataUrl) {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export async function loadAssets(onProgress) {
  const loader = new GLTFLoader();
  let done = 0;
  await Promise.all(FILES.map(async (name) => {
    const src = SOURCES[`./models/${name}.glb`];
    if (!src) throw new Error(`missing model ${name}`);
    const gltf = await loader.parseAsync(decode(src), '');
    const root = gltf.scene;
    root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        const m = o.material;
        if (m) {
          m.envMapIntensity = 1.0;
          if (m.name === 'Glass' || m.name === 'CoreGlass') { m.envMapIntensity = 1.6; }
          if (m.name === 'CoreGlass') { m.transparent = true; m.depthWrite = false; o.castShadow = false; }
        }
      }
    });
    assets.models[name] = root;
    done++;
    if (onProgress) onProgress(done / FILES.length, name);
  }));
  // Pre-merge static props per material for instancing
  for (const name of ['streetlight', 'trafficlight', 'tree', 'pine', 'hydrant', 'cone', 'barrier', 'barrel', 'container', 'bench', 'crate', 'gaspump', 'dumpster', 'sedan', 'taxi', 'police', 'bus', 'truck', 'airplane']) {
    assets.merged[name] = mergeByMaterial(assets.models[name]);
  }
  return assets;
}

// Returns [{geometry, material}] with all transforms baked, one entry per material.
export function mergeByMaterial(root) {
  root.updateMatrixWorld(true);
  const groups = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    // keep consistent attributes
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const key = o.material.name || o.material.uuid;
    if (!groups.has(key)) groups.set(key, { material: o.material, geos: [] });
    groups.get(key).geos.push(g.index ? g.toNonIndexed() : g);
  });
  const out = [];
  for (const { material, geos } of groups.values()) {
    const geometry = mergeGeometries(geos, false);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    out.push({ geometry, material });
  }
  return out;
}

export function boundsOf(root) {
  const b = new THREE.Box3().setFromObject(root);
  return b;
}

// Deep clone with independent materials for tinting.
export function cloneModel(name, tint) {
  const src = assets.models[name];
  const c = src.clone(true);
  const matCache = new Map();
  c.traverse((o) => {
    if (o.isMesh) {
      if (!matCache.has(o.material)) {
        const needsOwn = ['Paint', 'SirenRed', 'SirenBlue', 'HeadLight', 'TailLight', 'Glass', 'PaintSecondary'].includes(o.material.name);
        matCache.set(o.material, needsOwn ? o.material.clone() : o.material);
      }
      o.material = matCache.get(o.material);
      if (tint && o.material.name === 'Paint') o.material.color.set(tint);
    }
  });
  return c;
}
