// Pedestrians & service personnel: instanced articulated bodies with procedural
// animation; they walk the sidewalks, flee disasters, get knocked over and get up,
// and responders (police, firefighters, medics, construction crews) perform tasks.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assets } from '../assets.js';
import { CITY } from '../config.js';

const MAX = 420;
const _m = new THREE.Matrix4();
const _mb = new THREE.Matrix4();
const _mp = new THREE.Matrix4();
const _mr = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

const SKIN = [0xf1c7a5, 0xd9a07b, 0xb57b55, 0x8d5a3b, 0x5e3a24, 0xe8b894];
const SHIRTS = [0x2f3b4c, 0x8e2b2b, 0xd8d8d8, 0x3d6b4a, 0x1f1f22, 0x6d5a8e, 0xc88b2a, 0x47658f, 0x9b9b9b, 0x7a3d5c, 0xe0c9a6];
const PANTS = [0x1d2533, 0x2b2b2e, 0x4a5a78, 0x6b5e4a, 0x3b3b3b, 0x24324d];
const HAIR = [0x1a120c, 0x3a2615, 0x6b4a2a, 0x0c0c0c, 0xa08050, 0x5a5a5a];
const ROLE_COLORS = {
  police: { shirt: 0x1b2a4a, pants: 0x111a2e, hair: 0x0b0f1a },
  firefighter: { shirt: 0xa8862e, pants: 0x8f7228, hair: 0xb01818 },
  construction: { shirt: 0xff6a10, pants: 0x34507a, hair: 0xf2c200 },
  medic: { shirt: 0x2b8a62, pants: 0x1f5e44, hair: 0x1a120c },
};

function geo(name) {
  const root = assets.models.pedestrian;
  let found = null;
  root.traverse((o) => { if (o.name === name) found = o; });
  const parts = [];
  found.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(found.matrixWorld).invert();
  const collect = (o, own) => {
    if (o.isMesh) {
      const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k);
      parts.push({ g: g.index ? g.toNonIndexed() : g, own });
    }
  };
  // the node may be a mesh itself or a group with mesh children
  found.traverse((o) => collect(o, o === found || (o.parent === found && !o.name.match(/Hair|Hand|Shoe/))));
  const own = parts.filter((p) => p.own).map((p) => p.g);
  const sub = parts.filter((p) => !p.own).map((p) => p.g);
  return { own: mergeGeometries(own), sub: sub.length ? mergeGeometries(sub) : null };
}

export class PedestrianManager {
  constructor(game) {
    this.game = game;
    const mk = (g, n, color, rough = 0.8) => {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: rough });
      const im = new THREE.InstancedMesh(g, mat, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
      im.castShadow = true; im.receiveShadow = true;
      im.frustumCulled = false;
      for (let i = 0; i < n; i++) im.setMatrixAt(i, ZERO);
      game.scene.add(im);
      void color;
      return im;
    };
    const head = geo('PedHead'), torso = geo('PedTorso'), arm = geo('PedArm'), leg = geo('PedLeg');
    this.mHead = mk(head.own, MAX);
    this.mHair = mk(head.sub, MAX, null, 0.9);
    this.mTorso = mk(torso.own, MAX);
    this.mArm = mk(arm.own, MAX * 2);
    this.mHand = mk(arm.sub, MAX * 2);
    this.mLeg = mk(leg.own, MAX * 2, null, 0.85);
    this.mShoe = mk(leg.sub, MAX * 2, null, 0.6);
    for (let i = 0; i < MAX * 2; i++) this.mShoe.setColorAt(i, new THREE.Color(0x151515));
    this.peds = [];
    this.free = [];
    for (let i = MAX - 1; i >= 0; i--) this.free.push(i);
    this.hw = 0;
    for (const m of [this.mHead, this.mHair, this.mTorso, this.mArm, this.mHand, this.mLeg, this.mShoe]) m.count = 0;
    this.time = 0;
  }

  _colorize(p) {
    const c = new THREE.Color();
    const rc = ROLE_COLORS[p.role];
    const skin = c.setHex(SKIN[Math.floor(Math.random() * SKIN.length)]).clone();
    const shirt = new THREE.Color(rc ? rc.shirt : SHIRTS[Math.floor(Math.random() * SHIRTS.length)]);
    const pants = new THREE.Color(rc ? rc.pants : PANTS[Math.floor(Math.random() * PANTS.length)]);
    const hair = new THREE.Color(rc ? rc.hair : HAIR[Math.floor(Math.random() * HAIR.length)]);
    const i = p.slot;
    this.mHead.setColorAt(i, skin); this.mHair.setColorAt(i, hair); this.mTorso.setColorAt(i, shirt);
    for (const k of [0, 1]) { this.mArm.setColorAt(i * 2 + k, shirt); this.mHand.setColorAt(i * 2 + k, skin); this.mLeg.setColorAt(i * 2 + k, pants); }
    for (const im of [this.mHead, this.mHair, this.mTorso, this.mArm, this.mHand, this.mLeg]) im.instanceColor.needsUpdate = true;
  }

  spawn(role, pos, opts = {}) {
    const slot = this.free.pop();
    if (slot === undefined) return null;
    // draw only up to the highest slot in use (hidden slots still cost vertex work)
    if (slot + 1 > (this.hw || 0)) {
      this.hw = slot + 1;
      for (const m of [this.mHead, this.mHair, this.mTorso]) m.count = this.hw;
      for (const m of [this.mArm, this.mHand, this.mLeg, this.mShoe]) m.count = this.hw * 2;
    }
    const p = {
      slot, role, pos: pos.clone(), vel: new THREE.Vector3(), heading: Math.random() * Math.PI * 2,
      state: 'walk', phase: Math.random() * 10, speed: 1.1 + Math.random() * 0.5, t: 0,
      tilt: 0, roll: 0, spin: new THREE.Vector3(), task: opts, block: null, s: 0, dir: Math.random() < 0.5 ? 1 : -1,
      scale: 0.92 + Math.random() * 0.16, target: null, sprayT: 0,
    };
    p.pos.y = opts.y ?? 0.15;
    this._colorize(p);
    this.peds.push(p);
    return p;
  }

  spawnCivilians(n) {
    const blocks = this.game.city.blocks;
    for (let k = 0; k < n; k++) {
      const b = blocks[Math.floor(Math.random() * blocks.length)];
      const p = this.spawn('civilian', new THREE.Vector3());
      if (!p) break;
      p.block = b;
      p.s = Math.random();
      p.pos.copy(this.perimeterPoint(b, p.s));
    }
  }

  spawnRole(role, pos, task) {
    const p = this.spawn(role, pos, task);
    if (!p) return null;
    p.state = task.firefight ? 'fire' : task.guard ? 'guard' : task.work ? 'work' : 'wander';
    if (task.look) p.heading = Math.atan2(-(task.look.x - pos.x), -(task.look.z - pos.z));
    return p;
  }

  remove(p) {
    if (!p || p.removed) return;
    if (p.prop) { this.game.props.removeDynamic(p.prop); return; }
    p.removed = true;
    const k = this.peds.indexOf(p);
    if (k >= 0) this.peds.splice(k, 1);
    this._hide(p.slot);
    this.free.push(p.slot);
  }

  _hide(i) {
    this.mHead.setMatrixAt(i, ZERO); this.mHair.setMatrixAt(i, ZERO); this.mTorso.setMatrixAt(i, ZERO);
    for (const k of [0, 1]) { this.mArm.setMatrixAt(i * 2 + k, ZERO); this.mHand.setMatrixAt(i * 2 + k, ZERO); this.mLeg.setMatrixAt(i * 2 + k, ZERO); this.mShoe.setMatrixAt(i * 2 + k, ZERO); }
  }

  perimeterPoint(b, s) {
    const x0 = b.x0 + 2, x1 = b.x1 - 2, z0 = b.z0 + 2, z1 = b.z1 - 2;
    const w = x1 - x0, d = z1 - z0, L = 2 * (w + d);
    let t = ((s % 1) + 1) % 1 * L;
    if (t < w) return _v.set(x0 + t, 0.15, z0).clone();
    t -= w; if (t < d) return _v.set(x1, 0.15, z0 + t).clone();
    t -= d; if (t < w) return _v.set(x1 - t, 0.15, z1).clone();
    t -= w; return _v.set(x0, 0.15, z1 - t).clone();
  }

  // apply an impulse to pedestrians (blast / wind / water)
  fling(center, radius, strength, up = 0.5) {
    for (const p of this.peds) {
      const d = p.pos.distanceTo(center);
      if (d > radius) continue;
      const f = strength * (1 - d / radius);
      if (f < 3) { if (p.state === 'walk') this.panic(p, center); continue; }
      const dir = p.pos.clone().sub(center).setY(0).normalize();
      p.vel.copy(dir.multiplyScalar(f)).setY(f * up + 2);
      p.state = 'flung';
      p.spin.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 8);
    }
  }

  panic(p, from) {
    if (p.role !== 'civilian' && p.role !== 'construction') return;
    if (p.state === 'flung' || p.state === 'down' || p.state === 'getup' || p.state === 'swept') return;
    p.state = 'flee';
    p.t = 0;
    p.fleeFrom = from.clone();
  }

  update(dt) {
    this.time += dt;
    const g = this.game;
    const cam = g.camera.position;
    for (let k = this.peds.length - 1; k >= 0; k--) {
      const p = this.peds[k];
      p.t += dt;
      const d2 = p.pos.distanceToSquared(cam);
      const threat = (p.state === 'walk' || p.state === 'flee' || p.state === 'work' || p.state === 'wander') ? g.nearestThreat(p.pos, 160) : null;
      if (threat && p.state !== 'flee' && (p.role === 'civilian' || p.role === 'construction')) this.panic(p, threat.pos);
      // flood water sweeps people
      if (g.flood && p.state !== 'flung') {
        const lvl = g.flood.levelAt(p.pos.x, p.pos.z);
        if (lvl > p.pos.y + 0.9) {
          p.state = 'swept';
          const fv = g.flood.flowAt(p.pos.x, p.pos.z);
          p.vel.lerp(fv, Math.min(1, dt * 2));
          p.pos.addScaledVector(p.vel, dt);
          p.pos.y += (lvl - 1.2 - p.pos.y) * Math.min(1, dt * 3);
          p.roll += dt * 2;
          this._write(p, d2, 'swim');
          continue;
        } else if (p.state === 'swept') { p.state = 'down'; p.t = 0; }
      }
      switch (p.state) {
        case 'walk': this._walk(p, dt); break;
        case 'cross': this._cross(p, dt); break;
        case 'flee': this._flee(p, dt); break;
        case 'flung': this._flung(p, dt); break;
        case 'down': if (p.t > 2.5 + Math.random()) { p.state = 'getup'; p.t = 0; } break;
        case 'getup': if (p.t > 0.9) { p.state = p.role === 'civilian' ? 'flee' : (p.task.firefight ? 'fire' : p.task.guard ? 'guard' : 'wander'); p.t = 0; p.fleeFrom = p.fleeFrom || p.pos.clone().add(new THREE.Vector3(1, 0, 0)); p.tilt = 0; p.roll = 0; } break;
        case 'guard': this._guard(p, dt); break;
        case 'fire': this._firefight(p, dt); break;
        case 'wander': this._wander(p, dt); break;
        case 'work': break;
        default: break;
      }
      this._write(p, d2);
    }
    for (const im of [this.mHead, this.mHair, this.mTorso, this.mArm, this.mHand, this.mLeg, this.mShoe]) im.instanceMatrix.needsUpdate = true;
    // keep population
    if (g.settings.pedestrians) {
      const civ = this.peds.reduce((a, p) => a + (p.role === 'civilian' ? 1 : 0), 0);
      if (civ < 230 && Math.random() < dt * 2) this.spawnCivilians(1);
    }
  }

  _moveTo(p, tx, tz, speed, dt) {
    const dx = tx - p.pos.x, dz = tz - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.3) return true;
    const h = Math.atan2(-dx, -dz);
    let dh = h - p.heading; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2;
    p.heading += dh * Math.min(1, dt * 6);
    const step = Math.min(d, speed * dt);
    const nx = p.pos.x + (dx / d) * step, nz = p.pos.z + (dz / d) * step;
    if (!this.game.buildings.cellAt(_v.set(nx, 1, nz))) { p.pos.x = nx; p.pos.z = nz; }
    p.phase += step * 2.6;
    return false;
  }

  _walk(p, dt) {
    const b = p.block;
    if (!b) { p.state = 'wander'; return; }
    const per = 2 * ((b.x1 - b.x0 - 4) + (b.z1 - b.z0 - 4));
    const prevCorner = Math.floor(this._cornerParam(b, p.s));
    p.s += (p.dir * p.speed * dt) / per;
    const tp = this.perimeterPoint(b, p.s);
    this._moveTo(p, tp.x, tp.z, p.speed * 1.4, dt);
    p.pos.y = 0.15;
    const corner = Math.floor(this._cornerParam(b, p.s));
    if (corner !== prevCorner && Math.random() < 0.25) {
      // cross the street to a neighbouring block
      const blocks = this.game.city.blocks;
      const opts = blocks.filter((o) => (Math.abs(o.i - b.i) + Math.abs(o.j - b.j)) === 1);
      if (opts.length) {
        const nb = opts[Math.floor(Math.random() * opts.length)];
        // nearest perimeter param on neighbour
        let best = 0, bd = Infinity;
        for (let t = 0; t < 1; t += 0.01) { const q = this.perimeterPoint(nb, t); const dd = q.distanceToSquared(p.pos); if (dd < bd) { bd = dd; best = t; } }
        p.state = 'cross'; p.target = this.perimeterPoint(nb, best); p.nextBlock = nb; p.nextS = best;
      }
    }
  }

  _cornerParam(b, s) {
    const w = b.x1 - b.x0 - 4, d = b.z1 - b.z0 - 4, L = 2 * (w + d);
    const t = (((s % 1) + 1) % 1) * L;
    if (t < w) return 0; if (t < w + d) return 1; if (t < 2 * w + d) return 2; return 3;
  }

  _cross(p, dt) {
    if (this._moveTo(p, p.target.x, p.target.z, p.speed * 1.2, dt)) { p.block = p.nextBlock; p.s = p.nextS; p.state = 'walk'; }
    p.pos.y = this._groundY(p.pos);
  }

  _groundY(pos) {
    const b = this.game.city.blocks;
    for (const o of b) if (pos.x > o.x0 && pos.x < o.x1 && pos.z > o.z0 && pos.z < o.z1) return 0.15;
    return 0.02;
  }

  _flee(p, dt) {
    const from = p.fleeFrom || p.pos;
    let dir = p.pos.clone().sub(from).setY(0);
    if (dir.lengthSq() < 0.01) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    dir.normalize();
    // steer around buildings
    for (const ang of [0, 0.6, -0.6, 1.2, -1.2, 2.0, -2.0]) {
      const d = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), ang);
      const probe = _v.set(p.pos.x + d.x * 3, 1, p.pos.z + d.z * 3);
      if (!this.game.buildings.cellAt(probe)) { dir = d; break; }
    }
    this._moveTo(p, p.pos.x + dir.x * 5, p.pos.z + dir.z * 5, 4.6, dt);
    p.pos.x = THREE.MathUtils.clamp(p.pos.x, CITY.WORLD_MIN_X, CITY.SEA_X);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z, CITY.WORLD_MIN_Z, CITY.WORLD_MAX_Z);
    p.pos.y = this._groundY(p.pos);
    if (p.t > 22 && !this.game.nearestThreat(p.pos, 200)) {
      // calm down: adopt nearest block
      let best = null, bd = Infinity;
      for (const b of this.game.city.blocks) { const d = (b.x0 + 36 - p.pos.x) ** 2 + (b.z0 + 36 - p.pos.z) ** 2; if (d < bd) { bd = d; best = b; } }
      p.block = best; p.s = Math.random();
      p.state = 'cross'; p.target = this.perimeterPoint(best, p.s); p.nextBlock = best; p.nextS = p.s;
    }
  }

  _flung(p, dt) {
    p.vel.y -= 9.81 * dt;
    p.pos.addScaledVector(p.vel, dt);
    p.tilt += p.spin.x * dt; p.roll += p.spin.z * dt; p.heading += p.spin.y * dt;
    // collide with buildings: stop horizontal motion
    if (this.game.buildings.cellAt(p.pos)) { p.vel.x *= -0.2; p.vel.z *= -0.2; }
    if (p.pos.y <= 0.1 && p.vel.y < 0) {
      p.pos.y = 0.1;
      if (Math.abs(p.vel.y) > 3) { p.vel.y *= -0.25; p.vel.x *= 0.5; p.vel.z *= 0.5; }
      else { p.state = 'down'; p.t = 0; p.tilt = -Math.PI / 2; p.roll = 0; p.vel.set(0, 0, 0); }
    }
  }

  _guard(p, dt) {
    const tk = p.task;
    if (tk.guard && p.pos.distanceTo(tk.guard) > 1.2) { this._moveTo(p, tk.guard.x, tk.guard.z, 2.2, dt); return; }
    if (tk.look) {
      const h = Math.atan2(-(tk.look.x - p.pos.x), -(tk.look.z - p.pos.z));
      p.heading += (h - p.heading) * Math.min(1, dt * 2);
    }
  }

  _wander(p, dt) {
    const c = p.task.wander || p.home || (p.home = p.pos.clone());
    if (!p.target || p.pos.distanceTo(p.target) < 0.6) p.target = c.clone().add(new THREE.Vector3((Math.random() - 0.5) * 16, 0, (Math.random() - 0.5) * 16));
    this._moveTo(p, p.target.x, p.target.z, 1.6, dt);
    p.pos.y = this._groundY(p.pos);
  }

  _firefight(p, dt) {
    const fires = this.game.fx.fires;
    let best = null, bd = 140 * 140;
    for (const f of fires) { const d = f.pos.distanceToSquared(p.pos); if (d < bd) { bd = d; best = f; } }
    p.spraying = false;
    if (!best) { this._wander(p, dt); return; }
    const d = Math.sqrt(bd);
    if (d > 9) { this._moveTo(p, best.pos.x, best.pos.z, 3.2, dt); p.pos.y = this._groundY(p.pos); return; }
    p.spraying = true;
    const h = Math.atan2(-(best.pos.x - p.pos.x), -(best.pos.z - p.pos.z));
    p.heading += (h - p.heading) * Math.min(1, dt * 3);
    p.sprayT += dt;
    // water jet particles
    const fx = this.game.fx;
    const origin = new THREE.Vector3(p.pos.x - Math.sin(p.heading) * 0.7, p.pos.y + 1.2, p.pos.z - Math.cos(p.heading) * 0.7);
    const to = best.pos.clone().sub(origin);
    const dist = to.length();
    to.normalize();
    for (let k = 0; k < 2; k++) {
      fx.water.emit({ x: origin.x, y: origin.y, z: origin.z, vx: to.x * dist * 1.1 + (Math.random() - 0.5), vy: to.y * dist + 4.5, vz: to.z * dist * 1.1 + (Math.random() - 0.5), life: 1.0, size0: 0.25, size1: 1.4, c0: [0.85, 0.92, 1, 0.7], c1: [0.9, 0.95, 1, 0], drag: 0.1, grav: -9 });
    }
    fx.extinguish(best.pos, 4, dt * 0.35);
    if (Math.random() < dt * 2) fx.smokePuff(best.pos.clone().setY(best.pos.y + 1), 2.5, 0.75, 4, 3); // steam
  }

  // compose instance matrices for all body parts
  _write(p, d2, anim = null) {
    const i = p.slot;
    if (d2 > 380 * 380) { this._hide(i); return; }
    const sc = p.scale;
    _mb.compose(p.pos, _q.setFromEuler(_e.set(p.tilt, p.heading, p.roll, 'YXZ')), _s.set(sc, sc, sc));
    let legA = 0, armA = 0, armX = 0, bob = 0, armSide = 0.06, armB = null;
    const t = this.time;
    switch (p.state) {
      case 'walk': case 'cross': case 'wander':
        legA = Math.sin(p.phase) * 0.45; armA = -legA * 0.8; bob = Math.abs(Math.cos(p.phase)) * 0.03; break;
      case 'flee':
        legA = Math.sin(p.phase) * 0.8; armA = -legA; armX = -0.3; bob = Math.abs(Math.cos(p.phase)) * 0.06;
        if (Math.sin(t * 3 + i) > 0.6) { armB = -2.6; } break;
      case 'flung': legA = Math.sin(t * 9 + i) * 0.6; armB = -2.2 + Math.sin(t * 11 + i) * 0.6; armSide = 0.5; break;
      case 'down': legA = 0.1; armSide = 0.3; break;
      case 'getup': legA = -0.9 * (1 - p.t / 0.9); armA = 0.5; break;
      case 'guard': armA = 0; if (Math.sin(t * 0.8 + i) > 0.5) armB = -1.6 + Math.sin(t * 6) * 0.4; break;
      case 'fire': if (p.spraying) { armA = -1.3; armB = -1.3; armSide = -0.15; } else { legA = Math.sin(p.phase) * 0.5; armA = -legA; } break;
      case 'work': armB = -1.0 + Math.sin(t * 7 + i) * 0.9; legA = 0; break;
      case 'swept': armB = -2.6 + Math.sin(t * 5 + i) * 0.5; armA = -2.4; legA = Math.sin(t * 4) * 0.4; break;
      default: break;
    }
    if (anim === 'swim') { armB = -2.6 + Math.sin(t * 5 + i) * 0.5; armA = -2.4 + Math.cos(t * 5 + i) * 0.5; }
    const part = (im, idx, px, py, pz, rx, rz) => {
      _mp.makeTranslation(px, py + bob, pz);
      _mr.makeRotationFromEuler(_e.set(rx, 0, rz));
      _m.multiplyMatrices(_mb, _mp).multiply(_mr);
      im.setMatrixAt(idx, _m);
    };
    part(this.mTorso, i, 0, 0.9, 0, 0.05, 0);
    part(this.mHead, i, 0, 1.52, 0, 0, 0);
    part(this.mHair, i, 0, 1.52, 0, 0, 0);
    // legs
    part(this.mLeg, i * 2, -0.1, 0.92, 0, legA, 0); part(this.mShoe, i * 2, -0.1, 0.92, 0, legA, 0);
    part(this.mLeg, i * 2 + 1, 0.1, 0.92, 0, -legA, 0); part(this.mShoe, i * 2 + 1, 0.1, 0.92, 0, -legA, 0);
    // arms
    const aL = armA + armX, aR = (armB !== null ? armB : -armA) + armX;
    part(this.mArm, i * 2, -0.25, 1.45, 0, aL, -armSide); part(this.mHand, i * 2, -0.25, 1.45, 0, aL, -armSide);
    part(this.mArm, i * 2 + 1, 0.25, 1.45, 0, aR, armSide); part(this.mHand, i * 2 + 1, 0.25, 1.45, 0, aR, armSide);
  }

  resetAll() {
    for (const p of [...this.peds]) this.remove(p);
    if (this.game.settings.pedestrians) this.spawnCivilians(200);
    this.spawnWorkers();
  }

  spawnWorkers() {
    const site = this.game.city.constructionSite;
    if (!site) return;
    for (let k = 0; k < 6; k++) {
      const p = this.spawnRole('construction', site.clone().add(new THREE.Vector3((Math.random() - 0.5) * 30, 0, (Math.random() - 0.5) * 16)), { work: true });
      if (p) { p.pos.y = 0.12; p.heading = Math.random() * 6; }
    }
  }

  // black hole etc: consume pedestrians inside a radius
  consume(center, radius) {
    for (const p of [...this.peds]) if (p.pos.distanceTo(center) < radius) { this.game.fx.disintegrate(p.pos.clone().setY(p.pos.y + 1), new THREE.Vector3(0.6, 1.8, 0.6)); this.remove(p); }
  }

  pull(center, radius, strength, dt, lift = 0) {
    for (const p of this.peds) {
      const d = p.pos.distanceTo(center);
      if (d > radius) continue;
      const f = strength * (1 - d / radius);
      if (f < 2) continue;
      if (p.state !== 'flung') { p.state = 'flung'; p.spin.set((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5); }
      const dir = center.clone().sub(p.pos).normalize();
      p.vel.addScaledVector(dir, f * dt);
      p.vel.y += (lift + 9.81 * 0.7) * dt * Math.min(1, f / 10);
    }
  }
}
