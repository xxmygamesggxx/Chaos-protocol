// Voxel-based destructible structures. Every building, bridge span and tower is a
// grid of pre-fractured cells. Cells carry hit points; destroyed cells spawn
// physics debris, and a structural solver detaches anything left unsupported so
// that damage near the base can bring the whole upper section down.
import * as THREE from 'three';
import { RAPIER } from '../physics.js';
import { STYLE } from '../engine/textures.js';
import { groups, GROUP } from '../config.js';

const GLASSY = new Set([STYLE.GLASS, STYLE.DARKGLASS, STYLE.TERMINAL, STYLE.OFFICE, STYLE.MALL]);
const BASE_HP = {
  [STYLE.GLASS]: 80, [STYLE.OFFICE]: 95, [STYLE.BRICK]: 85, [STYLE.PANEL]: 90, [STYLE.DARKGLASS]: 85,
  [STYLE.INDUSTRIAL]: 70, [STYLE.CONCRETE]: 150, [STYLE.SIDING]: 45, [STYLE.MALL]: 80, [STYLE.TERMINAL]: 70,
  [STYLE.HANGAR]: 60, [STYLE.ROADDECK]: 160, [STYLE.HOUSEROOF]: 40,
};
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const ONE = [1, 1, 1];

let NEXT_ID = 1;

export class Structure {
  constructor(o) {
    this.id = NEXT_ID++;
    this.name = o.name || 'Building';
    this.kind = o.kind || 'building';
    this.origin = o.origin.clone(); // min corner
    this.cell = o.cell.clone();
    this.nx = o.nx; this.ny = o.ny; this.nz = o.nz;
    const n = this.nx * this.ny * this.nz;
    this.mask = o.mask || new Uint8Array(n).fill(1);
    this.style = o.style ?? STYLE.CONCRETE;
    this.styleFn = o.styleFn || null; // (x,y,z) -> style
    this.anchors = o.anchors || null; // Uint8Array, 1 = anchored to ground
    this.span = o.span ?? 2;
    this.groundFlag = o.groundFloor ?? false;
    this.roofDeck = o.roofDeck ?? false;
    this.seed = o.seed ?? Math.floor(Math.random() * 1000);
    this.city = o.city !== false; // counts toward city destruction stats
    this.batchKey = o.batchKey || 'misc';
    this.alive = new Uint8Array(n);
    this.hp = new Float32Array(n);
    this.maxHp = new Float32Array(n);
    this.inst = new Int32Array(n).fill(-1);
    this.coll = new Array(n).fill(null);
    this.styles = new Uint8Array(n);
    this.layerCount0 = new Int32Array(this.ny);
    this.total = 0;
    this.aliveCount = 0;
    this.destroyed = false;
    this.dirty = false;
    this.attachments = [];
    const vol = this.cell.x * this.cell.y * this.cell.z;
    for (let z = 0; z < this.nz; z++) for (let y = 0; y < this.ny; y++) for (let x = 0; x < this.nx; x++) {
      const i = this.idx(x, y, z);
      if (!this.mask[i]) continue;
      const st = this.styleFn ? this.styleFn(x, y, z) : this.style;
      this.styles[i] = st;
      this.maxHp[i] = (BASE_HP[st] || 90) * Math.sqrt(vol / 55);
      this.total++;
      this.layerCount0[y]++;
    }
    this.aabb = new THREE.Box3(this.origin.clone(), this.origin.clone().add(new THREE.Vector3(this.nx * this.cell.x, this.ny * this.cell.y, this.nz * this.cell.z)));
    this.center = this.aabb.getCenter(new THREE.Vector3());
  }
  idx(x, y, z) { return x + this.nx * (y + this.ny * z); }
  coords(i) { const x = i % this.nx; const t = (i - x) / this.nx; const y = t % this.ny; const z = (t - y) / this.ny; return [x, y, z]; }
  cellCenter(i, out = new THREE.Vector3()) {
    const [x, y, z] = this.coords(i);
    return out.set(this.origin.x + (x + 0.5) * this.cell.x, this.origin.y + (y + 0.5) * this.cell.y, this.origin.z + (z + 0.5) * this.cell.z);
  }
  isAlive(x, y, z) {
    if (x < 0 || y < 0 || z < 0 || x >= this.nx || y >= this.ny || z >= this.nz) return false;
    return this.alive[this.idx(x, y, z)] === 1;
  }
  cellScale(i) {
    if (!this.cellScaleFn) return ONE;
    const [x, y, z] = this.coords(i);
    return this.cellScaleFn(x, y, z);
  }
  flagsFor(i) {
    const [, y] = this.coords(i);
    let f = 0;
    if (this.groundFlag && y === 0) f |= 1;
    if (this.roofDeck) f |= 2;
    return f;
  }
}

export class BuildingManager {
  constructor(game, material) {
    this.game = game;
    this.material = material;
    this.structures = [];
    this.batches = new Map();
    this.box = new THREE.BoxGeometry(1, 1, 1);
    this.dirtyQueue = new Set();
    this.grid = new Map(); // spatial hash of structures (tile 64 m)
    this.tile = 64;
    this.totalCityCells = 0;
    this.restoreQueue = [];
    this.glassCooldown = 0;
    this.crackCooldown = 0;
    this.collapseCooldown = 0;
    this.budget = { rigid: 90, frag: 500, fx: 40 };
  }

  add(opts) {
    const s = new Structure(opts);
    this.structures.push(s);
    return s;
  }

  // Build GPU batches + colliders for all structures not yet built.
  buildAll() {
    const pending = this.structures.filter((s) => !s.batch);
    const byKey = new Map();
    for (const s of pending) {
      if (!byKey.has(s.batchKey)) byKey.set(s.batchKey, []);
      byKey.get(s.batchKey).push(s);
    }
    for (const [key, list] of byKey) this._createBatch(key, list);
    for (const s of pending) {
      this._buildPhysics(s);
      this._index(s);
      if (s.city) this.totalCityCells += s.total;
    }
  }

  _createBatch(key, list, extra = 0) {
    let count = 0;
    for (const s of list) count += s.total;
    const cap = count + extra;
    const mesh = new THREE.InstancedMesh(this.box, this.material, Math.max(1, cap));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'batch:' + key;
    const info = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 4), 4);
    info.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry = this.box.clone();
    mesh.geometry.setAttribute('aInfo', info);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const batch = { mesh, info, used: 0, dirtyMatrix: false, dirtyInfo: false };
    let k = 0;
    for (const s of list) {
      s.batch = batch;
      for (let i = 0; i < s.mask.length; i++) {
        if (!s.mask[i]) continue;
        s.inst[i] = k;
        s.alive[i] = 1;
        s.hp[i] = s.maxHp[i];
        this._writeInstance(s, i, k);
        info.setXYZW(k, s.styles[i], s.seed, 0, s.flagsFor(i));
        k++;
      }
      s.aliveCount = s.total;
    }
    batch.used = k;
    mesh.count = k;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    this.game.scene.add(mesh);
    this.batches.set(key + ':' + this.batches.size, batch);
    return batch;
  }

  _writeInstance(s, i, k) {
    s.cellCenter(i, _p);
    const cs = s.cellScale(i);
    _s.set(s.cell.x * cs[0], s.cell.y * cs[1], s.cell.z * cs[2]);
    _q.identity();
    _m.compose(_p, _q, _s);
    s.batch.mesh.setMatrixAt(k, _m);
  }

  _buildPhysics(s) {
    const world = this.game.physics.world;
    s.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (let i = 0; i < s.mask.length; i++) if (s.alive[i] && this._exposed(s, i)) this._addCollider(s, i);
  }

  _exposed(s, i) {
    const [x, y, z] = s.coords(i);
    return !(s.isAlive(x + 1, y, z) && s.isAlive(x - 1, y, z) && s.isAlive(x, y + 1, z) && s.isAlive(x, y - 1, z) && s.isAlive(x, y, z + 1) && s.isAlive(x, y, z - 1));
  }

  _addCollider(s, i) {
    if (s.coll[i]) return;
    const c = s.cellCenter(i, _p);
    const cs = s.cellScale(i);
    const desc = RAPIER.ColliderDesc.cuboid(s.cell.x / 2 * cs[0], s.cell.y / 2 * cs[1], s.cell.z / 2 * cs[2])
      .setTranslation(c.x, c.y, c.z)
      .setCollisionGroups(groups(GROUP.STATIC, 0xffff))
      .setFriction(0.9);
    const col = this.game.physics.world.createCollider(desc, s.body);
    s.coll[i] = col;
    this.game.physics.register(col, { type: 'cell', s, i });
  }

  _index(s) {
    const t = this.tile;
    const x0 = Math.floor(s.aabb.min.x / t), x1 = Math.floor(s.aabb.max.x / t);
    const z0 = Math.floor(s.aabb.min.z / t), z1 = Math.floor(s.aabb.max.z / t);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const k = x + ',' + z;
      if (!this.grid.has(k)) this.grid.set(k, []);
      this.grid.get(k).push(s);
    }
  }

  structuresNear(center, radius, out = []) {
    out.length = 0;
    const t = this.tile;
    const x0 = Math.floor((center.x - radius) / t), x1 = Math.floor((center.x + radius) / t);
    const z0 = Math.floor((center.z - radius) / t), z1 = Math.floor((center.z + radius) / t);
    const seen = new Set();
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const l = this.grid.get(x + ',' + z);
      if (!l) continue;
      for (const s of l) {
        if (seen.has(s)) continue;
        seen.add(s);
        if (s.aliveCount === 0) continue;
        if (sphereBox(center, radius, s.aabb)) out.push(s);
      }
    }
    return out;
  }

  // Returns {s, i} if point is inside an alive cell
  cellAt(p) {
    const l = this.grid.get(Math.floor(p.x / this.tile) + ',' + Math.floor(p.z / this.tile));
    if (!l) return null;
    for (const s of l) {
      if (!s.aliveCount || !s.aabb.containsPoint(p)) continue;
      const x = Math.floor((p.x - s.origin.x) / s.cell.x), y = Math.floor((p.y - s.origin.y) / s.cell.y), z = Math.floor((p.z - s.origin.z) / s.cell.z);
      if (s.isAlive(x, y, z)) return { s, i: s.idx(x, y, z) };
    }
    return null;
  }

  // Highest solid surface (alive cell top) at x,z below maxY
  surfaceHeight(x, z, maxY = 1e9) {
    const l = this.grid.get(Math.floor(x / this.tile) + ',' + Math.floor(z / this.tile));
    let h = -Infinity;
    if (!l) return h;
    for (const s of l) {
      if (!s.aliveCount) continue;
      if (x < s.aabb.min.x || x > s.aabb.max.x || z < s.aabb.min.z || z > s.aabb.max.z) continue;
      const cx = Math.floor((x - s.origin.x) / s.cell.x), cz = Math.floor((z - s.origin.z) / s.cell.z);
      for (let y = s.ny - 1; y >= 0; y--) {
        const top = s.origin.y + (y + 1) * s.cell.y;
        if (top > maxY + 0.01) continue;
        if (s.isAlive(cx, y, cz)) { h = Math.max(h, top); break; }
      }
    }
    return h;
  }

  // ---------------------------------------------------------------- damage
  damageSphere(center, radius, amount, opts = {}) {
    const list = this.structuresNear(center, radius, this._near || (this._near = []));
    let destroyed = 0;
    for (const s of list) {
      const r2 = radius;
      const x0 = Math.max(0, Math.floor((center.x - r2 - s.origin.x) / s.cell.x)), x1 = Math.min(s.nx - 1, Math.floor((center.x + r2 - s.origin.x) / s.cell.x));
      const y0 = Math.max(0, Math.floor((center.y - r2 - s.origin.y) / s.cell.y)), y1 = Math.min(s.ny - 1, Math.floor((center.y + r2 - s.origin.y) / s.cell.y));
      const z0 = Math.max(0, Math.floor((center.z - r2 - s.origin.z) / s.cell.z)), z1 = Math.min(s.nz - 1, Math.floor((center.z + r2 - s.origin.z) / s.cell.z));
      const halfDiag = 0.5 * Math.min(s.cell.x, s.cell.y, s.cell.z);
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = s.idx(x, y, z);
        if (!s.alive[i]) continue;
        s.cellCenter(i, _p);
        const d = Math.max(0, _p.distanceTo(center) - halfDiag);
        if (d > radius) continue;
        const f = 1 - d / radius;
        if (this.damageCell(s, i, amount * (opts.flat ? 1 : f * (0.35 + 0.65 * f)), opts, center)) destroyed++;
      }
    }
    return destroyed;
  }

  // Damage cells inside a vertical cylinder (tornado / water pressure)
  damageCylinder(center, radius, yMin, yMax, amount, opts = {}) {
    const list = this.structuresNear(center, radius, this._near2 || (this._near2 = []));
    for (const s of list) {
      const x0 = Math.max(0, Math.floor((center.x - radius - s.origin.x) / s.cell.x)), x1 = Math.min(s.nx - 1, Math.floor((center.x + radius - s.origin.x) / s.cell.x));
      const y0 = Math.max(0, Math.floor((yMin - s.origin.y) / s.cell.y)), y1 = Math.min(s.ny - 1, Math.floor((yMax - s.origin.y) / s.cell.y));
      const z0 = Math.max(0, Math.floor((center.z - radius - s.origin.z) / s.cell.z)), z1 = Math.min(s.nz - 1, Math.floor((center.z + radius - s.origin.z) / s.cell.z));
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = s.idx(x, y, z);
        if (!s.alive[i]) continue;
        // only exposed cells take wind / water load, interior is shielded
        if (opts.exposedOnly && !s.coll[i]) continue;
        s.cellCenter(i, _p);
        const dx = _p.x - center.x, dz = _p.z - center.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d > radius) continue;
        const f = 1 - d / radius;
        this.damageCell(s, i, amount * (0.3 + 0.7 * f), opts, center);
      }
    }
  }

  damageCell(s, i, amount, opts = {}, from = null) {
    if (!s.alive[i] || amount <= 0) return false;
    const before = s.hp[i];
    s.hp[i] -= amount;
    const dmg = 1 - Math.max(0, s.hp[i]) / s.maxHp[i];
    s.batch.info.setZ(s.inst[i], Math.min(1, dmg));
    s.batch.dirtyInfo = true;
    // windows shatter when a facade first gets badly hurt
    if (before / s.maxHp[i] > 0.75 && s.hp[i] / s.maxHp[i] <= 0.75 && GLASSY.has(s.styles[i]) && !opts.silent) {
      const c = s.cellCenter(i, new THREE.Vector3());
      this.game.debris.glassBurst(c, s.cell, from, 10);
      if (this.glassCooldown <= 0) { this.game.audio.play('glass', c, { volume: 0.7 }); this.glassCooldown = 0.08; }
    }
    if (s.hp[i] <= 0) {
      this.destroyCell(s, i, opts.mode || 'break', from, opts);
      return true;
    }
    return false;
  }

  destroyCell(s, i, mode = 'break', from = null, opts = {}) {
    if (!s.alive[i]) return;
    s.alive[i] = 0;
    s.aliveCount--;
    const c = s.cellCenter(i, new THREE.Vector3());
    this._hideInstance(s, i);
    if (s.coll[i]) { this.game.physics.removeCollider(s.coll[i]); s.coll[i] = null; }
    // newly exposed neighbours need colliders
    const [x, y, z] = s.coords(i);
    const nb = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const [dx, dy, dz] of nb) if (s.isAlive(x + dx, y + dy, z + dz)) this._addCollider(s, s.idx(x + dx, y + dy, z + dz));
    // spawn the visible break-up
    const debris = this.game.debris;
    const style = s.styles[i];
    if (mode === 'break' || mode === 'crush' || mode === 'pull') {
      const dir = from ? c.clone().sub(from).normalize() : new THREE.Vector3(0, 1, 0);
      const power = opts.impulse ?? 6;
      const q = this.game.settings.destructionQuality;
      const pieces = mode === 'crush' ? 1 : (q === 'low' ? 1 : q === 'medium' ? 2 : 3);
      const sub = new THREE.Vector3(s.cell.x / 2, s.cell.y / 2, s.cell.z / 2);
      // per-frame budgets keep huge impacts from stalling: overflow cells crumble to fragments
      const rigid = this.budget.rigid > 0 ? pieces : 0;
      this.budget.rigid -= rigid;
      for (let k = 0; k < rigid; k++) {
        const scale = pieces === 1 ? 0.45 : 0.3 + Math.random() * 0.15;
        const half = new THREE.Vector3(sub.x * scale * (0.7 + Math.random() * 0.6), sub.y * scale * (0.7 + Math.random() * 0.6), sub.z * scale * (0.7 + Math.random() * 0.6));
        const pos = c.clone().add(new THREE.Vector3((Math.random() - 0.5) * s.cell.x * 0.6, (Math.random() - 0.5) * s.cell.y * 0.6, (Math.random() - 0.5) * s.cell.z * 0.6));
        const vel = dir.clone().multiplyScalar(power * (0.5 + Math.random())).add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3));
        debris.spawnBlock(pos, half, style === STYLE.GLASS || style === STYLE.DARKGLASS ? STYLE.CONCRETE : style, vel, { damage: 0.7 });
      }
      const fq = (q === 'low' ? 4 : q === 'medium' ? 7 : 11) + (rigid ? 0 : 4);
      if (this.budget.frag > 0) { debris.fragments(c, s.cell, dir, power, fq); this.budget.frag -= fq; }
      if (this.budget.fx > 0) {
        this.budget.fx--;
        this.game.fx.dust(c, Math.max(s.cell.x, s.cell.y) * (rigid ? 0.9 : 1.4), mode === 'crush' ? 2 : 1);
        if (GLASSY.has(style) && s.hp[i] > -999) debris.glassBurst(c, s.cell, from, 6);
      }
      if (this.crackCooldown <= 0) { this.game.audio.play('concrete', c, { volume: 0.8 }); this.crackCooldown = 0.05; }
    } else if (mode === 'vaporize') {
      this.game.fx.disintegrate(c, s.cell);
    }
    if (s.kind === 'building' && s.aliveCount / s.total < 0.4 && !s.destroyed) {
      s.destroyed = true;
      if (s.city) this.game.stats.buildingsDestroyed++;
      this.game.ui.toast(`${s.name.toUpperCase()} DESTROYED`);
    }
    this.game.stats.cellsDestroyed++;
    // attachments (roofs, signs, lights...) lose support
    for (const a of s.attachments) if (!a.detached && a.cells.includes(i)) a.detach();
    s.dirty = true;
    this.dirtyQueue.add(s);
    this.game.onCellDestroyed?.(s, i, c);
  }

  _hideInstance(s, i) {
    s.batch.mesh.setMatrixAt(s.inst[i], ZERO);
    s.batch.dirtyMatrix = true;
  }

  // ---------------------------------------------------------------- structure solver
  solve(s) {
    s.dirty = false;
    if (s.aliveCount === 0) return;
    const { nx, ny, nz } = s;
    const n = nx * ny * nz;
    const sup = this._sup && this._sup.length >= n ? this._sup : (this._sup = new Int16Array(Math.max(n, 4096)));
    sup.fill(-1, 0, n); // -1 = unsupported, >=0 distance from vertical support
    const queue = this._queue || (this._queue = []);
    // progressive collapse: a storey that lost most of its cells gets crushed
    if (s.kind === 'building') {
      for (let y = 0; y < ny - 1; y++) {
        if (s.layerCount0[y] < 4) continue;
        let alive = 0;
        for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) if (s.alive[s.idx(x, y, z)]) alive++;
        if (alive > 0 && alive / s.layerCount0[y] < 0.38) {
          let above = 0;
          for (let z = 0; z < nz && !above; z++) for (let x = 0; x < nx; x++) if (s.isAlive(x, y + 1, z)) { above = 1; break; }
          if (above) {
            for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
              const i = s.idx(x, y, z);
              if (s.alive[i]) this.destroyCell(s, i, 'crush', null, { impulse: 2 });
            }
            if (this.collapseCooldown <= 0) {
              this.game.audio.play('collapse', s.center, { volume: 1.0 });
              this.collapseCooldown = 1.0;
              this.game.ui.toast('STRUCTURAL FAILURE');
            }
          }
        }
      }
    }
    for (let y = 0; y < ny; y++) {
      queue.length = 0;
      for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const i = s.idx(x, y, z);
        if (!s.alive[i]) continue;
        const anchored = s.anchors ? s.anchors[i] === 1 : y === 0;
        if (anchored || (y > 0 && sup[s.idx(x, y - 1, z)] >= 0)) { sup[i] = 0; queue.push(i); }
      }
      // spread horizontally within the storey up to the cantilever span
      let qi = 0;
      while (qi < queue.length) {
        const i = queue[qi++];
        const d = sup[i];
        if (d >= s.span) continue;
        const x = i % nx, z = Math.floor(i / (nx * ny));
        const nbs = [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]];
        for (const [ax, az] of nbs) {
          if (ax < 0 || az < 0 || ax >= nx || az >= nz) continue;
          const j = s.idx(ax, y, az);
          if (s.alive[j] && sup[j] < 0) { sup[j] = d + 1; queue.push(j); }
        }
      }
    }
    // collect unsupported cells
    const falling = [];
    for (let i = 0; i < n; i++) if (s.alive[i] && sup[i] < 0) falling.push(i);
    if (falling.length) this._detachFalling(s, falling);
  }

  _detachFalling(s, cells) {
    const debris = this.game.debris;
    const free = debris.freeRigidSlots();
    // choose a chunk size so the collapse stays within the debris budget
    let g = 1;
    if (cells.length > free * 0.8) g = 2;
    if (cells.length > free * 4) g = 3;
    if (cells.length > free * 12) g = 4;
    const taken = new Uint8Array(s.nx * s.ny * s.nz);
    const set = new Set(cells);
    for (const i of cells) set.add(i);
    let spawned = 0;
    const big = cells.length > 30;
    for (const i of cells) {
      if (taken[i]) continue;
      const [x, y, z] = s.coords(i);
      // grow a box up to g x g x g of falling cells
      let ex = 1, ey = 1, ez = 1;
      const fits = (ax, ay, az) => {
        for (let zz = z; zz < z + az; zz++) for (let yy = y; yy < y + ay; yy++) for (let xx = x; xx < x + ax; xx++) {
          if (xx >= s.nx || yy >= s.ny || zz >= s.nz) return false;
          const j = s.idx(xx, yy, zz);
          if (taken[j] || !set.has(j)) return false;
        }
        return true;
      };
      const scaled = s.cellScaleFn && s.cellScale(i)[0] < 1;
      if (!scaled) {
        while (ex < g && fits(ex + 1, ey, ez)) ex++;
        while (ez < g && fits(ex, ey, ez + 1)) ez++;
        while (ey < Math.max(1, g - 1) && fits(ex, ey + 1, ez)) ey++;
      }
      const center = new THREE.Vector3(
        s.origin.x + (x + ex / 2) * s.cell.x,
        s.origin.y + (y + ey / 2) * s.cell.y,
        s.origin.z + (z + ez / 2) * s.cell.z,
      );
      const half = new THREE.Vector3(ex * s.cell.x / 2 * 0.985, ey * s.cell.y / 2 * 0.985, ez * s.cell.z / 2 * 0.985);
      if (scaled) { const cs = s.cellScale(i); half.x *= cs[0]; half.y *= cs[1]; half.z *= cs[2]; }
      let style = s.styles[i];
      for (let zz = z; zz < z + ez; zz++) for (let yy = y; yy < y + ey; yy++) for (let xx = x; xx < x + ex; xx++) {
        const j = s.idx(xx, yy, zz);
        taken[j] = 1;
        if (s.alive[j]) {
          s.alive[j] = 0; s.aliveCount--;
          this._hideInstance(s, j);
          if (s.coll[j]) { this.game.physics.removeCollider(s.coll[j]); s.coll[j] = null; }
          for (const a of s.attachments) if (!a.detached && a.cells.includes(j)) a.detach();
        }
      }
      const jitter = new THREE.Vector3((Math.random() - 0.5) * 0.6, -0.5, (Math.random() - 0.5) * 0.6);
      const b = debris.spawnBlock(center, half, style, jitter, {
        damage: 0.35, angular: new THREE.Vector3((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3), structural: true,
        flags: (s.groundFlag && y === 0 ? 1 : 0) | (s.roofDeck ? 2 : 0), seed: s.seed, force: true,
      });
      if (b) spawned++;
      this.game.stats.cellsDestroyed += ex * ey * ez;
    }
    // re-expose neighbours of removed cells
    for (const i of cells) {
      const [x, y, z] = s.coords(i);
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        if (s.isAlive(x + dx, y + dy, z + dz)) this._addCollider(s, s.idx(x + dx, y + dy, z + dz));
      }
    }
    if (big && this.collapseCooldown <= 0) {
      this.game.audio.play('collapse', s.center, { volume: 1.2 });
      this.game.fx.dust(s.center.clone().setY(Math.max(4, s.center.y * 0.4)), Math.max(s.aabb.max.x - s.aabb.min.x, 10) * 0.8, 3);
      this.collapseCooldown = 1.2;
      this.game.cameraShake(0.6, s.center);
    }
    if (s.kind === 'building' && s.aliveCount / s.total < 0.4 && !s.destroyed) {
      s.destroyed = true;
      if (s.city) this.game.stats.buildingsDestroyed++;
      this.game.ui.toast(`${s.name.toUpperCase()} COLLAPSED`);
    }
    this.game.onStructureCollapse?.(s, cells.length);
  }

  // ---------------------------------------------------------------- repair
  repairAll(instant = false) {
    this.restoreQueue.length = 0;
    for (const s of this.structures) {
      for (let i = 0; i < s.mask.length; i++) {
        if (!s.mask[i]) continue;
        if (!s.alive[i]) this.restoreQueue.push([s, i, s.coords(i)[1]]);
        else if (s.hp[i] < s.maxHp[i]) { s.hp[i] = s.maxHp[i]; s.batch.info.setZ(s.inst[i], 0); s.batch.dirtyInfo = true; }
      }
    }
    // highest floors first in the array so pop() rebuilds bottom-up in O(1)
    this.restoreQueue.sort((a, b) => b[2] - a[2]);
    if (instant) { while (this.restoreQueue.length) this._restoreOne(this.restoreQueue.pop()); this._flushRestore(); }
  }

  _restoreOne([s, i]) {
    if (s.alive[i]) return;
    s.alive[i] = 1; s.aliveCount++;
    s.hp[i] = s.maxHp[i];
    this._writeInstance(s, i, s.inst[i]);
    s.batch.info.setZ(s.inst[i], 0);
    s.batch.dirtyMatrix = true; s.batch.dirtyInfo = true;
    if (s.aliveCount / s.total >= 0.4) s.destroyed = false;
    s._needsCollRefresh = true;
  }

  _flushRestore() {
    for (const s of this.structures) {
      if (!s._needsCollRefresh) continue;
      s._needsCollRefresh = false;
      for (let i = 0; i < s.mask.length; i++) {
        if (!s.alive[i]) continue;
        if (this._exposed(s, i)) this._addCollider(s, i);
        else if (s.coll[i]) { this.game.physics.removeCollider(s.coll[i]); s.coll[i] = null; }
      }
      for (const a of s.attachments) if (a.detached) a.restore();
    }
  }

  get repairing() { return this.restoreQueue.length > 0; }

  cityDestroyedPct() {
    let alive = 0;
    for (const s of this.structures) if (s.city) alive += s.aliveCount;
    return this.totalCityCells ? (1 - alive / this.totalCityCells) * 100 : 0;
  }

  update(dt) {
    const b = this.budget; b.rigid = 90; b.frag = 500; b.fx = 40;
    this.glassCooldown -= dt; this.crackCooldown -= dt; this.collapseCooldown -= dt;
    // structural solve (budgeted)
    let n = 0;
    for (const s of this.dirtyQueue) {
      this.dirtyQueue.delete(s);
      this.solve(s);
      if (++n > 6) break;
    }
    if (this.restoreQueue.length) {
      const per = Math.max(30, Math.ceil(this.restoreQueue.length / 90));
      for (let k = 0; k < per && this.restoreQueue.length; k++) this._restoreOne(this.restoreQueue.pop());
      if (!this.restoreQueue.length) this._flushRestore();
    }
    for (const b of this.batches.values()) {
      if (b.dirtyMatrix) { b.mesh.instanceMatrix.needsUpdate = true; b.dirtyMatrix = false; }
      if (b.dirtyInfo) { b.info.needsUpdate = true; b.dirtyInfo = false; }
    }
  }

  // Runtime-spawned structure (spawner mode)
  spawnRuntime(opts) {
    const s = this.add({ ...opts, city: false, batchKey: 'spawn' + NEXT_ID });
    this._createBatch('spawn' + s.id, [s]);
    this._buildPhysics(s);
    this._index(s);
    return s;
  }
}

function sphereBox(c, r, b) {
  const x = Math.max(b.min.x, Math.min(c.x, b.max.x));
  const y = Math.max(b.min.y, Math.min(c.y, b.max.y));
  const z = Math.max(b.min.z, Math.min(c.z, b.max.z));
  const dx = x - c.x, dy = y - c.y, dz = z - c.z;
  return dx * dx + dy * dy + dz * dz <= r * r;
}
