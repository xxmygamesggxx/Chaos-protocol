// The CHAOS GUN: first-person view model (Blender asset), mode switching with an
// on-weapon display, energy/cooldowns, projectiles and the disintegrator beam.
import * as THREE from 'three';
import { MODES } from './config.js';
import { assets } from './assets.js';
import { BlackHole } from './disasters/blackhole.js';
import { Tornado } from './disasters/tornado.js';
import { Tsunami } from './disasters/water.js';
import { Meteor } from './disasters/meteor.js';

const beamVS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const beamFS = /* glsl */`
  uniform float uTime; uniform vec3 uColor; uniform float uOn; varying vec2 vUv;
  void main(){
    float edge = abs(vUv.x - 0.5) * 2.0;
    float core = exp(-edge * edge * 18.0);
    float glow = exp(-edge * 3.0) * 0.5;
    float flow = 0.75 + 0.25 * sin(vUv.y * 80.0 - uTime * 40.0);
    vec3 c = mix(uColor, vec3(1.0), core) * (core * 2.2 + glow) * flow;
    gl_FragColor = vec4(c * uOn, (core + glow) * uOn);
  }`;

export class ChaosGun {
  constructor(game) {
    this.game = game;
    this.mode = 0;
    this.energy = 100;
    this.cooldown = 0;
    this.power = 1.0;
    this.duration = { blackhole: game.settings.blackHoleDuration, tornado: game.settings.tornadoDuration };
    this.infinite = false;
    this.projectiles = [];
    this.recoil = 0;
    this.switchT = 1;
    this.sway = new THREE.Vector2();
    this.firing = false;
    // view model
    const root = assets.models.chaos_gun.clone(true);
    this.model = root;
    this.holder = new THREE.Group();
    this.holder.add(root);
    root.rotation.y = 0;
    root.scale.setScalar(1.0);
    this.base = new THREE.Vector3(0.24, -0.25, -0.52);
    this.holder.position.copy(this.base);
    game.renderer.gunCamera.add(this.holder);
    this.coreMats = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = false; o.receiveShadow = false;
      o.frustumCulled = false;
      if (o.material.name === 'Core') { o.material = o.material.clone(); this.coreMats.push(o.material); }
      if (o.material.name === 'Screen') { this.screenMesh = o; }
    });
    // shared core material for all glowing parts
    if (this.coreMats.length) { const m = this.coreMats[0]; root.traverse((o) => { if (o.isMesh && o.material.name === 'Core') o.material = m; }); this.coreMat = m; }
    // on-weapon display
    this.screenCanvas = document.createElement('canvas');
    this.screenCanvas.width = 256; this.screenCanvas.height = 160;
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    if (this.screenMesh) {
      this.screenMesh.material = new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false });
      // box UVs: show full texture on the back face
    }
    this.muzzleFlash = new THREE.PointLight(0x88ccff, 0, 3, 2);
    this.muzzleFlash.position.set(0, 0.03, -0.5);
    root.add(this.muzzleFlash);
    // world-space beam for the disintegrator
    this.beamMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x22f0ff) }, uOn: { value: 0 } }, vertexShader: beamVS, fragmentShader: beamFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const bg = new THREE.PlaneGeometry(1, 1, 1, 1).translate(0, 0.5, 0);
    this.beam = new THREE.Group();
    const b1 = new THREE.Mesh(bg, this.beamMat), b2 = new THREE.Mesh(bg, this.beamMat);
    b2.rotation.y = Math.PI / 2;
    this.beam.add(b1, b2);
    this.beam.visible = false;
    this.beam.userData.noAO = true;
    b1.userData.noAO = true; b2.userData.noAO = true;
    game.scene.add(this.beam);
    this.beamLight = new THREE.PointLight(0x22f0ff, 0, 25, 2);
    game.scene.add(this.beamLight);
    this.projGeo = new THREE.SphereGeometry(0.35, 16, 12);
    this.setMode(0, true);
    this.drawScreen();
  }

  get current() { return MODES[this.mode]; }

  setMode(i, silent = false) {
    i = ((i % MODES.length) + MODES.length) % MODES.length;
    if (i === this.mode && !silent) return;
    this.mode = i;
    this.switchT = 0;
    this.stopBeam();
    const c = new THREE.Color(this.current.color);
    if (this.coreMat) { this.coreMat.color.copy(c); this.coreMat.emissive.copy(c); }
    this.muzzleFlash.color.copy(c);
    if (!silent) this.game.audio.play('switch');
    this.drawScreen();
    this.game.ui?.onModeChange(this.current);
    if (this.current.id === 'spawner') this.game.spawner.activate(); else this.game.spawner?.deactivate();
  }

  drawScreen() {
    const c = this.screenCanvas.getContext('2d');
    const m = this.current;
    const col = '#' + new THREE.Color(m.color).getHexString();
    c.fillStyle = '#020608'; c.fillRect(0, 0, 256, 160);
    c.strokeStyle = col; c.lineWidth = 3; c.strokeRect(6, 6, 244, 148);
    c.fillStyle = col; c.font = 'bold 30px Rajdhani, Arial, sans-serif'; c.textAlign = 'center';
    c.fillText(m.name, 128, 56);
    c.font = '18px Rajdhani, Arial, sans-serif'; c.fillStyle = '#9fb4c0';
    c.fillText(`PWR ${this.power.toFixed(1)}x`, 128, 84);
    // energy bar
    c.fillStyle = '#10212a'; c.fillRect(24, 104, 208, 22);
    c.fillStyle = col; c.fillRect(24, 104, 208 * (this.energy / 100), 22);
    c.fillStyle = '#d0e4ee'; c.font = 'bold 16px Rajdhani, Arial, sans-serif';
    c.fillText(this.infinite ? '∞' : `${Math.round(this.energy)}%`, 128, 121);
    for (let i = 0; i < MODES.length; i++) {
      c.fillStyle = i === this.mode ? col : '#29404c';
      c.fillRect(40 + i * 26, 136, 18, 8);
    }
    this.screenTex.needsUpdate = true;
  }

  adjustPower(d) { this.power = THREE.MathUtils.clamp(Math.round((this.power + d) * 10) / 10, 0.5, 3.0); this.drawScreen(); this.game.audio.play('ui'); }
  adjustDuration(d) {
    const id = this.current.id;
    if (!(id in this.duration)) return;
    this.duration[id] = THREE.MathUtils.clamp(this.duration[id] + d, 5, 120);
    this.game.audio.play('ui');
  }

  muzzleWorld(out = new THREE.Vector3()) {
    const cam = this.game.camera;
    out.set(0.24, -0.2, -0.9).applyQuaternion(cam.quaternion).add(cam.position);
    return out;
  }

  aim() {
    const cam = this.game.camera;
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const hit = this.game.physics.raycast(cam.position, dir, 2500, null, (o) => !o || o.type !== 'player');
    if (hit) return { point: hit.point, normal: hit.normal, owner: hit.owner, dir, dist: hit.toi };
    // ground plane fallback
    if (dir.y < -0.001) {
      const t = -cam.position.y / dir.y;
      return { point: cam.position.clone().addScaledVector(dir, t), normal: new THREE.Vector3(0, 1, 0), owner: null, dir, dist: t };
    }
    return { point: cam.position.clone().addScaledVector(dir, 600), normal: new THREE.Vector3(0, 1, 0), owner: null, dir, dist: 600 };
  }

  spend(cost) {
    if (this.infinite) return true;
    if (this.energy < cost) { this.game.audio.play('empty'); this.game.ui.toast('INSUFFICIENT ENERGY'); return false; }
    this.energy -= cost;
    return true;
  }

  trigger() {
    const m = this.current;
    if (this.cooldown > 0 || this.switchT < 0.8) return;
    if (m.id === 'disintegrator' || m.id === 'spawner') return;
    if (!this.spend(m.cost)) { this.cooldown = 0.3; return; }
    this.cooldown = m.cooldown;
    this.recoil = 1;
    this.muzzleFlash.intensity = 6;
    this.game.audio.play('fire_' + m.id);
    const a = this.aim();
    const g = this.game;
    switch (m.id) {
      case 'blackhole': this.launch(a, 140, 0, 0x9b5cff, (p) => g.addDisaster(new BlackHole(g, p.clone().add(new THREE.Vector3(0, 8, 0)), this.power, this.duration.blackhole))); break;
      case 'tornado': this.launch(a, 110, 0, 0xc8d6e0, (p) => g.addDisaster(new Tornado(g, p, this.power, this.duration.tornado))); break;
      case 'explosion': this.launch(a, 75, 14, 0xffb030, (p) => g.explode(p, 7 * this.power, { source: 'weapon' }), true); break;
      case 'meteor': {
        g.fx.sparkBurst(a.point, 30, 8, [1, 0.4, 0.2, 1]);
        g.addDisaster(new Meteor(g, a.point, this.power));
        break;
      }
      case 'tsunami': {
        g.addDisaster(new Tsunami(g, a.point, this.power));
        break;
      }
      default: break;
    }
    this.drawScreen();
  }

  launch(aim, speed, gravity, color, onHit, bounceless = false) {
    const start = this.muzzleWorld();
    const dir = aim.point.clone().sub(start).normalize();
    const mesh = new THREE.Mesh(this.projGeo, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
    mesh.scale.setScalar(gravity ? 0.6 : 1);
    mesh.position.copy(start);
    mesh.userData.noAO = true;
    const light = new THREE.PointLight(color, 40, 30, 2);
    mesh.add(light);
    this.game.scene.add(mesh);
    const v = dir.multiplyScalar(speed);
    // ballistic compensation so arcing charges still land on the crosshair
    if (gravity) v.y += 0.5 * gravity * (aim.point.distanceTo(start) / speed);
    this.projectiles.push({ mesh, vel: v, gravity, color: new THREE.Color(color), life: 6, onHit, target: aim.point.clone(), bounceless });
  }

  updateProjectiles(dt) {
    const g = this.game;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.vel.y -= p.gravity * dt;
      const from = p.mesh.position.clone();
      const step = p.vel.clone().multiplyScalar(dt);
      const len = step.length();
      const hit = g.physics.raycast(from, step.clone().normalize(), len + 0.5, null, (o) => !o || o.type !== 'player');
      let impact = null;
      if (hit) impact = hit.point.clone().addScaledVector(hit.normal, 0.5);
      else if (from.y + step.y < 0.05) impact = from.clone().add(step).setY(0.3);
      else if (!p.gravity && from.distanceTo(p.target) < len + 1) impact = p.target.clone();
      // trail
      const c = p.color;
      for (let k = 0; k < 3; k++) {
        const q = from.clone().addScaledVector(step, k / 3);
        g.fx.energy.emit({ x: q.x, y: q.y, z: q.z, vx: (Math.random() - 0.5), vy: (Math.random() - 0.5), vz: (Math.random() - 0.5), life: 0.5, size0: 0.9, size1: 0.1, c0: [c.r, c.g, c.b, 1], c1: [c.r, c.g, c.b, 0], drag: 1 });
      }
      if (impact || p.life <= 0) {
        g.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.projectiles.splice(i, 1);
        p.onHit(impact || from);
        continue;
      }
      p.mesh.position.add(step);
    }
  }

  // ---------------------------------------------------------------- disintegrator
  updateBeam(dt, held) {
    const g = this.game;
    const m = this.current;
    if (m.id !== 'disintegrator' || !held || this.switchT < 0.8) { this.stopBeam(); return; }
    const cost = m.cost * dt;
    if (!this.infinite) {
      if (this.energy < cost) { this.stopBeam(); if (!this._emptyWarn) { this.game.audio.play('empty'); this._emptyWarn = true; } return; }
      this.energy -= cost;
    }
    this._emptyWarn = false;
    if (!this.beamSound) this.beamSound = g.audio.loop('beam', null, { volume: 0.9, bus: g.audio.sfx });
    const a = this.aim();
    const start = this.muzzleWorld();
    const end = a.point;
    const len = start.distanceTo(end);
    this.beam.visible = true;
    this.beam.position.copy(start);
    this.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    // face the beam planes toward the camera roughly by rotating around the beam axis
    this.beam.scale.set(0.35 + Math.random() * 0.05, len, 0.35);
    this.beamMat.uniforms.uOn.value = 1;
    this.beamMat.uniforms.uTime.value += dt;
    this.beamLight.position.copy(end);
    this.beamLight.intensity = 120;
    this.recoil = Math.max(this.recoil, 0.15 + Math.random() * 0.1);
    this.muzzleFlash.intensity = 4;
    // impact effects
    g.fx.sparkBurst(end, 3, 8, [0.4, 0.95, 1, 1]);
    if (Math.random() < 0.5) g.fx.energy.emit({ x: end.x, y: end.y, z: end.z, vx: a.normal.x * 3, vy: a.normal.y * 3 + 2, vz: a.normal.z * 3, life: 0.6, size0: 1.6, size1: 0.2, c0: [0.5, 1, 1, 1], c1: [0.2, 0.5, 1, 0], drag: 2 });
    // damage what we're hitting
    const dps = 320 * g.settings.intensity * this.power;
    const o = a.owner;
    if (o) {
      if (o.type === 'cell') {
        g.buildings.damageCell(o.s, o.i, dps * dt, { mode: 'vaporize', silent: true }, start);
        g.buildings.damageSphere(end, 2.2 * this.power, dps * 0.25 * dt, { mode: 'vaporize', silent: true });
      } else if (o.type === 'vehicle') {
        g.vehicles.damage(o, dps * 0.5 * dt);
        o._beam = (o._beam || 0) + dt;
        if (o._beam > 1.6) g.vehicles.vaporize(o);
      } else if (o.type === 'parked') {
        const v = g.vehicles.activateParked(o.rec, new THREE.Vector3());
        if (v) v._beam = 0;
      } else if (o.type === 'prop') {
        const it = g.props.activate(o.prop, new THREE.Vector3());
        if (it) it._beam = 0;
      } else if (o.type === 'dprop') {
        o._beam = (o._beam || 0) + dt;
        if (o._beam > 0.5) g.props.vaporizeDynamic(o);
      } else if (o.type === 'debris') {
        o._beam = (o._beam || 0) + dt;
        if (o._beam > 0.35) { const t = o.body.translation(); g.fx.disintegrate(new THREE.Vector3(t.x, t.y, t.z), o.half.clone().multiplyScalar(2)); g.debris.remove(o); }
      } else if (o.type === 'meshbody') {
        o._beam = (o._beam || 0) + dt;
        if (o._beam > 0.6) { g.fx.disintegrate(o.object.position, new THREE.Vector3(3, 3, 3)); g.debris.removeMeshBody(o, true); }
      }
    }
    // people caught in the beam are knocked down (no gore, they get back up)
    for (const p of g.peds.peds) if (p.pos.distanceTo(end) < 2.5 && p.state !== 'flung') { p.state = 'flung'; p.vel.set(Math.random() - 0.5, 4, Math.random() - 0.5); p.spin.set(3, 0, 3); }
  }

  stopBeam() {
    if (this.beam) this.beam.visible = false;
    if (this.beamLight) this.beamLight.intensity = 0;
    if (this.beamSound) { this.beamSound.stop(); this.beamSound = null; }
  }

  update(dt, input, active) {
    const g = this.game;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (!this.infinite) this.energy = Math.min(100, this.energy + dt * (this.current.id === 'disintegrator' && this.beam.visible ? 0 : 11));
    this.switchT = Math.min(1, this.switchT + dt * 2.8);
    if (active) {
      if (input.mouse[0] && this.current.id !== 'spawner') this.trigger();
      this.updateBeam(dt, input.mouse[0]);
    } else this.stopBeam();
    this.updateProjectiles(dt);
    // view-model animation: sway, bob, recoil, switch
    this.sway.x += (-input.dx * 0.0006 - this.sway.x) * Math.min(1, dt * 10);
    this.sway.y += (input.dy * 0.0006 - this.sway.y) * Math.min(1, dt * 10);
    this.recoil = Math.max(0, this.recoil - dt * 5);
    const pl = g.player;
    const bob = pl.bob;
    const moving = Math.min(1, pl.speed / 6);
    const sw = this.switchT < 1 ? Math.sin(this.switchT * Math.PI) : 0;
    this.holder.position.set(
      this.base.x + this.sway.x + Math.cos(bob) * 0.012 * moving,
      this.base.y + this.sway.y + Math.abs(Math.sin(bob)) * 0.012 * moving - sw * 0.25 - this.recoil * 0.02,
      this.base.z + this.recoil * 0.09,
    );
    this.holder.rotation.set(this.recoil * 0.12 + sw * 0.6 + this.sway.y * 2, this.sway.x * 2, sw * 0.4 - this.sway.x * 1.5);
    this.muzzleFlash.intensity = Math.max(0, this.muzzleFlash.intensity - dt * 30);
    if (this.coreMat) this.coreMat.emissiveIntensity = 4 + Math.sin(performance.now() * 0.008) * 1.5 + this.recoil * 6 + (this.beam.visible ? 6 : 0);
    this._scrT = (this._scrT || 0) + dt;
    if (this._scrT > 0.25) { this._scrT = 0; this.drawScreen(); }
  }
}
