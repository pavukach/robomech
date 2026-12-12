import * as THREE from "three";

/** Simple lit stage for menus (title, hangar). */
export class Showroom {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
  stage = new THREE.Group();
  private disposables: { dispose(): void }[] = [];

  constructor() {
    this.scene.background = new THREE.Color(0x121412);
    this.scene.fog = new THREE.Fog(0x121412, 30, 90);
    this.scene.add(new THREE.HemisphereLight(0xd8d4c4, 0x1a1712, 0.9));
    const key = new THREE.DirectionalLight(0xffe2c0, 2.4);
    key.position.set(12, 20, 14);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = key.shadow.camera.bottom = -15;
    key.shadow.camera.right = key.shadow.camera.top = 15;
    const rim = new THREE.DirectionalLight(0xb8c2c8, 1.0);
    rim.position.set(-14, 8, -12);
    this.scene.add(key, rim);

    const discGeo = new THREE.CylinderGeometry(9, 9.5, 0.6, 64);
    const discMat = new THREE.MeshStandardMaterial({ color: 0x2a2d29, metalness: 0.5, roughness: 0.6 });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.y = -0.3;
    disc.receiveShadow = true;
    const ringGeo = new THREE.TorusGeometry(9.1, 0.06, 8, 96);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x5a5a48 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.02;
    const floorGeo = new THREE.PlaneGeometry(400, 400);
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x161815, roughness: 1 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.6;
    floor.receiveShadow = true;
    this.scene.add(floor, disc, ring, this.stage);
    this.disposables.push(discGeo, discMat, ringGeo, ringMat, floorGeo, floorMat);
  }

  /** fraction of screen height to move the rendered image up (keeps the model clear of bottom UI) */
  shiftY = 0;

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    if (this.shiftY) this.camera.setViewOffset(w, h, 0, h * this.shiftY, w, h);
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
