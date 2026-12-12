// Street furniture & objects. Static props are GPU-instanced; when disturbed by a
// blast or wind they are converted into individual rigid bodies that tip over,
// tumble and can be destroyed (explosive barrels / fuel pumps detonate).
import * as THREE from 'three';
import { RAPIER } from '../physics.js';
import { assets } from '../assets.js';
import { groups, GROUP } from '../config.js';

export const PROP_DEFS = {
  streetlight: { half: [0.25, 4.3, 0.25], cy: 4.3, density: 0.4, hp: 25, resist: 9 },
  trafficlight: { half: [0.25, 3.3, 0.25], cy: 3.3, density: 0.4, hp: 30, resist: 10 },
  tree: { half: [0.9, 3.6, 0.9], cy: 3.6, density: 0.25, hp: 40, resist: 13, burn: true },
  pine: { half: [0.9, 4.5, 0.9], cy: 4.5, density: 0.25, hp: 40, resist: 13, burn: true },
  hydrant: { half: [0.2, 0.4, 0.2], cy: 0.4, density: 2, hp: 20, resist: 8, water: true },
  cone: { half: [0.2, 0.37, 0.2], cy: 0.37, density: 0.3, hp: 5, resist: 1 },
  barrier: { half: [0.3, 0.43, 1.0], cy: 0.43, density: 1.5, hp: 60, resist: 6 },
  barrel: { half: [0.3, 0.45, 0.3], cy: 0.45, density: 0.6, hp: 12, resist: 2, explosive: 7 },
  container: { half: [1.22, 1.3, 3.03], cy: 1.3, density: 0.25, hp: 150, resist: 22 },
  bench: { half: [0.9, 0.45, 0.3], cy: 0.45, density: 0.6, hp: 20, resist: 4 },
  crate: { half: [0.6, 0.6, 0.6], cy: 0.6, density: 0.4, hp: 20, resist: 2 },
  gaspump: { half: [0.6, 1.0, 1.5], cy: 1.0, density: 1.0, hp: 25, resist: 9, explosive: 12 },
  dumpster: { half: [0.95, 0.7, 0.65], cy: 0.7, density: 0.6, hp: 60, resist: 7 },
  airplane: { half: [17, 3.5, 19], cy: 3.5, density: 0.03, hp: 300, resist: 26, explosive: 18 },
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

export class PropManager {
  constructor(game) {
    this.game = game;
    this.types = {};
    this.statics = [];
    this.dynamic = [];
    this.maxDynamic = 220;
  }

  build(list) {
    const byType = {};
    for (const p of list) (byType[p.type] = byType[p.type] || []).push(p);
    const world = this.game.physics.world;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const [type, items] of Object.entries(byType)) {
      const parts = assets.merged[type];
      const meshes = parts.map(({ geometry, material }) => {
        const im = new THREE.InstancedMesh(geometry, material, items.length);
        im.castShadow = type !== 'cone';
        im.receiveShadow = true;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.game.scene.add(im);
        return im;
      });
      this.types[type] = { meshes, items };
      items.forEach((p, idx) => {
        const prop = { ...p, idx, active: false, hp: PROP_DEFS[type].hp, def: PROP_DEFS[type], scale: p.scale || 1, owner: null };
        this._writeStatic(type, prop);
        const d = prop.def;
        const sc = prop.scale;
        const desc = RAPIER.ColliderDesc.cuboid(d.half[0] * sc, d.half[1] * sc, d.half[2] * sc)
          .setTranslation(p.x, p.y + d.cy * sc, p.z).setRotation(_q.setFromAxisAngle(Y, p.rot || 0))
          .setCollisionGroups(groups(GROUP.PROP, 0xffff));
        prop.collider = world.createCollider(desc, this.body);
        prop.ownerRef = { type: 'prop', prop };
        this.game.physics.register(prop.collider, prop.ownerRef);
        this.statics.push(prop);
      });
      for (const im of meshes) { im.computeBoundingSphere(); im.instanceMatrix.needsUpdate = true; }
    }
    // spatial grid for fast area queries
    this.grid = new Map();
    for (const p of this.statics) {
      const k = Math.floor(p.x / 50) + ',' + Math.floor(p.z / 50);
      if (!this.grid.has(k)) this.grid.set(k, []);
      this.grid.get(k).push(p);
    }
  }

  _writeStatic(type, prop, hide = false) {
    const t = this.types[type];
    if (hide) { for (const im of t.meshes) im.setMatrixAt(prop.idx, ZERO); }
    else {
      _m.compose(_p.set(prop.x, prop.y, prop.z), _q.setFromAxisAngle(Y, prop.rot || 0), _s.setScalar(prop.scale || 1));
      for (const im of t.meshes) im.setMatrixAt(prop.idx, _m);
    }
    for (const im of t.meshes) im.instanceMatrix.needsUpdate = true;
  }

  staticsNear(c, r, cb) {
    const x0 = Math.floor((c.x - r) / 50), x1 = Math.floor((c.x + r) / 50), z0 = Math.floor((c.z - r) / 50), z1 = Math.floor((c.z + r) / 50);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const l = this.grid.get(x + ',' + z);
      if (!l) continue;
      for (const p of l) {
        if (p.active || p.gone) continue;
        const d = Math.hypot(p.x - c.x, p.z - c.z);
        if (d <= r) cb(p, d);
      }
    }
  }

  // Convert a static prop into a dynamic rigid body.
  activate(prop, vel = null) {
    if (prop.active || prop.gone) return null;
    prop.active = true;
    this._writeStatic(prop.type, prop, true);
    this.game.physics.removeCollider(prop.collider);
    prop.collider = null;
    return this.spawnDynamic(prop.type, new THREE.Vector3(prop.x, prop.y, prop.z), prop.rot || 0, vel, { scale: prop.scale, staticRef: prop });
  }

  spawnDynamic(type, pos, rot = 0, vel = null, opts = {}) {
    const def = PROP_DEFS[type];
    const sc = opts.scale || 1;
    const group = new THREE.Group();
    for (const { geometry, material } of assets.merged[type]) {
      const m = new THREE.Mesh(geometry, material);
      m.castShadow = true; m.receiveShadow = true;
      m.position.y = -def.cy * sc;
      m.scale.setScalar(sc);
      group.add(m);
    }
    const quat = opts.quat ? opts.quat.clone() : new THREE.Quaternion().setFromAxisAngle(Y, rot);
    const center = pos.clone(); center.y += def.cy * sc;
    group.position.copy(center); group.quaternion.copy(quat);
    this.game.scene.add(group);
    const world = this.game.physics.world;
    const bd = RAPIER.RigidBodyDesc.dynamic().setTranslation(center.x, center.y, center.z).setRotation(quat).setCanSleep(true).setAngularDamping(0.3);
    if (vel) bd.setLinvel(vel.x, vel.y, vel.z);
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.cuboid(def.half[0] * sc, def.half[1] * sc, def.half[2] * sc).setDensity(def.density).setFriction(0.7).setRestitution(0.1)
      .setCollisionGroups(groups(GROUP.PROP, 0xffff))
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(400 + def.hp * 40);
    const col = world.createCollider(cd, body);
    const item = { type: 'dprop', ptype: type, def, body, col, group, hp: def.hp, age: 0, staticRef: opts.staticRef || null, spawned: !!opts.spawned };
    this.game.physics.register(col, item);
    this.game.physics.dynamicBodies.add(item);
    this.dynamic.push(item);
    if (this.dynamic.length > this.maxDynamic) {
      const old = this.dynamic.find((d) => !d.spawned && d.body.isSleeping()) || this.dynamic[0];
      this.removeDynamic(old);
    }
    return item;
  }

  removeDynamic(item) {
    if (item.dead) return;
    item.dead = true;
    const k = this.dynamic.indexOf(item);
    if (k >= 0) this.dynamic.splice(k, 1);
    this.game.physics.dynamicBodies.delete(item);
    this.game.physics.removeBody(item.body);
    this.game.scene.remove(item.group);
    if (item.staticRef) item.staticRef.gone = true;
  }

  damageDynamic(item, amount, from) {
    if (item.dead) return;
    item.hp -= amount;
    if (item.hp <= 0) this.destroyDynamic(item, from);
  }

  destroyDynamic(item) {
    if (item.dead || item.destroyed) return;
    item.destroyed = true;
    const t = item.body.translation();
    const pos = new THREE.Vector3(t.x, t.y, t.z);
    if (item.def.explosive) {
      this.removeDynamic(item);
      this.game.explode(pos, item.def.explosive, { source: 'prop' });
      return;
    }
    if (item.def.water) {
      this.game.fx.splash(pos, 1.2, 40);
      this.game.hydrantJets.push({ pos: pos.clone().setY(0.3), t: 20 });
    }
    if (item.def.burn) this.game.fx.addFire(pos, 0.6, { life: 25, size: 2 });
    this.game.fx.dust(pos, 2, 0.5);
    this.game.debris.fragments(pos, new THREE.Vector3(1, 1, 1), new THREE.Vector3(0, 1, 0), 3, 5);
    this.removeDynamic(item);
  }

  vaporizeDynamic(item) {
    if (item.dead) return;
    const t = item.body.translation();
    this.game.fx.disintegrate(new THREE.Vector3(t.x, t.y, t.z), new THREE.Vector3(item.def.half[0] * 2, item.def.half[1] * 2, item.def.half[2] * 2));
    this.removeDynamic(item);
  }

  // Apply a radial disturbance to statics (activates them if strong enough)
  disturb(center, radius, strength, mode = 'blast', damage = 0) {
    this.staticsNear(center, radius, (p, d) => {
      const f = strength * (1 - d / radius);
      if (f < p.def.resist * 0.5) return;
      const dir = new THREE.Vector3(p.x - center.x, 0, p.z - center.z).normalize();
      const vel = mode === 'blast' ? dir.multiplyScalar(f * 0.6).setY(f * 0.25) : new THREE.Vector3();
      const item = this.activate(p, vel);
      if (item && damage) this.damageDynamic(item, damage * (1 - d / radius));
    });
  }

  resetAll() {
    for (const d of [...this.dynamic]) this.removeDynamic(d);
    const world = this.game.physics.world;
    for (const p of this.statics) {
      p.active = false; p.gone = false; p.hp = p.def.hp;
      this._writeStatic(p.type, p);
      if (!p.collider) {
        const d = p.def, sc = p.scale || 1;
        const desc = RAPIER.ColliderDesc.cuboid(d.half[0] * sc, d.half[1] * sc, d.half[2] * sc)
          .setTranslation(p.x, p.y + d.cy * sc, p.z).setRotation(_q.setFromAxisAngle(Y, p.rot || 0))
          .setCollisionGroups(groups(GROUP.PROP, 0xffff));
        p.collider = world.createCollider(desc, this.body);
        this.game.physics.register(p.collider, p.ownerRef);
      }
    }
  }

  update(dt) {
    for (let k = this.dynamic.length - 1; k >= 0; k--) {
      const it = this.dynamic[k];
      it.age += dt;
      const t = it.body.translation(), r = it.body.rotation();
      if (t.y < -30) { this.removeDynamic(it); continue; }
      it.group.position.set(t.x, t.y, t.z);
      it.group.quaternion.set(r.x, r.y, r.z, r.w);
      if (this.game.flood) {
        const lvl = this.game.flood.levelAt(t.x, t.z);
        if (lvl > t.y - it.def.half[1]) {
          it.body.addForce({ x: 0, y: 9.81 * it.body.mass() * 0.9, z: 0 }, true);
          it.body.setLinearDamping(1.5);
        }
      }
    }
  }
}

export { _e };
