// Tornado: a roaming vortex that lifts and flings bodies, damages structures it
// passes through and drags a swirling cloud of dust and debris.
import * as THREE from 'three';

const VS = /* glsl */`
  uniform float uTime; varying vec2 vUv; varying float vH; varying vec3 vN; varying vec3 vView;
  void main(){
    vUv = uv; vH = uv.y;
    vec3 p = position;
    float wob = sin(uv.y * 6.0 + uTime * 1.3) * 0.08 + sin(uv.y * 13.0 - uTime * 2.1) * 0.04;
    p.x += wob * (2.0 + uv.y * 30.0);
    p.z += cos(uv.y * 5.0 + uTime) * 0.06 * (2.0 + uv.y * 30.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vN = normalize(normalMatrix * normal); vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
const FS = /* glsl */`
  uniform float uTime; uniform float uFade; uniform sampler2D uNoise; uniform vec3 uColor; uniform float uSpeed;
  varying vec2 vUv; varying float vH; varying vec3 vN; varying vec3 vView;
  void main(){
    vec2 uv = vec2(vUv.x * 3.0 + uTime * uSpeed * (1.4 - vH), vUv.y * 2.0 - uTime * 0.35);
    float n = texture2D(uNoise, uv).r * 0.65 + texture2D(uNoise, uv * 2.7 + 0.3).r * 0.35;
    float rim = 1.0 - abs(dot(vN, vView));
    float a = smoothstep(0.32, 0.8, n) * (0.35 + rim * 0.75);
    a *= smoothstep(0.0, 0.06, vH) * (1.0 - smoothstep(0.82, 1.0, vH));
    vec3 c = uColor * (0.55 + n * 0.6) * (0.75 + vH * 0.35);
    gl_FragColor = vec4(c, a * uFade * 0.9);
  }`;

export class Tornado {
  constructor(game, pos, power, duration) {
    this.game = game;
    this.pos = pos.clone().setY(0);
    this.power = power;
    this.duration = duration;
    this.t = 0;
    this.radius = 14 * power; // core radius at ground
    this.height = 160 + 60 * power;
    this.name = 'TORNADO';
    this.vel = new THREE.Vector3((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2).normalize().multiplyScalar(7);
    this.wander = Math.random() * 100;
    // funnel geometry
    const pts = [];
    for (let i = 0; i <= 40; i++) {
      const h = i / 40;
      const r = this.radius * 0.35 + Math.pow(h, 2.2) * this.radius * 5.5 + h * this.radius * 0.6;
      pts.push(new THREE.Vector2(r, h * this.height));
    }
    const geo = new THREE.LatheGeometry(pts, 48);
    this.mats = [];
    const mk = (color, speed, scale) => {
      const m = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uFade: { value: 0 }, uNoise: { value: game.textures.fx.noise }, uColor: { value: new THREE.Color(color) }, uSpeed: { value: speed } },
        vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      this.mats.push(m);
      const mesh = new THREE.Mesh(geo, m);
      mesh.scale.set(scale, 1, scale);
      mesh.userData.noAO = true;
      mesh.renderOrder = 9;
      return mesh;
    };
    this.group = new THREE.Group();
    this.group.add(mk(0x6f6a62, 1.6, 1.0), mk(0x8a847a, 1.1, 1.18), mk(0x4f4b45, 2.3, 0.82));
    this.group.position.copy(this.pos);
    this.group.userData.noAO = true;
    game.scene.add(this.group);
    this.sound = game.audio.loop('wind', this.group, { volume: 1.0 });
    this.acc = 0;
    this.field = (p, v, i3, dt) => {
      const dx = p[i3] - this.pos.x, dz = p[i3 + 2] - this.pos.z;
      const h = p[i3 + 1];
      if (h > this.height) return;
      const rr = this.radius * (1 + (h / this.height) * 5);
      const d = Math.sqrt(dx * dx + dz * dz) + 0.1;
      if (d > rr * 3) return;
      const k = this.ramp * dt * (1 - d / (rr * 3));
      // tangential swirl, inward pull near ground, updraft
      v[i3] += (-dz / d) * 45 * k - dx / d * 10 * k;
      v[i3 + 2] += (dx / d) * 45 * k - dz / d * 10 * k;
      v[i3 + 1] += 14 * k;
      v[i3] += this.vel.x * k; v[i3 + 2] += this.vel.z * k;
    };
    game.fx.fieldFns.push(this.field);
    this.ramp = 0;
    game.weather.forceStorm(duration + 10);
  }

  get alive() { return this.t < this.duration + 3; }
  get timeLeft() { return Math.max(0, this.duration - this.t); }

  update(dt) {
    const g = this.game;
    this.t += dt;
    this.ramp = this.t > this.duration ? Math.max(0, 1 - (this.t - this.duration) / 3) : Math.min(1, this.t / 3);
    for (const m of this.mats) { m.uniforms.uTime.value = this.t; m.uniforms.uFade.value = this.ramp; }
    this.group.rotation.y -= dt * 2.2;
    if (this.sound) this.sound.setVolume(1.0 * this.ramp);
    // roaming path: noise-steered, kept inside the world
    this.wander += dt * 0.25;
    const ang = Math.sin(this.wander) * 1.2 + Math.sin(this.wander * 2.3) * 0.6;
    this.vel.applyAxisAngle(new THREE.Vector3(0, 1, 0), ang * dt * 0.6);
    const toCenter = new THREE.Vector3(-this.pos.x * 0.3, 0, -this.pos.z).multiplyScalar(0.00002);
    this.vel.add(toCenter.multiplyScalar(dt * 60)).setLength(6 + this.power * 2);
    this.pos.addScaledVector(this.vel, dt);
    this.group.position.copy(this.pos);
    const intensity = g.settings.intensity * this.power * this.ramp;
    // dust & debris swirl at the base
    this.acc += dt * 70 * g.fx.q * this.ramp;
    while (this.acc > 1) {
      this.acc -= 1;
      const a = Math.random() * Math.PI * 2, r = this.radius * (0.5 + Math.random() * 2.2);
      g.fx.dustSys.emit({ x: this.pos.x + Math.cos(a) * r, y: Math.random() * 6, z: this.pos.z + Math.sin(a) * r, vx: -Math.sin(a) * 25, vy: 8 + Math.random() * 10, vz: Math.cos(a) * 25, life: 3 + Math.random() * 3, size0: 3, size1: 10, c0: [0.45, 0.42, 0.37, 0.6], c1: [0.4, 0.38, 0.35, 0], drag: 0.15 });
    }
    if (this.t > this.duration) return;
    // forces on dynamic bodies
    const R = this.radius;
    for (const it of g.physics.dynamicBodies) {
      const t = it.body.translation();
      const dx = t.x - this.pos.x, dz = t.z - this.pos.z;
      const rr = R * (1 + Math.max(0, t.y) / this.height * 4);
      const d = Math.sqrt(dx * dx + dz * dz) + 0.1;
      if (d > rr * 3.2 || t.y > this.height) continue;
      const m = it.body.mass();
      const fall = 1 - d / (rr * 3.2);
      const lift = t.y < this.height * 0.5 ? 1.25 : 0.4;
      const fx = ((-dz / d) * 30 - (dx / d) * 12) * fall * intensity;
      const fz = ((dx / d) * 30 - (dz / d) * 12) * fall * intensity;
      const fy = 9.81 * lift * fall * Math.min(1.6, intensity);
      it.body.addForce({ x: fx * m, y: fy * m, z: fz * m }, true);
      // fling out at the top
      if (t.y > this.height * 0.45 && d > rr) it.body.addForce({ x: dx / d * 20 * m, y: 0, z: dz / d * 20 * m }, true);
    }
    // activate & lift statics
    const base = this.pos;
    g.vehicles.disturb(base, R * 2.2, 14 * intensity, 4 * dt * 10);
    g.props.disturb(base, R * 2.6, 28 * intensity, 'pull');
    g.peds.pull(base, R * 3, 30 * intensity, dt, 14);
    // shred structures near the funnel: exposed cells mostly
    g.buildings.damageCylinder(base, R * 1.3, 0, this.height * 0.5, 140 * intensity * dt, { exposedOnly: true, impulse: 10, silent: true });
    g.buildings.damageCylinder(base, R * 0.7, 0, 40, 260 * intensity * dt, { impulse: 12, silent: true });
    // player wind
    const pp = g.player.position;
    const pdx = pp.x - this.pos.x, pdz = pp.z - this.pos.z;
    const pd = Math.hypot(pdx, pdz);
    if (pd < R * 4) {
      const f = (1 - pd / (R * 4)) * this.ramp;
      g.player.external.x += (-pdz / pd * 8 - pdx / pd * 3) * f * dt;
      g.player.external.z += (pdx / pd * 8 - pdz / pd * 3) * f * dt;
    }
    if (Math.random() < dt * 0.4) g.vehicles.reportIncident(this.pos, 2);
  }

  dispose() {
    const g = this.game;
    g.scene.remove(this.group);
    for (const m of this.mats) m.dispose();
    const k = g.fx.fieldFns.indexOf(this.field);
    if (k >= 0) g.fx.fieldFns.splice(k, 1);
    if (this.sound) this.sound.stop();
  }
}
