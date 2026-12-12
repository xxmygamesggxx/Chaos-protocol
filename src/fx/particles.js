// GPU-instanced billboard particle systems (smoke, fire, dust, sparks, water, energy).
import * as THREE from 'three';

const VS = /* glsl */`
  attribute vec3 iPos; attribute vec4 iCol; attribute vec2 iSizeRot; attribute float iStretch; attribute vec3 iVel;
  varying vec2 vUv; varying vec4 vCol; varying float vFog;
  uniform float uStretchMode;
  void main(){
    vUv = uv; vCol = iCol;
    vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
    vec2 p = position.xy;
    float c = cos(iSizeRot.y), s = sin(iSizeRot.y);
    p = vec2(p.x * c - p.y * s, p.x * s + p.y * c) * iSizeRot.x;
    if (uStretchMode > 0.5) {
      vec3 vv = (modelViewMatrix * vec4(iVel, 0.0)).xyz;
      vec2 d = normalize(vv.xy + 1e-5);
      vec2 n = vec2(-d.y, d.x);
      p = d * position.y * iSizeRot.x * (1.0 + iStretch) + n * position.x * iSizeRot.x * 0.35;
    }
    mv.xy += p;
    vFog = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const FS = /* glsl */`
  uniform sampler2D map; uniform vec3 uLight; uniform vec3 fogColor; uniform float fogDensity; uniform float uAdditive;
  varying vec2 vUv; varying vec4 vCol; varying float vFog;
  void main(){
    vec4 t = texture2D(map, vUv);
    vec4 c = vec4(vCol.rgb * t.rgb, t.a * vCol.a);
    if (uAdditive < 0.5) c.rgb *= uLight;
    float f = 1.0 - exp(-fogDensity * fogDensity * vFog * vFog);
    if (uAdditive > 0.5) { c.a *= (1.0 - f); }
    else c.rgb = mix(c.rgb, fogColor, f);
    if (c.a < 0.004) discard;
    gl_FragColor = c;
    #include <colorspace_fragment>
  }`;

export class ParticleSystem {
  constructor(scene, { max = 2000, texture, additive = false, stretch = false, renderOrder = 10 }) {
    this.max = max;
    const g = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    g.index = base.index;
    g.setAttribute('position', base.attributes.position);
    g.setAttribute('uv', base.attributes.uv);
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.sr = new Float32Array(max * 2);
    this.str = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    const mk = (arr, n) => { const a = new THREE.InstancedBufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.aPos = mk(this.pos, 3); this.aCol = mk(this.col, 4); this.aSR = mk(this.sr, 2); this.aStr = mk(this.str, 1); this.aVel = mk(this.vel, 3);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iCol', this.aCol); g.setAttribute('iSizeRot', this.aSR); g.setAttribute('iStretch', this.aStr); g.setAttribute('iVel', this.aVel);
    g.instanceCount = 0;
    this.uniforms = {
      map: { value: texture }, uLight: { value: new THREE.Color(1, 1, 1) },
      fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 },
      uAdditive: { value: additive ? 1 : 0 }, uStretchMode: { value: stretch ? 1 : 0 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VS, fragmentShader: FS,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.userData.noAO = true;
    scene.add(this.mesh);
    this.geo = g;
    // simulation state
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
    this.size0 = new Float32Array(max); this.size1 = new Float32Array(max);
    this.rot = new Float32Array(max); this.rotV = new Float32Array(max);
    this.c0 = new Float32Array(max * 4); this.c1 = new Float32Array(max * 4);
    this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    this.alive = 0;
    this.scale = 1;
  }

  emit(o) {
    if (this.alive >= this.max) {
      // overwrite random oldest-ish slot
      const i = Math.floor(Math.random() * this.max);
      this._write(i, o); return;
    }
    this._write(this.alive++, o);
  }

  _write(i, o) {
    const i3 = i * 3, i4 = i * 4;
    this.p[i3] = o.x; this.p[i3 + 1] = o.y; this.p[i3 + 2] = o.z;
    this.v[i3] = o.vx || 0; this.v[i3 + 1] = o.vy || 0; this.v[i3 + 2] = o.vz || 0;
    this.life[i] = this.maxLife[i] = o.life || 2;
    this.size0[i] = o.size0 ?? 1; this.size1[i] = o.size1 ?? this.size0[i];
    this.rot[i] = o.rot ?? Math.random() * 6.28; this.rotV[i] = o.rotV ?? (Math.random() - 0.5);
    const a = o.c0 || [1, 1, 1, 1], b = o.c1 || a;
    this.c0[i4] = a[0]; this.c0[i4 + 1] = a[1]; this.c0[i4 + 2] = a[2]; this.c0[i4 + 3] = a[3];
    this.c1[i4] = b[0]; this.c1[i4 + 1] = b[1]; this.c1[i4 + 2] = b[2]; this.c1[i4 + 3] = b[3];
    this.drag[i] = o.drag ?? 0.5; this.grav[i] = o.grav ?? 0;
  }

  _kill(i) {
    const j = --this.alive;
    if (i === j) return;
    const i3 = i * 3, j3 = j * 3, i4 = i * 4, j4 = j * 4;
    for (let k = 0; k < 3; k++) { this.p[i3 + k] = this.p[j3 + k]; this.v[i3 + k] = this.v[j3 + k]; }
    for (let k = 0; k < 4; k++) { this.c0[i4 + k] = this.c0[j4 + k]; this.c1[i4 + k] = this.c1[j4 + k]; }
    this.life[i] = this.life[j]; this.maxLife[i] = this.maxLife[j];
    this.size0[i] = this.size0[j]; this.size1[i] = this.size1[j];
    this.rot[i] = this.rot[j]; this.rotV[i] = this.rotV[j];
    this.drag[i] = this.drag[j]; this.grav[i] = this.grav[j];
  }

  update(dt, wind, fieldFn) {
    for (let i = 0; i < this.alive; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this._kill(i); i--; continue; }
      const i3 = i * 3;
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      this.v[i3] = (this.v[i3] + wind.x * dt * this.drag[i]) * dr;
      this.v[i3 + 1] = (this.v[i3 + 1] + this.grav[i] * dt) * dr;
      this.v[i3 + 2] = (this.v[i3 + 2] + wind.z * dt * this.drag[i]) * dr;
      if (fieldFn) fieldFn(this.p, this.v, i3, dt);
      this.p[i3] += this.v[i3] * dt; this.p[i3 + 1] += this.v[i3 + 1] * dt; this.p[i3 + 2] += this.v[i3 + 2] * dt;
      if (this.p[i3 + 1] < 0.05 && this.grav[i] < 0) { this.p[i3 + 1] = 0.05; this.v[i3 + 1] *= -0.3; }
      this.rot[i] += this.rotV[i] * dt;
    }
    // write GPU attributes
    for (let i = 0; i < this.alive; i++) {
      const i3 = i * 3, i4 = i * 4, i2 = i * 2;
      const t = 1 - this.life[i] / this.maxLife[i];
      this.pos[i3] = this.p[i3]; this.pos[i3 + 1] = this.p[i3 + 1]; this.pos[i3 + 2] = this.p[i3 + 2];
      this.vel[i3] = this.v[i3]; this.vel[i3 + 1] = this.v[i3 + 1]; this.vel[i3 + 2] = this.v[i3 + 2];
      for (let k = 0; k < 4; k++) this.col[i4 + k] = this.c0[i4 + k] + (this.c1[i4 + k] - this.c0[i4 + k]) * t;
      // fade in quickly and out smoothly
      const fin = Math.min(1, t * 8);
      this.col[i4 + 3] *= fin;
      this.sr[i2] = this.size0[i] + (this.size1[i] - this.size0[i]) * Math.sqrt(t);
      this.sr[i2 + 1] = this.rot[i];
      this.str[i] = Math.min(6, Math.hypot(this.v[i3], this.v[i3 + 1], this.v[i3 + 2]) * 0.08);
    }
    this.geo.instanceCount = this.alive;
    this.aPos.needsUpdate = true; this.aCol.needsUpdate = true; this.aSR.needsUpdate = true; this.aStr.needsUpdate = true; this.aVel.needsUpdate = true;
    // only upload the used range
    for (const a of [this.aPos, this.aCol, this.aSR, this.aStr, this.aVel]) {
      a.clearUpdateRanges(); a.addUpdateRange(0, this.alive * a.itemSize);
    }
  }

  clear() { this.alive = 0; this.geo.instanceCount = 0; }
}
