// Ocean water material, the tsunami wave and the flood system it leaves behind.
import * as THREE from 'three';
import { CITY } from '../config.js';

export const waterUniforms = { uTime: { value: 0 } };

// Shared water: PBR with animated normals, foam, depth tint.
export function createWaterMaterial(normalTex, noiseTex, opts = {}) {
  const m = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0x0f2d38, roughness: 0.06, metalness: 0.0, normalMap: normalTex,
    transparent: opts.transparent ?? false, opacity: opts.opacity ?? 1, envMapIntensity: 1.3,
  });
  m.normalScale.set(0.35, 0.35);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterUniforms.uTime;
    shader.uniforms.uNoise = { value: noiseTex };
    shader.uniforms.uFoam = { value: opts.foam ?? 0.0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; uniform float uTime;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; uniform float uTime; uniform sampler2D uNoise; uniform float uFoam;')
      .replace('#include <normal_fragment_maps>', `
        vec2 wuv = vWPos.xz * 0.045;
        vec3 n1 = texture2D(normalMap, wuv + vec2(uTime * 0.012, uTime * 0.008)).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(normalMap, wuv * 2.3 - vec2(uTime * 0.017, -uTime * 0.011)).xyz * 2.0 - 1.0;
        vec3 n3 = texture2D(normalMap, wuv * 0.25 + vec2(-uTime * 0.004, uTime * 0.006)).xyz * 2.0 - 1.0;
        vec3 mapN = normalize(n1 + n2 * 0.6 + n3 * 0.8);
        mapN.xy *= normalScale;
        normal = normalize(tbn * mapN);
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float fn = texture2D(uNoise, vWPos.xz * 0.02 + uTime * 0.01).r;
        float foam = smoothstep(0.62, 0.8, fn) * uFoam;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.9, 0.92), foam);
      `);
  };
  m.customProgramCacheKey = () => 'water' + (opts.foam ?? 0);
  return m;
}

const waveVS = /* glsl */`
  uniform float uTime; uniform float uH; varying vec3 vWPos; varying vec2 vUv; varying float vCrest;
  void main(){
    vUv = uv;
    vec3 p = position;
    float n = sin(p.z * 0.03 + uTime * 0.7) * 0.5 + sin(p.z * 0.071 - uTime) * 0.3 + sin(p.z * 0.17 + uTime * 1.7) * 0.2;
    p.y *= 1.0 + n * 0.12;
    p.x += n * uH * 0.15 * uv.x;
    vCrest = uv.x;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const waveFS = /* glsl */`
  uniform float uTime; uniform sampler2D uNoise; uniform vec3 uSun; uniform samplerCube envMapX;
  varying vec3 vWPos; varying vec2 vUv; varying float vCrest;
  void main(){
    vec3 dx = dFdx(vWPos), dy = dFdy(vWPos);
    vec3 N = normalize(cross(dx, dy));
    if (!gl_FrontFacing) N = -N;
    float n = texture2D(uNoise, vWPos.yz * 0.03 + vec2(uTime * 0.2, 0.0)).r;
    float n2 = texture2D(uNoise, vWPos.xz * 0.05 - vec2(uTime * 0.05)).r;
    vec3 V = normalize(cameraPosition - vWPos);
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    vec3 deep = vec3(0.02, 0.12, 0.15), shallow = vec3(0.05, 0.32, 0.36);
    vec3 col = mix(deep, shallow, smoothstep(0.3, 0.9, vCrest) * 0.8 + n * 0.2);
    float diff = max(dot(N, normalize(uSun)), 0.0);
    col *= 0.5 + diff * 0.8;
    col += vec3(0.6, 0.72, 0.8) * fres * 0.7;
    float foam = smoothstep(0.75, 0.98, vCrest + n * 0.25) + smoothstep(0.55, 0.85, n2) * 0.35 * vCrest;
    col = mix(col, vec3(0.92, 0.96, 0.98), clamp(foam, 0.0, 1.0));
    gl_FragColor = vec4(col, 0.97);
    #include <colorspace_fragment>
  }`;

export class Flood {
  constructor(game) {
    this.game = game;
    this.front = Infinity; // west-most x reached by water
    this.level = -10; // water level (world y) behind the front
    this.flow = new THREE.Vector3(-6, 0, 0);
    const geo = new THREE.PlaneGeometry(1, 1, 1, 1).rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, game.floodMaterial);
    this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    game.scene.add(this.mesh);
    this.active = false;
  }

  levelAt(x) {
    if (!this.active || x < this.front) return -100;
    return this.level;
  }

  flowAt() { return this.flow; }

  set(front, level) {
    this.active = level > -1;
    this.front = front;
    this.level = level;
    if (!this.active) { this.mesh.visible = false; return; }
    this.mesh.visible = true;
    const x1 = CITY.SEA_X + 200;
    const x0 = Math.min(front, x1 - 1);
    this.mesh.scale.set(x1 - x0, 1, 2200);
    this.mesh.position.set((x0 + x1) / 2, level, 0);
  }
}

export class Tsunami {
  constructor(game, target, power) {
    this.game = game;
    this.power = power;
    this.name = 'TSUNAMI';
    this.H0 = 22 * power * Math.sqrt(game.settings.intensity);
    this.x = CITY.SEA_X + 380;
    this.speed = 38;
    this.t = 0;
    this.stopX = Math.max(CITY.RIVER_X1 + 40, (target ? target.x : -200) - 250);
    this.reach = this.x - this.stopX;
    this.floodPeak = this.H0 * 0.42;
    this.timeLeft = 99;
    // wave geometry: profile (x across, y up) extruded along z
    const segX = 40, segZ = 120;
    const W = 2400, L = 140;
    const geo = new THREE.PlaneGeometry(L, W, segX, segZ);
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const u = uv.getX(i); // 0 back .. 1 front
      const z = pos.getY(i);
      // breaking wave profile
      let y;
      if (u < 0.8) y = Math.pow(u / 0.8, 1.6);
      else { const k = (u - 0.8) / 0.2; y = 1.0 + Math.sin(k * Math.PI * 0.5) * 0.12 - k * k * 1.12; }
      let x = -L / 2 + u * L;
      if (u > 0.85) x += (u - 0.85) * L * 0.6 * (1.0 - (u - 0.85) / 0.15 * 0.5); // curl forward
      pos.setXYZ(i, -x, Math.max(0, y), z);
    }
    geo.computeVertexNormals();
    this.waveMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uH: { value: this.H0 }, uNoise: { value: game.textures.fx.noise }, uSun: { value: game.renderer.sunDir } },
      vertexShader: waveVS, fragmentShader: waveFS, side: THREE.DoubleSide, transparent: true,
    });
    this.mesh = new THREE.Mesh(geo, this.waveMat);
    this.mesh.renderOrder = 5;
    game.scene.add(this.mesh);
    this.sound = game.audio.loop('ocean', this.mesh, { volume: 1.0 });
    this.acc = 0;
    this.phase = 'advance';
    this.recede = 0;
    game.ui.toast('TSUNAMI INCOMING FROM THE EAST');
  }

  get alive() { return this.phase !== 'done'; }

  heightAt(x) {
    const travelled = Math.max(0, CITY.BEACH_X - x);
    return this.H0 * Math.max(0.12, 1 - travelled / (this.reach + 200));
  }

  update(dt) {
    const g = this.game;
    this.t += dt;
    this.waveMat.uniforms.uTime.value = this.t;
    if (this.phase === 'advance') {
      // shoaling: slows and steepens near the shore
      const onShore = this.x < CITY.SEA_X;
      const sp = onShore ? this.speed * (0.55 + 0.45 * (this.heightAt(this.x) / this.H0)) : this.speed * 1.6;
      this.x -= sp * dt;
      const H = onShore ? this.heightAt(this.x) : this.H0 * Math.min(1, 0.4 + (CITY.SEA_X + 900 - this.x) / 900);
      this.mesh.position.set(this.x, -1.5, 0);
      this.mesh.scale.set(1 + H / 30, H, 1);
      this.timeLeft = Math.max(0, (this.x - this.stopX) / sp);
      // flood fills behind the front
      if (onShore) {
        const lvl = Math.min(this.floodPeak, g.flood.level < 0 ? 0.2 : g.flood.level + dt * 1.5);
        g.flood.set(this.x + 30, Math.max(lvl, 0.2));
        g.flood.flow.set(-sp * 0.6, 0, 0);
        this._impact(H, dt, sp);
      }
      if (this.x <= this.stopX) { this.phase = 'collapse'; this.recede = 0; }
    } else if (this.phase === 'collapse') {
      this.recede += dt;
      const k = Math.min(1, this.recede / 3);
      this.mesh.scale.y = Math.max(0.01, this.mesh.scale.y * (1 - k * 0.1));
      this.mesh.position.x -= 4 * dt;
      if (this.mesh.scale.y < 0.5 || k >= 1) { this.mesh.visible = false; this.phase = 'drain'; this.recede = 0; }
      if (this.sound) this.sound.setVolume(1 - k);
    } else if (this.phase === 'drain') {
      this.recede += dt;
      const lvl = this.floodPeak * Math.max(0, 1 - this.recede / 35);
      g.flood.flow.set(4, 0, 0);
      g.flood.set(g.flood.front, lvl - 0.3);
      if (lvl <= 0.35) { g.flood.set(Infinity, -10); this.phase = 'done'; }
    }
  }

  _impact(H, dt, sp) {
    const g = this.game;
    const front = this.x;
    const band = 26;
    const intensity = g.settings.intensity * this.power;
    // push dynamic bodies in the breaking zone
    for (const it of g.physics.dynamicBodies) {
      const t = it.body.translation();
      if (t.x < front - 8 || t.x > front + band) continue;
      if (t.y > H + 2) continue;
      const m = it.body.mass();
      it.body.addForce({ x: -sp * 1.5 * m, y: 9.81 * m * 0.9, z: (Math.random() - 0.5) * 3 * m }, true);
    }
    // activate vehicles / props, sweep people
    const c = new THREE.Vector3(front + 6, 0, 0);
    for (let z = CITY.WORLD_MIN_Z; z < CITY.WORLD_MAX_Z; z += 40) {
      c.z = z;
      g.vehicles.disturb(c, 22, 18, 3 * dt * 10);
      g.props.disturb(c, 22, 30, 'blast');
    }
    for (const p of g.peds.peds) {
      if (p.pos.x > front - 5 && p.pos.x < front + band && p.state !== 'swept') { p.state = 'swept'; p.vel.set(-sp * 0.8, 0, 0); }
    }
    // water pressure on facades: lower floors take most damage
    const st = g.buildings.structuresNear(new THREE.Vector3(front + band / 2, 0, 0), 1400, []);
    for (const s of st) {
      if (s.aabb.max.x < front - 4 || s.aabb.min.x > front + band) continue;
      for (let i = 0; i < s.mask.length; i++) {
        if (!s.alive[i] || !s.coll[i]) continue;
        const cc = s.cellCenter(i, new THREE.Vector3());
        if (cc.x < front - 4 || cc.x > front + band || cc.y > H) continue;
        const depth = 1 - cc.y / H;
        g.buildings.damageCell(s, i, (55 + 140 * depth) * intensity * dt * (s.kind === 'bridge' ? 0.3 : 1), { impulse: sp * 0.4, silent: true }, new THREE.Vector3(cc.x + 10, cc.y, cc.z));
      }
    }
    // splashes against things along the front
    this.acc += dt * 40 * g.fx.q;
    while (this.acc > 1) {
      this.acc -= 1;
      const z = CITY.WORLD_MIN_Z + Math.random() * (CITY.WORLD_MAX_Z - CITY.WORLD_MIN_Z);
      const near = g.camera.position.distanceTo(new THREE.Vector3(front, 0, z)) < 600 || Math.random() < 0.2;
      if (!near) continue;
      g.fx.splash(new THREE.Vector3(front - 3, H * (0.6 + Math.random() * 0.4), z), 4 + H * 0.2, 3, -sp * 0.4, 0);
      if (Math.random() < 0.3) g.fx.water.emit({ x: front, y: H * 0.9, z, vx: -sp * 0.5, vy: 6, vz: 0, life: 3, size0: 8, size1: 22, c0: [0.9, 0.94, 0.96, 0.5], c1: [1, 1, 1, 0], drag: 0.6, grav: -2 });
    }
    if (Math.random() < dt) g.vehicles.reportIncident(new THREE.Vector3(front - 100, 0, (Math.random() - 0.5) * 600), 2);
    // camera shake when near
    const d = Math.abs(g.camera.position.x - front);
    if (d < 120) g.shake = Math.max(g.shake, (1 - d / 120) * 0.35);
  }

  dispose() {
    this.game.scene.remove(this.mesh);
    this.waveMat.dispose();
    if (this.sound) this.sound.stop();
  }
}
