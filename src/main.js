// CHAOS PROTOCOL: game bootstrap and orchestration.
import * as THREE from 'three';
import { settings, saveSettings, MODES, CITY } from './config.js';
import { Renderer } from './engine/renderer.js';
import { makeFacadeAtlas, makeGroundTextures, makeFxTextures } from './engine/textures.js';
import { loadAssets, assets } from './assets.js';
import { Physics } from './physics.js';
import { createBuildingMaterial, buildingUniforms } from './world/buildingMaterial.js';
import { BuildingManager } from './world/buildings.js';
import { Attachments } from './world/attachments.js';
import { DebrisManager } from './world/debris.js';
import { City } from './world/city.js';
import { PropManager } from './world/props.js';
import { VehicleManager } from './world/vehicles.js';
import { PedestrianManager } from './world/pedestrians.js';
import { Effects } from './fx/effects.js';
import { Weather } from './fx/weather.js';
import { Flood, createWaterMaterial, waterUniforms } from './disasters/water.js';
import { Player, Input } from './player.js';
import { Spawner } from './spawner.js';
import { ChaosGun } from './weapon.js';
import { AudioEngine } from './audio.js';
import { UI } from './ui.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const tick = () => new Promise((r) => setTimeout(r, 0));

class Game {
  constructor() {
    this.settings = settings;
    this.stats = { buildingsDestroyed: 0, vehiclesDestroyed: 0, objectsSpawned: 0, disastersActivated: 0, cellsDestroyed: 0, consumed: 0 };
    this.disasters = [];
    this.threats = []; // recent explosions etc. that NPCs flee from
    this.hydrantJets = [];
    this.shake = 0;
    this.timeScale = 1;
    this.time = 0;
    this.audio = new AudioEngine(settings);
    this.ui = new UI(this);
  }

  async init() {
    const ui = this.ui;
    const step = async (p, text) => { ui.setLoading(p, text); await tick(); };
    await step(0.02, 'Initialising physics…');
    this.physics = new Physics();
    await this.physics.init();
    await step(0.05, 'Starting renderer…');
    this.renderer = new Renderer(document.getElementById('app'));
    this.renderer.applyQuality(settings.quality);
    this.renderer.setFov(settings.fov);
    this.scene = this.renderer.scene;
    this.camera = this.renderer.camera;
    this.input = new Input(this.renderer.renderer.domElement);


    await step(0.1, 'Loading Blender assets…');
    await loadAssets((p, name) => ui.setLoading(0.1 + p * 0.25, `Loading model: ${name}`));

    await step(0.37, 'Generating facade & ground textures…');
    this.textures = { atlas: makeFacadeAtlas(), ground: makeGroundTextures(), fx: makeFxTextures() };
    const fxT = this.textures.fx;
    this.buildingMaterial = createBuildingMaterial(this.textures.atlas);
    this.waterMaterial = createWaterMaterial(fxT.waterN, fxT.noise, { color: 0x123a46 });
    this.floodMaterial = createWaterMaterial(fxT.waterN, fxT.noise, { color: 0x2e4a44, foam: 0.6, transparent: true, opacity: 0.92 });

    await step(0.45, 'Preparing systems…');
    this.buildings = new BuildingManager(this, this.buildingMaterial);
    this.attachments = new Attachments(this);
    this.debris = new DebrisManager(this, this.buildingMaterial, this.textures.ground.concrete);
    this.fx = new Effects(this, fxT);
    this.props = new PropManager(this);
    this.vehicles = new VehicleManager(this);
    this.peds = new PedestrianManager(this);
    this.flood = new Flood(this);
    this.buildWater();

    await step(0.5, 'Constructing the city…');
    this.city = new City(this);
    this.city.build();
    await step(0.66, 'Pre-fracturing structures…');
    this.buildings.buildAll();
    await step(0.78, 'Placing props and vehicles…');
    this.props.build(this.city.props);
    this.vehicles.buildParked(this.city.parked);
    this.lampMaterials = this.collectLampMaterials();

    await step(0.85, 'Spawning traffic and citizens…');
    this.weather = new Weather(this);
    this.player = new Player(this);
    this.spawner = new Spawner(this);
    this.weapon = new ChaosGun(this);
    this.ui.onModeChange(this.weapon.current);
    this.vehicles.spawnTraffic(Math.round(48 * settings.trafficDensity));
    this.peds.resetAll();

    this.physics.onContactForce((a, b, f) => this.onContact(a, b, f));

    await step(0.92, 'Compiling shaders…');
    this.weather.update(0);
    this.renderer.updateEnvironment();
    this.menuCamera(0);
    try { this.renderer.renderer.compile(this.scene, this.camera); } catch (e) { /* optional */ }
    this.renderer.render();

    await step(1, 'Ready');
    this.bindGlobal();
    ui.hideLoading();
    ui.showMenu();
    this.last = performance.now();
    this.renderer.renderer.setAnimationLoop(() => this.frame());
  }

  buildWater() {
    const ocean = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), this.waterMaterial);
    ocean.position.set(CITY.BEACH_X + 4000, -1.2, 0);
    ocean.receiveShadow = true;
    this.scene.add(ocean);
    const river = new THREE.Mesh(new THREE.PlaneGeometry(CITY.RIVER_X1 - CITY.RIVER_X0, 6000).rotateX(-Math.PI / 2), this.waterMaterial);
    river.position.set((CITY.RIVER_X0 + CITY.RIVER_X1) / 2, -1.6, 0);
    river.receiveShadow = true;
    this.scene.add(river);
    this.ocean = ocean;
  }

  collectLampMaterials() {
    const set = new Set();
    for (const list of Object.values(assets.merged)) for (const { material } of list) if (material.name === 'Lamp') set.add(material);
    this.scene.traverse((o) => { if (o.material && o.material.name === 'Lamp') set.add(o.material); });
    return [...set];
  }

  // ------------------------------------------------------------ flow
  bindGlobal() {
    const dom = this.renderer.renderer.domElement;
    dom.addEventListener('click', () => {
      this.audio.init();
      if (this.ui.screen === 'game' && !this.ui.blocking && !this.input.locked) this.lock();
    });
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === dom;
      if (locked) { this.ui.setResumeVisible(false); return; }
      if (this.ignoreUnlock) { this.ignoreUnlock = false; return; }
      if (this.ui.screen === 'game' && !this.ui.blocking) this.pause();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        if (this.ui.panelStack.length) { this.ui.closePanel(); return; }
        if (this.ui.screen === 'pause') this.resume();
        else if (this.ui.screen === 'game') this.pause();
      }
    });
    // first interaction anywhere unlocks audio + menu music
    const unlockAudio = () => {
      this.audio.init();
      this.audio.setVolume(settings.volume);
      if (this.ui.screen === 'menu') this.audio.startMusic();
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);
  }

  lock() {
    const dom = this.renderer.renderer.domElement;
    if (this.input.dragLook) return;
    try {
      const r = dom.requestPointerLock && dom.requestPointerLock();
      if (r && r.catch) r.catch(() => this.enableDragLook());
      else if (!dom.requestPointerLock) this.enableDragLook();
    } catch (e) { this.enableDragLook(); }
  }

  enableDragLook() {
    if (this.input.dragLook) return;
    this.input.dragLook = true;
    this.ui.setResumeVisible(false);
    this.ui.toast('MOUSE LOCK UNAVAILABLE: HOLD RIGHT MOUSE TO LOOK');
  }

  unlock() {
    if (document.pointerLockElement) { this.ignoreUnlock = true; document.exitPointerLock(); }
  }

  startGame() {
    this.audio.init();
    this.audio.stopMusic();
    this.ui.showGame();
    this.player.teleport(new THREE.Vector3(60, 0.2, 140));
    this.player.yaw = Math.PI * 0.75; this.player.pitch = 0.05;
    this.lock();
    this.ui.toast('CHAOS GUN ONLINE');
    this.ui.hint('Click to aim · 1–7 select mode · Tab spawn menu · B sandbox · Esc pause');
    setTimeout(() => this.ui.hint(''), 9000);
  }

  pause() {
    this.ui.showPause();
    this.unlock();
  }

  resume() {
    this.ui.showGame();
    this.lock();
  }

  toMenu() {
    this.unlock();
    this.ui.showMenu();
    this.audio.startMusic();
  }

  onPanelOpen() { this.unlock(); }
  onPanelsClosed() {
    if (this.ui.screen === 'game') {
      this.lock();
      if (!this.input.locked && !this.input.dragLook) this.ui.setResumeVisible(true);
    }
  }

  applySettings(key) {
    const r = this.renderer;
    if (!key || key === 'quality') r.applyQuality(settings.quality);
    if (!key || key === 'fov') r.setFov(settings.fov);
    if (!key || key === 'volume') this.audio.setVolume(settings.volume);
    if (!key || key === 'musicVolume') this.audio.setMusicVolume(settings.musicVolume);
    if (!key || key === 'blackHoleDuration') this.weapon.duration.blackhole = settings.blackHoleDuration;
    if (!key || key === 'tornadoDuration') this.weapon.duration.tornado = settings.tornadoDuration;
    if (key === 'pedestrians' && !settings.pedestrians) for (const p of [...this.peds.peds]) if (p.role === 'civilian') this.peds.remove(p);
    if (key === 'pedestrians' && settings.pedestrians) this.peds.spawnCivilians(200);
    if (key === 'debrisLimit') { const over = this.debris.active - this.debris.limit; if (over > 0) this.debris._evict(over); }
    saveSettings();
  }

  // ------------------------------------------------------------ world API used by systems
  addDisaster(d) {
    this.disasters.push(d);
    this.stats.disastersActivated++;
    this.ui.toast(d.name + ' DEPLOYED');
  }

  cameraShake(amount, pos = null) {
    let a = amount;
    if (pos) a *= THREE.MathUtils.clamp(1 - this.camera.position.distanceTo(pos) / 500, 0, 1);
    this.shake = Math.min(2, Math.max(this.shake, a));
  }

  nearestThreat(pos, maxDist) {
    let best = null, bd = maxDist;
    for (const d of this.disasters) {
      if (!d.alive) continue;
      let p;
      if (d.name === 'TSUNAMI') p = _v2.set(d.x, 0, pos.z);
      else p = d.pos || d.target;
      if (!p) continue;
      const dist = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (dist < bd) { bd = dist; best = { pos: p, dist, d }; }
    }
    for (const t of this.threats) {
      const dist = Math.hypot(t.pos.x - pos.x, t.pos.z - pos.z) - t.r;
      if (dist < bd) { bd = dist; best = { pos: t.pos, dist }; }
    }
    return best;
  }

  explode(pos, radius, opts = {}) {
    const I = settings.intensity;
    const R = radius * Math.sqrt(I);
    this.fx.explosion(pos, R);
    this.buildings.damageSphere(pos, R * 1.15, 380 * I * (radius / 7), { impulse: 14 });
    this.debris.applyImpulseRadial(pos, R * 2.6, 9 + R * 0.8, 0.4);
    this.vehicles.disturb(pos, R * 2.4, 14 + R * 2, 70 * I);
    this.props.disturb(pos, R * 2.4, 12 + R * 1.5, 'blast', 60 * I);
    this.peds.fling(pos, R * 2.2, 12 + R * 1.2, 0.6);
    this.audio.play('explosion', pos, { size: R });
    this.cameraShake(Math.min(1.2, 0.15 + R * 0.05), pos);
    if (Math.random() < 0.6) this.fx.addFire(pos.clone().setY(Math.max(0.2, pos.y)), Math.min(2, R / 7), { life: 14 + Math.random() * 14 });
    this.threats.push({ pos: pos.clone(), r: R * 3, t: 12 });
    if (opts.source !== 'chain') this.vehicles.reportIncident(pos, R / 7);
    // player knockback
    const d = this.player.position.distanceTo(pos);
    if (d < R * 2.5) this.player.external.add(_v.copy(this.player.position).sub(pos).setY(1).normalize().multiplyScalar((1 - d / (R * 2.5)) * 14));
  }

  // generic damage pulse (vehicle explosions, etc.)
  damageRadius(pos, r, dmg, opts = {}) {
    this.fx.explosion(pos, r * 0.8, { noShock: r < 5 });
    this.buildings.damageSphere(pos, r, dmg * 4, { impulse: 8 });
    this.debris.applyImpulseRadial(pos, r * 2, 8, 0.5);
    this.vehicles.disturb(pos, r * 1.6, 10, dmg * 0.6);
    this.props.disturb(pos, r * 1.6, 10, 'blast', dmg * 0.5);
    this.peds.fling(pos, r * 1.6, 10, 0.5);
    this.audio.play('explosion', pos, { size: r });
    this.cameraShake(0.3, pos);
    this.threats.push({ pos: pos.clone(), r: r * 2, t: 8 });
    void opts;
  }

  onCellDestroyed() { this.stats.cellsDestroyed++; }

  // Physics impact damage: falling chunks smash what they hit.
  onContact(a, b, force) {
    if (!a || !b) return;
    const pairs = [[a, b], [b, a]];
    const ph = this.physics;
    for (const [m, o] of pairs) {
      // an earlier handler may have removed either body (fracture, explosion, consumption)
      if (m.dead || o.dead || (m.body && !ph.alive(m.body)) || (o.body && !ph.alive(o.body))) continue;
      if (m.type === 'debris' || m.type === 'dprop' || m.type === 'vehicle' || m.type === 'meshbody') {
        const lv = m.body.linvel();
        const speed = Math.hypot(lv.x, lv.y, lv.z);
        if (o.type === 'cell') {
          const mass = m.body.mass();
          const energy = 0.5 * mass * speed * speed;
          if (speed > 6 && energy > 4000) {
            const dmg = Math.min(400, energy / 900);
            this.buildings.damageCell(o.s, o.i, dmg, { impulse: 4 });
          }
        } else if (o.type === 'vehicle' && speed > 5) {
          this.vehicles.damage(o, Math.min(80, force / 1500), _v.set(m.body.translation().x, m.body.translation().y, m.body.translation().z));
        } else if (o.type === 'dprop' && speed > 5) {
          this.props.damageDynamic(o, Math.min(60, force / 800));
        }
        if (m.type === 'debris' && !m.dead && m.vol > 30 && speed > 12 && (o.type === 'ground' || o.type === 'cell' || o.type === 'prop')) this.debris.fracture(m);
        if (m.type === 'vehicle' && m.state === 'dynamic' && speed > 9) this.vehicles.damage(m, Math.min(60, force / 2500), _v.set(m.body.translation().x, m.body.translation().y, m.body.translation().z));
        if (m.type === 'dprop' && speed > 9) this.props.damageDynamic(m, Math.min(40, force / 1500));
      }
      if (m.type === 'prop' && (o.type === 'debris' || o.type === 'vehicle' || o.type === 'dprop')) {
        const lv = o.body.linvel();
        if (Math.hypot(lv.x, lv.y, lv.z) > 4) this.props.activate(m.prop || m, { x: lv.x * 0.5, y: 1, z: lv.z * 0.5 });
      }
      if (m.type === 'parked' && (o.type === 'debris' || o.type === 'vehicle' || o.type === 'dprop')) {
        const lv = o.body.linvel();
        if (Math.hypot(lv.x, lv.y, lv.z) > 5) this.vehicles.activateParked(m.rec, new THREE.Vector3(lv.x * 0.3, 0.5, lv.z * 0.3));
      }
    }
  }

  resetCity() {
    for (const d of this.disasters) d.dispose();
    this.disasters.length = 0;
    this.threats.length = 0;
    this.hydrantJets.length = 0;
    this.weapon.projectiles.forEach((p) => this.scene.remove(p.mesh));
    this.weapon.projectiles.length = 0;
    this.flood.set(Infinity, -10);
    this.debris.clearAll();
    this.fx.clearAll();
    this.buildings.repairAll(true);
    this.props.resetAll();
    this.vehicles.resetAll();
    this.peds.resetAll();
    for (const n of this.city.nodes) { n.blocked = false; }
    for (const k of Object.keys(this.stats)) this.stats[k] = 0;
    this.renderer.setBlackHoles([]);
    this.ui.toast('CITY RESET');
  }

  repairCity() {
    // water would immediately re-damage the rebuilt facades: recede it first
    for (let k = this.disasters.length - 1; k >= 0; k--) if (this.disasters[k].name === 'TSUNAMI') { this.disasters[k].dispose(); this.disasters.splice(k, 1); }
    this.flood.set(Infinity, -10);
    this.buildings.repairAll(false);
    for (const n of this.city.nodes) n.blocked = false;
    this.fx.extinguish(new THREE.Vector3(), 1e6, 1e6);
    this.ui.toast('REBUILDING CITY…');
  }

  // ------------------------------------------------------------ loop
  menuCamera(t) {
    const cam = this.camera;
    const a = t * 0.025 + 0.6;
    const r = 340 + Math.sin(t * 0.05) * 60;
    cam.position.set(Math.cos(a) * r + 40, 95 + Math.sin(t * 0.07) * 25, Math.sin(a) * r + 40);
    cam.lookAt(20, 35, 0);
  }

  handleInput() {
    const inp = this.input, w = this.weapon, ui = this.ui;
    for (let i = 0; i < MODES.length; i++) if (inp.hit('Digit' + (i + 1)) || inp.hit('Numpad' + (i + 1))) w.setMode(i);
    if (inp.wheel) w.setMode(w.mode + inp.wheel);
    if (inp.hit('KeyZ')) w.adjustPower(-0.25);
    if (inp.hit('KeyX')) w.adjustPower(0.25);
    if (inp.hit('BracketLeft')) w.adjustDuration(-5);
    if (inp.hit('BracketRight')) w.adjustDuration(5);
    if (inp.hit('Tab')) ui.openPanel('spawnmenu');
    if (inp.hit('KeyB')) ui.openPanel('sandbox');
    if (inp.hit('KeyH')) ui.toggleHud();
    if (inp.hit('KeyT')) { this.timeScale = this.timeScale < 0.99 ? 1 : 0.25; ui.toast(this.timeScale < 1 ? 'SLOW MOTION' : 'NORMAL SPEED'); }
    if (inp.hit('KeyL')) this.weather.strike(w.aim().point);
  }

  frame() {
    const now = performance.now();
    const rawDt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const ui = this.ui;
    const paused = ui.screen === 'pause' || (ui.screen === 'game' && ui.panelStack.includes('panel-settings'));
    const playing = ui.screen === 'game';
    const scale = paused ? 0 : (playing ? this.timeScale : 1);
    const dt = rawDt * scale;
    this.time += rawDt;

    const controlling = playing && !ui.blocking && (this.input.locked || this.input.dragLook);
    if (controlling) this.handleInput();
    if (ui.panelStack.includes('spawnmenu') && this.input.hit('Tab')) ui.closePanel();
    else if (ui.panelStack.includes('sandbox') && this.input.hit('KeyB')) ui.closePanel();

    if (!paused) {
      this.physics.update(rawDt, scale);
      this.buildings.update(dt);
      this.debris.update(dt);
      this.props.update(dt);
      this.vehicles.update(dt);
      if (settings.pedestrians || this.peds.peds.length) this.peds.update(dt);
      for (let k = this.disasters.length - 1; k >= 0; k--) {
        const d = this.disasters[k];
        d.update(dt);
        if (!d.alive) { d.dispose(); this.disasters.splice(k, 1); }
      }
      for (let k = this.threats.length - 1; k >= 0; k--) { this.threats[k].t -= dt; if (this.threats[k].t <= 0) this.threats.splice(k, 1); }
      this.updateHydrants(dt);
      this.fx.update(dt);
      this.weather.update(rawDt * (playing ? 1 : 1) * (scale > 0 ? 1 : 0));
    }

    if (playing) {
      if (!paused) {
        this.player.update(rawDt, controlling ? this.input : NULL_INPUT, settings);
        this.weapon.update(dt > 0 ? rawDt : 0, controlling ? this.input : NULL_INPUT, controlling);
        this.spawner.update(rawDt, controlling ? this.input : NULL_INPUT, controlling && this.weapon.current.id === 'spawner');
      }
      this.shake = Math.max(0, this.shake - rawDt * 1.6);
      this.player.applyCamera(this.camera, this.shake, this.time);
    } else if (ui.screen === 'menu') {
      this.menuCamera(this.time);
    }
    this.renderer.gunScene.visible = playing;
    this.weapon.holder.visible = playing;

    const holes = this.disasters.filter((d) => d.name === 'BLACK HOLE' && d.alive);
    this.renderer.setBlackHoles(holes);
    waterUniforms.uTime.value = this.time;
    buildingUniforms.uTime.value = this.time;
    this.renderer.update(rawDt, playing ? this.player.position : _v.set(this.camera.position.x * 0.6, 0, this.camera.position.z * 0.6), this.time);
    this.audio.update(this.camera);
    ui.update(rawDt);
    this.renderer.render();
    this.input.endFrame();
  }

  updateHydrants(dt) {
    for (let k = this.hydrantJets.length - 1; k >= 0; k--) {
      const j = this.hydrantJets[k];
      j.t -= dt;
      if (j.t <= 0) { this.hydrantJets.splice(k, 1); continue; }
      const n = Math.ceil(3 * this.fx.q);
      for (let i = 0; i < n; i++) {
        this.fx.water.emit({
          x: j.pos.x, y: j.pos.y, z: j.pos.z,
          vx: (Math.random() - 0.5) * 1.5, vy: 13 + Math.random() * 4, vz: (Math.random() - 0.5) * 1.5,
          life: 2.2, size0: 0.35, size1: 1.6, c0: [0.85, 0.92, 1, 0.75], c1: [0.9, 0.95, 1, 0], drag: 0.3, grav: 9.8,
        });
      }
      this.fx.extinguish(j.pos, 8, dt * 2);
    }
  }
}

const NULL_INPUT = {
  keys: new Set(), dx: 0, dy: 0, wheel: 0, mouse: [false, false, false], clicked: [false, false, false],
  down: () => false, hit: () => false, locked: false,
};

const game = new Game();
window.__chaos = game;
game.init().catch((e) => {
  console.error(e);
  const msg = e && e.message ? e.message : String(e);
  game.ui.showError(/WebGL/i.test(msg)
    ? 'CHAOS PROTOCOL needs WebGL 2. Turn on hardware acceleration in your browser settings, or try a desktop browser.'
    : 'Failed to start: ' + msg);
});
