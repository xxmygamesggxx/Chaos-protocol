// SPAWNER mode: object catalogue, ghost preview with placement & rotation, and
// spawning of vehicles, props, destructible buildings and people.
import * as THREE from 'three';
import { assets } from './assets.js';
import { STYLE } from './engine/textures.js';
import { PROP_DEFS } from './world/props.js';
import { VEHICLE_DEFS } from './world/vehicles.js';

export const CATALOG = [
  { cat: 'Vehicles', items: [
    { id: 'sedan', label: 'Sedan', kind: 'vehicle' }, { id: 'taxi', label: 'Taxi', kind: 'vehicle' }, { id: 'police', label: 'Police Car', kind: 'vehicle' },
    { id: 'bus', label: 'City Bus', kind: 'vehicle' }, { id: 'truck', label: 'Box Truck', kind: 'vehicle' }, { id: 'firetruck', label: 'Fire Engine', kind: 'vehicle' },
    { id: 'ambulance', label: 'Ambulance', kind: 'vehicle' }, { id: 'airplane', label: 'Airliner', kind: 'prop' },
  ] },
  { cat: 'Props', items: [
    { id: 'barrel', label: 'Explosive Barrel', kind: 'prop' }, { id: 'gaspump', label: 'Fuel Pump', kind: 'prop' }, { id: 'crate', label: 'Crate', kind: 'prop' },
    { id: 'container', label: 'Shipping Container', kind: 'prop' }, { id: 'dumpster', label: 'Dumpster', kind: 'prop' }, { id: 'cone', label: 'Traffic Cone', kind: 'prop' },
    { id: 'barrier', label: 'Jersey Barrier', kind: 'prop' }, { id: 'bench', label: 'Bench', kind: 'prop' }, { id: 'streetlight', label: 'Street Light', kind: 'prop' },
    { id: 'tree', label: 'Tree', kind: 'prop' }, { id: 'pine', label: 'Pine', kind: 'prop' }, { id: 'hydrant', label: 'Hydrant', kind: 'prop' },
  ] },
  { cat: 'Buildings', items: [
    { id: 'house', label: 'House', kind: 'building', nx: 3, nz: 2, ny: 2, cell: [4, 3, 4], style: STYLE.SIDING },
    { id: 'apartment', label: 'Apartment Block', kind: 'building', nx: 4, nz: 4, ny: 7, cell: [4, 3.2, 4], style: STYLE.BRICK, ground: true },
    { id: 'office', label: 'Office Tower', kind: 'building', nx: 4, nz: 4, ny: 16, cell: [4, 3.6, 4], style: STYLE.OFFICE, ground: true },
    { id: 'skyscraper', label: 'Skyscraper', kind: 'building', nx: 5, nz: 5, ny: 34, cell: [5, 3.6, 5], style: STYLE.GLASS, ground: true },
    { id: 'warehouse', label: 'Warehouse', kind: 'building', nx: 6, nz: 4, ny: 2, cell: [6, 4.5, 6], style: STYLE.INDUSTRIAL },
    { id: 'wall', label: 'Concrete Wall', kind: 'building', nx: 8, nz: 1, ny: 3, cell: [3, 2, 1], style: STYLE.CONCRETE },
    { id: 'tower', label: 'Jenga Tower', kind: 'building', nx: 2, nz: 2, ny: 24, cell: [3, 3, 3], style: STYLE.PANEL },
  ] },
  { cat: 'People', items: [
    { id: 'civilian', label: 'Civilian', kind: 'ped' }, { id: 'police', label: 'Police Officer', kind: 'ped', role: 'police' },
    { id: 'firefighter', label: 'Firefighter', kind: 'ped', role: 'firefighter' }, { id: 'construction', label: 'Construction Worker', kind: 'ped', role: 'construction' },
    { id: 'medic', label: 'Paramedic', kind: 'ped', role: 'medic' },
  ] },
];

export class Spawner {
  constructor(game) {
    this.game = game;
    this.selected = CATALOG[0].items[0];
    this.rot = 0;
    this.active = false;
    this.ghostMat = new THREE.MeshBasicMaterial({ color: 0x3dffa2, transparent: true, opacity: 0.35, depthWrite: false });
    this.ghostBad = new THREE.MeshBasicMaterial({ color: 0xff3d3d, transparent: true, opacity: 0.35, depthWrite: false });
    this.ghost = new THREE.Group();
    this.ghost.visible = false;
    this.ghost.userData.noAO = true;
    game.scene.add(this.ghost);
    this.count = 1;
    this.rebuildGhost();
  }

  activate() { this.active = true; this.ghost.visible = true; }
  deactivate() { this.active = false; this.ghost.visible = false; }

  select(item) {
    this.selected = item;
    this.rebuildGhost();
    this.game.ui.toast('SELECTED: ' + item.label.toUpperCase());
  }

  rebuildGhost() {
    const g = this.ghost;
    while (g.children.length) g.remove(g.children[0]);
    const it = this.selected;
    if (it.kind === 'vehicle' || it.kind === 'prop') {
      const parts = assets.merged[it.id];
      for (const { geometry } of parts) { const m = new THREE.Mesh(geometry, this.ghostMat); m.userData.noAO = true; g.add(m); }
    } else if (it.kind === 'building') {
      const w = it.nx * it.cell[0], h = it.ny * it.cell[1], d = it.nz * it.cell[2];
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), this.ghostMat);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: 0x3dffa2 }));
      g.add(box, edges);
    } else {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.2, 4, 8).translate(0, 0.9, 0), this.ghostMat);
      g.add(m);
    }
    g.traverse((o) => { o.userData.noAO = true; o.castShadow = false; });
  }

  footprintOk(pos) {
    const it = this.selected;
    if (it.kind !== 'building') return true;
    const w = it.nx * it.cell[0], d = it.nz * it.cell[2];
    const rotated = Math.round(this.rot / (Math.PI / 2)) % 2 !== 0;
    const hw = (rotated ? d : w) / 2, hd = (rotated ? w : d) / 2;
    const box = new THREE.Box3(new THREE.Vector3(pos.x - hw, pos.y + 0.5, pos.z - hd), new THREE.Vector3(pos.x + hw, pos.y + it.ny * it.cell[1], pos.z + hd));
    for (const s of this.game.buildings.structuresNear(pos, Math.max(hw, hd) + 60, [])) if (s.aabb.intersectsBox(box)) return false;
    return true;
  }

  update(dt, input, active) {
    if (!this.active || !active) { this.ghost.visible = false; return; }
    if (input.hit('KeyQ')) this.rot += Math.PI / 12;
    if (input.hit('KeyE')) this.rot -= Math.PI / 12;
    if (input.down('KeyQ')) this.rot += dt * 1.2;
    if (input.down('KeyE')) this.rot -= dt * 1.2;
    const it = this.selected;
    if (it.kind === 'building') this.rot = Math.round(this.rot / (Math.PI / 2)) * (Math.PI / 2);
    const a = this.game.weapon.aim();
    const pos = a.point.clone();
    if (a.dist > 400) { this.ghost.visible = false; return; }
    this.ghost.visible = true;
    // place on top of surfaces
    if (a.normal.y < 0.5) pos.addScaledVector(a.normal, 2);
    this.ghost.position.copy(pos);
    this.ghost.rotation.set(0, this.rot, 0);
    const ok = a.dist < 400 && this.footprintOk(pos);
    this.ghost.traverse((o) => { if (o.isMesh) o.material = ok ? this.ghostMat : this.ghostBad; });
    this.ghostMat.opacity = 0.28 + Math.sin(performance.now() * 0.006) * 0.08;
    if (input.clicked[0] && ok && this.game.weapon.switchT > 0.8 && this.game.weapon.cooldown <= 0) {
      const n = (input.down('ShiftLeft') || input.down('ShiftRight')) && it.kind !== 'building' ? 5 : 1;
      for (let k = 0; k < n; k++) {
        const off = n > 1 ? new THREE.Vector3((Math.random() - 0.5) * 10, k * 2.5, (Math.random() - 0.5) * 10) : new THREE.Vector3();
        this.spawn(it, pos.clone().add(off), this.rot + (n > 1 ? Math.random() : 0));
      }
      this.game.weapon.cooldown = 0.15;
      this.game.weapon.recoil = 0.6;
      this.game.audio.play('spawn', pos);
      this.game.fx.sparkBurst(pos.clone().setY(pos.y + 1), 25, 6, [0.3, 1, 0.65, 1]);
    }
  }

  spawn(it, pos, rot) {
    const g = this.game;
    g.stats.objectsSpawned++;
    if (it.kind === 'vehicle') {
      const def = VEHICLE_DEFS[it.id];
      g.vehicles.createVehicle(it.id, pos.clone().setY(pos.y + 0.6), rot, { dynamic: true, spawned: true, color: def.colors[Math.floor(Math.random() * def.colors.length)] });
    } else if (it.kind === 'prop') {
      if (!PROP_DEFS[it.id]) return;
      g.props.spawnDynamic(it.id, pos.clone().setY(pos.y + 0.3), rot, null, { spawned: true });
    } else if (it.kind === 'building') {
      const rotated = Math.round(rot / (Math.PI / 2)) % 2 !== 0;
      const nx = rotated ? it.nz : it.nx, nz = rotated ? it.nx : it.nz;
      const cx = rotated ? it.cell[2] : it.cell[0], cz = rotated ? it.cell[0] : it.cell[2];
      const origin = new THREE.Vector3(pos.x - (nx * cx) / 2, Math.max(0, pos.y - 0.05), pos.z - (nz * cz) / 2);
      const s = g.buildings.spawnRuntime({
        name: it.label, origin, cell: new THREE.Vector3(cx, it.cell[1], cz), nx, ny: it.ny, nz, style: it.style, groundFloor: !!it.ground,
        seed: Math.floor(Math.random() * 1000), span: 2,
      });
      // anything spawned on top of rubble/roofs still anchors at its base layer
      void s;
    } else if (it.kind === 'ped') {
      if (it.role) g.peds.spawnRole(it.role, pos, { wander: pos.clone() });
      else { const p = g.peds.spawn('civilian', pos); if (p) { p.state = 'wander'; p.task = { wander: pos.clone() }; } }
    }
  }
}
