// Meteor strike: a burning rock streaks in from orbit and slams into the target,
// carving a crater, levelling nearby structures and starting fires.
import * as THREE from 'three';

export class Meteor {
  constructor(game, target, power) {
    this.game = game;
    this.target = target.clone();
    this.power = power;
    this.name = 'METEOR';
    const dir = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
    this.start = target.clone().add(dir.multiplyScalar(-900)).setY(1400);
    this.dur = 3.4;
    this.t = 0;
    this.size = 3 + power * 3;
    const geo = new THREE.IcosahedronGeometry(this.size, 3);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      v.multiplyScalar(1 + (Math.sin(v.x * 2.1) * Math.cos(v.y * 1.7) * Math.sin(v.z * 2.7)) * 0.18 + (Math.random() - 0.5) * 0.08);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    this.mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x2a2420, roughness: 0.9, emissive: 0xff5010, emissiveIntensity: 2.5, emissiveMap: game.textures.fx.noise }));
    this.mesh.position.copy(this.start);
    game.scene.add(this.mesh);
    this.light = new THREE.PointLight(0xff7a30, 3000, 600, 1.6);
    this.mesh.add(this.light);
    // target marker on the ground
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff4a1a, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.marker.position.copy(target).setY(target.y + 0.3);
    this.marker.scale.setScalar(this.radius);
    this.marker.userData.noAO = true;
    game.scene.add(this.marker);
    this.sound = game.audio.loop('meteor', this.mesh, { volume: 1.0 });
    this.done = false;
    this.timeLeft = this.dur;
  }

  get radius() { return (20 + 16 * this.power) * Math.sqrt(this.game.settings.intensity); }
  get alive() { return !this.done; }

  update(dt) {
    const g = this.game;
    this.t += dt;
    this.timeLeft = Math.max(0, this.dur - this.t);
    const k = Math.min(1, this.t / this.dur);
    const e = k * k * (0.4 + 0.6 * k);
    const prev = this.mesh.position.clone();
    this.mesh.position.lerpVectors(this.start, this.target, e);
    this.mesh.rotation.x += dt * 3; this.mesh.rotation.z += dt * 2;
    this.marker.material.opacity = 0.4 + 0.4 * Math.sin(this.t * 12);
    this.marker.scale.setScalar(this.radius * (1.2 - k * 0.2));
    const vel = this.mesh.position.clone().sub(prev).divideScalar(Math.max(dt, 1e-3));
    // fiery trail
    const n = Math.ceil(30 * g.fx.q);
    for (let i = 0; i < n; i++) {
      const s = Math.random();
      const pp = prev.clone().lerp(this.mesh.position, s);
      g.fx.fire.emit({ x: pp.x + (Math.random() - 0.5) * this.size, y: pp.y + (Math.random() - 0.5) * this.size, z: pp.z + (Math.random() - 0.5) * this.size, vx: -vel.x * 0.02, vy: -vel.y * 0.02, vz: -vel.z * 0.02, life: 0.6 + Math.random() * 0.4, size0: this.size * 2.2, size1: this.size * 0.6, c0: [1, 0.7, 0.3, 1], c1: [0.8, 0.2, 0.05, 0], drag: 1 });
      if (i % 3 === 0) g.fx.smoke.emit({ x: pp.x, y: pp.y, z: pp.z, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, vz: (Math.random() - 0.5) * 3, life: 6 + Math.random() * 4, size0: this.size * 2, size1: this.size * 6, c0: [0.15, 0.13, 0.12, 0.7], c1: [0.35, 0.33, 0.32, 0], drag: 0.8 });
    }
    if (k >= 1 && !this.done) this._impact();
  }

  _impact() {
    this.done = true;
    const g = this.game;
    const p = this.target.clone();
    const R = this.radius;
    const intensity = g.settings.intensity * this.power;
    g.fx.explosion(p.clone().setY(p.y + 2), R * 0.55, { noDecal: true });
    for (let i = 0; i < 4; i++) setTimeout(() => g.fx.explosion(p.clone().add(new THREE.Vector3((Math.random() - 0.5) * R * 0.6, 3, (Math.random() - 0.5) * R * 0.6)), R * 0.3, { noShock: true, noDecal: true }), 120 + i * 150);
    g.fx.shockwave(p.clone().setY(1), R * 2.5);
    g.fx.shockwave(p.clone().setY(4), R * 1.5);
    if (p.y < 3) g.fx.crater(p, R * 0.5);
    // ejecta column
    for (let i = 0; i < Math.ceil(80 * g.fx.q); i++) {
      g.fx.smoke.emit({ x: p.x + (Math.random() - 0.5) * R * 0.5, y: p.y + Math.random() * 10, z: p.z + (Math.random() - 0.5) * R * 0.5, vx: (Math.random() - 0.5) * 20, vy: 15 + Math.random() * 35, vz: (Math.random() - 0.5) * 20, life: 10 + Math.random() * 8, size0: R * 0.3, size1: R * 1.2, c0: [0.18, 0.16, 0.14, 0.85], c1: [0.4, 0.38, 0.36, 0], drag: 0.9, grav: -1 });
    }
    g.debris.fragments(p.clone().setY(p.y + 2), new THREE.Vector3(R * 0.4, 2, R * 0.4), new THREE.Vector3(0, 1, 0), 30, 70);
    // destruction
    g.buildings.damageSphere(p, R, 900 * intensity, { impulse: 22 });
    g.buildings.damageSphere(p, R * 1.7, 160 * intensity, { impulse: 12 });
    g.vehicles.disturb(p, R * 2.4, 40 * intensity, 220 * intensity);
    g.props.disturb(p, R * 2.6, 60, 'blast', 80);
    g.peds.fling(p, R * 2.5, 30, 0.6);
    g.debris.applyImpulseRadial(p, R * 2.2, 22 * intensity, 0.6);
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2, d = R * (0.5 + Math.random() * 0.9);
      g.fx.addFire(p.clone().add(new THREE.Vector3(Math.cos(a) * d, 0.5, Math.sin(a) * d)), 1.2 + Math.random(), { life: 60 + Math.random() * 40, size: 3 });
    }
    // block nearby road nodes (damaged roads)
    for (const n of g.city.nodes) if (Math.hypot(n.x - p.x, n.z - p.z) < R * 0.9) { n.blocked = true; n.damaged = true; }
    g.renderer.flash = 1.0;
    g.audio.play('explosion', p, { volume: 1.6, size: 2.5 });
    g.audio.play('collapse', p, { volume: 1.0 });
    g.cameraShake(1.6, p);
    g.vehicles.reportIncident(p, 2);
    g.scene.remove(this.mesh);
    g.scene.remove(this.marker);
    if (this.sound) this.sound.stop();
  }

  dispose() {
    this.game.scene.remove(this.mesh);
    this.game.scene.remove(this.marker);
    if (this.sound) this.sound.stop();
  }
}
