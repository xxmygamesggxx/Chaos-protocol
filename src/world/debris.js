// Debris: pooled rigid-body chunks (Rapier), cheap ballistic fragments and glass shards.
import * as THREE from 'three';
import { RAPIER } from '../physics.js';
import { groups, GROUP } from '../config.js';
import { STYLE } from '../engine/textures.js';

const MAX_RIGID = 1000;
const MAX_FRAG = 2600;
const MAX_GLASS = 1800;
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

export class DebrisManager {
  constructor(game, buildingMaterial, rubbleTex) {
    this.game = game;
    const box = new THREE.BoxGeometry(1, 1, 1);
    // rigid chunks share the building facade shader
    const geo = box.clone();
    this.info = new THREE.InstancedBufferAttribute(new Float32Array(MAX_RIGID * 4), 4);
    this.info.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInfo', this.info);
    this.mesh = new THREE.InstancedMesh(geo, buildingMaterial, MAX_RIGID);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    for (let i = 0; i < MAX_RIGID; i++) this.mesh.setMatrixAt(i, ZERO);
    game.scene.add(this.mesh);
    this.items = new Array(MAX_RIGID).fill(null);
    this.freeSlots = [];
    for (let i = MAX_RIGID - 1; i >= 0; i--) this.freeSlots.push(i);
    this.order = []; // spawn order for eviction
    this.active = 0;

    // fragments (no physics engine, simple ballistic + ground bounce)
    const fragGeo = new THREE.DodecahedronGeometry(0.5, 0);
    const fragMat = new THREE.MeshStandardMaterial({ color: 0x8a847a, roughness: 0.95, map: rubbleTex });
    this.frag = new THREE.InstancedMesh(fragGeo, fragMat, MAX_FRAG);
    this.frag.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.frag.castShadow = true; this.frag.receiveShadow = true; this.frag.frustumCulled = false;
    this.frag.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FRAG * 3).fill(1), 3);
    game.scene.add(this.frag);
    this.fp = new Float32Array(MAX_FRAG * 3); this.fv = new Float32Array(MAX_FRAG * 3);
    this.fr = new Float32Array(MAX_FRAG * 3); this.fw = new Float32Array(MAX_FRAG * 3);
    this.fs = new Float32Array(MAX_FRAG); this.fl = new Float32Array(MAX_FRAG);
    this.fHead = 0;
    this.frag.count = 0;
    for (let i = 0; i < MAX_FRAG; i++) this.frag.setMatrixAt(i, ZERO);

    // glass shards
    const gGeo = new THREE.PlaneGeometry(1, 1);
    const gMat = new THREE.MeshStandardMaterial({ color: 0xa8c4cf, metalness: 0.9, roughness: 0.05, side: THREE.DoubleSide, transparent: true, opacity: 0.75, envMapIntensity: 2.0 });
    this.glass = new THREE.InstancedMesh(gGeo, gMat, MAX_GLASS);
    this.glass.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.glass.frustumCulled = false;
    this.glass.userData.noAO = true;
    game.scene.add(this.glass);
    this.gp = new Float32Array(MAX_GLASS * 3); this.gv = new Float32Array(MAX_GLASS * 3);
    this.gr = new Float32Array(MAX_GLASS * 3); this.gw = new Float32Array(MAX_GLASS * 3);
    this.gs = new Float32Array(MAX_GLASS); this.gl = new Float32Array(MAX_GLASS);
    this.gHead = 0;
    this.glass.count = 0;
    for (let i = 0; i < MAX_GLASS; i++) this.glass.setMatrixAt(i, ZERO);

    this.meshBodies = []; // detached attachments & misc object bodies
  }

  get limit() { return Math.min(MAX_RIGID, this.game.settings.debrisLimit); }
  freeRigidSlots() { return Math.max(0, this.limit - this.active); }

  spawnBlock(pos, half, style, vel, opts = {}) {
    if (this.active >= this.limit) {
      if (!opts.force && !this._evict(1)) return null;
      if (opts.force) this._evict(1);
    }
    const slot = this.freeSlots.pop();
    if (slot === undefined) return null;
    const world = this.game.physics.world;
    const desc = RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z)
      .setLinvel(vel.x, vel.y, vel.z).setCanSleep(true).setLinearDamping(0.05).setAngularDamping(0.15);
    if (opts.quat) desc.setRotation(opts.quat);
    if (opts.angular) desc.setAngvel(opts.angular);
    else desc.setAngvel({ x: (Math.random() - 0.5) * 4, y: (Math.random() - 0.5) * 4, z: (Math.random() - 0.5) * 4 });
    const body = world.createRigidBody(desc);
    const vol = 8 * half.x * half.y * half.z;
    const cd = RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setDensity(1.4).setFriction(0.8).setRestitution(0.05)
      .setCollisionGroups(groups(GROUP.DEBRIS, 0xffff))
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(9000);
    const col = world.createCollider(cd, body);
    const item = { slot, body, col, half: half.clone(), age: 0, vol, structural: !!opts.structural, sink: 0, type: 'debris', style, fractured: 0, sleepT: 0 };
    this.game.physics.register(col, item);
    this.items[slot] = item;
    this.order.push(item);
    this.active++;
    this.info.setXYZW(slot, style, opts.seed ?? 500, opts.damage ?? 0.5, opts.flags ?? 0);
    this.info.needsUpdate = true;
    if (slot + 1 > this.mesh.count) this.mesh.count = slot + 1;
    this.game.physics.dynamicBodies.add(item);
    return item;
  }

  _evict(n) {
    let removed = 0;
    // prefer old, sleeping, far debris
    for (let k = 0; k < this.order.length && removed < n; k++) {
      const it = this.order[k];
      if (it.sink || it.dead) continue;
      if (it.body.isSleeping() || it.age > 25 || k < this.order.length * 0.3) {
        this.crumble(it);
        removed++;
      }
    }
    return removed > 0;
  }

  // dissolve a chunk into dust & fragments, freeing its slot
  crumble(it, fx = true) {
    if (it.dead) return;
    const t = it.body.translation();
    if (fx && this.game.camera.position.distanceToSquared(t) < 250 * 250) {
      this.game.fx.dust(new THREE.Vector3(t.x, t.y, t.z), Math.max(it.half.x, it.half.y) * 1.5, 0.6);
    }
    this.remove(it);
  }

  remove(it) {
    if (it.dead) return;
    it.dead = true;
    this.game.physics.dynamicBodies.delete(it);
    this.game.physics.removeBody(it.body);
    this.mesh.setMatrixAt(it.slot, ZERO);
    this.items[it.slot] = null;
    this.freeSlots.push(it.slot);
    this.active--;
    const k = this.order.indexOf(it);
    if (k >= 0) this.order.splice(k, 1);
  }

  // big chunk hitting hard breaks into smaller blocks
  fracture(it) {
    if (it.dead || it.fractured > 1) return;
    const t = it.body.translation(); const r = it.body.rotation(); const v = it.body.linvel();
    const pos = new THREE.Vector3(t.x, t.y, t.z); const quat = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const h = it.half;
    // split along the longest axes
    const sx = h.x > 2.2 ? 2 : 1, sy = h.y > 2.2 ? 2 : 1, sz = h.z > 2.2 ? 2 : 1;
    if (sx * sy * sz === 1) return;
    const style = it.style, gen = it.fractured + 1;
    this.remove(it);
    const nh = new THREE.Vector3(h.x / sx, h.y / sy, h.z / sz);
    for (let x = 0; x < sx; x++) for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) {
      const off = new THREE.Vector3((x + 0.5) * 2 * nh.x - h.x, (y + 0.5) * 2 * nh.y - h.y, (z + 0.5) * 2 * nh.z - h.z).applyQuaternion(quat);
      const vel = new THREE.Vector3(v.x * 0.6, v.y * 0.3, v.z * 0.6).add(off.clone().normalize().multiplyScalar(2 + Math.random() * 2));
      const b = this.spawnBlock(pos.clone().add(off), nh.clone().multiplyScalar(0.97), style, vel, { quat, damage: 0.8, force: true });
      if (b) b.fractured = gen;
    }
    this.fragments(pos, new THREE.Vector3(h.x * 2, h.y * 2, h.z * 2), new THREE.Vector3(0, 1, 0), 4, 8);
    this.game.fx.dust(pos, Math.max(h.x, h.z) * 2.2, 1.4);
    this.game.audio.play('concrete', pos, { volume: 1.0 });
  }

  fragments(center, size, dir, power, count) {
    const mult = this.game.renderer.quality?.particles ?? 1;
    count = Math.ceil(count * mult);
    const maxF = Math.min(MAX_FRAG, this.game.renderer.quality?.fragments ?? MAX_FRAG);
    for (let k = 0; k < count; k++) {
      const i = this.fHead; this.fHead = (this.fHead + 1) % maxF;
      if (i + 1 > this.frag.count) this.frag.count = i + 1;
      this.fp[i * 3] = center.x + (Math.random() - 0.5) * size.x;
      this.fp[i * 3 + 1] = center.y + (Math.random() - 0.5) * size.y;
      this.fp[i * 3 + 2] = center.z + (Math.random() - 0.5) * size.z;
      const sp = power * (0.4 + Math.random());
      this.fv[i * 3] = dir.x * sp + (Math.random() - 0.5) * 6;
      this.fv[i * 3 + 1] = dir.y * sp + Math.random() * 5;
      this.fv[i * 3 + 2] = dir.z * sp + (Math.random() - 0.5) * 6;
      this.fr[i * 3] = Math.random() * 6; this.fr[i * 3 + 1] = Math.random() * 6; this.fr[i * 3 + 2] = Math.random() * 6;
      this.fw[i * 3] = (Math.random() - 0.5) * 12; this.fw[i * 3 + 1] = (Math.random() - 0.5) * 12; this.fw[i * 3 + 2] = (Math.random() - 0.5) * 12;
      this.fs[i] = 0.12 + Math.random() * Math.random() * 0.7;
      this.fl[i] = 5 + Math.random() * 6;
      const c = 0.7 + Math.random() * 0.4;
      this.frag.instanceColor.setXYZ(i, c, c * 0.97, c * 0.92);
    }
    this.frag.instanceColor.needsUpdate = true;
  }

  glassBurst(center, size, from, count) {
    const mult = this.game.renderer.quality?.particles ?? 1;
    count = Math.ceil(count * mult);
    for (let k = 0; k < count; k++) {
      const i = this.gHead; this.gHead = (this.gHead + 1) % MAX_GLASS;
      if (i + 1 > this.glass.count) this.glass.count = i + 1;
      // spawn on the faces of the cell
      const face = Math.floor(Math.random() * 4);
      const ox = face < 2 ? (face ? 0.5 : -0.5) * size.x : (Math.random() - 0.5) * size.x;
      const oz = face >= 2 ? (face === 3 ? 0.5 : -0.5) * size.z : (Math.random() - 0.5) * size.z;
      this.gp[i * 3] = center.x + ox * 1.02; this.gp[i * 3 + 1] = center.y + (Math.random() - 0.3) * size.y; this.gp[i * 3 + 2] = center.z + oz * 1.02;
      let dx = ox, dz = oz;
      if (from) { dx += (center.x - from.x) * 0.1; dz += (center.z - from.z) * 0.1; }
      const l = Math.hypot(dx, dz) || 1;
      const sp = 2 + Math.random() * 5;
      this.gv[i * 3] = dx / l * sp; this.gv[i * 3 + 1] = Math.random() * 3; this.gv[i * 3 + 2] = dz / l * sp;
      this.gr[i * 3] = Math.random() * 6; this.gr[i * 3 + 1] = Math.random() * 6; this.gr[i * 3 + 2] = Math.random() * 6;
      this.gw[i * 3] = (Math.random() - 0.5) * 20; this.gw[i * 3 + 1] = (Math.random() - 0.5) * 20; this.gw[i * 3 + 2] = (Math.random() - 0.5) * 20;
      this.gs[i] = 0.08 + Math.random() * 0.3;
      this.gl[i] = 3 + Math.random() * 3;
    }
  }

  // Object (attachment / prop mesh) driven by a rigid body
  spawnMeshBody(object, half, opts = {}) {
    const world = this.game.physics.world;
    object.updateMatrixWorld(true);
    const pos = new THREE.Vector3(); const quat = new THREE.Quaternion(); const scl = new THREE.Vector3();
    object.matrixWorld.decompose(pos, quat, scl);
    const center = opts.centerOffset ? pos.clone().add(opts.centerOffset.clone().applyQuaternion(quat)) : pos.clone();
    const desc = RAPIER.RigidBodyDesc.dynamic().setTranslation(center.x, center.y, center.z).setRotation(quat)
      .setLinvel(opts.vel?.x || 0, opts.vel?.y || 0, opts.vel?.z || 0)
      .setAngvel({ x: (Math.random() - 0.5), y: 0, z: (Math.random() - 0.5) });
    const body = world.createRigidBody(desc);
    const cd = RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setDensity(opts.density ?? 0.6).setFriction(0.7)
      .setCollisionGroups(groups(GROUP.DEBRIS, 0xffff));
    const col = world.createCollider(cd, body);
    const item = { type: 'meshbody', body, col, object, offset: opts.centerOffset ? opts.centerOffset.clone() : new THREE.Vector3(), age: 0 };
    this.game.physics.register(col, item);
    this.game.physics.dynamicBodies.add(item);
    this.meshBodies.push(item);
    if (this.meshBodies.length > 120) this.removeMeshBody(this.meshBodies[0], true);
    return item;
  }

  removeMeshBody(item, hide = false) {
    if (item.dead) return;
    item.dead = true;
    const k = this.meshBodies.indexOf(item);
    if (k >= 0) this.meshBodies.splice(k, 1);
    this.game.physics.dynamicBodies.delete(item);
    this.game.physics.removeBody(item.body);
    if (hide && item.object) item.object.visible = false;
    if (item.onRemove) item.onRemove();
  }

  clearAll() {
    for (const it of [...this.order]) this.remove(it);
    for (const mb of [...this.meshBodies]) this.removeMeshBody(mb, true);
    for (let i = 0; i < MAX_FRAG; i++) { this.fl[i] = 0; this.frag.setMatrixAt(i, ZERO); }
    for (let i = 0; i < MAX_GLASS; i++) { this.gl[i] = 0; this.glass.setMatrixAt(i, ZERO); }
    this.frag.instanceMatrix.needsUpdate = true; this.glass.instanceMatrix.needsUpdate = true;
    this.frag.count = 0; this.glass.count = 0; this.fHead = 0; this.gHead = 0;
  }

  // gravitational / wind / blast push helpers
  applyImpulseRadial(center, radius, strength, up = 0.3) {
    for (const it of this.game.physics.dynamicBodies) {
      const t = it.body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > radius || d < 0.01) continue;
      const f = (1 - d / radius) * strength * it.body.mass();
      it.body.applyImpulse({ x: dx / d * f, y: (dy / d + up) * f, z: dz / d * f }, true);
    }
  }

  update(dt) {
    const floodY = this.game.flood ? this.game.flood.levelAt.bind(this.game.flood) : null;
    // rigid sync
    for (const it of this.order) {
      it.age += dt;
      const t = it.body.translation();
      if (t.y < -30) { this.remove(it); continue; }
      const r = it.body.rotation();
      _p.set(t.x, t.y, t.z); _q.set(r.x, r.y, r.z, r.w); _s.set(it.half.x * 2, it.half.y * 2, it.half.z * 2);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(it.slot, _m);
      // buoyancy in flood water
      if (floodY) {
        const lvl = floodY(t.x, t.z);
        if (lvl > t.y) {
          const sub = Math.min(1, (lvl - t.y) / (it.half.y * 2 + 0.01));
          it.body.addForce({ x: 0, y: 9.81 * it.body.mass() * 0.55 * sub, z: 0 }, true);
          it.body.setLinearDamping(1.2);
        }
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const mb of this.meshBodies) {
      const t = mb.body.translation(); const r = mb.body.rotation();
      _q.set(r.x, r.y, r.z, r.w);
      mb.object.quaternion.copy(_q);
      if (mb.object.parent && mb.object.parent !== this.game.scene) { this.game.scene.attach(mb.object); }
      const off = mb.offset.clone().applyQuaternion(_q);
      mb.object.position.set(t.x - off.x, t.y - off.y, t.z - off.z);
    }
    // fragments
    const g = -9.81;
    for (let i = 0; i < MAX_FRAG; i++) {
      if (this.fl[i] <= 0) continue;
      this.fl[i] -= dt;
      const i3 = i * 3;
      this.fv[i3 + 1] += g * dt;
      this.fp[i3] += this.fv[i3] * dt; this.fp[i3 + 1] += this.fv[i3 + 1] * dt; this.fp[i3 + 2] += this.fv[i3 + 2] * dt;
      const s = this.fs[i];
      if (this.fp[i3 + 1] < s * 0.5) {
        this.fp[i3 + 1] = s * 0.5;
        if (this.fv[i3 + 1] < 0) this.fv[i3 + 1] *= -0.25;
        this.fv[i3] *= 0.55; this.fv[i3 + 2] *= 0.55;
        this.fw[i3] *= 0.5; this.fw[i3 + 1] *= 0.5; this.fw[i3 + 2] *= 0.5;
      }
      this.fr[i3] += this.fw[i3] * dt; this.fr[i3 + 1] += this.fw[i3 + 1] * dt; this.fr[i3 + 2] += this.fw[i3 + 2] * dt;
      const fade = this.fl[i] < 1 ? this.fl[i] : 1;
      _p.set(this.fp[i3], this.fp[i3 + 1] - (1 - fade) * s, this.fp[i3 + 2]);
      _q.setFromEuler(_e.set(this.fr[i3], this.fr[i3 + 1], this.fr[i3 + 2]));
      _s.setScalar(s * (this.fl[i] <= 0 ? 0 : 1));
      _m.compose(_p, _q, _s);
      this.frag.setMatrixAt(i, _m);
    }
    this.frag.instanceMatrix.needsUpdate = true;
    // glass
    for (let i = 0; i < MAX_GLASS; i++) {
      if (this.gl[i] <= 0) continue;
      this.gl[i] -= dt;
      const i3 = i * 3;
      this.gv[i3 + 1] += g * dt;
      this.gv[i3] *= 0.995; this.gv[i3 + 2] *= 0.995;
      this.gp[i3] += this.gv[i3] * dt; this.gp[i3 + 1] += this.gv[i3 + 1] * dt; this.gp[i3 + 2] += this.gv[i3 + 2] * dt;
      if (this.gp[i3 + 1] < 0.02) { this.gp[i3 + 1] = 0.02; this.gv[i3] = this.gv[i3 + 1] = this.gv[i3 + 2] = 0; this.gw[i3] = this.gw[i3 + 1] = this.gw[i3 + 2] = 0; this.gr[i3] = Math.PI / 2; }
      this.gr[i3] += this.gw[i3] * dt; this.gr[i3 + 1] += this.gw[i3 + 1] * dt; this.gr[i3 + 2] += this.gw[i3 + 2] * dt;
      _p.set(this.gp[i3], this.gp[i3 + 1], this.gp[i3 + 2]);
      _q.setFromEuler(_e.set(this.gr[i3], this.gr[i3 + 1], this.gr[i3 + 2]));
      _s.setScalar(this.gl[i] <= 0 ? 0 : this.gs[i] * Math.min(1, this.gl[i]));
      _m.compose(_p, _q, _s);
      this.glass.setMatrixAt(i, _m);
    }
    this.glass.instanceMatrix.needsUpdate = true;
  }
}

export { STYLE };
