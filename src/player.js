// First-person player: Rapier kinematic character controller, walk/sprint/jump,
// fly mode, swimming in flood water, head bob and camera shake.
import * as THREE from 'three';
import { RAPIER } from './physics.js';
import { groups, GROUP, CITY } from './config.js';

export class Input {
  constructor(dom) {
    this.keys = new Set();
    this.pressed = new Set();
    this.dx = 0; this.dy = 0; this.wheel = 0;
    this.mouse = [false, false, false];
    this.clicked = [false, false, false];
    this.locked = false;
    this.dragLook = false;
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Tab', 'Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse = [false, false, false]; });
    document.addEventListener('mousemove', (e) => {
      if (this.locked || (this.dragLook && this.mouse[2])) { this.dx += e.movementX || 0; this.dy += e.movementY || 0; }
    });
    dom.addEventListener('mousedown', (e) => { this.mouse[e.button] = true; this.clicked[e.button] = true; });
    window.addEventListener('mouseup', (e) => { this.mouse[e.button] = false; });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === dom; });
  }
  down(c) { return this.keys.has(c); }
  hit(c) { return this.pressed.has(c); }
  endFrame() { this.pressed.clear(); this.dx = 0; this.dy = 0; this.wheel = 0; this.clicked = [false, false, false]; }
}

export class Player {
  constructor(game) {
    this.game = game;
    this.position = new THREE.Vector3(60, 0.2, 140);
    this.vel = new THREE.Vector3();
    this.external = new THREE.Vector3();
    this.yaw = Math.PI * 0.75; this.pitch = 0.05;
    this.fly = false;
    this.onGround = false;
    this.bob = 0;
    this.eye = 1.68;
    const world = game.physics.world;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(this.position.x, this.position.y + 0.9, this.position.z));
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(0.5, 0.38).setCollisionGroups(groups(GROUP.PLAYER, 0xffff ^ GROUP.DEBRIS)), this.body);
    game.physics.register(this.collider, { type: 'player' });
    this.ctrl = world.createCharacterController(0.05);
    this.ctrl.setUp({ x: 0, y: 1, z: 0 });
    this.ctrl.setMaxSlopeClimbAngle((55 * Math.PI) / 180);
    this.ctrl.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    this.ctrl.enableAutostep(0.6, 0.2, true);
    this.ctrl.enableSnapToGround(0.5);
    this.ctrl.setApplyImpulsesToDynamicBodies(true);
    this._dir = new THREE.Vector3();
  }

  teleport(p) {
    this.position.copy(p);
    this.vel.set(0, 0, 0);
    this.body.setTranslation({ x: p.x, y: p.y + 0.9, z: p.z }, true);
  }

  update(dt, input, settings) {
    const sens = 0.0022 * settings.sensitivity;
    this.yaw -= input.dx * sens;
    this.pitch -= input.dy * sens * (settings.invertY ? -1 : 1);
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
    if (input.hit('KeyF')) { this.fly = !this.fly; this.game.ui.toast(this.fly ? 'FLIGHT MODE ON' : 'FLIGHT MODE OFF'); this.vel.set(0, 0, 0); }
    const f = this._dir.set(0, 0, 0);
    const fw = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const rt = new THREE.Vector3(-fw.z, 0, fw.x);
    if (input.down('KeyW')) f.add(fw);
    if (input.down('KeyS')) f.sub(fw);
    if (input.down('KeyD')) f.add(rt);
    if (input.down('KeyA')) f.sub(rt);
    if (f.lengthSq() > 0) f.normalize();
    const sprint = input.down('ShiftLeft') || input.down('ShiftRight');
    const flood = this.game.flood;
    const water = flood ? flood.levelAt(this.position.x, this.position.z) : -100;
    const swimming = !this.fly && water > this.position.y + 1.1;
    if (this.fly) {
      const sp = sprint ? 90 : 28;
      const lookF = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
      const tgt = new THREE.Vector3();
      if (input.down('KeyW')) tgt.add(lookF);
      if (input.down('KeyS')) tgt.sub(lookF);
      if (input.down('KeyD')) tgt.add(rt);
      if (input.down('KeyA')) tgt.sub(rt);
      if (input.down('Space')) tgt.y += 1;
      if (input.down('KeyC') || input.down('ControlLeft')) tgt.y -= 1;
      if (tgt.lengthSq() > 0) tgt.normalize().multiplyScalar(sp);
      this.vel.lerp(tgt, Math.min(1, dt * 6));
    } else {
      const sp = swimming ? 3.5 : (sprint ? 11 : 5.5);
      const accel = this.onGround ? 14 : 3;
      this.vel.x += (f.x * sp - this.vel.x) * Math.min(1, accel * dt);
      this.vel.z += (f.z * sp - this.vel.z) * Math.min(1, accel * dt);
      if (swimming) {
        this.vel.y += ((water - 1.4 - this.position.y) * 3 - this.vel.y) * Math.min(1, dt * 3);
        if (input.down('Space')) this.vel.y = 3;
      } else {
        this.vel.y -= 22 * dt;
        if (this.onGround && input.hit('Space')) { this.vel.y = 8.2; this.onGround = false; }
      }
    }
    // external pushes (wind, gravity wells)
    this.vel.add(this.external);
    this.external.multiplyScalar(0);
    const desired = this.vel.clone().multiplyScalar(dt);
    this.ctrl.computeColliderMovement(this.collider, desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    const mv = this.ctrl.computedMovement();
    this.position.x += mv.x; this.position.y += mv.y; this.position.z += mv.z;
    const grounded = this.ctrl.computedGrounded();
    if (grounded && this.vel.y < 0) this.vel.y = 0;
    if (!this.fly && Math.abs(mv.y - desired.y) > 1e-4 && desired.y > 0) this.vel.y = 0;
    this.onGround = grounded;
    // safety net
    if (this.position.y < -20) this.teleport(new THREE.Vector3(this.position.x, 30, this.position.z));
    this.position.x = THREE.MathUtils.clamp(this.position.x, CITY.WORLD_MIN_X, CITY.WORLD_MAX_X + 1500);
    this.position.z = THREE.MathUtils.clamp(this.position.z, CITY.WORLD_MIN_Z, CITY.WORLD_MAX_Z);
    this.position.y = Math.min(this.position.y, 1500);
    this.body.setNextKinematicTranslation({ x: this.position.x, y: this.position.y + 0.9, z: this.position.z });
    // head bob
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && !this.fly) this.bob += hs * dt * 1.6; else this.bob *= 0.9;
    this.speed = hs;
  }

  applyCamera(camera, shake, time) {
    const bobY = Math.sin(this.bob * 2) * 0.045 * Math.min(1, this.speed / 5);
    const bobX = Math.cos(this.bob) * 0.03 * Math.min(1, this.speed / 5);
    camera.position.set(this.position.x, this.position.y + this.eye + bobY, this.position.z);
    camera.rotation.set(0, 0, 0, 'YXZ');
    camera.rotation.y = this.yaw;
    camera.rotation.x = this.pitch;
    if (shake > 0) {
      camera.position.x += (Math.sin(time * 61) + Math.sin(time * 37)) * shake * 0.25;
      camera.position.y += (Math.sin(time * 53) + Math.cos(time * 29)) * shake * 0.25;
      camera.rotation.z = Math.sin(time * 47) * shake * 0.02;
    } else camera.rotation.z = 0;
    camera.position.x += bobX * Math.cos(this.yaw);
    camera.position.z -= bobX * Math.sin(this.yaw);
  }
}
