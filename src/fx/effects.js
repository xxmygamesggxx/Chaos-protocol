// High-level visual effects: explosions, fires, dust, smoke columns, shockwaves,
// scorch decals, craters, lightning, light flashes.
import * as THREE from 'three';
import { ParticleSystem } from './particles.js';

const _v = new THREE.Vector3();

export class Effects {
  constructor(game, tex) {
    this.game = game;
    const scene = game.scene;
    this.tex = tex;
    this.smoke = new ParticleSystem(scene, { max: 5000, texture: tex.smoke, renderOrder: 11 });
    this.dustSys = new ParticleSystem(scene, { max: 4500, texture: tex.smoke, renderOrder: 12 });
    this.fire = new ParticleSystem(scene, { max: 3500, texture: tex.flame, additive: true, renderOrder: 13 });
    this.sparks = new ParticleSystem(scene, { max: 2500, texture: tex.glow, additive: true, stretch: true, renderOrder: 14 });
    this.water = new ParticleSystem(scene, { max: 4000, texture: tex.smoke, renderOrder: 12 });
    this.energy = new ParticleSystem(scene, { max: 4000, texture: tex.glow, additive: true, renderOrder: 15 });
    this.systems = [this.smoke, this.dustSys, this.fire, this.sparks, this.water, this.energy];
    this.fires = [];
    this.lights = [];
    for (let i = 0; i < 8; i++) {
      const l = new THREE.PointLight(0xff8a3a, 0, 60, 2);
      l.userData.t = 0; l.userData.mode = 'off';
      scene.add(l);
      this.lights.push(l);
    }
    // decals
    this.decalGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.decalMat = new THREE.MeshStandardMaterial({ map: tex.scorch, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 });
    this.decals = [];
    this.craters = [];
    this.shockwaves = [];
    this.bolts = [];
    this.wind = new THREE.Vector3(1.5, 0, 0.6);
    this.fieldFns = [];
    this.lightColor = new THREE.Color(1, 1, 1);
  }

  get q() { return this.game.renderer.quality?.particles ?? 1; }

  // ---------------------------------------------------------------- primitives
  dust(pos, size = 4, amount = 1) {
    const n = Math.ceil(8 * amount * this.q);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * size * 0.5;
      this.dustSys.emit({
        x: pos.x + Math.cos(a) * r, y: pos.y + (Math.random() - 0.3) * size * 0.4, z: pos.z + Math.sin(a) * r,
        vx: Math.cos(a) * (1 + Math.random() * 3) * amount, vy: Math.random() * 2, vz: Math.sin(a) * (1 + Math.random() * 3) * amount,
        life: 4 + Math.random() * 5, size0: size * 0.5, size1: size * (1.6 + Math.random()),
        c0: [0.62, 0.58, 0.52, 0.55], c1: [0.55, 0.52, 0.48, 0], drag: 0.6, grav: -0.15, rotV: (Math.random() - 0.5) * 0.3,
      });
    }
  }

  smokePuff(pos, size = 3, dark = 0.2, life = 6, rise = 3) {
    this.smoke.emit({
      x: pos.x + (Math.random() - 0.5) * size * 0.4, y: pos.y, z: pos.z + (Math.random() - 0.5) * size * 0.4,
      vx: (Math.random() - 0.5) * 1.5, vy: rise * (0.6 + Math.random() * 0.6), vz: (Math.random() - 0.5) * 1.5,
      life: life * (0.7 + Math.random() * 0.6), size0: size * 0.5, size1: size * 2.6,
      c0: [dark, dark, dark * 0.95, 0.75], c1: [dark * 1.6, dark * 1.6, dark * 1.55, 0], drag: 0.35, rotV: (Math.random() - 0.5) * 0.4,
    });
  }

  flame(pos, size = 2, life = 0.9) {
    this.fire.emit({
      x: pos.x + (Math.random() - 0.5) * size, y: pos.y + Math.random() * size * 0.3, z: pos.z + (Math.random() - 0.5) * size,
      vx: (Math.random() - 0.5), vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5),
      life: life * (0.6 + Math.random() * 0.6), size0: size * 1.1, size1: size * 0.3,
      c0: [1.0, 0.55, 0.18, 0.9], c1: [0.8, 0.15, 0.03, 0], drag: 0.8, rotV: (Math.random() - 0.5) * 2,
    });
  }

  sparkBurst(pos, n = 20, speed = 15, color = [1, 0.75, 0.35, 1]) {
    n = Math.ceil(n * this.q);
    for (let k = 0; k < n; k++) {
      _v.set(Math.random() - 0.5, Math.random() * 0.8 + 0.1, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.3 + Math.random()));
      this.sparks.emit({ x: pos.x, y: pos.y, z: pos.z, vx: _v.x, vy: _v.y, vz: _v.z, life: 0.5 + Math.random() * 1.0, size0: 0.25, size1: 0.05, c0: color, c1: [color[0], color[1] * 0.4, 0.05, 0], drag: 0.4, grav: -14 });
    }
  }

  splash(pos, size = 3, n = 10, dirX = 0, dirZ = 0) {
    n = Math.ceil(n * this.q);
    for (let k = 0; k < n; k++) {
      this.water.emit({
        x: pos.x + (Math.random() - 0.5) * size, y: pos.y, z: pos.z + (Math.random() - 0.5) * size,
        vx: dirX + (Math.random() - 0.5) * 6, vy: 6 + Math.random() * 10, vz: dirZ + (Math.random() - 0.5) * 6,
        life: 1.5 + Math.random() * 1.5, size0: size * 0.4, size1: size * 1.4,
        c0: [0.85, 0.92, 0.96, 0.8], c1: [0.9, 0.95, 1.0, 0], drag: 0.5, grav: -9,
      });
    }
  }

  disintegrate(pos, size) {
    const n = Math.ceil(26 * this.q);
    for (let k = 0; k < n; k++) {
      const x = pos.x + (Math.random() - 0.5) * size.x, y = pos.y + (Math.random() - 0.5) * size.y, z = pos.z + (Math.random() - 0.5) * size.z;
      const hot = Math.random() < 0.5;
      this.energy.emit({
        x, y, z, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4, vz: (Math.random() - 0.5) * 3,
        life: 0.8 + Math.random() * 1.4, size0: 0.4 + Math.random() * 0.6, size1: 0.05,
        c0: hot ? [1, 0.55, 0.15, 1] : [0.3, 0.95, 1.0, 1], c1: [0.2, 0.6, 1, 0], drag: 1.2,
      });
    }
    for (let k = 0; k < 3; k++) this.dustSys.emit({ x: pos.x, y: pos.y, z: pos.z, vy: 1, life: 2.5, size0: size.x * 0.4, size1: size.x * 1.2, c0: [0.35, 0.4, 0.45, 0.35], c1: [0.4, 0.45, 0.5, 0], drag: 0.5 });
  }

  // ---------------------------------------------------------------- composites
  explosion(pos, radius = 8, opts = {}) {
    const q = this.q;
    const nf = Math.ceil((14 + radius * 3) * q);
    for (let k = 0; k < nf; k++) {
      _v.set(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).normalize().multiplyScalar(radius * (0.6 + Math.random() * 1.3));
      this.fire.emit({
        x: pos.x, y: pos.y + 0.5, z: pos.z, vx: _v.x, vy: _v.y + 2, vz: _v.z,
        life: 0.5 + Math.random() * 0.8, size0: radius * 0.5, size1: radius * 0.9,
        c0: [1.0, 0.75, 0.35, 1], c1: [0.7, 0.12, 0.02, 0], drag: 3.0, grav: 2,
      });
    }
    const ns = Math.ceil((10 + radius * 2) * q);
    for (let k = 0; k < ns; k++) {
      _v.set(Math.random() - 0.5, Math.random() * 0.7 + 0.2, Math.random() - 0.5).normalize().multiplyScalar(radius * (0.3 + Math.random() * 0.8));
      this.smoke.emit({
        x: pos.x + _v.x * 0.2, y: pos.y + 1, z: pos.z + _v.z * 0.2, vx: _v.x, vy: _v.y + 2, vz: _v.z,
        life: 5 + Math.random() * 6, size0: radius * 0.6, size1: radius * 2.2,
        c0: [0.12, 0.11, 0.1, 0.85], c1: [0.3, 0.29, 0.28, 0], drag: 1.2, grav: 0.6, rotV: (Math.random() - 0.5) * 0.5,
      });
    }
    this.sparkBurst(pos, 20 + radius * 3, radius * 2.5);
    this.dust(new THREE.Vector3(pos.x, Math.max(0.5, pos.y - 1), pos.z), radius * 1.2, 1.5);
    this.flashLight(pos, 0xffa050, radius * 25, radius * 7, 0.6);
    if (!opts.noShock) this.shockwave(pos, radius * 3.5);
    if (pos.y < 2.5 && !opts.noDecal) this.scorch(pos, radius * 1.4);
  }

  shockwave(pos, radius) {
    const geo = new THREE.RingGeometry(0.8, 1, 64).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0xfff0d8, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(pos); m.position.y = Math.max(0.3, pos.y);
    m.userData.noAO = true;
    this.game.scene.add(m);
    this.shockwaves.push({ m, t: 0, radius });
  }

  flashLight(pos, color, intensity, distance, dur) {
    let l = this.lights.find((x) => x.userData.mode === 'off') || this.lights.reduce((a, b) => (a.userData.t < b.userData.t ? a : b));
    l.color.set(color); l.position.copy(pos); l.position.y += 2;
    l.intensity = intensity; l.distance = distance;
    l.userData.mode = 'flash'; l.userData.t = dur; l.userData.dur = dur; l.userData.i0 = intensity;
  }

  scorch(pos, size) {
    const m = new THREE.Mesh(this.decalGeo, this.decalMat);
    m.position.set(pos.x, 0.06 + Math.random() * 0.02, pos.z);
    m.rotation.y = Math.random() * Math.PI * 2;
    m.scale.setScalar(size);
    m.receiveShadow = true;
    this.game.scene.add(m);
    this.decals.push(m);
    if (this.decals.length > 120) { const o = this.decals.shift(); this.game.scene.remove(o); }
  }

  crater(pos, radius) {
    // bowl with raised rim, scorched; plus broken ground chunks
    const seg = 48, rings = 10;
    const geo = new THREE.BufferGeometry();
    const verts = [], uvs = [], idx = [];
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      for (let s = 0; s <= seg; s++) {
        const a = (s / seg) * Math.PI * 2;
        const jag = 1 + (Math.sin(a * 7 + radius) * 0.06 + Math.sin(a * 13) * 0.04) * t;
        const rr = t * radius * 1.35 * jag;
        // depth profile: deep centre, rim at t~0.75, back to ground at 1
        let y = -radius * 0.35 * Math.cos(Math.min(1, t / 0.75) * Math.PI / 2);
        if (t > 0.6) y = Math.max(y, radius * 0.1 * Math.sin(((t - 0.6) / 0.4) * Math.PI) - (t > 0.95 ? 0.05 : 0));
        verts.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
        uvs.push(0.5 + Math.cos(a) * t * 0.5, 0.5 + Math.sin(a) * t * 0.5);
      }
    }
    for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) {
      const a = r * (seg + 1) + s, b = a + seg + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    geo.setIndex(idx);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: this.game.textures.ground.rock, color: 0x5a4f44, roughness: 1, normalMap: this.game.textures.ground.rockN, polygonOffset: true, polygonOffsetFactor: -2 });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos.x, 0.08, pos.z);
    m.receiveShadow = true;
    this.game.scene.add(m);
    this.craters.push(m);
    this.scorch(pos, radius * 3.2);
    if (this.craters.length > 30) { const o = this.craters.shift(); this.game.scene.remove(o); o.geometry.dispose(); }
    return m;
  }

  lightning(from, to) {
    const pts = [];
    const segs = 22;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = from.clone().lerp(to, t);
      if (i > 0 && i < segs) p.add(new THREE.Vector3((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 30).multiplyScalar(Math.sin(t * Math.PI)));
      pts.push(p);
    }
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0xdfe8ff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < segs; i++) {
      const a = pts[i], b = pts[i + 1];
      const len = a.distanceTo(b);
      const g = new THREE.CylinderGeometry(0.35, 0.35, len, 4, 1, true);
      const m = new THREE.Mesh(g, mat);
      m.position.copy(a).lerp(b, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      group.add(m);
    }
    group.userData.noAO = true;
    this.game.scene.add(group);
    this.bolts.push({ group, t: 0.35, mat });
    this.flashLight(to, 0xbfd0ff, 4000, 400, 0.4);
    this.sparkBurst(to, 30, 20, [0.7, 0.8, 1, 1]);
  }

  // ---------------------------------------------------------------- fires
  addFire(pos, intensity = 1, opts = {}) {
    // merge with nearby fire
    for (const f of this.fires) {
      if (f.pos.distanceToSquared(pos) < 9) { f.intensity = Math.min(3, f.intensity + intensity * 0.5); f.life = Math.max(f.life, opts.life ?? 60); return f; }
    }
    const f = { pos: pos.clone(), intensity, life: opts.life ?? 50 + Math.random() * 40, size: opts.size ?? 2.5, attach: opts.attach || null, acc: 0 };
    this.fires.push(f);
    if (this.fires.length > 70) this.fires.shift();
    return f;
  }

  extinguish(pos, radius, amount) {
    for (const f of this.fires) if (f.pos.distanceTo(pos) < radius) f.intensity -= amount;
  }

  clearAll() {
    for (const s of this.systems) s.clear();
    this.fires.length = 0;
    for (const d of this.decals) this.game.scene.remove(d);
    for (const c of this.craters) { this.game.scene.remove(c); c.geometry.dispose(); }
    this.decals.length = 0; this.craters.length = 0;
  }

  update(dt) {
    const g = this.game;
    // fires
    const cam = g.camera.position;
    const fireLights = [];
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      if (f.attach) {
        const p = f.attach();
        if (p) f.pos.copy(p); else f.attach = null;
      }
      f.life -= dt;
      if (f.life < 10) f.intensity -= dt * 0.1;
      if (g.weather && g.weather.rain > 0.5) f.intensity -= dt * 0.03;
      if (g.flood && g.flood.levelAt(f.pos.x, f.pos.z) > f.pos.y + 0.3) f.intensity -= dt * 2;
      if (f.intensity <= 0 || f.life <= 0) { this.fires.splice(i, 1); continue; }
      const d2 = cam.distanceToSquared(f.pos);
      const lod = d2 < 90000 ? 1 : d2 < 360000 ? 0.4 : 0.15;
      f.acc += dt * f.intensity * 28 * lod * this.q;
      while (f.acc > 1) {
        f.acc -= 1;
        this.flame(f.pos, f.size * (0.6 + f.intensity * 0.4), 0.9 + f.intensity * 0.3);
        if (Math.random() < 0.35) this.smokePuff(_v.copy(f.pos).setY(f.pos.y + f.size * 1.2), f.size * 1.4, 0.1, 9, 4);
      }
      if (Math.random() < dt * 0.6) g.audio.fireCrackle?.(f.pos);
      if (d2 < 250000) fireLights.push(f);
    }
    // assign point lights: flashes first, then nearest fires
    fireLights.sort((a, b) => a.pos.distanceToSquared(cam) - b.pos.distanceToSquared(cam));
    let fi = 0;
    for (const l of this.lights) {
      if (l.userData.mode === 'flash') {
        l.userData.t -= dt;
        l.intensity = l.userData.i0 * Math.max(0, l.userData.t / l.userData.dur) ** 2;
        if (l.userData.t <= 0) { l.userData.mode = 'off'; l.intensity = 0; }
        continue;
      }
      const f = fireLights[fi++];
      if (f) {
        l.userData.mode = 'fire';
        l.position.copy(f.pos); l.position.y += 1.5;
        l.color.setRGB(1, 0.5, 0.18);
        l.distance = 30 + f.intensity * 10;
        l.intensity = (80 + f.intensity * 90) * (0.8 + Math.random() * 0.4);
      } else { l.userData.mode = 'off'; l.intensity = 0; }
    }
    // shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.t += dt;
      const k = s.t / 0.7;
      s.m.scale.setScalar(1 + k * s.radius);
      s.m.material.opacity = 0.6 * (1 - k);
      if (k >= 1) { g.scene.remove(s.m); s.m.geometry.dispose(); s.m.material.dispose(); this.shockwaves.splice(i, 1); }
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.t -= dt;
      b.mat.opacity = Math.max(0, b.t / 0.35) * (Math.random() < 0.3 ? 0.3 : 1);
      if (b.t <= 0) { g.scene.remove(b.group); b.group.traverse((o) => o.geometry && o.geometry.dispose()); this.bolts.splice(i, 1); }
    }
    // particle simulation; disasters can register velocity fields (tornado swirl...)
    const field = this.fieldFns.length ? (p, v, i3, dt2) => { for (const fn of this.fieldFns) fn(p, v, i3, dt2); } : null;
    const fog = g.scene.fog;
    for (const s of this.systems) {
      s.uniforms.fogColor.value.copy(fog.color);
      s.uniforms.fogDensity.value = fog.density;
      s.uniforms.uLight.value.copy(this.lightColor);
      s.update(dt, this.wind, s === this.fire || s === this.sparks ? null : field);
    }
  }
}
