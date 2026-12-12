// Vehicles: lane-following traffic with signals, parked cars (instanced until
// disturbed), emergency response units, physics conversion, damage & deformation.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../physics.js';
import { assets } from '../assets.js';
import { CITY, groups, GROUP } from '../config.js';

export const VEHICLE_DEFS = {
  sedan: { half: [0.92, 0.72, 2.35], cy: 0.78, density: 0.35, hp: 90, speed: 13, colors: [0x1d1f22, 0xe8e8e8, 0x8a1c1c, 0x24406e, 0x6b6e72, 0xb5b7ba, 0x2d4a36, 0x0c0c0e, 0x9b7a3c] },
  taxi: { half: [0.92, 0.72, 2.35], cy: 0.78, density: 0.35, hp: 90, speed: 13, colors: [0xf2b51c] },
  police: { half: [0.92, 0.72, 2.35], cy: 0.78, density: 0.38, hp: 120, speed: 17, colors: [0x0f1726], siren: true, secondary: 0xf2f2f2 },
  bus: { half: [1.25, 1.55, 6.05], cy: 1.6, density: 0.12, hp: 260, speed: 10, colors: [0x2c5d8a, 0xc23a2a, 0xe0e0e0] },
  truck: { half: [1.25, 1.75, 3.6], cy: 1.8, density: 0.18, hp: 220, speed: 11, colors: [0xd8d8d8, 0x2a5d9c, 0x8c1f1f], zOff: 0.25 },
  firetruck: { half: [1.25, 1.75, 3.6], cy: 1.8, density: 0.18, hp: 300, speed: 15, colors: [0xb3100c], siren: true, secondary: 0xf0f0f0, zOff: 0.25 },
  ambulance: { half: [1.25, 1.65, 3.6], cy: 1.7, density: 0.2, hp: 200, speed: 15, colors: [0xf2f2f2], siren: true, zOff: 0.25 },
};

const Y = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _X = new THREE.Vector3(1, 0, 0);
const _one = new THREE.Vector3(1, 1, 1);

function buildTemplate(name) {
  const root = assets.models[name];
  root.updateMatrixWorld(true);
  const groupsByMat = new Map();
  const wheels = [];
  const isWheelPart = (o) => { let p = o; while (p) { if (p.name && p.name.startsWith('Wheel_')) return p; p = p.parent; } return null; };
  root.traverse((o) => {
    if (!o.isMesh) return;
    const w = isWheelPart(o);
    if (w) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const key = o.material.name;
    if (!groupsByMat.has(key)) groupsByMat.set(key, { material: o.material, geos: [], names: [] });
    groupsByMat.get(key).geos.push(g.index ? g.toNonIndexed() : g);
  });
  // Collapse parts into few draws: one vertex-coloured opaque body (paint marked per
  // vertex so each car can be recoloured), shared glass, one lights mesh, sirens.
  const opaque = [], lights = [], sirens = [];
  let glass = null;
  const colorize = (g, col) => {
    const c = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < c.length; i += 3) { c[i] = col.r; c[i + 1] = col.g; c[i + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  };
  const paintCode = [];
  for (const [name2, { material, geos }] of groupsByMat) {
    const merged = mergeGeometries(geos, false);
    if (name2 === 'Glass') glass = { geometry: merged, material };
    else if (name2 === 'HeadLight' || name2 === 'TailLight') lights.push(colorize(merged, name2 === 'HeadLight' ? new THREE.Color(1, 0.94, 0.82) : new THREE.Color(1, 0.06, 0.03)));
    else if (name2 === 'SirenRed' || name2 === 'SirenBlue') sirens.push({ name: name2, material, geometry: merged });
    else {
      opaque.push(colorize(merged, material.color));
      paintCode.push(name2 === 'Paint' ? 1 : name2 === 'PaintSecondary' ? 2 : 0);
    }
  }
  const body = mergeGeometries(opaque, false);
  const paint = new Uint8Array(body.attributes.position.count);
  let off = 0;
  opaque.forEach((g, k) => { paint.fill(paintCode[k], off, off + g.attributes.position.count); off += g.attributes.position.count; });
  const lightGeo = lights.length ? mergeGeometries(lights, false) : null;
  // wheels: merge parts with vertex colours from their material colour
  root.traverse((o) => {
    if (!o.name || !o.name.startsWith('Wheel_') || o.isMesh) return;
    const parts = [];
    const inv = new THREE.Matrix4().copy(o.matrixWorld).invert();
    o.traverse((c) => {
      if (!c.isMesh) return;
      const g = c.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, c.matrixWorld));
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k);
      const ng = g.index ? g.toNonIndexed() : g;
      const col = c.material.color;
      const cols = new Float32Array(ng.attributes.position.count * 3);
      for (let i = 0; i < cols.length; i += 3) { cols[i] = col.r; cols[i + 1] = col.g; cols[i + 2] = col.b; }
      ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      parts.push(ng);
    });
    const pos = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    wheels.push({ name: o.name, geometry: mergeGeometries(parts, false), pos });
  });
  return { body, paint, glass, lightGeo, sirens, wheels };
}

export class VehicleManager {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.templates = {};
    this.wheelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.5 });
    this.bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.45, name: 'VehicleBody' });
    this.lightMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, name: 'VehicleLights' });
    this.wreckMat = new THREE.MeshStandardMaterial({ color: 0x1a1816, roughness: 1, metalness: 0.2 });
    this.wheelMeshes = new Map();
    for (const n of Object.keys(VEHICLE_DEFS)) this.templates[n] = buildTemplate(n);
    this.parkedTypes = {};
    this.parked = [];
    this.time = 0;
    this.alarmCount = 0;
    this.incidents = [];
    this.dispatchCooldown = 0;
  }

  wheelMesh(type, k, w) {
    const key = type + ':' + k;
    let im = this.wheelMeshes.get(key);
    if (!im) {
      const N = 160;
      im = new THREE.InstancedMesh(w.geometry, this.wheelMat, N);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      for (let i = 0; i < N; i++) im.setMatrixAt(i, ZERO);
      im.userData.free = [];
      for (let i = N - 1; i >= 0; i--) im.userData.free.push(i);
      this.game.scene.add(im);
      this.wheelMeshes.set(key, im);
    }
    return im;
  }

  // ---------------------------------------------------------------- creation
  createVehicle(type, pos, heading, opts = {}) {
    const def = VEHICLE_DEFS[type];
    const tpl = this.templates[type];
    const group = new THREE.Group();
    const color = opts.color ?? def.colors[Math.floor(Math.random() * def.colors.length)];
    const mats = {};
    const visual = new THREE.Group();
    visual.position.set(0, -def.cy, -(def.zOff || 0));
    group.add(visual);
    const bodyMeshes = [];
    // per-car copy of the body so paint colour and dents are its own
    const geo = tpl.body.clone();
    const vcol = geo.attributes.color, c1 = new THREE.Color(color), c2 = new THREE.Color(def.secondary ?? color);
    for (let i = 0; i < tpl.paint.length; i++) if (tpl.paint[i]) { const c = tpl.paint[i] === 1 ? c1 : c2; vcol.setXYZ(i, c.r, c.g, c.b); }
    const bodyMesh = new THREE.Mesh(geo, this.bodyMat);
    bodyMesh.userData.ownGeo = true;
    bodyMeshes.push(bodyMesh);
    if (tpl.glass) bodyMeshes.push(new THREE.Mesh(tpl.glass.geometry, tpl.glass.material));
    if (tpl.lightGeo) { const lm = new THREE.Mesh(tpl.lightGeo, this.lightMat); lm.userData.lights = true; bodyMeshes.push(lm); }
    for (const sp of tpl.sirens) {
      const mat = sp.material.clone(); mats[sp.name] = mat;
      bodyMeshes.push(new THREE.Mesh(sp.geometry, mat));
    }
    for (const m of bodyMeshes) { m.castShadow = true; m.receiveShadow = true; visual.add(m); }
    // wheels live in shared instanced meshes (one per vehicle type & wheel)
    const wheels = tpl.wheels.map((w, k) => ({ im: this.wheelMesh(type, k, w), slot: -1, pos: w.pos }));
    for (const w of wheels) w.slot = w.im.userData.free.pop() ?? -1;
    group.quaternion.setFromAxisAngle(Y, heading);
    group.position.copy(pos).add(new THREE.Vector3(0, def.cy, opts.dynamic ? (def.zOff || 0) : 0).applyQuaternion(group.quaternion));
    this.game.scene.add(group);
    const world = this.game.physics.world;
    const dynamic = opts.dynamic;
    const bd = (dynamic ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.kinematicPositionBased())
      .setTranslation(group.position.x, group.position.y, group.position.z)
      .setRotation(group.quaternion).setCanSleep(true).setAngularDamping(0.4).setLinearDamping(0.1);
    if (opts.vel) bd.setLinvel(opts.vel.x, opts.vel.y, opts.vel.z);
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.cuboid(def.half[0], def.half[1], def.half[2]).setDensity(def.density).setFriction(0.6).setRestitution(0.1)
      .setCollisionGroups(groups(GROUP.VEHICLE, 0xffff))
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(1500);
    const col = world.createCollider(cd, body);
    const v = {
      type: 'vehicle', vtype: type, def, group, visual, bodyMeshes, wheels, mats, body, col,
      state: dynamic ? 'dynamic' : (opts.state || 'traffic'), hp: def.hp, speed: 0, heading, vel: new THREE.Vector3(),
      path: [], pi: 0, pd: 0, stops: [], lane: Math.random() < 0.5 ? 0 : 1, from: null, to: null,
      siren: !!def.siren && !!opts.sirenOn, wheelRot: 0, dents: 0, alarm: 0, spawned: !!opts.spawned,
      maxSpeed: def.speed * (0.85 + Math.random() * 0.3), checkT: Math.random(), highway: opts.highway || null,
    };
    this.game.physics.register(col, v);
    if (dynamic) this.game.physics.dynamicBodies.add(v);
    this.list.push(v);
    return v;
  }

  removeVehicle(v) {
    if (v.dead) return;
    v.dead = true;
    const k = this.list.indexOf(v);
    if (k >= 0) this.list.splice(k, 1);
    this.game.physics.dynamicBodies.delete(v);
    this.game.physics.removeBody(v.body);
    this.game.scene.remove(v.group);
    for (const m of Object.values(v.mats)) m.dispose();
    for (const w of v.wheels) if (w.slot >= 0) { w.im.setMatrixAt(w.slot, ZERO); w.im.instanceMatrix.needsUpdate = true; w.im.userData.free.push(w.slot); w.slot = -1; }
    for (const m of v.bodyMeshes) if (m.userData.ownGeo) m.geometry.dispose();
    if (v.sirenSound) { v.sirenSound.stop(); v.sirenSound = null; }
    if (v.crew) for (const p of v.crew) this.game.peds.remove(p);
  }

  // ---------------------------------------------------------------- parked (instanced)
  buildParked(list) {
    const byType = {};
    for (const p of list) (byType[p.type] = byType[p.type] || []).push(p);
    const world = this.game.physics.world;
    this.parkedBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const [type, items] of Object.entries(byType)) {
      const def = VEHICLE_DEFS[type];
      const parts = assets.merged[type];
      const meshes = parts.map(({ geometry, material }) => {
        const mat = material.name === 'Paint' ? material.clone() : material;
        const im = new THREE.InstancedMesh(geometry, mat, items.length);
        im.castShadow = true; im.receiveShadow = true;
        if (material.name === 'Paint') { mat.color.set(0xffffff); im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(items.length * 3), 3); }
        this.game.scene.add(im);
        return im;
      });
      this.parkedTypes[type] = meshes;
      items.forEach((p, idx) => {
        const color = new THREE.Color(def.colors[Math.floor(Math.random() * def.colors.length)]);
        const rec = { ...p, idx, color, active: false };
        _m.compose(_v.set(p.x, 0.0, p.z), _q.setFromAxisAngle(Y, p.rot), _s.set(1, 1, 1));
        for (const im of meshes) { im.setMatrixAt(idx, _m); if (im.instanceColor) im.setColorAt(idx, color); }
        const cd = RAPIER.ColliderDesc.cuboid(def.half[0], def.half[1], def.half[2])
          .setTranslation(...new THREE.Vector3(0, def.cy, def.zOff || 0).applyQuaternion(_q).add(_v2.set(p.x, 0, p.z)).toArray())
          .setRotation(_q).setCollisionGroups(groups(GROUP.VEHICLE, 0xffff));
        rec.collider = world.createCollider(cd, this.parkedBody);
        rec.ownerRef = { type: 'parked', rec };
        this.game.physics.register(rec.collider, rec.ownerRef);
        this.parked.push(rec);
      });
      for (const im of meshes) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; im.computeBoundingSphere(); }
    }
  }

  activateParked(rec, vel) {
    if (rec.active) return null;
    rec.active = true;
    for (const im of this.parkedTypes[rec.type]) { im.setMatrixAt(rec.idx, ZERO); im.instanceMatrix.needsUpdate = true; }
    this.game.physics.removeCollider(rec.collider); rec.collider = null;
    const v = this.createVehicle(rec.type, new THREE.Vector3(rec.x, 0, rec.z), rec.rot, { dynamic: true, vel, color: rec.color.getHex(), state: 'dynamic' });
    v.parkedRef = rec;
    if (Math.random() < 0.7) this.startAlarm(v);
    return v;
  }

  resetParked() {
    const world = this.game.physics.world;
    for (const rec of this.parked) {
      const def = VEHICLE_DEFS[rec.type];
      rec.active = false;
      _q.setFromAxisAngle(Y, rec.rot);
      _m.compose(_v.set(rec.x, 0.0, rec.z), _q, _s.set(1, 1, 1));
      for (const im of this.parkedTypes[rec.type]) { im.setMatrixAt(rec.idx, _m); im.instanceMatrix.needsUpdate = true; }
      if (!rec.collider) {
        const cd = RAPIER.ColliderDesc.cuboid(def.half[0], def.half[1], def.half[2])
          .setTranslation(...new THREE.Vector3(0, def.cy, def.zOff || 0).applyQuaternion(_q).add(_v2.set(rec.x, 0, rec.z)).toArray())
          .setRotation(_q).setCollisionGroups(groups(GROUP.VEHICLE, 0xffff));
        rec.collider = world.createCollider(cd, this.parkedBody);
        this.game.physics.register(rec.collider, rec.ownerRef);
      }
    }
  }

  parkedNear(c, r, cb) {
    for (const rec of this.parked) {
      if (rec.active) continue;
      const d = Math.hypot(rec.x - c.x, rec.z - c.z);
      if (d <= r) cb(rec, d);
    }
  }

  // ---------------------------------------------------------------- traffic
  spawnTraffic(count) {
    const city = this.game.city;
    const types = ['sedan', 'sedan', 'sedan', 'sedan', 'taxi', 'taxi', 'bus', 'truck', 'police'];
    for (let k = 0; k < count; k++) {
      const n = city.nodes[Math.floor(Math.random() * (CITY.NX + 1) * (CITY.NZ + 1))];
      const to = n.links[Math.floor(Math.random() * n.links.length)];
      const type = types[Math.floor(Math.random() * types.length)];
      const v = this.createVehicle(type, new THREE.Vector3(n.x, 0, n.z), 0, { state: 'traffic' });
      this.startRoute(v, n, to);
    }
    // highway traffic
    const hw = city.highway;
    for (let k = 0; k < Math.round(count * 0.35); k++) {
      const east = k % 2 === 0;
      const lane = Math.random() < 0.5 ? 0 : 1;
      const z = hw.z + (east ? 1 : -1) * (1.9 + lane * 3.5);
      const x = hw.x0 + Math.random() * (hw.x1 - hw.x0);
      const type = ['sedan', 'sedan', 'truck', 'taxi', 'bus'][Math.floor(Math.random() * 5)];
      const v = this.createVehicle(type, new THREE.Vector3(x, hw.y, z), east ? -Math.PI / 2 : Math.PI / 2, { state: 'highway', highway: { east, z } });
      v.maxSpeed *= 1.9;
      v.speed = v.maxSpeed;
    }
  }

  laneOffset(v) { return 1.9 + v.lane * 3.5; }

  startRoute(v, from, to) {
    v.from = from; v.to = to;
    v.path.length = 0; v.stops.length = 0; v.pi = 0; v.pd = 0;
    const dir = _v.set(to.x - from.x, 0, to.z - from.z).normalize();
    const right = _v2.set(-dir.z, 0, dir.x);
    const off = this.laneOffset(v);
    v.path.push(new THREE.Vector3(from.x + dir.x * 9 + right.x * off, 0, from.z + dir.z * 9 + right.z * off));
    v.path.push(new THREE.Vector3(to.x - dir.x * 9 + right.x * off, 0, to.z - dir.z * 9 + right.z * off));
    v.stops.push({ idx: 1, node: to, axis: Math.abs(dir.x) > 0.5 ? 0 : 1 });
    const p = v.path[0];
    v.group.position.set(p.x, v.def.cy, p.z);
    v.heading = Math.atan2(-dir.x, -dir.z);
  }

  chooseNext(v) {
    const cur = v.to, prev = v.from;
    let options = cur.links.filter((n) => n !== prev && !n.blocked);
    if (!options.length) options = cur.links.filter((n) => !n.blocked);
    if (!options.length) options = [prev];
    if (v.target) {
      // emergency routing: greedy toward target node
      options.sort((a, b) => ((a.x - v.target.x) ** 2 + (a.z - v.target.z) ** 2) - ((b.x - v.target.x) ** 2 + (b.z - v.target.z) ** 2));
      return options[0];
    }
    const threat = this.game.nearestThreat(_v.set(cur.x, 0, cur.z), 350);
    if (threat) {
      options.sort((a, b) => ((b.x - threat.pos.x) ** 2 + (b.z - threat.pos.z) ** 2) - ((a.x - threat.pos.x) ** 2 + (a.z - threat.pos.z) ** 2));
      return options[0];
    }
    return options[Math.floor(Math.random() * options.length)];
  }

  extendRoute(v) {
    const next = this.chooseNext(v);
    const cur = v.to, prev = v.from;
    const dir1 = _v.set(cur.x - prev.x, 0, cur.z - prev.z).normalize().clone();
    const dir2 = new THREE.Vector3(next.x - cur.x, 0, next.z - cur.z).normalize();
    const off = this.laneOffset(v);
    const r2 = new THREE.Vector3(-dir2.z, 0, dir2.x);
    const end1 = v.path[v.path.length - 1];
    const entry2 = new THREE.Vector3(cur.x + dir2.x * 9 + r2.x * off, 0, cur.z + dir2.z * 9 + r2.z * off);
    const exit2 = new THREE.Vector3(next.x - dir2.x * 9 + r2.x * off, 0, next.z - dir2.z * 9 + r2.z * off);
    // bezier through the intersection
    const dot = dir1.dot(dir2);
    let ctrl;
    if (dot > 0.9) ctrl = end1.clone().lerp(entry2, 0.5);
    else if (dot < -0.9) ctrl = new THREE.Vector3(cur.x, 0, cur.z).add(dir1.clone().multiplyScalar(4));
    else ctrl = end1.clone().add(dir1.clone().multiplyScalar(dir1.dot(entry2.clone().sub(end1))));
    for (let k = 1; k <= 5; k++) {
      const t = k / 6;
      const a = end1.clone().lerp(ctrl, t), b = ctrl.clone().lerp(entry2, t);
      v.path.push(a.lerp(b, t));
    }
    v.path.push(entry2, exit2);
    v.stops.push({ idx: v.path.length - 1, node: next, axis: Math.abs(dir2.x) > 0.5 ? 0 : 1 });
    v.from = cur; v.to = next;
    // trim consumed path
    if (v.pi > 12) { v.path.splice(0, 8); v.pi -= 8; for (const s of v.stops) s.idx -= 8; v.stops = v.stops.filter((s) => s.idx >= 0); }
  }

  signalGreen(node, axis) {
    const cycle = 24, phase = ((this.time + node.id * 3.7) % cycle) / cycle;
    // 0..0.45 axis0 green, 0.5..0.95 axis1 green, rest all-red
    if (axis === 0) return phase < 0.45;
    return phase >= 0.5 && phase < 0.95;
  }

  updateTraffic(v, dt) {
    if (v.pi >= v.path.length - 3) this.extendRoute(v);
    let target = v.maxSpeed;
    const threat = this.game.nearestThreat(v.group.position, 300);
    const panic = !!threat || v.state === 'emergency';
    if (panic) target *= v.state === 'emergency' ? 1.25 : 1.5;
    // distance to next stop line
    const stop = v.stops.find((s) => s.idx > v.pi);
    if (stop && !panic) {
      let d = -v.pd;
      for (let k = v.pi; k < stop.idx && k < v.path.length - 1; k++) d += v.path[k].distanceTo(v.path[k + 1]);
      if (d < 22 && !this.signalGreen(stop.node, stop.axis) && d > 0.5) target = Math.min(target, Math.max(0, (d - 1.5) * 0.9));
    }
    if (stop && stop.node.blocked && v.state !== 'emergency') {
      // U-turn style reroute: swap direction
      let d = -v.pd;
      for (let k = v.pi; k < stop.idx && k < v.path.length - 1; k++) d += v.path[k].distanceTo(v.path[k + 1]);
      if (d < 25) { this.startRoute(v, v.to, v.from); return; }
    }
    // car following
    const pos = v.group.position;
    const fx = -Math.sin(v.heading), fz = -Math.cos(v.heading);
    for (const o of this.list) {
      if (o === v || o.state === 'parked') continue;
      const dx = o.group.position.x - pos.x, dz = o.group.position.z - pos.z;
      const along = dx * fx + dz * fz;
      if (along <= 0 || along > 16) continue;
      const lat = Math.abs(dx * fz - dz * fx);
      if (lat > 2.2) continue;
      const gap = along - v.def.half[2] - o.def.half[2];
      target = Math.min(target, Math.max(0, gap - 1.5) * 1.2);
    }
    // emergency arrival
    if (v.state === 'emergency' && v.target && pos.distanceTo(_v.set(v.target.x, 0, v.target.z)) < 24) {
      this.arrive(v);
      return;
    }
    v.speed += Math.max(-12 * dt, Math.min(5 * dt, target - v.speed));
    v.speed = Math.max(0, v.speed);
    this.advance(v, v.speed * dt);
  }

  advance(v, dist) {
    let rem = dist;
    while (rem > 0 && v.pi < v.path.length - 1) {
      const a = v.path[v.pi], b = v.path[v.pi + 1];
      const len = a.distanceTo(b);
      if (v.pd + rem < len) { v.pd += rem; rem = 0; } else { rem -= len - v.pd; v.pi++; v.pd = 0; }
    }
    if (v.pi >= v.path.length - 1) return;
    const a = v.path[v.pi], b = v.path[v.pi + 1];
    const len = Math.max(0.001, a.distanceTo(b));
    const t = v.pd / len;
    const nx = a.x + (b.x - a.x) * t, nz = a.z + (b.z - a.z) * t;
    const h = Math.atan2(-(b.x - a.x), -(b.z - a.z));
    let dh = h - v.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    v.heading += dh * Math.min(1, 10 * (1 / 60));
    const y = this.roadHeight(nx, nz) + v.def.cy;
    v.vel.set((nx - v.group.position.x) * 60, 0, (nz - v.group.position.z) * 60);
    v.group.position.set(nx, y, nz);
    v.group.quaternion.setFromAxisAngle(Y, v.heading);
    v.wheelRot += dist / 0.34;
  }

  roadHeight() { return 0; }

  updateHighway(v, dt) {
    const hw = this.game.city.highway;
    const pos = v.group.position;
    let target = v.maxSpeed;
    const dirX = v.highway.east ? 1 : -1;
    for (const o of this.list) {
      if (o === v || o.state !== 'highway' || o.highway.z !== v.highway.z) continue;
      const along = (o.group.position.x - pos.x) * dirX;
      if (along > 0 && along < 25) target = Math.min(target, Math.max(0, along - v.def.half[2] - o.def.half[2] - 3) * 1.4);
    }
    v.speed += Math.max(-14 * dt, Math.min(4 * dt, target - v.speed));
    let x = pos.x + dirX * v.speed * dt;
    if (v.highway.east && x > hw.x1) x = hw.x0;
    if (!v.highway.east && x < hw.x0) x = hw.x1;
    v.vel.set(dirX * v.speed, 0, 0);
    pos.set(x, hw.y + v.def.cy, v.highway.z);
    v.wheelRot += v.speed * dt / 0.34;
    // deck integrity check: fall if the span below is gone
    v.checkT -= dt;
    if (v.checkT <= 0) {
      v.checkT = 0.2;
      if (x > hw.deckX0 && x < hw.deckX1) {
        const h = this.game.buildings.surfaceHeight(x, v.highway.z, hw.y + 1);
        if (h < hw.y - 0.5) this.makeDynamic(v, v.vel.clone());
      }
    }
  }

  makeDynamic(v, vel) {
    if (v.state === 'dynamic' || v.state === 'wreck') return;
    if (v.crew) { /* crew stays */ }
    const wasEmergency = v.state === 'emergency' || v.state === 'responding';
    v.state = 'dynamic';
    v.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    const lv = vel || v.vel;
    v.body.setLinvel({ x: lv.x, y: lv.y, z: lv.z }, true);
    this.game.physics.dynamicBodies.add(v);
    if (wasEmergency && v.sirenSound) { v.sirenSound.stop(); v.sirenSound = null; }
  }

  // ---------------------------------------------------------------- damage
  damage(v, amount, point = null, dir = null) {
    if (v.state === 'wreck' || v.dead) return;
    v.hp -= amount;
    if (point && amount > 8 && v.dents < 6) this.dent(v, point, Math.min(0.45, amount * 0.01));
    if (v.hp <= 0) this.destroy(v);
  }

  dent(v, worldPoint, strength) {
    v.dents++;
    for (const m of v.bodyMeshes) {
      if (!m.userData.ownGeo) { m.geometry = m.geometry.clone(); m.userData.ownGeo = true; }
      const local = m.worldToLocal(worldPoint.clone());
      const pos = m.geometry.attributes.position;
      const center = new THREE.Vector3(0, 0.8, 0);
      let changed = false;
      for (let i = 0; i < pos.count; i++) {
        _v.fromBufferAttribute(pos, i);
        const d = _v.distanceTo(local);
        if (d > 1.3) continue;
        const f = (1 - d / 1.3) ** 2 * strength;
        _v2.copy(center).sub(_v).normalize().multiplyScalar(f);
        _v.add(_v2);
        _v.x += (Math.random() - 0.5) * f * 0.3;
        pos.setXYZ(i, _v.x, _v.y, _v.z);
        changed = true;
      }
      if (changed) { pos.needsUpdate = true; m.geometry.computeVertexNormals(); }
    }
  }

  destroy(v) {
    if (v.state === 'wreck') return;
    if (v.state !== 'dynamic') this.makeDynamic(v, new THREE.Vector3(0, 4, 0));
    v.state = 'wreck';
    v.hp = 0;
    const p = v.group.position.clone();
    this.game.fx.explosion(p, 5, { noShock: false });
    this.game.audio.play('explosion', p, { volume: 0.9, size: 0.6 });
    v.body.applyImpulse({ x: (Math.random() - 0.5) * 4 * v.body.mass(), y: 7 * v.body.mass(), z: (Math.random() - 0.5) * 4 * v.body.mass() }, true);
    v.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * v.body.mass() * 6, y: 0, z: (Math.random() - 0.5) * v.body.mass() * 6 }, true);
    // charred look
    for (const m of v.bodyMeshes) m.material = this.wreckMat;
    this.game.fx.addFire(p, 1.2, { life: 45, size: 2.2, attach: () => (v.dead ? null : v.group.position) });
    this.game.stats.vehiclesDestroyed++;
    if (v.sirenSound) { v.sirenSound.stop(); v.sirenSound = null; }
    if (v.alarmSound) { v.alarmSound.stop(); v.alarmSound = null; }
    this.game.damageRadius(p, 6, 30, { source: 'vehicle' });
  }

  vaporize(v) {
    this.game.fx.disintegrate(v.group.position, new THREE.Vector3(2, 1.5, 4.5));
    if (v.state !== 'wreck') this.game.stats.vehiclesDestroyed++;
    this.removeVehicle(v);
  }

  startAlarm(v) {
    if (this.alarmCount >= 3 || v.alarmSound) return;
    this.alarmCount++;
    v.alarmSound = this.game.audio.alarm(v.group);
    setTimeout(() => { if (v.alarmSound) { v.alarmSound.stop(); v.alarmSound = null; } this.alarmCount--; }, 9000);
  }

  // Disturb vehicles in an area (blast / wind); activates parked & traffic cars
  disturb(center, radius, strength, damage = 0) {
    for (const v of [...this.list]) {
      const d = v.group.position.distanceTo(center);
      if (d > radius) continue;
      const f = 1 - d / radius;
      if (strength * f > 6 && v.state !== 'dynamic' && v.state !== 'wreck') {
        const dir = v.group.position.clone().sub(center).setY(0).normalize();
        this.makeDynamic(v, dir.multiplyScalar(strength * f * 0.5).setY(strength * f * 0.3));
      } else if (v.state !== 'dynamic' && v.state !== 'wreck' && strength * f > 2) {
        this.startAlarm(v);
      }
      if (damage) this.damage(v, damage * f, center);
    }
    this.parkedNear(center, radius, (rec, d) => {
      const f = 1 - d / radius;
      if (strength * f > 6) {
        const dir = new THREE.Vector3(rec.x - center.x, 0, rec.z - center.z).normalize();
        const v = this.activateParked(rec, dir.multiplyScalar(strength * f * 0.5).setY(strength * f * 0.3));
        if (v && damage) this.damage(v, damage * f, center);
      }
    });
  }

  // ---------------------------------------------------------------- emergency services
  reportIncident(pos, severity = 1) {
    for (const inc of this.incidents) if (inc.pos.distanceTo(pos) < 160) { inc.t = 0; inc.severity = Math.max(inc.severity, severity); return; }
    this.incidents.push({ pos: pos.clone(), t: 0, severity, dispatched: false, responders: [] });
  }

  dispatch(inc) {
    inc.dispatched = true;
    const city = this.game.city;
    const node = city.nearestNode(inc.pos);
    // pick a start node ~350 m away on the network
    let start = null, bestErr = Infinity;
    for (const n of city.nodes) {
      if (n.i < 0) continue;
      const d = Math.hypot(n.x - inc.pos.x, n.z - inc.pos.z);
      const err = Math.abs(d - 380);
      if (err < bestErr && !n.blocked) { bestErr = err; start = n; }
    }
    const units = ['police'];
    const fires = this.game.fx.fires.some((f) => f.pos.distanceTo(inc.pos) < 120);
    if (fires || inc.severity > 1) units.push('firetruck');
    if (inc.severity > 1.5) units.push('ambulance', 'police');
    units.forEach((type, k) => {
      setTimeout(() => {
        if (!start) return;
        const to = start.links[0];
        const v = this.createVehicle(type, new THREE.Vector3(start.x, 0, start.z), 0, { state: 'emergency', sirenOn: true });
        v.state = 'emergency';
        v.target = node;
        v.incident = inc;
        v.maxSpeed = v.def.speed * 1.3;
        this.startRoute(v, start, to);
        v.sirenSound = this.game.audio.siren(v.group);
        inc.responders.push(v);
      }, 1500 + k * 2500);
    });
    this.game.ui.toast('EMERGENCY SERVICES DISPATCHED');
  }

  arrive(v) {
    v.state = 'responding';
    v.speed = 0;
    v.respondT = 0;
    const inc = v.incident;
    const p = v.group.position.clone();
    v.crew = [];
    if (v.vtype === 'police') {
      // roadblock across the approach road
      const fwd = new THREE.Vector3(-Math.sin(v.heading), 0, -Math.cos(v.heading));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      for (let k = -2; k <= 2; k++) {
        const bp = p.clone().add(fwd.clone().multiplyScalar(6)).add(right.clone().multiplyScalar(k * 2.6));
        const it = this.game.props.spawnDynamic(k % 2 ? 'cone' : 'barrier', bp, v.heading + Math.PI / 2, null, { spawned: false });
        v.crew.push({ prop: it });
      }
      const node = this.game.city.nearestNode(inc.pos);
      node.blocked = true;
      v.blockedNode = node;
      for (let k = 0; k < 2; k++) v.crew.push(this.game.peds.spawnRole('police', p.clone().add(right.clone().multiplyScalar(2 + k * 1.5)), { guard: p.clone().add(fwd.clone().multiplyScalar(5)), look: inc.pos }));
      this.game.ui.toast('POLICE ROADBLOCK ESTABLISHED');
    } else if (v.vtype === 'firetruck') {
      for (let k = 0; k < 3; k++) v.crew.push(this.game.peds.spawnRole('firefighter', p.clone().add(new THREE.Vector3(2 + k, 0, 1)), { firefight: true }));
      this.game.ui.toast('FIRE CREW ON SCENE');
    } else if (v.vtype === 'ambulance') {
      for (let k = 0; k < 2; k++) v.crew.push(this.game.peds.spawnRole('medic', p.clone().add(new THREE.Vector3(2, 0, k * 1.5)), { wander: inc.pos }));
    }
    v.crew = v.crew.filter(Boolean);
  }

  // ---------------------------------------------------------------- update
  update(dt) {
    this.time += dt;
    const cam = this.game.camera.position;
    const night = this.game.weather ? this.game.weather.night : 0;
    this.lightMat.color.setScalar(0.9 + night * 2.5);
    for (let k = this.list.length - 1; k >= 0; k--) {
      const v = this.list[k];
      if (v.state === 'traffic' || v.state === 'emergency') this.updateTraffic(v, dt);
      else if (v.state === 'highway') this.updateHighway(v, dt);
      if (v.state === 'traffic' || v.state === 'emergency' || v.state === 'highway' || v.state === 'responding') {
        v.body.setNextKinematicTranslation(v.group.position);
        v.body.setNextKinematicRotation(v.group.quaternion);
        // bridge/deck integrity for cars on river bridges
        if (v.state !== 'highway' && v.group.position.x > CITY.RIVER_X0 && v.group.position.x < CITY.RIVER_X1) {
          v.checkT -= dt;
          if (v.checkT <= 0) {
            v.checkT = 0.2;
            if (this.game.buildings.surfaceHeight(v.group.position.x, v.group.position.z, 0.5) < -0.5) this.makeDynamic(v);
          }
        }
      } else {
        const t = v.body.translation(), r = v.body.rotation();
        v.group.position.set(t.x, t.y, t.z);
        v.group.quaternion.set(r.x, r.y, r.z, r.w);
        if (t.y < -40) { this.removeVehicle(v); continue; }
        if (this.game.flood) {
          const lvl = this.game.flood.levelAt(t.x, t.z);
          if (lvl > t.y - v.def.half[1]) {
            const sub = Math.min(1, (lvl - (t.y - v.def.half[1])) / (v.def.half[1] * 2));
            v.body.addForce({ x: 0, y: 9.81 * v.body.mass() * 1.15 * sub, z: 0 }, true);
            v.body.setLinearDamping(0.9);
            v.body.setAngularDamping(1.5);
          }
        }
      }
      // wheels
      if (v.group.visible) {
        v.group.updateMatrixWorld();
        _q.setFromAxisAngle(_X, -v.wheelRot);
        for (const w of v.wheels) {
          if (w.slot < 0) continue;
          _m.compose(w.pos, _q, _one).premultiply(v.visual.matrixWorld);
          w.im.setMatrixAt(w.slot, _m); w.im.instanceMatrix.needsUpdate = true;
        }
      }
      // sirens & lights
      if (v.mats.SirenRed && (v.state === 'emergency' || v.state === 'responding')) {
        const ph = Math.floor(this.time * 6) % 2;
        v.mats.SirenRed.emissiveIntensity = ph ? 8 : 0.2;
        if (v.mats.SirenBlue) v.mats.SirenBlue.emissiveIntensity = ph ? 0.2 : 8;
      } else if (v.mats.SirenRed) { v.mats.SirenRed.emissiveIntensity = 0.3; if (v.mats.SirenBlue) v.mats.SirenBlue.emissiveIntensity = 0.3; }
      // distance LOD
      const d2 = v.group.position.distanceToSquared(cam);
      const vis = d2 < 900 * 900;
      if (!vis && v.group.visible) for (const w of v.wheels) if (w.slot >= 0) { w.im.setMatrixAt(w.slot, ZERO); w.im.instanceMatrix.needsUpdate = true; }
      v.group.visible = vis;
      const shadows = d2 < 180 * 180;
      if (v._sh !== shadows) { v._sh = shadows; v.group.traverse((o) => { if (o.isMesh) o.castShadow = shadows; }); }
      // responders lifecycle
      if (v.state === 'responding') {
        v.respondT += dt;
        if (v.respondT > 100 && d2 > 150 * 150) { if (v.blockedNode) v.blockedNode.blocked = false; this.removeVehicle(v); }
      }
    }
    // incidents -> dispatch
    this.dispatchCooldown -= dt;
    for (let i = this.incidents.length - 1; i >= 0; i--) {
      const inc = this.incidents[i];
      inc.t += dt;
      if (!inc.dispatched && inc.t > 2 && this.dispatchCooldown <= 0 && this.list.filter((v) => v.state === 'emergency' || v.state === 'responding').length < 10) {
        this.dispatch(inc);
        this.dispatchCooldown = 6;
      }
      if (inc.t > 150) this.incidents.splice(i, 1);
    }
    // keep traffic population up
    const want = Math.round(48 * this.game.settings.trafficDensity);
    const cityTraffic = this.list.filter((v) => v.state === 'traffic').length;
    if (cityTraffic < want && Math.random() < dt * 0.5) this.spawnTraffic(1);
  }

  resetAll() {
    for (const v of [...this.list]) this.removeVehicle(v);
    for (const n of this.game.city.nodes) n.blocked = false;
    this.incidents.length = 0;
    this.resetParked();
    this.spawnTraffic(Math.round(48 * this.game.settings.trafficDensity));
  }
}
