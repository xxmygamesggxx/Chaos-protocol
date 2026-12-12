// Renderer, cameras, lighting rig and the cinematic post-processing stack.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { QUALITY_PRESETS } from '../config.js';

const LensShader = {
  uniforms: {
    tDiffuse: { value: null },
    uHoles: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform vec4 uHoles[3]; uniform float uAspect; varying vec2 vUv;
    void main(){
      vec2 uv = vUv; float ring = 0.0;
      for (int i = 0; i < 3; i++) {
        vec4 h = uHoles[i];
        if (h.z <= 0.0) continue;
        vec2 d = uv - h.xy; d.x *= uAspect;
        float r = max(length(d), 1e-4);
        float rs = h.z;
        float fade = 1.0 - smoothstep(rs * 5.0, rs * 14.0, r);
        float def = (rs * rs * 1.6 / r) * fade * h.w;
        vec2 off = -(d / r) * def; off.x /= uAspect;
        uv += off;
        ring += exp(-pow((r - rs * 1.25) / (rs * 0.12), 2.0)) * 0.6 * h.w;
      }
      vec4 c = texture2D(tDiffuse, uv);
      c.rgb += vec3(1.0, 0.75, 0.5) * ring;
      gl_FragColor = c;
    }`,
};

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uVignette: { value: 0.55 },
    uGrain: { value: 0.035 },
    uSat: { value: 0.92 },
    uContrast: { value: 1.08 },
    uSplit: { value: 1.0 },
    uFlash: { value: 0 },
    uCA: { value: 0.012 },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
  },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime, uVignette, uGrain, uSat, uContrast, uSplit, uFlash, uCA;
    uniform vec2 uRes; uniform vec3 uTint; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 c = vUv - 0.5;
      float ca = uCA * dot(c, c);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv - c * ca).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv + c * ca).b;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSat);
      col = (col - 0.5) * uContrast + 0.5;
      vec3 shadowTone = vec3(-0.012, 0.004, 0.022);
      vec3 highTone = vec3(0.028, 0.012, -0.018);
      col += mix(shadowTone, highTone, smoothstep(0.05, 0.85, l)) * uSplit;
      col *= uTint;
      float v = smoothstep(0.95, 0.25, length(c * vec2(1.0, 0.85)));
      col *= mix(1.0, v, uVignette);
      col += (hash(vUv * uRes + fract(uTime) * 100.0) - 0.5) * uGrain;
      col += vec3(uFlash);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

export class Renderer {
  constructor(container) {
    this.container = container;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    r.setSize(window.innerWidth, window.innerHeight);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.9;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.info.autoReset = false;
    container.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.15, 9000);
    this.scene.add(this.camera);
    this.scene.fog = new THREE.FogExp2(0xb8c4cc, 0.0009);

    // weapon overlay scene
    this.gunScene = new THREE.Scene();
    this.gunCamera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.01, 10);
    this.gunScene.add(this.gunCamera);
    this.gunHemi = new THREE.HemisphereLight(0xcfe3ff, 0x403a33, 1.2);
    this.gunSun = new THREE.DirectionalLight(0xffffff, 2.0);
    this.gunSun.position.set(0.5, 1, 0.3);
    this.gunScene.add(this.gunHemi, this.gunSun);

    // Sky
    this.sky = new Sky();
    this.sky.scale.setScalar(8000);
    this.sky.material.uniforms.cloudCoverage.value = 0.35;
    this.sky.material.uniforms.cloudDensity.value = 0.5;
    this.sky.material.uniforms.cloudScale.value = 0.00022;
    this.scene.add(this.sky);
    this.envSky = new Sky();
    this.envSky.scale.setScalar(1000);
    this.envScene = new THREE.Scene();
    this.envScene.add(this.envSky);
    this.pmrem = new THREE.PMREMGenerator(r);
    this.envRT = null;

    // Lights
    this.sun = new THREE.DirectionalLight(0xfff1dd, 3.2);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.mapSize.set(4096, 4096);
    s.camera.left = -170; s.camera.right = 170; s.camera.top = 170; s.camera.bottom = -170;
    s.camera.near = 10; s.camera.far = 1400;
    s.bias = -0.0004; s.normalBias = 0.6;
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbcd2ea, 0x4d4436, 0.8);
    this.scene.add(this.hemi);
    this.sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();

    // Post-processing
    const comp = this.composer = new EffectComposer(r);
    this.renderPass = new RenderPass(this.scene, this.camera);
    comp.addPass(this.renderPass);
    this.aoPass = new GTAOPass(this.scene, this.camera, window.innerWidth, window.innerHeight);
    this.aoPass.blendIntensity = 0.9;
    this.aoPass.updateGtaoMaterial({ radius: 2.5, distanceExponent: 1.5, thickness: 2.0, scale: 1.0, samples: 12 });
    const origRender = this.aoPass.render.bind(this.aoPass);
    this.aoPass.render = (...args) => {
      const hidden = [];
      this.scene.traverseVisible((o) => { if (o.userData.noAO) { hidden.push(o); } });
      for (const o of hidden) o.visible = false;
      origRender(...args);
      for (const o of hidden) o.visible = true;
    };
    comp.addPass(this.aoPass);
    this.gunPass = new RenderPass(this.gunScene, this.gunCamera);
    this.gunPass.clear = false;
    this.gunPass.clearDepth = true;
    comp.addPass(this.gunPass);
    this.lensPass = new ShaderPass(LensShader);
    comp.addPass(this.lensPass);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.45, 0.5, 3.5);
    comp.addPass(this.bloomPass);
    comp.addPass(new OutputPass());
    this.smaaPass = new SMAAPass();
    comp.addPass(this.smaaPass);
    this.gradePass = new ShaderPass(GradeShader);
    comp.addPass(this.gradePass);

    this.shake = 0;
    this.flash = 0;
    this._tmp = new THREE.Vector3();
    window.addEventListener('resize', () => this.resize());
  }

  applyQuality(name) {
    const q = QUALITY_PRESETS[name] || QUALITY_PRESETS.high;
    this.quality = q;
    const pr = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.sun.castShadow = q.shadows;
    if (this.sun.shadow.mapSize.x !== q.shadowSize) {
      this.sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    this.aoPass.enabled = q.ao;
    this.bloomPass.enabled = q.bloom;
    this.lensPass.enabled = q.lens;
    this.resize();
  }

  setFov(fov) {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.gunCamera.aspect = w / h; this.gunCamera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    const pr = this.renderer.getPixelRatio();
    this.aoPass.setSize(w * pr * 0.5, h * pr * 0.5);
    this.gradePass.uniforms.uRes.value.set(w * pr, h * pr);
    this.lensPass.uniforms.uAspect.value = w / h;
  }

  // Sun direction and colours are driven by the weather / day-night system.
  setSun(dir, color, intensity, hemiSky, hemiGround, hemiIntensity) {
    this.sunDir.copy(dir);
    this.sun.color.copy(color);
    this.sun.intensity = intensity;
    this.hemi.color.copy(hemiSky);
    this.hemi.groundColor.copy(hemiGround);
    this.hemi.intensity = hemiIntensity;
    this.gunSun.color.copy(color);
    this.gunSun.intensity = 0.5 + intensity * 0.6;
    this.gunHemi.color.copy(hemiSky);
    this.gunHemi.intensity = 0.4 + hemiIntensity * 1.2;
    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(dir);
    this.envSky.material.uniforms.sunPosition.value.copy(dir);
  }

  setSkyParams(turbidity, rayleigh, mie, coverage, density) {
    for (const sky of [this.sky, this.envSky]) {
      const u = sky.material.uniforms;
      u.turbidity.value = turbidity; u.rayleigh.value = rayleigh; u.mieCoefficient.value = mie;
      u.cloudCoverage.value = coverage; u.cloudDensity.value = density;
    }
  }

  updateEnvironment() {
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 2000);
    this.scene.environment = this.envRT.texture;
    this.gunScene.environment = this.envRT.texture;
    // the Sky shader is unclamped HDR: scale image-based lighting down to match the sun
    this.scene.environmentIntensity = 0.4;
    this.gunScene.environmentIntensity = 0.45;
  }

  setBlackHoles(list) {
    const holes = this.lensPass.uniforms.uHoles.value;
    for (let i = 0; i < 3; i++) holes[i].set(0, 0, 0, 0);
    let k = 0;
    for (const bh of list) {
      if (k >= 3) break;
      const p = this._tmp.copy(bh.pos).project(this.camera);
      if (p.z > 1 || p.z < -1) continue;
      const dist = this.camera.position.distanceTo(bh.pos);
      const rs = (bh.visualRadius / dist) / Math.tan((this.camera.fov * Math.PI) / 360) * 0.5;
      holes[k++].set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, Math.min(rs, 0.4), bh.strengthVisual);
    }
  }

  update(dt, focus, time) {
    // shadow camera follows the player, snapped to texels to avoid shimmering
    const size = this.sun.shadow.camera.right * 2;
    const texel = size / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + this.sunDir.x * 700, Math.max(50, this.sunDir.y * 700), fz + this.sunDir.z * 700);
    this.sky.material.uniforms.time.value = time;
    this.gradePass.uniforms.uTime.value = time;
    this.flash = Math.max(0, this.flash - dt * 3);
    this.gradePass.uniforms.uFlash.value = this.flash * 0.6;
  }

  render() {
    this.renderer.info.reset();
    this.composer.render();
  }
}
