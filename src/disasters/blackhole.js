// Black hole: gravitational singularity that pulls bodies, rips cells off
// structures, consumes what crosses the event horizon and finally detonates.
import * as THREE from 'three';

const diskVS = /* glsl */`varying vec2 vUv; varying vec3 vPos; void main(){ vUv = uv; vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const diskFS = /* glsl */`
  uniform float uTime; uniform float uFade; uniform sampler2D uNoise; varying vec2 vUv; varying vec3 vPos;
  void main(){
    float r = length(vPos.xy);
    float a = atan(vPos.y, vPos.x);
    float t = (r - 1.0) / 2.6; // 0 inner .. 1 outer
    if (t < 0.0 || t > 1.0) discard;
    float swirl = a / 6.2831 + uTime * (0.6 / (0.3 + t)) - t * 1.5;
    float n = texture2D(uNoise, vec2(swirl * 2.0, t * 1.5 - uTime * 0.05)).r;
    float n2 = texture2D(uNoise, vec2(swirl * 5.0 + 0.3, t * 3.0)).r;
    float band = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.55, 1.0, t));
    vec3 hot = mix(vec3(1.0, 0.95, 0.85), vec3(1.0, 0.45, 0.12), smoothstep(0.0, 0.5, t));
    hot = mix(hot, vec3(0.45, 0.1, 0.6), smoothstep(0.5, 1.0, t));
    float i = band * (0.35 + n * 0.9 + n2 * 0.4);
    gl_FragColor = vec4(hot * i * 3.0, i * uFade);
  }`;

export class BlackHole {
  constructor(game, pos, power, duration) {
    this.game = game;
    this.pos = pos.clone();
    this.pos.y = Math.max(this.pos.y, 6 * power + 4);
    this.power = power;
    this.duration = duration;
    this.t = 0;
    this.radius = 75 * power; // influence radius
    this.core = 2.6 * power; // event horizon
    this.visualRadius = this.core;
    this.strengthVisual = 0;
    this.name = 'BLACK HOLE';
    const scene = game.scene;
    this.group = new THREE.Group();
    this.group.position.copy(this.pos);
    this.sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    this.group.add(this.sphere);
    this.diskMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uFade: { value: 0 }, uNoise: { value: game.textures.fx.noise } },
      vertexShader: diskVS, fragmentShader: diskFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.disk = new THREE.Mesh(new THREE.RingGeometry(1.0, 3.6, 96, 4), this.diskMat);
    this.disk.rotation.x = -Math.PI / 2 + 0.25;
    this.group.add(this.disk);
    this.disk2 = this.disk.clone();
    this.disk2.rotation.x = 0.1; this.disk2.scale.setScalar(0.8);
    this.group.add(this.disk2);
    this.group.userData.noAO = true;
    this.disk.userData.noAO = true; this.disk2.userData.noAO = true;
    this.light = new THREE.PointLight(0xb070ff, 0, this.radius * 1.5, 1.5);
    this.group.add(this.light);
    scene.add(this.group);
    this.sound = game.audio.loop('blackhole', this.group, { volume: 0.9 });
    this.acc = 0;
    // particle swirl field
    this.field = (p, v, i3, dt) => {
      const dx = this.pos.x - p[i3], dy = this.pos.y - p[i3 + 1], dz = this.pos.z - p[i3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > this.radius * this.radius) return;
      const d = Math.sqrt(d2) + 0.5;
      const k = (this.power * 900 / (d2 + 20)) * this.ramp * dt;
      v[i3] += dx / d * k + (-dz / d) * k * 0.8;
      v[i3 + 1] += dy / d * k;
      v[i3 + 2] += dz / d * k + (dx / d) * k * 0.8;
    };
    game.fx.fieldFns.push(this.field);
    this.ramp = 0;
  }

  get alive() { return this.t < this.duration + 1.2; }
  get timeLeft() { return Math.max(0, this.duration - this.t); }

  update(dt) {
    const g = this.game;
    this.t += dt;
    const ending = this.t > this.duration;
    this.ramp = ending ? Math.max(0, 1 - (this.t - this.duration) / 1.2) : Math.min(1, this.t / 2.0);
    const r = this.core * (0.2 + 0.8 * this.ramp);
    this.visualRadius = r;
    this.strengthVisual = this.ramp;
    this.sphere.scale.setScalar(r);
    this.disk.scale.setScalar(r);
    this.disk2.scale.setScalar(r * 0.85);
    this.disk.rotation.z += dt * 0.6; this.disk2.rotation.z -= dt * 0.9;
    this.diskMat.uniforms.uTime.value = this.t;
    this.diskMat.uniforms.uFade.value = this.ramp;
    this.light.intensity = 600 * this.ramp * this.power;
    if (this.sound) this.sound.setVolume(0.9 * this.ramp);
    const intensity = g.settings.intensity * this.power * this.ramp;
    const P = this.pos;
    // accretion particles spiralling in
    this.acc += dt * 60 * g.fx.q;
    while (this.acc > 1) {
      this.acc -= 1;
      const a = Math.random() * Math.PI * 2, rr = this.radius * (0.25 + Math.random() * 0.5);
      g.fx.energy.emit({ x: P.x + Math.cos(a) * rr, y: P.y + (Math.random() - 0.5) * rr * 0.3, z: P.z + Math.sin(a) * rr, vx: -Math.sin(a) * 12, vz: Math.cos(a) * 12, life: 2.5, size0: 0.6, size1: 0.1, c0: [0.8, 0.5, 1, 1], c1: [1, 0.7, 0.4, 0], drag: 0.2 });
      if (Math.random() < 0.3) g.fx.dustSys.emit({ x: P.x + Math.cos(a) * rr, y: Math.max(1, P.y - 10 + Math.random() * 10), z: P.z + Math.sin(a) * rr, life: 4, size0: 4, size1: 8, c0: [0.5, 0.48, 0.45, 0.4], c1: [0.5, 0.48, 0.45, 0], drag: 0.3 });
    }
    if (ending) {
      if (!this.exploded && this.t > this.duration + 1.0) this._finale();
      return;
    }
    // pull dynamic bodies
    const R = this.radius;
    for (const it of g.physics.dynamicBodies) {
      const t = it.body.translation();
      const dx = P.x - t.x, dy = P.y - t.y, dz = P.z - t.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > R * R) continue;
      const d = Math.sqrt(d2);
      if (d < this.core * 1.1) { this._consume(it); continue; }
      const m = it.body.mass();
      const f = Math.min(60, 2600 * intensity / (d2 + 30)) * m;
      // radial + tangential (orbit) component
      it.body.addForce({ x: (dx / d) * f - (dz / d) * f * 0.45, y: (dy / d) * f + 9.81 * m * 0.4 * this.ramp, z: (dz / d) * f + (dx / d) * f * 0.45 }, true);
      it.body.resetTorques?.(true);
      it.body.addTorque({ x: (Math.random() - 0.5) * m, y: (Math.random() - 0.5) * m, z: (Math.random() - 0.5) * m }, true);
    }
    // activate static stuff nearby
    const actR = R * 0.6;
    g.vehicles.disturb(P.clone().setY(0), actR * 0.9, 9 * intensity, 0);
    g.props.disturb(P.clone().setY(0), actR, 22 * intensity, 'pull');
    g.peds.pull(P, actR, 25 * intensity, dt, 6);
    g.peds.consume(P, this.core * 1.5);
    // tear apart structures: damage scales with proximity
    g.buildings.damageSphere(P, R * 0.45, 70 * intensity * dt, { mode: 'pull', impulse: 3, silent: true });
    g.buildings.damageSphere(P, R * 0.22, 260 * intensity * dt, { mode: 'pull', impulse: 3, silent: true });
    // player feels a gentle tug
    const pp = g.player.position;
    const pd = pp.distanceTo(P);
    if (pd < R && pd > 2) g.player.external.addScaledVector(P.clone().sub(pp).normalize(), (1 - pd / R) * 14 * this.ramp * dt * 60 / 60);
  }

  _consume(it) {
    const g = this.game;
    if (it.type === 'debris') g.debris.remove(it);
    else if (it.type === 'vehicle') g.vehicles.vaporize(it);
    else if (it.type === 'dprop') g.props.vaporizeDynamic(it);
    else if (it.type === 'meshbody') g.debris.removeMeshBody(it, true);
    g.stats.consumed = (g.stats.consumed || 0) + 1;
  }

  _finale() {
    this.exploded = true;
    const g = this.game;
    g.fx.explosion(this.pos, 10 * this.power, { noDecal: true });
    g.fx.shockwave(this.pos.clone().setY(1), this.radius * 0.8);
    g.debris.applyImpulseRadial(this.pos, this.radius, 25, 0.2);
    g.renderer.flash = 0.6;
    g.audio.play('explosion', this.pos, { volume: 1.3, size: 1.5 });
    g.cameraShake(0.8, this.pos);
  }

  dispose() {
    const g = this.game;
    g.scene.remove(this.group);
    this.diskMat.dispose();
    const k = g.fx.fieldFns.indexOf(this.field);
    if (k >= 0) g.fx.fieldFns.splice(k, 1);
    if (this.sound) this.sound.stop();
  }
}
