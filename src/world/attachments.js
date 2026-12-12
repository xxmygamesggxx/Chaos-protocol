// Meshes attached to structure cells (roofs, antennas, crane jibs...). When the
// supporting cells are destroyed the attachment becomes a physics body and falls.
import * as THREE from 'three';

export class Attachments {
  constructor(game) {
    this.game = game;
    this.list = [];
  }

  add(structure, mesh, cells, half, centerOffset, density = 0.6) {
    const a = {
      structure, mesh, cells, half, centerOffset, density, detached: false, body: null,
      home: { pos: mesh.position.clone(), quat: mesh.quaternion.clone(), parent: mesh.parent },
      detach: () => this.detach(a),
      restore: () => this.restore(a),
    };
    structure.attachments.push(a);
    this.list.push(a);
    return a;
  }

  detach(a) {
    if (a.detached) return;
    a.detached = true;
    const item = this.game.debris.spawnMeshBody(a.mesh, a.half, { centerOffset: a.centerOffset, density: a.density, vel: new THREE.Vector3(0, -1, 0) });
    a.body = item;
    item.onRemove = () => { a.body = null; };
  }

  restore(a) {
    if (!a.detached) return;
    if (a.body) this.game.debris.removeMeshBody(a.body);
    a.body = null;
    a.detached = false;
    a.mesh.visible = true;
    if (a.home.parent && a.mesh.parent !== a.home.parent) a.home.parent.add(a.mesh);
    a.mesh.position.copy(a.home.pos);
    a.mesh.quaternion.copy(a.home.quat);
  }
}
