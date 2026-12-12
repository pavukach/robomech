import * as THREE from "three";
import type { MapDef } from "../content/maps";

const BOX = new THREE.BoxGeometry(1, 1, 1);

function gridTexture(base: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const col = new THREE.Color(base);
  g.fillStyle = `#${col.getHexString()}`;
  g.fillRect(0, 0, 256, 256);
  // noise
  for (let i = 0; i < 2500; i++) {
    const v = Math.random() * 0.12 - 0.06;
    const cc = col.clone().offsetHSL(0, 0, v);
    g.fillStyle = `#${cc.getHexString()}`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
  }
  g.strokeStyle = `#${col.clone().offsetHSL(0, 0, -0.08).getHexString()}`;
  g.lineWidth = 3;
  g.strokeRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class MapRender {
  group = new THREE.Group();
  private chunks: THREE.InstancedMesh;
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private disposables: { dispose(): void }[] = [];

  constructor(public map: MapDef, destroyed: Iterable<number>) {
    const tex = gridTexture(map.ground);
    tex.repeat.set((map.half * 2 + 100) / 8, (map.half * 2 + 100) / 8);
    const groundMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(map.half * 2 + 100, map.half * 2 + 100), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.group.add(ground);
    this.disposables.push(tex, groundMat, ground.geometry);

    const mats = new Map<number, THREE.MeshStandardMaterial>();
    const mat = (c: number) => {
      let m = mats.get(c);
      if (!m) {
        m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0.1 });
        mats.set(c, m);
        this.disposables.push(m);
      }
      return m;
    };
    for (const b of map.statics) {
      const m = new THREE.Mesh(BOX, mat(b.color));
      m.position.set(b.x, b.y, b.z);
      m.scale.set(b.hx * 2, b.hy * 2, b.hz * 2);
      m.rotation.set(b.rx ?? 0, b.ry ?? 0, 0, "YXZ");
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
    }

    const chunkMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0.05 });
    this.disposables.push(chunkMat);
    this.chunks = new THREE.InstancedMesh(BOX, chunkMat, Math.max(1, map.chunks.length));
    this.chunks.castShadow = true;
    this.chunks.receiveShadow = true;
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    const dead = new Set(destroyed);
    map.chunks.forEach((c, i) => {
      m4.makeScale(c.hx * 2 * 0.985, c.hy * 2 * 0.985, c.hz * 2 * 0.985).setPosition(c.x, c.y, c.z);
      this.chunks.setMatrixAt(i, dead.has(c.id) ? this.zero : m4);
      this.chunks.setColorAt(i, col.setHex(c.color));
    });
    this.chunks.count = map.chunks.length;
    this.chunks.instanceMatrix.needsUpdate = true;
    this.group.add(this.chunks);
  }

  destroyChunk(id: number) {
    this.chunks.setMatrixAt(id, this.zero);
    this.chunks.instanceMatrix.needsUpdate = true;
    this.chunks.computeBoundingSphere();
  }

  dispose() {
    this.group.removeFromParent();
    this.chunks.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

export function addLights(scene: THREE.Scene, map: MapDef): THREE.DirectionalLight {
  scene.background = new THREE.Color(map.sky);
  scene.fog = new THREE.Fog(map.fog, 80, map.half * 3);
  scene.add(new THREE.HemisphereLight(0xdde8ff, 0x3a3328, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
  sun.position.set(60, 120, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = 70;
  sun.shadow.camera.left = -s;
  sun.shadow.camera.right = s;
  sun.shadow.camera.top = s;
  sun.shadow.camera.bottom = -s;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 320;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);
  return sun;
}
