// Procedural modern city: districts, streets, highway, river bridges, tunnels,
// airport, harbour, parks, industry. Builds ground meshes, destructible
// structures, props and the road network used by traffic.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY, groups, GROUP } from '../config.js';
import { STYLE, rng } from '../engine/textures.js';
import { RAPIER } from '../physics.js';

const { NX, NZ, BLOCK, ROAD } = CITY;
const P = BLOCK + ROAD;
const HALF = (NX * P) / 2;
export const roadX = (k) => -HALF + k * P; // road centre lines
export const roadZ = (k) => -HALF + k * P;

export class City {
  constructor(game) {
    this.game = game;
    this.R = rng(20261212);
    this.props = []; // {type, x, y, z, rot}
    this.parked = []; // {type, x, z, rot}
    this.blocks = [];
    this.nodes = []; // road graph
    this.lights = [];
    this.attachMeshes = [];
    this.groundMats = {};
  }

  rand(a = 0, b = 1) { return a + this.R() * (b - a); }
  pick(arr) { return arr[Math.floor(this.R() * arr.length)]; }

  build() {
    this.buildGround();
    this.buildRoadGraph();
    this.buildBlocks();
    this.buildHighway();
    this.buildRiverBridges();
    this.buildAirport();
    this.buildWaterfront();
    this.buildStreetProps();
    this.buildColliders();
  }

  // ---------------------------------------------------------------- ground
  mat(name, map, normal, repeat, opts = {}) {
    const m = new THREE.MeshStandardMaterial({ map, normalMap: normal || null, roughness: opts.rough ?? 0.92, metalness: 0, color: opts.color ?? 0xffffff, envMapIntensity: 0.6 });
    if (normal) m.normalScale.set(opts.ns ?? 0.8, opts.ns ?? 0.8);
    this.groundMats[name] = m;
    return m;
  }

  buildGround() {
    const T = this.game.textures.ground;
    const scene = this.game.scene;
    const mRoad = this.mat('road', T.road, T.asphaltN, 1, { rough: 0.85 });
    const mInter = this.mat('inter', T.intersection, T.asphaltN, 1, { rough: 0.85 });
    const mSide = this.mat('sidewalk', T.sidewalk, T.sidewalkN, 1, { rough: 0.9 });
    const mGrass = this.mat('grass', T.grass, T.grassN, 1, { rough: 1, ns: 0.6 });
    const mConc = this.mat('concrete', T.concrete, T.concreteN, 1, { rough: 0.9 });
    const mSand = this.mat('sand', T.sand, T.sandN, 1, { rough: 1 });
    const mPark = this.mat('parking', T.parking, T.asphaltN, 1, { rough: 0.85 });
    const mRunway = this.mat('runway', T.runway, T.asphaltN, 1, { rough: 0.85 });
    const mAsph = this.mat('asphalt', T.asphalt, T.asphaltN, 1, { rough: 0.85 });
    this.mats = { mRoad, mInter, mSide, mGrass, mConc, mSand, mPark, mRunway, mAsph };

    const quads = new Map(); // material -> geometries
    const add = (mat, g) => { if (!quads.has(mat)) quads.set(mat, []); quads.get(mat).push(g); };
    // a horizontal quad with world-scaled UVs
    this.quad = (mat, x0, z0, x1, z1, y = 0, uvScale = 8, rotUV = false, uvOff = 0) => {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2);
      g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
      const uv = g.attributes.uv, pos = g.attributes.position;
      for (let i = 0; i < uv.count; i++) {
        const px = pos.getX(i), pz = pos.getZ(i);
        if (rotUV === 'roadX') uv.setXY(i, (pz - z0) / (z1 - z0), px / uvScale + uvOff);
        else if (rotUV === 'roadZ') uv.setXY(i, (px - x0) / (x1 - x0), pz / uvScale + uvOff);
        else if (rotUV === 'unit') uv.setXY(i, (px - x0) / (x1 - x0), (pz - z0) / (z1 - z0));
        else uv.setXY(i, px / uvScale, pz / uvScale);
      }
      add(mat, g);
    };
    const q = this.quad;
    const hr = ROAD / 2;
    // roads + intersections
    for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
      const x = roadX(i), z = roadZ(j);
      q(mInter, x - hr, z - hr, x + hr, z + hr, 0.01, 16, 'unit');
      if (i < NX) q(mRoad, x + hr, z - hr, roadX(i + 1) - hr, z + hr, 0.01, 16, 'roadX');
      if (j < NZ) q(mRoad, x - hr, z + hr, x + hr, roadZ(j + 1) - hr, 0.01, 16, 'roadZ');
    }
    // roads extending to the airport over the bridges and to the waterfront
    for (const j of [3, 7]) {
      const z = roadZ(j);
      q(mRoad, CITY.RIVER_X1, z - hr, roadX(0) - hr, z + hr, 0.01, 16, 'roadX');
      q(mRoad, CITY.AIRPORT_X1 + 10, z - hr, CITY.RIVER_X0, z + hr, 0.01, 16, 'roadX');
    }
    // airport access road (north-south)
    q(mRoad, CITY.AIRPORT_X1 - 6, roadZ(2), CITY.AIRPORT_X1 + 10, roadZ(8), 0.01, 16, 'roadZ');
    // blocks: sidewalk ring raised slightly; interior filled per block type later
    for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
      const x0 = roadX(i) + hr, x1 = roadX(i + 1) - hr, z0 = roadZ(j) + hr, z1 = roadZ(j + 1) - hr;
      const sw = CITY.SIDEWALK;
      q(mSide, x0, z0, x1, z0 + sw, 0.15, 4); q(mSide, x0, z1 - sw, x1, z1, 0.15, 4);
      q(mSide, x0, z0 + sw, x0 + sw, z1 - sw, 0.15, 4); q(mSide, x1 - sw, z0 + sw, x1, z1 - sw, 0.15, 4);
      this.blocks.push({ i, j, x0, x1, z0, z1, ix0: x0 + sw, ix1: x1 - sw, iz0: z0 + sw, iz1: z1 - sw });
    }
    // curb sides (vertical strips)
    this.curbs = [];
    // outer terrain: grass everywhere, then special areas
    const big = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), mGrass);
    big.geometry.attributes.uv.array.forEach((v, k, a) => { a[k] = v * 400; });
    big.position.y = -0.03;
    big.receiveShadow = true;
    // cut the grass where the river and sea are by using separate meshes instead
    this.bigGrass = big;
    // west bank park strip & east promenade
    q(mConc, roadX(NX) + hr, -HALF - 60, CITY.BEACH_X, HALF + 60, 0.02, 6);
    q(mGrass, CITY.RIVER_X1, -HALF - 60, roadX(0) - hr, HALF + 60, 0.0, 10);
    // airport apron
    q(mConc, CITY.AIRPORT_X0, -420, CITY.AIRPORT_X1, 420, 0.005, 10);
    // north edge strip under highway
    q(mConc, -HALF - 8, -HALF - 70, HALF + 8, roadZ(0) - hr, 0.005, 8);
    q(mConc, -HALF - 8, roadZ(NZ) + hr, HALF + 8, HALF + 70, 0.005, 8);

    for (const [mat, list] of quads) {
      const g = mergeGeometries(list, false);
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      scene.add(m);
    }
    this.quadAdd = add;
    this.buildSeaAndRiver(big);
    this.buildHills();
  }

  buildSeaAndRiver(big) {
    const scene = this.game.scene;
    // Grass base split into strips so the river and ocean can be open
    const mGrass = this.mats.mGrass;
    const strip = (x0, x1) => {
      const g = new THREE.PlaneGeometry(x1 - x0, 6000).rotateX(-Math.PI / 2);
      g.translate((x0 + x1) / 2, -0.03, 0);
      const uv = g.attributes.uv, pos = g.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 12, pos.getZ(i) / 12);
      const m = new THREE.Mesh(g, mGrass); m.receiveShadow = true; scene.add(m);
    };
    strip(-3000, CITY.RIVER_X0);
    strip(CITY.RIVER_X1, CITY.BEACH_X);
    // beach slope to the sea
    const sand = new THREE.PlaneGeometry(CITY.SEA_X + 80 - CITY.BEACH_X, 6000, 8, 1).rotateX(-Math.PI / 2);
    const sp = sand.attributes.position, suv = sand.attributes.uv;
    for (let i = 0; i < sp.count; i++) {
      const x = sp.getX(i) + (CITY.BEACH_X + CITY.SEA_X + 80) / 2;
      sp.setX(i, x);
      const t = Math.max(0, (x - CITY.BEACH_X - 30) / (CITY.SEA_X + 80 - CITY.BEACH_X - 30));
      sp.setY(i, -t * 4.5);
      suv.setXY(i, x / 10, sp.getZ(i) / 10);
    }
    sand.computeVertexNormals();
    const sm = new THREE.Mesh(sand, this.mats.mSand); sm.receiveShadow = true; scene.add(sm);
    // sea floor
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3d3a30, roughness: 1 }));
    floor.position.set(CITY.SEA_X + 80 + 3000, -4.5, 0); scene.add(floor);
    // river channel walls & bed
    const conc = new THREE.MeshStandardMaterial({ map: this.game.textures.ground.concrete, color: 0x9a968c, roughness: 0.95 });
    const bed = new THREE.Mesh(new THREE.BoxGeometry(CITY.RIVER_X1 - CITY.RIVER_X0, 1, 6000), new THREE.MeshStandardMaterial({ color: 0x3a3428, roughness: 1 }));
    bed.position.set((CITY.RIVER_X0 + CITY.RIVER_X1) / 2, -5.5, 0); scene.add(bed);
    for (const x of [CITY.RIVER_X0, CITY.RIVER_X1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(1.0, 5.2, 6000), conc);
      w.position.set(x, -2.55, 0); w.receiveShadow = true; scene.add(w);
    }
    this.riverLevel = -1.6;
  }

  buildHills() {
    // two headlands with tunnel portals where the highway enters
    const T = this.game.textures.ground;
    const mat = new THREE.MeshStandardMaterial({ map: T.rock, normalMap: T.rockN, roughness: 1, color: 0x8a8a78 });
    this.hillMat = mat;
    this.hills = [];
    const make = (cx, cz, rx, rz, h, portalSide) => {
      const g = new THREE.PlaneGeometry(rx * 2, rz * 2, 60, 60).rotateX(-Math.PI / 2);
      const p = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        const d = Math.sqrt((x / rx) ** 2 + (z / rz) ** 2);
        let y = h * Math.max(0, 1 - d * d) ** 0.8;
        y += (Math.sin(x * 0.05 + z * 0.03) + Math.sin(x * 0.11 - z * 0.07) * 0.5) * 6 * Math.max(0, 1 - d);
        // carve a vertical cliff where the portal is
        const wx = cx + x;
        if (portalSide * (wx - cx) < -rx * 0.55) y = -2;
        p.setY(i, y - 2);
        uv.setXY(i, x / 20, z / 20);
      }
      g.translate(cx, 0, cz);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true; m.castShadow = true;
      this.game.scene.add(m);
      this.hills.push(m);
      // portal: concrete frame and dark tunnel tube
      const px = cx - portalSide * rx * 0.55;
      const conc = new THREE.MeshStandardMaterial({ map: T.concrete, color: 0x8f8b82, roughness: 0.9 });
      const portal = new THREE.Group();
      const wallH = 30, opening = 9;
      const left = new THREE.Mesh(new THREE.BoxGeometry(3, wallH, 60), conc);
      left.position.set(0, wallH / 2, 0);
      const top = new THREE.Mesh(new THREE.BoxGeometry(3, wallH - (CITY_DECK_TOP + opening), 18), conc);
      top.position.set(0, CITY_DECK_TOP + opening + (wallH - (CITY_DECK_TOP + opening)) / 2, CITY.HIGHWAY_Z - cz);
      const wl = new THREE.Mesh(new THREE.BoxGeometry(3, wallH, 30), conc);
      wl.position.set(0, wallH / 2, CITY.HIGHWAY_Z - cz - 24);
      const wr = wl.clone(); wr.position.z = CITY.HIGHWAY_Z - cz + 24;
      portal.add(top, wl, wr);
      void left;
      portal.position.set(px, 0, cz);
      portal.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      this.game.scene.add(portal);
      // tunnel interior
      const tube = new THREE.Mesh(new THREE.BoxGeometry(160, opening, 18), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 1, side: THREE.BackSide }));
      tube.position.set(px + portalSide * 80, CITY_DECK_TOP + opening / 2, CITY.HIGHWAY_Z);
      this.game.scene.add(tube);
      // tunnel lights
      const lampMat = new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffc070, emissiveIntensity: 3 });
      for (let k = 0; k < 10; k++) {
        const l = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.15, 0.4), lampMat);
        l.position.set(px + portalSide * (6 + k * 14), CITY_DECK_TOP + opening - 0.3, CITY.HIGHWAY_Z);
        this.game.scene.add(l);
      }
      const road = new THREE.Mesh(new THREE.BoxGeometry(160, 0.2, 18), this.mats.mAsph);
      road.position.set(px + portalSide * 80, CITY_DECK_TOP - 0.1, CITY.HIGHWAY_Z);
      this.game.scene.add(road);
      this.tunnelEnds = this.tunnelEnds || [];
      this.tunnelEnds.push(px + portalSide * 150);
      return m;
    };
    make(CITY.HIGHWAY_X0 - 60, CITY.HIGHWAY_Z, 180, 220, 70, -1);
    make(CITY.HIGHWAY_X1 + 90, CITY.HIGHWAY_Z - 20, 200, 180, 80, 1);
  }

  // ---------------------------------------------------------------- road graph
  buildRoadGraph() {
    const nodes = this.nodes;
    this.nodeAt = (i, j) => nodes[i * (NZ + 1) + j];
    for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
      nodes.push({ id: nodes.length, i, j, x: roadX(i), z: roadZ(j), links: [], blocked: false });
    }
    for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
      const n = this.nodeAt(i, j);
      if (i > 0) n.links.push(this.nodeAt(i - 1, j));
      if (i < NX) n.links.push(this.nodeAt(i + 1, j));
      if (j > 0) n.links.push(this.nodeAt(i, j - 1));
      if (j < NZ) n.links.push(this.nodeAt(i, j + 1));
    }
    // airport spur over the bridges
    const ax = CITY.AIRPORT_X1 + 2;
    const a3 = { id: nodes.length, i: -1, j: 3, x: ax, z: roadZ(3), links: [], blocked: false, bridge: true }; nodes.push(a3);
    const a7 = { id: nodes.length, i: -1, j: 7, x: ax, z: roadZ(7), links: [], blocked: false, bridge: true }; nodes.push(a7);
    a3.links.push(this.nodeAt(0, 3), a7); a7.links.push(this.nodeAt(0, 7), a3);
    this.nodeAt(0, 3).links.push(a3); this.nodeAt(0, 7).links.push(a7);
    this.airportNodes = [a3, a7];
  }

  nearestNode(p) {
    let best = null, bd = Infinity;
    for (const n of this.nodes) {
      const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  // ---------------------------------------------------------------- districts
  districtOf(i, j) {
    const key = `${i},${j}`;
    const special = {
      '2,5': 'park', '8,2': 'park', '5,9': 'park', '6,6': 'plaza',
      '6,8': 'parking', '3,2': 'parking', '7,3': 'construction',
      '3,5': 'gas', '8,7': 'gas', '9,5': 'mall', '1,5': 'mall',
    };
    if (special[key]) return special[key];
    const d = Math.max(Math.abs(i - 5), Math.abs(j - 5));
    if (d <= 1) return 'downtown';
    if (d === 2) return 'commercial';
    if (i <= 3 && j >= 7) return 'industrial';
    if (i <= 3 && j <= 3) return 'apartments';
    if (i >= 7 && j <= 3) return 'houses';
    if (i >= 7 && j >= 7) return 'apartments';
    if (j >= 8) return 'houses';
    return 'apartments';
  }

  buildBlocks() {
    for (const b of this.blocks) {
      const d = this.districtOf(b.i, b.j);
      b.district = d;
      const fn = this['block_' + d];
      fn.call(this, b);
    }
  }

  addBuilding(o) {
    return this.game.buildings.add(o);
  }

  // generic rectangular building helper: x,z are min corner on ground
  rectBuilding(x, z, nx, nz, ny, cell, style, opts = {}) {
    const n = nx * ny * nz;
    const mask = new Uint8Array(n).fill(1);
    const idx = (a, b, c) => a + nx * (b + ny * c);
    if (opts.setbacks) {
      for (const [fromY, inset] of opts.setbacks) {
        for (let y = fromY; y < ny; y++) for (let c = 0; c < nz; c++) for (let a = 0; a < nx; a++) {
          if (a < inset || c < inset || a >= nx - inset || c >= nz - inset) mask[idx(a, y, c)] = 0;
        }
      }
    }
    if (opts.courtyard && nx > 3 && nz > 3) {
      for (let y = 1; y < ny; y++) for (let c = 1; c < nz - 1; c++) for (let a = 1; a < nx - 1; a++) mask[idx(a, y, c)] = 0;
    }
    if (opts.lshape) {
      for (let y = 0; y < ny; y++) for (let c = Math.ceil(nz / 2); c < nz; c++) for (let a = Math.ceil(nx / 2); a < nx; a++) mask[idx(a, y, c)] = 0;
    }
    const s = this.addBuilding({
      name: opts.name || 'Building', origin: new THREE.Vector3(x, opts.y || 0, z), cell, nx, ny, nz, mask, style,
      styleFn: opts.styleFn, groundFloor: opts.groundFloor ?? false, seed: Math.floor(this.R() * 1000), batchKey: opts.batchKey,
      kind: opts.kind || 'building', span: opts.span ?? 2,
    });
    return s;
  }

  block_downtown(b) {
    const W = b.ix1 - b.ix0, D = b.iz1 - b.iz0;
    const key = `b${b.i},${b.j}`;
    const variant = Math.floor(this.R() * 3);
    const cell = new THREE.Vector3(6, 3.6, 6);
    const style = this.pick([STYLE.GLASS, STYLE.DARKGLASS, STYLE.GLASS, STYLE.OFFICE]);
    const names = ['Meridian Tower', 'Apex Center', 'Helix Plaza', 'Crown Financial', 'Vantage Point', 'Obsidian Spire', 'Nova Exchange', 'Harbor Trust'];
    if (variant === 0) {
      // one supertall tower with setbacks + plaza
      const fl = Math.floor(this.rand(30, 46));
      const s = this.rectBuilding(b.ix0 + 14, b.iz0 + 14, 6, 6, fl, cell, style, {
        setbacks: [[Math.floor(fl * 0.6), 1], [Math.floor(fl * 0.85), 2]], groundFloor: true, name: this.pick(names), batchKey: key,
      });
      this.addSpire(s);
      this.plazaTrees(b, 6);
    } else if (variant === 1) {
      // twin towers
      for (const [ox, oz] of [[4, 4], [W - 28, D - 28]]) {
        const fl = Math.floor(this.rand(18, 32));
        const s = this.rectBuilding(b.ix0 + ox, b.iz0 + oz, 4, 4, fl, cell, this.pick([STYLE.GLASS, STYLE.DARKGLASS]), {
          setbacks: [[Math.floor(fl * 0.8), 1]], groundFloor: true, name: this.pick(names), batchKey: key,
        });
        if (this.R() < 0.5) this.addSpire(s);
      }
      this.plazaTrees(b, 4);
    } else {
      // tower rising from a podium mall, one connected structure
      const fl = Math.floor(this.rand(22, 36));
      const nx = 10, nz = 10, ny = 3 + fl;
      const mask = new Uint8Array(nx * ny * nz);
      const idx = (a, b2, c) => a + nx * (b2 + ny * c);
      for (let y = 0; y < ny; y++) for (let c = 0; c < nz; c++) for (let a = 0; a < nx; a++) {
        if (y < 3) { mask[idx(a, y, c)] = 1; continue; }
        const inset = y > 3 + fl * 0.75 ? 3 : 2;
        if (a >= inset && c >= inset && a < nx - inset && c < nz - inset) mask[idx(a, y, c)] = 1;
      }
      const s = this.addBuilding({
        name: this.pick(names), origin: new THREE.Vector3(b.ix0 + 2, 0, b.iz0 + 2), cell, nx, ny, nz, mask, style,
        styleFn: (x, y) => (y < 3 ? STYLE.MALL : style), groundFloor: true, seed: Math.floor(this.R() * 1000), batchKey: key,
      });
      if (this.R() < 0.6) this.addSpire(s);
    }
  }

  addSpire(s) {
    // antenna attachment on top
    const top = s.origin.y + s.ny * s.cell.y;
    const cx = s.center.x, cz = s.center.z;
    const g = new THREE.CylinderGeometry(0.25, 0.6, 22, 8).translate(0, 11, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.9, roughness: 0.3 });
    const m = new THREE.Mesh(g, mat);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshStandardMaterial({ color: 0xff2020, emissive: 0xff1010, emissiveIntensity: 4 }));
    tip.position.y = 22;
    m.add(tip);
    m.position.set(cx, top, cz);
    m.castShadow = true;
    this.game.scene.add(m);
    // supporting cells: alive top-centre cells
    const cells = [];
    for (let y = s.ny - 1; y >= 0 && !cells.length; y--) {
      for (let z = 0; z < s.nz; z++) for (let x = 0; x < s.nx; x++) {
        const i = s.idx(x, y, z);
        if (s.mask[i]) cells.push(i);
      }
      if (cells.length) {
        m.position.y = s.origin.y + (y + 1) * s.cell.y;
      }
    }
    this.game.attachments.add(s, m, cells, new THREE.Vector3(0.6, 11, 0.6), new THREE.Vector3(0, 11, 0));
  }

  plazaTrees(b, n) {
    for (let k = 0; k < n; k++) {
      const edge = k % 4;
      const t = this.rand(0.15, 0.85);
      const x = edge < 2 ? b.ix0 + (b.ix1 - b.ix0) * t : (edge === 2 ? b.ix0 + 2 : b.ix1 - 2);
      const z = edge >= 2 ? b.iz0 + (b.iz1 - b.iz0) * t : (edge === 0 ? b.iz0 + 2 : b.iz1 - 2);
      this.props.push({ type: 'tree', x, y: 0.15, z, rot: this.rand(0, 6.28), scale: this.rand(0.7, 1.0) });
    }
    this.quad(this.mats.mConc, b.ix0, b.iz0, b.ix1, b.iz1, 0.14, 6);
  }

  block_commercial(b) {
    const key = `b${b.i},${b.j}`;
    this.quad(this.mats.mConc, b.ix0, b.iz0, b.ix1, b.iz1, 0.14, 6);
    const cell = new THREE.Vector3(4, 3.6, 4);
    const lots = [[0, 0], [32, 0], [0, 32], [32, 32]];
    const names = ['Office Block', 'Corporate HQ', 'Tech Campus', 'Insurance House', 'Law Offices', 'Media Center'];
    for (const [ox, oz] of lots) {
      if (this.R() < 0.12) { this.props.push({ type: 'tree', x: b.ix0 + ox + 16, y: 0.15, z: b.iz0 + oz + 16, rot: 0, scale: 1 }); continue; }
      const fl = Math.floor(this.rand(8, 20));
      const st = this.pick([STYLE.OFFICE, STYLE.OFFICE, STYLE.GLASS, STYLE.PANEL, STYLE.DARKGLASS]);
      const n = this.R() < 0.5 ? 6 : 5;
      this.rectBuilding(b.ix0 + ox + 2 + (6 - n) * 2, b.iz0 + oz + 2 + (6 - n) * 2, n, n, fl, cell, st, {
        groundFloor: true, name: this.pick(names), batchKey: key, setbacks: this.R() < 0.4 ? [[fl - 3, 1]] : null,
      });
    }
  }

  block_apartments(b) {
    const key = `b${b.i},${b.j}`;
    this.quad(this.mats.mGrass, b.ix0, b.iz0, b.ix1, b.iz1, 0.12, 10);
    const cell = new THREE.Vector3(4, 3.2, 4);
    const st = this.pick([STYLE.BRICK, STYLE.PANEL, STYLE.BRICK]);
    const fl = Math.floor(this.rand(5, 10));
    if (this.R() < 0.5) {
      // perimeter block with courtyard
      this.rectBuilding(b.ix0 + 2, b.iz0 + 2, 15, 15, fl, cell, st, { courtyard: true, groundFloor: true, name: 'Apartment Block', batchKey: key });
      this.props.push({ type: 'tree', x: (b.ix0 + b.ix1) / 2, y: 0.12, z: (b.iz0 + b.iz1) / 2, rot: 0, scale: 1.1 });
    } else {
      this.rectBuilding(b.ix0 + 2, b.iz0 + 2, 6, 14, fl, cell, st, { groundFloor: true, name: 'Residences', batchKey: key });
      this.rectBuilding(b.ix0 + 38, b.iz0 + 2, 6, 14, Math.max(4, fl - 2), cell, st, { groundFloor: true, name: 'Residences', batchKey: key, lshape: false });
      for (let k = 0; k < 4; k++) this.props.push({ type: this.R() < 0.5 ? 'tree' : 'pine', x: b.ix0 + 32, y: 0.12, z: b.iz0 + 8 + k * 14, rot: this.rand(0, 6), scale: this.rand(0.7, 1) });
      this.props.push({ type: 'dumpster', x: b.ix0 + 30, y: 0.12, z: b.iz1 - 3, rot: 0 });
    }
  }

  block_houses(b) {
    const key = `b${b.i},${b.j}`;
    this.quad(this.mats.mGrass, b.ix0, b.iz0, b.ix1, b.iz1, 0.12, 10);
    const cell = new THREE.Vector3(4, 3.0, 4);
    for (let gx = 0; gx < 3; gx++) for (let gz = 0; gz < 3; gz++) {
      if (gx === 1 && gz === 1) { this.props.push({ type: 'tree', x: b.ix0 + 32, y: 0.12, z: b.iz0 + 32, rot: 0, scale: 1.2 }); continue; }
      const x = b.ix0 + 3 + gx * 21, z = b.iz0 + 3 + gz * 21;
      const nx = this.R() < 0.5 ? 3 : 2, nz = 2;
      const s = this.rectBuilding(x, z, nx, nz, 2, cell, STYLE.SIDING, { name: 'House', batchKey: key });
      this.addHouseRoof(s);
      if (this.R() < 0.6) this.props.push({ type: this.R() < 0.5 ? 'tree' : 'pine', x: x + 16, y: 0.12, z: z + 14, rot: this.rand(0, 6), scale: this.rand(0.6, 0.9) });
      if (this.R() < 0.5) this.parked.push({ type: this.pick(['sedan', 'sedan', 'taxi']), x: x + 4, z: z + 12.5, rot: Math.PI / 2 });
    }
  }

  addHouseRoof(s) {
    const w = s.nx * s.cell.x + 0.8, d = s.nz * s.cell.z + 0.8, h = 2.6;
    const shape = new THREE.Shape();
    shape.moveTo(-d / 2, 0); shape.lineTo(d / 2, 0); shape.lineTo(0, h); shape.lineTo(-d / 2, 0);
    const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
    g.translate(0, 0, -w / 2);
    g.rotateY(Math.PI / 2);
    // remap UVs to world-ish scale
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 4, uv.getY(i) / 4);
    if (!this.roofMat) {
      this.roofMat = new THREE.MeshStandardMaterial({ map: makeRoofTex(this.game.textures.atlas.albedo), roughness: 0.85, color: 0xffffff });
    }
    const m = new THREE.Mesh(g, this.roofMat);
    m.position.set(s.center.x, s.origin.y + s.ny * s.cell.y, s.center.z);
    m.castShadow = true; m.receiveShadow = true;
    this.game.scene.add(m);
    const cells = [];
    for (let z = 0; z < s.nz; z++) for (let x = 0; x < s.nx; x++) cells.push(s.idx(x, s.ny - 1, z));
    this.game.attachments.add(s, m, cells, new THREE.Vector3(w / 2, h / 2, d / 2), new THREE.Vector3(0, h / 2, 0), 0.5);
  }

  block_industrial(b) {
    const key = `b${b.i},${b.j}`;
    this.quad(this.mats.mConc, b.ix0, b.iz0, b.ix1, b.iz1, 0.12, 8);
    const cell = new THREE.Vector3(6, 5, 6);
    if (this.R() < 0.55) {
      // factory hall + chimney + tanks
      this.rectBuilding(b.ix0 + 2, b.iz0 + 2, 7, 5, 2, cell, STYLE.INDUSTRIAL, { name: 'Factory', batchKey: key });
      const ch = this.rectBuilding(b.ix0 + 50, b.iz0 + 6, 1, 1, 14, new THREE.Vector3(3.2, 3.5, 3.2), STYLE.BRICK, { name: 'Chimney', batchKey: key, span: 0 });
      void ch;
      this.rectBuilding(b.ix0 + 2, b.iz0 + 40, 4, 3, 3, new THREE.Vector3(5, 4, 5), STYLE.CONCRETE, { name: 'Plant Office', batchKey: key });
      for (let k = 0; k < 3; k++) this.props.push({ type: 'barrel', x: b.ix0 + 34 + k * 1.4, y: 0.12, z: b.iz0 + 44, rot: 0 });
      for (let k = 0; k < 2; k++) this.props.push({ type: 'container', x: b.ix0 + 44, y: 0.12, z: b.iz0 + 38 + k * 7, rot: Math.PI / 2 });
    } else {
      // warehouses + container yard
      this.rectBuilding(b.ix0 + 2, b.iz0 + 2, 10, 4, 2, new THREE.Vector3(6, 4.5, 6), STYLE.INDUSTRIAL, { name: 'Warehouse', batchKey: key });
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
        this.props.push({ type: 'container', x: b.ix0 + 8 + c * 14, y: 0.12, z: b.iz0 + 36 + r * 8, rot: Math.PI / 2 });
      }
      this.parked.push({ type: 'truck', x: b.ix0 + 50, z: b.iz0 + 30, rot: Math.PI / 2 });
    }
  }

  block_park(b) {
    this.quad(this.mats.mGrass, b.ix0, b.iz0, b.ix1, b.iz1, 0.1, 10);
    // paths
    const cx = (b.ix0 + b.ix1) / 2, cz = (b.iz0 + b.iz1) / 2;
    this.quad(this.mats.mConc, b.ix0, cz - 2, b.ix1, cz + 2, 0.12, 4);
    this.quad(this.mats.mConc, cx - 2, b.iz0, cx + 2, b.iz1, 0.12, 4);
    // pond
    const pond = new THREE.Mesh(new THREE.CircleGeometry(9, 32).rotateX(-Math.PI / 2), this.game.waterMaterial);
    pond.position.set(cx + 16, 0.16, cz + 16);
    this.game.scene.add(pond);
    for (let k = 0; k < 26; k++) {
      const x = this.rand(b.ix0 + 3, b.ix1 - 3), z = this.rand(b.iz0 + 3, b.iz1 - 3);
      if (Math.abs(x - cx) < 4 || Math.abs(z - cz) < 4) continue;
      if ((x - cx - 16) ** 2 + (z - cz - 16) ** 2 < 130) continue;
      this.props.push({ type: this.R() < 0.6 ? 'tree' : 'pine', x, y: 0.1, z, rot: this.rand(0, 6.28), scale: this.rand(0.7, 1.25) });
    }
    for (let k = 0; k < 6; k++) this.props.push({ type: 'bench', x: cx + (k % 2 ? 4 : -4), y: 0.12, z: b.iz0 + 8 + k * 9, rot: k % 2 ? -Math.PI / 2 : Math.PI / 2 });
  }

  block_plaza(b) {
    this.quad(this.mats.mConc, b.ix0, b.iz0, b.ix1, b.iz1, 0.14, 6);
    const cx = (b.ix0 + b.ix1) / 2, cz = (b.iz0 + b.iz1) / 2;
    // monument tower in the middle (destructible)
    this.rectBuilding(cx - 3, cz - 3, 2, 2, 12, new THREE.Vector3(3, 4, 3), STYLE.CONCRETE, { name: 'Monument', batchKey: `b${b.i},${b.j}`, span: 0 });
    const fountain = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 0.6, 40), this.game.waterMaterial);
    fountain.position.set(cx, 0.3, cz);
    this.game.scene.add(fountain);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      this.props.push({ type: 'tree', x: cx + Math.cos(a) * 24, y: 0.14, z: cz + Math.sin(a) * 24, rot: a, scale: 0.85 });
      if (k % 3 === 0) this.props.push({ type: 'bench', x: cx + Math.cos(a + 0.26) * 18, y: 0.14, z: cz + Math.sin(a + 0.26) * 18, rot: -a });
    }
  }

  block_parking(b) {
    this.quad(this.mats.mPark, b.ix0, b.iz0, b.ix1, b.iz1, 0.11, 16, false);
    for (let r = 0; r < 5; r++) for (let c = 0; c < 12; c++) {
      if (this.R() < 0.3) continue;
      this.parked.push({ type: this.pick(['sedan', 'sedan', 'sedan', 'taxi', 'police', 'truck']), x: b.ix0 + 4 + c * 5, z: b.iz0 + 6 + r * 13, rot: r % 2 ? 0 : Math.PI });
    }
    // multi-storey parking structure on half of some lots
    if (b.i === 3) this.rectBuilding(b.ix0 + 34, b.iz0 + 2, 3, 7, 4, new THREE.Vector3(8, 3.2, 8), STYLE.CONCRETE, { name: 'Parking Garage', batchKey: `b${b.i},${b.j}`, span: 1 });
  }

  block_construction(b) {
    const key = `b${b.i},${b.j}`;
    this.quad(this.mats.mConc, b.ix0, b.iz0, b.ix1, b.iz1, 0.12, 6);
    // half-built frame: sparse mask (columns + slabs)
    const nx = 6, nz = 6, ny = 9;
    const mask = new Uint8Array(nx * ny * nz);
    const idx = (x, y, z) => x + nx * (y + ny * z);
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const col = (x % 2 === 0 || x === nx - 1) && (z % 2 === 0 || z === nz - 1);
      const slab = y % 3 === 2 && y < 7;
      if (col || slab) mask[idx(x, y, z)] = 1;
    }
    this.addBuilding({ name: 'Construction Frame', origin: new THREE.Vector3(b.ix0 + 4, 0, b.iz0 + 4), cell: new THREE.Vector3(4, 3.4, 4), nx, ny, nz, mask, style: STYLE.CONCRETE, batchKey: key, span: 2 });
    // tower crane as a slender structure
    const crane = new Uint8Array(1 * 16 * 1).fill(1);
    this.addBuilding({ name: 'Tower Crane', origin: new THREE.Vector3(b.ix0 + 44, 0, b.iz0 + 30), cell: new THREE.Vector3(2.2, 3.5, 2.2), nx: 1, ny: 16, nz: 1, mask: crane, style: STYLE.HANGAR, batchKey: key, span: 0 });
    const jibMat = new THREE.MeshStandardMaterial({ color: 0xe0b020, metalness: 0.6, roughness: 0.5 });
    const jib = new THREE.Mesh(new THREE.BoxGeometry(40, 1.6, 1.6), jibMat);
    jib.position.set(b.ix0 + 44 + 1.1 - 10, 56 + 0.8, b.iz0 + 30 + 1.1);
    jib.castShadow = true;
    this.game.scene.add(jib);
    const s = this.game.buildings.structures[this.game.buildings.structures.length - 1];
    this.game.attachments.add(s, jib, [s.idx(0, 15, 0)], new THREE.Vector3(20, 0.8, 0.8), new THREE.Vector3(0, 0, 0));
    for (let k = 0; k < 10; k++) this.props.push({ type: 'cone', x: b.ix0 + 2 + k * 6, y: 0.12, z: b.iz1 - 2, rot: 0 });
    for (let k = 0; k < 4; k++) this.props.push({ type: 'barrier', x: b.ix1 - 2, y: 0.12, z: b.iz0 + 8 + k * 6, rot: 0 });
    this.props.push({ type: 'crate', x: b.ix0 + 34, y: 0.12, z: b.iz0 + 50, rot: 0.3 });
    this.props.push({ type: 'crate', x: b.ix0 + 36, y: 0.12, z: b.iz0 + 52, rot: 0.1 });
    this.constructionSite = new THREE.Vector3(b.ix0 + 30, 0, b.iz0 + 40);
    this.parked.push({ type: 'truck', x: b.ix0 + 52, z: b.iz0 + 10, rot: 0 });
  }

  block_gas(b) {
    const key = `b${b.i},${b.j}`;
    this.quad(this.mats.mConc, b.ix0, b.iz0, b.ix1, b.iz1, 0.12, 6);
    // shop
    this.rectBuilding(b.ix0 + 4, b.iz0 + 4, 4, 3, 1, new THREE.Vector3(5, 4.2, 5), STYLE.MALL, { groundFloor: true, name: 'Gas Station Shop', batchKey: key });
    // canopy: corner columns + roof deck
    const nx = 3, nz = 3, ny = 7;
    const mask = new Uint8Array(nx * ny * nz);
    const idx = (x, y, z) => x + nx * (y + ny * z);
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      if (y === ny - 1) mask[idx(x, y, z)] = 1;
      else if ((x === 0 || x === 2) && (z === 0 || z === 2)) mask[idx(x, y, z)] = 1;
    }
    const cs = this.addBuilding({ name: 'Fuel Canopy', origin: new THREE.Vector3(b.ix0 + 28, 0, b.iz0 + 24), cell: new THREE.Vector3(8, 0.8, 8), nx, ny, nz, mask, style: STYLE.MALL, batchKey: key, span: 2 });
    cs.cellScaleFn = (x, y, z) => (y < ny - 1 ? [0.08, 1, 0.08] : [1, 1, 1]);
    for (let k = 0; k < 2; k++) for (let m = 0; m < 2; m++) this.props.push({ type: 'gaspump', x: b.ix0 + 36 + k * 8, y: 0.12, z: b.iz0 + 32 + m * 8, rot: 0 });
    this.props.push({ type: 'dumpster', x: b.ix0 + 6, y: 0.12, z: b.iz0 + 22, rot: 0 });
    this.parked.push({ type: 'sedan', x: b.ix0 + 33, z: b.iz0 + 36, rot: 0 });
    this.gasStations = this.gasStations || [];
    this.gasStations.push(new THREE.Vector3(b.ix0 + 40, 0, b.iz0 + 36));
  }

  block_mall(b) {
    const key = `b${b.i},${b.j}`;
    this.quad(this.mats.mPark, b.ix0, b.iz0, b.ix1, b.iz1, 0.11, 16);
    this.rectBuilding(b.ix0 + 2, b.iz0 + 2, 7, 5, 3, new THREE.Vector3(8, 5, 8), STYLE.MALL, { groundFloor: true, name: 'Shopping Mall', batchKey: key });
    for (let c = 0; c < 10; c++) if (this.R() < 0.7) this.parked.push({ type: this.pick(['sedan', 'taxi', 'sedan']), x: b.ix0 + 5 + c * 5.5, z: b.iz0 + 52, rot: Math.PI });
  }

  // ---------------------------------------------------------------- highway (elevated, destructible)
  buildHighway() {
    const z0 = CITY.HIGHWAY_Z - 7;
    const cell = new THREE.Vector3(8, 1.25, 7);
    const ny = 8;
    const x0 = CITY.HIGHWAY_X0 + 120, x1 = CITY.HIGHWAY_X1 - 20;
    const segLen = 4 * cell.x;
    let k = 0;
    for (let x = x0; x < x1; x += segLen, k++) {
      const nx = 4, nz = 2;
      const mask = new Uint8Array(nx * ny * nz);
      const anchors = new Uint8Array(nx * ny * nz);
      const idx = (a, b, c) => a + nx * (b + ny * c);
      for (let c = 0; c < nz; c++) for (let a = 0; a < nx; a++) {
        mask[idx(a, ny - 1, c)] = 1;
        if (a === 1) for (let b = 0; b < ny - 1; b++) mask[idx(a, b, c)] = 1;
        if (a === 1) anchors[idx(a, 0, c)] = 1;
      }
      const s = this.addBuilding({
        name: 'Highway Overpass', kind: 'bridge', origin: new THREE.Vector3(x, 0, z0), cell, nx, ny, nz, mask, anchors,
        style: STYLE.CONCRETE, roofDeck: true, batchKey: 'highway' + Math.floor(k / 8), span: 2,
      });
      s.cellScaleFn = (a, b) => (b < ny - 1 ? [0.28, 1, 0.3] : [1, 1, 1]);
      s.city = true;
    }
    this.highway = { z: CITY.HIGHWAY_Z, y: ny * cell.y, x0: CITY.HIGHWAY_X0 - 160, x1: CITY.HIGHWAY_X1 + 160, deckX0: x0, deckX1: x1 };
    // guard rails as thin attached meshes would be heavy; draw continuous rail meshes on ground instead
    // ramps on ground at the tunnel portals are hidden inside the hill
    // non-destructible approach decks inside tunnels/hill side
    const mat = new THREE.MeshStandardMaterial({ map: this.game.textures.ground.asphalt, roughness: 0.85 });
    for (const [a, b2] of [[CITY.HIGHWAY_X0 - 40, x0], [x1, CITY.HIGHWAY_X1 + 70]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(b2 - a, ny * cell.y, 14), new THREE.MeshStandardMaterial({ map: this.game.textures.ground.concrete, color: 0x8c887f, roughness: 0.95 }));
      m.position.set((a + b2) / 2, ny * cell.y / 2 - 0.01, CITY.HIGHWAY_Z);
      m.castShadow = true; m.receiveShadow = true;
      this.game.scene.add(m);
      const top = new THREE.Mesh(new THREE.PlaneGeometry(b2 - a, 14).rotateX(-Math.PI / 2), mat);
      top.position.set((a + b2) / 2, ny * cell.y + 0.01, CITY.HIGHWAY_Z);
      top.receiveShadow = true;
      this.game.scene.add(top);
      this.staticBoxes = this.staticBoxes || [];
      this.staticBoxes.push({ pos: m.position.clone(), half: new THREE.Vector3((b2 - a) / 2, ny * cell.y / 2, 7) });
    }
  }

  buildRiverBridges() {
    for (const j of [3, 7]) {
      const z = roadZ(j) - 8;
      const nx = 8, ny = 4, nz = 2;
      const cell = new THREE.Vector3((CITY.RIVER_X1 - CITY.RIVER_X0) / nx, 1.2, 8);
      const mask = new Uint8Array(nx * ny * nz);
      const anchors = new Uint8Array(nx * ny * nz);
      const idx = (a, b, c) => a + nx * (b + ny * c);
      for (let c = 0; c < nz; c++) for (let a = 0; a < nx; a++) {
        mask[idx(a, ny - 1, c)] = 1;
        if (a === 0 || a === nx - 1) anchors[idx(a, ny - 1, c)] = 1;
        if (a === 2 || a === 5) { for (let b = 0; b < ny - 1; b++) mask[idx(a, b, c)] = 1; anchors[idx(a, 0, c)] = 1; }
      }
      const s = this.addBuilding({
        name: 'River Bridge', kind: 'bridge', origin: new THREE.Vector3(CITY.RIVER_X0, -4.8, z), cell, nx, ny, nz, mask, anchors,
        style: STYLE.CONCRETE, roofDeck: true, batchKey: 'bridge' + j, span: 2,
      });
      s.cellScaleFn = (a, b) => (b < ny - 1 ? [0.35, 1, 0.4] : [1, 1, 1]);
    }
  }

  buildAirport() {
    const key = 'airport';
    const rx = -880;
    this.quad(this.mats.mRunway, rx - 25, -400, rx + 25, 400, 0.02, 40, 'roadZ');
    this.quad(this.mats.mAsph, rx + 25, -300, rx + 60, 300, 0.015, 10);
    // terminal
    this.rectBuilding(CITY.AIRPORT_X1 - 60, -110, 6, 22, 3, new THREE.Vector3(8, 5, 10), STYLE.TERMINAL, { name: 'Airport Terminal', batchKey: key });
    // control tower: shaft + cab
    const nx = 3, nz = 3, ny = 16;
    const mask = new Uint8Array(nx * ny * nz);
    const idx = (a, b, c) => a + nx * (b + ny * c);
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      if (y < ny - 3) { if (x === 1 && z === 1) mask[idx(x, y, z)] = 1; }
      else mask[idx(x, y, z)] = 1;
    }
    this.addBuilding({ name: 'Control Tower', origin: new THREE.Vector3(CITY.AIRPORT_X1 - 90, 0, 150), cell: new THREE.Vector3(4, 3.6, 4), nx, ny, nz, mask, style: STYLE.CONCRETE, batchKey: key, span: 1,
      styleFn: (x, y) => (y >= ny - 3 ? STYLE.TERMINAL : STYLE.CONCRETE) });
    // hangars
    for (let k = 0; k < 3; k++) {
      this.rectBuilding(CITY.AIRPORT_X1 - 160, -360 + k * 70, 6, 6, 3, new THREE.Vector3(8, 5, 8), STYLE.HANGAR, { name: 'Hangar', batchKey: key });
    }
    // parked airliners
    this.planes = [];
    for (let k = 0; k < 4; k++) this.props.push({ type: 'airplane', x: CITY.AIRPORT_X1 - 110, y: 0, z: -70 + k * 55, rot: -Math.PI / 2 });
    this.props.push({ type: 'airplane', x: rx + 42, y: 0, z: 260, rot: Math.PI });
    for (let k = 0; k < 6; k++) this.parked.push({ type: 'bus', x: CITY.AIRPORT_X1 - 20, z: -100 + k * 18, rot: 0 });
  }

  buildWaterfront() {
    // harbour warehouses and promenade along the beach
    const key = 'waterfront';
    for (let k = 0; k < 4; k++) {
      this.rectBuilding(roadX(NX) + 14, -380 + k * 210, 2, 6, 3, new THREE.Vector3(5, 4, 6), this.pick([STYLE.PANEL, STYLE.BRICK, STYLE.MALL]), { groundFloor: true, name: 'Seafront Hotel', batchKey: key });
    }
    for (let k = 0; k < 18; k++) {
      this.props.push({ type: 'tree', x: CITY.BEACH_X - 4, y: 0.02, z: -440 + k * 50, rot: this.rand(0, 6), scale: 0.8 });
      if (k % 2) this.props.push({ type: 'bench', x: CITY.BEACH_X - 8, y: 0.02, z: -440 + k * 50 + 10, rot: -Math.PI / 2 });
    }
    // pier
    const pier = new THREE.Mesh(new THREE.BoxGeometry(160, 1, 12), new THREE.MeshStandardMaterial({ color: 0x6b5a45, roughness: 0.9 }));
    pier.position.set(CITY.SEA_X + 40, 0.2, 120); pier.castShadow = true; pier.receiveShadow = true;
    this.game.scene.add(pier);
    this.staticBoxes = this.staticBoxes || [];
    this.staticBoxes.push({ pos: pier.position.clone(), half: new THREE.Vector3(80, 0.5, 6) });
    for (let k = 0; k < 6; k++) this.props.push({ type: 'container', x: CITY.SEA_X + 10 + k * 14, y: 0.7, z: 120, rot: 0 });
  }

  // ---------------------------------------------------------------- street furniture
  buildStreetProps() {
    const hr = ROAD / 2;
    // streetlights along both sides of each road segment
    for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
      const x = roadX(i), z = roadZ(j);
      if (i < NX) {
        for (const t of [0.3, 0.7]) {
          const px = x + (roadX(i + 1) - x) * t;
          this.props.push({ type: 'streetlight', x: px, y: 0.15, z: z - hr - 1.2, rot: Math.PI });
          this.props.push({ type: 'streetlight', x: px + 10, y: 0.15, z: z + hr + 1.2, rot: 0 });
        }
      }
      if (j < NZ) {
        for (const t of [0.3, 0.7]) {
          const pz = z + (roadZ(j + 1) - z) * t;
          this.props.push({ type: 'streetlight', x: x - hr - 1.2, y: 0.15, z: pz, rot: Math.PI / 2 });
          this.props.push({ type: 'streetlight', x: x + hr + 1.2, y: 0.15, z: pz + 10, rot: -Math.PI / 2 });
        }
      }
      // traffic lights downtown & commercial
      const dc = Math.max(Math.abs(i - 5.5), Math.abs(j - 5.5));
      if (dc < 3.5) {
        this.props.push({ type: 'trafficlight', x: x - hr - 0.8, y: 0.15, z: z - hr - 0.8, rot: 0 });
        this.props.push({ type: 'trafficlight', x: x + hr + 0.8, y: 0.15, z: z + hr + 0.8, rot: Math.PI });
      }
      if (this.R() < 0.35) this.props.push({ type: 'hydrant', x: x + hr + 1.5, y: 0.15, z: z - hr - 3, rot: 0 });
    }
    // trees along residential sidewalks
    for (const b of this.blocks) {
      if (b.district === 'houses' || b.district === 'apartments') {
        for (let k = 0; k < 4; k++) {
          this.props.push({ type: 'tree', x: b.x0 + 10 + k * 17, y: 0.15, z: b.z0 + 2, rot: this.rand(0, 6), scale: this.rand(0.6, 0.85) });
          this.props.push({ type: 'tree', x: b.x0 + 10 + k * 17, y: 0.15, z: b.z1 - 2, rot: this.rand(0, 6), scale: this.rand(0.6, 0.85) });
        }
      }
    }
    // street parking along some avenues
    for (let i = 1; i < NX; i += 2) for (let j = 0; j < NZ; j++) {
      const x = roadX(i);
      for (let k = 0; k < 6; k++) {
        if (this.R() < 0.55) continue;
        this.parked.push({ type: this.pick(['sedan', 'sedan', 'taxi']), x: x + hr - 1.3, z: roadZ(j) + 18 + k * 9, rot: 0 });
      }
    }
  }

  // ---------------------------------------------------------------- physics colliders for static world
  buildColliders() {
    const world = this.game.physics.world;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const owner = { type: 'ground' };
    const box = (cx, cy, cz, hx, hy, hz, rot) => {
      const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setFriction(0.9)
        .setCollisionGroups(groups(GROUP.STATIC, 0xffff));
      if (rot) d.setRotation(rot);
      const c = world.createCollider(d, body);
      this.game.physics.register(c, owner);
    };
    const big = 3000;
    // west of river
    box((CITY.RIVER_X0 - 3000) / 2, -2, 0, (CITY.RIVER_X0 + 3000) / 2, 2, big);
    box((CITY.RIVER_X1 + CITY.BEACH_X + 30) / 2, -2, 0, (CITY.BEACH_X + 30 - CITY.RIVER_X1) / 2, 2, big);
    // river bed
    box((CITY.RIVER_X0 + CITY.RIVER_X1) / 2, -6, 0, (CITY.RIVER_X1 - CITY.RIVER_X0) / 2, 1, big);
    // beach slope
    const x0 = CITY.BEACH_X + 30, x1 = CITY.SEA_X + 80;
    const ang = Math.atan2(4.5, x1 - x0);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -ang);
    const len = Math.hypot(x1 - x0, 4.5) / 2;
    box((x0 + x1) / 2 + Math.sin(ang) * 2, -2.25 - Math.cos(ang) * 2, 0, len, 2, big, { x: q.x, y: q.y, z: q.z, w: q.w });
    // sea floor
    box(x1 + 3000, -6.5, 0, 3000, 2, big);
    // static boxes (pier, approach embankments)
    for (const sb of this.staticBoxes || []) box(sb.pos.x, sb.pos.y, sb.pos.z, sb.half.x, sb.half.y, sb.half.z);
    // hills as trimesh
    for (const h of this.hills) {
      const g = h.geometry;
      const verts = new Float32Array(g.attributes.position.array);
      const idx = new Uint32Array(g.index.array);
      const c = world.createCollider(RAPIER.ColliderDesc.trimesh(verts, idx).setCollisionGroups(groups(GROUP.STATIC, 0xffff)), body);
      this.game.physics.register(c, owner);
    }
    this.groundBody = body;
  }
}

export const CITY_DECK_TOP = 10;

// Build a small tiling roof-tile texture from the facade atlas tile 13
function makeRoofTex(atlasTex) {
  const img = atlasTex.image;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  c.getContext('2d').drawImage(img, 13 * 256, 0, 256, 256, 0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
