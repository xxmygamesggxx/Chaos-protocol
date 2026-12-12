// Thin wrapper around Rapier: fixed-step simulation, collider ownership, force fields.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export { RAPIER };

export class Physics {
  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.integrationParameters.numSolverIterations = 4;
    this.eventQueue = new RAPIER.EventQueue(true);
    this.owners = new Map(); // collider handle -> owner object {type, ...}
    this.dynamicBodies = new Set(); // owners with .body that can be pushed by force fields
    this.acc = 0;
    this.step = 1 / 60;
    this.contactHandlers = [];
    this.pending = [];
    this._v = new THREE.Vector3();
    this.rayCache = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  }

  register(collider, owner) { this.owners.set(collider.handle, owner); }
  unregister(collider) { this.owners.delete(collider.handle); }
  ownerOf(handle) { return this.owners.get(handle); }

  removeCollider(collider) {
    if (!collider) return;
    this.owners.delete(collider.handle);
    // never remove twice: a Rapier panic inside WASM leaves the world permanently borrowed
    if (!this.world.getCollider(collider.handle)) return;
    this.world.removeCollider(collider, false);
  }

  removeBody(body) {
    if (!body || !this.world.getRigidBody(body.handle)) return;
    const n = body.numColliders();
    for (let i = 0; i < n; i++) this.owners.delete(body.collider(i).handle);
    this.world.removeRigidBody(body);
  }

  // true while a rigid body is still part of the world (safe to query)
  alive(body) { return !!body && !!this.world.getRigidBody(body.handle); }

  onContactForce(fn) { this.contactHandlers.push(fn); }

  update(dt, timeScale = 1) {
    this.acc += Math.min(dt, 0.1) * timeScale;
    let steps = 0;
    this.world.timestep = this.step;
    while (this.acc >= this.step && steps < 3) {
      this.world.step(this.eventQueue);
      // collect first: handlers create/remove bodies, which must not happen while Rapier iterates
      this.eventQueue.drainContactForceEvents((ev) => {
        if (this.pending.length < 400) this.pending.push(ev.collider1(), ev.collider2(), ev.totalForceMagnitude());
      });
      this.acc -= this.step;
      steps++;
    }
    if (steps === 3) this.acc = 0;
    const pend = this.pending;
    for (let k = 0; k < pend.length; k += 3) {
      const a = this.owners.get(pend[k]), b = this.owners.get(pend[k + 1]);
      if (!a || !b) continue;
      for (const h of this.contactHandlers) h(a, b, pend[k + 2]);
    }
    pend.length = 0;
    return steps;
  }

  // Raycast returning {point, normal, owner, toi}
  raycast(origin, dir, maxToi = 2000, excludeGroupsMask = null, filterPredicate = null) {
    const ray = this.rayCache;
    ray.origin.x = origin.x; ray.origin.y = origin.y; ray.origin.z = origin.z;
    ray.dir.x = dir.x; ray.dir.y = dir.y; ray.dir.z = dir.z;
    const hit = this.world.castRayAndGetNormal(ray, maxToi, true, undefined, excludeGroupsMask ?? undefined, undefined, undefined,
      filterPredicate ? (c) => filterPredicate(this.owners.get(c.handle)) : undefined);
    if (!hit) return null;
    const toi = hit.timeOfImpact ?? hit.toi;
    return {
      toi,
      point: new THREE.Vector3(origin.x + dir.x * toi, origin.y + dir.y * toi, origin.z + dir.z * toi),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      owner: this.owners.get(hit.collider.handle),
      collider: hit.collider,
    };
  }

  // Collect owners whose colliders intersect a sphere
  queryOwnersSphere(center, radius, cb) {
    const shape = new RAPIER.Ball(radius);
    this.world.intersectionsWithShape(center, { x: 0, y: 0, z: 0, w: 1 }, shape, (c) => {
      const o = this.owners.get(c.handle);
      if (o) cb(o, c);
      return true;
    });
  }
}
