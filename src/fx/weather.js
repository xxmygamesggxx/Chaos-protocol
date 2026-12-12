// Day/night cycle, dynamic weather (clear, cloudy, rain, storm, fog), rain
// particles, lightning strikes and atmospheric fog/colour control.
import * as THREE from 'three';
import { buildingUniforms } from '../world/buildingMaterial.js';

export const WEATHERS = {
  clear: { cover: 0.18, density: 0.35, fog: 0.00055, rain: 0, turb: 2.2, ray: 1.1, mie: 0.004, light: 1.0 },
  cloudy: { cover: 0.62, density: 0.7, fog: 0.0009, rain: 0, turb: 6, ray: 1.6, mie: 0.006, light: 0.65 },
  rain: { cover: 0.85, density: 0.9, fog: 0.0016, rain: 0.7, turb: 9, ray: 2.0, mie: 0.01, light: 0.4 },
  storm: { cover: 0.95, density: 1.0, fog: 0.0021, rain: 1.0, turb: 12, ray: 2.6, mie: 0.02, light: 0.25, lightning: true },
  fog: { cover: 0.5, density: 0.6, fog: 0.0042, rain: 0, turb: 8, ray: 2.0, mie: 0.02, light: 0.55 },
};

export class Weather {
  constructor(game) {
    this.game = game;
    this.time = 15.5; // hours
    this.daySpeed = 1 / 60; // in-game hours per real second (1 day = 24 min)
    this.cycle = true;
    this.type = 'clear';
    this.cur = { ...WEATHERS.clear };
    this.stormT = 0;
    this.night = 0;
    this.rain = 0;
    this.lightningT = 5;
    this.envT = 0;
    this.lastEnvKey = '';
    // rain streaks around the camera
    const N = 6000;
    const geo = new THREE.BufferGeometry();
    this.rainPos = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) {
      const x = (Math.random() - 0.5) * 120, y = Math.random() * 60, z = (Math.random() - 0.5) * 120;
      this.rainPos.set([x, y, z, x + 0.1, y - 1.3, z + 0.04], i * 6);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rainMesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xaab4c0, transparent: true, opacity: 0.35, depthWrite: false }));
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    this.rainMesh.userData.noAO = true;
    game.scene.add(this.rainMesh);
    // stars
    const sg = new THREE.BufferGeometry();
    const sp = new Float32Array(2500 * 3);
    for (let i = 0; i < 2500; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.05, Math.random() - 0.5).normalize().multiplyScalar(5000);
      sp.set([v.x, v.y, v.z], i * 3);
    }
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.stars.frustumCulled = false;
    game.scene.add(this.stars);
    // moon
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(80, 24, 16), new THREE.MeshBasicMaterial({ color: 0xdfe6f0, fog: false, transparent: true }));
    game.scene.add(this.moon);
    this.sunDir = new THREE.Vector3();
    this.tmpC = new THREE.Color();
  }

  setWeather(type) {
    if (!WEATHERS[type]) return;
    this.type = type;
    this.stormT = 0;
  }

  forceStorm(seconds) { this.stormT = Math.max(this.stormT, seconds); }

  setTime(h) { this.time = ((h % 24) + 24) % 24; this.envT = 0; }

  update(dt) {
    const g = this.game;
    if (this.cycle) this.time = (this.time + dt * this.daySpeed) % 24;
    if (this.stormT > 0) this.stormT -= dt;
    const target = WEATHERS[this.stormT > 0 ? 'storm' : this.type];
    const k = Math.min(1, dt * 0.5);
    for (const key of ['cover', 'density', 'fog', 'rain', 'turb', 'ray', 'mie', 'light']) this.cur[key] += (target[key] - this.cur[key]) * k;
    this.rain = this.cur.rain;
    // sun position from time of day (sunrise ~6, sunset ~19)
    const t = (this.time - 6.5) / 13 * Math.PI; // 0 at sunrise, PI at sunset
    const elev = Math.sin(t);
    const az = t * 0.9 - 0.4;
    this.sunDir.set(Math.cos(az) * Math.cos(Math.asin(Math.max(-1, Math.min(1, elev)))), elev, Math.sin(az) * 0.6 + 0.35).normalize();
    const day = THREE.MathUtils.smoothstep(elev, -0.12, 0.25);
    this.night = 1 - THREE.MathUtils.smoothstep(elev, -0.15, 0.1);
    const golden = THREE.MathUtils.smoothstep(elev, -0.05, 0.08) * (1 - THREE.MathUtils.smoothstep(elev, 0.12, 0.45));
    const sunCol = new THREE.Color(1.0, 0.96, 0.9).lerp(new THREE.Color(1.0, 0.55, 0.28), golden);
    const L = this.cur.light;
    const sunI = 3.4 * day * L;
    const moonDir = this.sunDir.clone().negate();
    let lightDir = this.sunDir.clone();
    let lightCol = sunCol, lightI = sunI;
    if (elev < 0) { lightDir = moonDir.setY(Math.abs(moonDir.y) + 0.2).normalize(); lightCol = new THREE.Color(0.55, 0.65, 0.9); lightI = 0.35 * (1 - day) * Math.max(0.3, L); }
    const hemiSky = new THREE.Color(0.62, 0.74, 0.9).lerp(new THREE.Color(0.6, 0.62, 0.66), 1 - L).multiplyScalar(0.25 + 0.75 * day).lerp(new THREE.Color(0.07, 0.09, 0.15), this.night * 0.85);
    const hemiGround = new THREE.Color(0.3, 0.27, 0.22).multiplyScalar(0.2 + 0.8 * day);
    const hemiI = 0.35 + 0.75 * day * (0.6 + 0.4 * L);
    g.renderer.setSun(lightDir, lightCol, lightI, hemiSky, hemiGround, hemiI);
    g.renderer.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    g.renderer.envSky.material.uniforms.sunPosition.value.copy(this.sunDir);
    g.renderer.setSkyParams(this.cur.turb, this.cur.ray * (0.6 + 0.4 * day), this.cur.mie, this.cur.cover, this.cur.density);
    g.renderer.renderer.toneMappingExposure = 0.5 + 0.3 * day + this.night * 0.25;
    // fog colour follows the horizon tint
    const fogDay = new THREE.Color(0.72, 0.78, 0.84).lerp(new THREE.Color(0.55, 0.57, 0.6), 1 - L).lerp(new THREE.Color(0.95, 0.68, 0.48), golden * 0.6);
    const fogNight = new THREE.Color(0.035, 0.045, 0.07);
    g.scene.fog.color.copy(fogDay.lerp(fogNight, this.night));
    g.scene.fog.density = this.cur.fog * (1 + this.night * 0.3);
    // building windows & wet surfaces
    buildingUniforms.uNight.value = this.night;
    buildingUniforms.uWet.value = this.rain;
    for (const m of Object.values(g.city.groundMats)) m.roughness = THREE.MathUtils.lerp(0.9, 0.35, this.rain);
    g.fx.lightColor.setRGB(0.25 + 0.75 * day * (0.5 + 0.5 * L), 0.25 + 0.72 * day * (0.5 + 0.5 * L), 0.3 + 0.7 * day * (0.5 + 0.5 * L));
    // night sky
    this.stars.material.opacity = this.night * (1 - this.cur.cover * 0.9);
    this.stars.position.copy(g.camera.position);
    this.moon.position.copy(g.camera.position).addScaledVector(moonDir.normalize(), 4500);
    this.moon.material.opacity = this.night * (1 - this.cur.cover * 0.8);
    this.moon.visible = this.night > 0.05;
    // streetlight lamps glow at night
    if (g.lampMaterials) for (const m of g.lampMaterials) m.emissiveIntensity = 0.2 + this.night * 6;
    // rain
    this.rainMesh.visible = this.rain > 0.05;
    if (this.rainMesh.visible) {
      this.rainMesh.material.opacity = 0.35 * this.rain;
      const cam = g.camera.position;
      const p = this.rainPos;
      const fall = 38 * dt;
      for (let i = 0; i < p.length; i += 6) {
        p[i + 1] -= fall; p[i + 4] -= fall;
        if (p[i + 4] < cam.y - 20 || Math.abs(p[i] - cam.x) > 60 || Math.abs(p[i + 2] - cam.z) > 60) {
          const x = cam.x + (Math.random() - 0.5) * 120, z = cam.z + (Math.random() - 0.5) * 120, y = cam.y + 20 + Math.random() * 40;
          p[i] = x; p[i + 1] = y; p[i + 2] = z; p[i + 3] = x + 0.1; p[i + 4] = y - 1.3; p[i + 5] = z + 0.04;
        }
      }
      this.rainMesh.geometry.attributes.position.needsUpdate = true;
      g.audio.setRain(this.rain);
    } else g.audio.setRain(0);
    // lightning
    if (this.cur.rain > 0.85 && (this.stormT > 0 || this.type === 'storm')) {
      this.lightningT -= dt;
      if (this.lightningT <= 0) { this.lightningT = 3 + Math.random() * 9; this.strike(); }
    }
    // periodic environment map refresh (reflections follow time & weather)
    this.envT -= dt;
    const key = Math.round(this.time * 4) + ':' + Math.round(this.cur.cover * 10);
    if (this.envT <= 0 && key !== this.lastEnvKey) { g.renderer.updateEnvironment(); this.envT = 2; this.lastEnvKey = key; }
  }

  strike(target = null) {
    const g = this.game;
    let to = target;
    if (!to) {
      const cam = g.camera.position;
      to = new THREE.Vector3(cam.x + (Math.random() - 0.5) * 700, 0, cam.z + (Math.random() - 0.5) * 700);
      // lightning favours tall buildings
      const st = g.buildings.structuresNear(to, 120, []);
      let best = null;
      for (const s of st) if (s.kind === 'building' && s.aliveCount > 0 && (!best || s.aabb.max.y > best.aabb.max.y)) best = s;
      if (best) to.set(best.center.x, g.buildings.surfaceHeight(best.center.x, best.center.z), best.center.z);
      if (!isFinite(to.y)) to.y = 0;
    }
    const from = to.clone().add(new THREE.Vector3((Math.random() - 0.5) * 200, 900, (Math.random() - 0.5) * 200));
    g.fx.lightning(from, to);
    g.renderer.flash = Math.max(g.renderer.flash, 0.7);
    const d = g.camera.position.distanceTo(to);
    setTimeout(() => g.audio.play('thunder', to, { volume: 1.2, spatial: false }), Math.min(4000, d / 343 * 1000));
    g.buildings.damageSphere(to, 6, 120, { impulse: 6 });
    if (Math.random() < 0.6) g.fx.addFire(to.clone(), 0.8, { life: 40 });
    g.vehicles.disturb(to, 10, 8, 30);
  }
}
