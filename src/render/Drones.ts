/**
 * Self-repair drones (docs/combat.md#repair): summoned while a pilot charges a repair, they circle the mech and,
 * once the repair is under way, play green beams over it. Purely cosmetic and local: every client picks its own
 * orbits and beam spots (Math.random is fine here, this is not the sim).
 */
import * as THREE from "three";
import type { ChassisDef } from "../content/mechs";
import { Parts } from "../models/kit";
import { meshes, Palette, type Built } from "./MechModel";

const COUNT = 3;
const BEAM = 0x5dff8a;
/** seconds to fly in from above / away again */
const ARRIVE = 0.9;

let droneGeo: Built | null = null;

/** a small quadcopter, about 2.5 m across, built along +Z (its nose) */
function geo(): Built {
  if (droneGeo) return droneGeo;
  const p = new Parts();
  p.block("body", [0.9, 0.45, 1.2], { taper: [0.8, 0.7], bevel: 0.12 });
  p.band("accent", [0.9, 0.45, 1.2], {}, 0.3, 0.55, 0.03);
  for (const [x, z] of [[1, 1], [1, -1]] as const) {
    p.rod("dark", 0.07, [0, 0.05, 0], [x * 1.0, 0.1, z * 0.8], { sides: 4, mirror: true });
    p.rod("dark", 0.5, [x * 1.0, 0.12, z * 0.8], [x * 1.0, 0.16, z * 0.8], { sides: 8, mirror: true });
  }
  // emitter under the nose
  p.rod("glow", 0.16, [0, -0.2, 0.45], [0, -0.32, 0.55], { sides: 6, r2: 0.1 });
  return (droneGeo = p.build());
}

const BEAM_GEO = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const DOT_GEO = new THREE.SphereGeometry(1, 8, 6);

interface Drone {
  node: THREE.Group;
  beam: THREE.Mesh;
  dot: THREE.Mesh;
  angle: number;
  height: number;
  bobPhase: number;
  /** current beam spot, relative to the mech's middle, and how long it stays there */
  spot: THREE.Vector3;
  spotT: number;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

export class RepairDrones {
  group = new THREE.Group();
  private pal = new Palette(0xd8ddd2, 0x4fbf6a);
  private beamMat = new THREE.MeshBasicMaterial({ color: BEAM, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  private drones: Drone[] = [];
  /** 0 = gone .. 1 = in orbit */
  private present = 0;
  private spin = 1;
  private orbitR: number;
  private orbitY: number;
  private size: number;

  constructor(private c: ChassisDef) {
    const d = c.dims;
    this.orbitR = d.radius * 1.6 + 6;
    this.orbitY = d.torsoY + d.height * 0.15;
    this.size = Math.max(1.3, d.height / 9);
    for (let i = 0; i < COUNT; i++) {
      const node = new THREE.Group();
      const body = new THREE.Group();
      meshes(body, geo(), this.pal, BEAM);
      body.scale.setScalar(this.size);
      node.add(body);
      const beam = new THREE.Mesh(BEAM_GEO, this.beamMat);
      const dot = new THREE.Mesh(DOT_GEO, this.beamMat);
      beam.visible = dot.visible = false;
      this.group.add(node, beam, dot);
      this.drones.push({ node, beam, dot, angle: 0, height: 0, bobPhase: Math.random() * 6.28, spot: new THREE.Vector3(), spotT: 0 });
    }
    this.group.visible = false;
  }

  /** a fresh summon: new orbits, a new direction to circle */
  private summon() {
    this.spin = Math.random() < 0.5 ? -1 : 1;
    const a0 = Math.random() * Math.PI * 2;
    this.drones.forEach((d, i) => {
      d.angle = a0 + (i / COUNT) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
      d.height = (Math.random() - 0.3) * this.c.dims.height * 0.35;
      d.spotT = 0;
    });
  }

  /** `state`: 0 none, 1 charging (drones arrive and circle), 2 repairing (and beam); `x, y, z`: the mech's feet */
  update(dt: number, state: number, x: number, y: number, z: number) {
    if (state > 0 && this.present === 0) this.summon();
    this.present = Math.max(0, Math.min(1, this.present + (state > 0 ? dt : -dt) / ARRIVE));
    this.group.visible = this.present > 0;
    if (!this.group.visible) return;
    const k = this.present * this.present * (3 - 2 * this.present);
    const d = this.c.dims;
    const cy = y + d.torsoY;
    // the sky they come from and leave to
    const lift = (1 - k) * 40;
    const opacity = 0.55 + Math.random() * 0.35;
    for (const dr of this.drones) {
      dr.angle += this.spin * dt * (0.9 + 0.2 * Math.sin(dr.bobPhase));
      dr.bobPhase += dt * 2.3;
      const r = this.orbitR * (0.7 + 0.3 * k);
      const px = x + Math.sin(dr.angle) * r;
      const pz = z + Math.cos(dr.angle) * r;
      const py = y + this.orbitY + dr.height + Math.sin(dr.bobPhase) * 0.8 + lift;
      dr.node.position.set(px, py, pz);
      dr.node.scale.setScalar(0.3 + 0.7 * k);
      // look at the mech, banked into the turn
      dr.node.lookAt(x, cy, z);
      dr.node.rotateZ(this.spin * 0.35);
      const beaming = state === 2 && k > 0.95;
      dr.beam.visible = dr.dot.visible = beaming;
      if (!beaming) continue;
      dr.spotT -= dt;
      if (dr.spotT <= 0) {
        // somewhere over the hull, the legs now and then
        dr.spotT = 0.12 + Math.random() * 0.25;
        const legs = Math.random() < 0.3;
        dr.spot.set(
          (Math.random() - 0.5) * d.torso[0] * 1.6,
          legs ? -d.torsoY + d.legH * (0.3 + Math.random() * 0.6) : (Math.random() - 0.5) * d.torso[1] * 1.6,
          (Math.random() - 0.5) * d.torso[2] * 1.6,
        );
      }
      _a.set(px, py - 0.3 * this.size, pz);
      _b.set(x + dr.spot.x, cy + dr.spot.y, z + dr.spot.z);
      const len = _a.distanceTo(_b);
      dr.beam.position.copy(_a);
      dr.beam.lookAt(_b);
      const w = 0.12 * this.size;
      dr.beam.scale.set(w, w, len);
      dr.dot.position.copy(_b);
      dr.dot.scale.setScalar((0.5 + Math.random() * 0.4) * this.size);
    }
    this.beamMat.opacity = opacity;
  }

  dispose() {
    this.group.removeFromParent();
    this.pal.dispose();
    this.beamMat.dispose();
  }
}
