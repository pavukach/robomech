import * as THREE from "three";
import { MECH_SCALE as K } from "../content/mechs";

/** Simple lit stage for menus (title, hangar). */
export class Showroom {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 0.1 * K, 500 * K);
  stage = new THREE.Group();
  private disposables: { dispose(): void }[] = [];

  constructor() {
    this.scene.background = new THREE.Color(0x121412);
    this.scene.fog = new THREE.Fog(0x121412, 30 * K, 90 * K);
    this.scene.add(new THREE.HemisphereLight(0xd8d4c4, 0x1a1712, 0.9));
    const key = new THREE.DirectionalLight(0xffe2c0, 2.4);
    key.position.set(12 * K, 20 * K, 14 * K);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.far = 120 * K;
    key.shadow.camera.left = key.shadow.camera.bottom = -15 * K;
    key.shadow.camera.right = key.shadow.camera.top = 15 * K;
    const rim = new THREE.DirectionalLight(0xb8c2c8, 1.0);
    rim.position.set(-14 * K, 8 * K, -12 * K);
    this.scene.add(key, rim);

    const discGeo = new THREE.CylinderGeometry(9 * K, 9.5 * K, 0.6 * K, 64);
    const discMat = new THREE.MeshStandardMaterial({ color: 0x2a2d29, metalness: 0.5, roughness: 0.6 });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.y = -0.3 * K;
    disc.receiveShadow = true;
    const ringGeo = new THREE.TorusGeometry(9.1 * K, 0.06 * K, 8, 96);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x5a5a48 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.02 * K;
    const floorGeo = new THREE.PlaneGeometry(400 * K, 400 * K);
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x161815, roughness: 1 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.6 * K;
    floor.receiveShadow = true;
    this.scene.add(floor, disc, ring, this.stage);
    this.disposables.push(discGeo, discMat, ringGeo, ringMat, floorGeo, floorMat);
  }

  /** fraction of screen height to move the rendered image up (keeps the model clear of bottom UI) */
  shiftY = 0;
  /** pixels to move the rendered image left (centres the stage in the space left of a side panel) */
  shiftX = 0;
  private w = 1;
  private h = 1;

  resize(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.camera.aspect = w / h;
    if (this.shiftY || this.shiftX) this.camera.setViewOffset(w, h, this.shiftX, h * this.shiftY, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /** move the image left by `px` (see shiftX) */
  setShiftX(px: number) {
    if (Math.abs(px - this.shiftX) < 0.5) return;
    this.shiftX = px;
    this.resize(this.w, this.h);
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
