import * as THREE from 'three';

/** Sphere collider fixed to a bone, like VRM spring-bone colliders. */
export interface Collider {
  node: THREE.Object3D;
  offset: THREE.Vector3;
  radius: number;
}

export interface SpringParams {
  stiffness: number; // pull back to rest direction (per second)
  drag: number; // 0..1, damping of inertia
  gravity: number; // m/s pull
  hitRadius: number;
}

const _q = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _rot = new THREE.Quaternion();
const _head = new THREE.Vector3();
const _v = new THREE.Vector3();
const _c = new THREE.Vector3();
const GRAVITY_DIR = new THREE.Vector3(0, -1, 0);

class SpringJoint {
  readonly restQuat: THREE.Quaternion;
  readonly axis: THREE.Vector3;
  readonly length: number;
  readonly cur = new THREE.Vector3();
  readonly prev = new THREE.Vector3();

  constructor(
    readonly node: THREE.Object3D,
    tailLocal: THREE.Vector3,
    readonly params: SpringParams,
    readonly colliders: Collider[],
  ) {
    this.restQuat = node.quaternion.clone();
    this.length = tailLocal.length();
    this.axis = tailLocal.clone().normalize();
    this.reset();
  }

  reset() {
    this.node.quaternion.copy(this.restQuat);
    this.node.updateMatrixWorld(true);
    this.cur.copy(this.axis).multiplyScalar(this.length);
    this.node.localToWorld(this.cur);
    this.prev.copy(this.cur);
  }

  update(dt: number) {
    const { stiffness, drag, gravity, hitRadius } = this.params;
    const parent = this.node.parent!;
    parent.getWorldQuaternion(_q).multiply(this.restQuat);
    this.node.getWorldPosition(_head);

    // Verlet step: inertia + spring back to rest + gravity (VRM spring-bone model).
    const next = _v.copy(this.cur).sub(this.prev).multiplyScalar(1 - drag).add(this.cur);
    next.addScaledVector(_c.copy(this.axis).applyQuaternion(_q), stiffness * dt);
    next.addScaledVector(GRAVITY_DIR, gravity * dt);
    next.sub(_head).normalize().multiplyScalar(this.length).add(_head);

    for (const col of this.colliders) {
      col.node.localToWorld(_c.copy(col.offset));
      const min = col.radius + hitRadius;
      const d = next.distanceTo(_c);
      if (d < min) {
        next.sub(_c).normalize().multiplyScalar(min).add(_c);
        next.sub(_head).normalize().multiplyScalar(this.length).add(_head);
      }
    }

    this.prev.copy(this.cur);
    this.cur.copy(next);

    const dirLocal = next.sub(_head).normalize().applyQuaternion(_qInv.copy(_q).invert());
    this.node.quaternion.copy(this.restQuat).multiply(_rot.setFromUnitVectors(this.axis, dirLocal));
    this.node.updateMatrixWorld(true);
  }
}

/** Runs all spring chains (braid, skirt panels, bow tails) after the pose is set. */
export class SpringSystem {
  private joints: SpringJoint[] = [];

  add(node: THREE.Object3D, tailLocal: THREE.Vector3, params: SpringParams, colliders: Collider[]) {
    this.joints.push(new SpringJoint(node, tailLocal, params, colliders));
  }

  reset() {
    for (const j of this.joints) j.reset();
  }

  update(dt: number) {
    const step = Math.min(dt, 1 / 30);
    for (const j of this.joints) j.update(step);
  }

  /** World position of every chain tip, by bone name (for tests and debugging). */
  tips(): Record<string, THREE.Vector3> {
    return Object.fromEntries(this.joints.map((j) => [j.node.name, j.cur]));
  }

  /** Deepest overlap in metres between any chain tip and its colliders; 0 or less means none. */
  maxPenetration(): number {
    let worst = -Infinity;
    for (const j of this.joints) {
      for (const col of j.colliders) {
        col.node.localToWorld(_c.copy(col.offset));
        worst = Math.max(worst, col.radius - j.cur.distanceTo(_c));
      }
    }
    return worst;
  }
}
