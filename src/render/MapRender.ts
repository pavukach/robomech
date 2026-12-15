import * as THREE from "three";
import type { GroundDef, MapDef } from "../content/world";
import { Q } from "../core/quality";
import { outerGeometry, type Terrain, type GroundGeo, type PieceGeo } from "../sim/ground";

const BOX = new THREE.BoxGeometry(1, 1, 1);
/** white hex grid on transparent, for the arena's force-field walls */
function forceFieldTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 256, 256);
  g.strokeStyle = "rgba(255,255,255,0.9)";
  g.lineWidth = 2.5;
  const r = 30;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);
  for (let row = -1; row < 256 / dy + 2; row++)
    for (let col = -1; col < 256 / dx + 2; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 ? dy / 2 : 0);
      g.beginPath();
      for (let i = 0; i <= 6; i++) {
        const a = (Math.PI / 3) * i;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        i ? g.lineTo(px, py) : g.moveTo(px, py);
      }
      g.stroke();
    }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** raster cells per render sector: a chunk breaking rebuilds only its sector's mesh */
const SECTOR = 20;

/** vertex colours: grass on gentle slopes, bare rock where steep, lighter up high, a little different per cell */
function colorize(g: GroundGeo, def: GroundDef, id: number): Float32Array {
  const [surface, wall, bed] = def.colors.map((c) => new THREE.Color(c));
  const out = new Float32Array(g.kind.length * 3);
  const c = new THREE.Color();
  const shade = 0.95 + (((id * 2654435761) >>> 0) % 1000) / 10000;
  for (let i = 0; i < g.kind.length; i++) {
    if (g.kind[i] === 0) {
      const steep = THREE.MathUtils.smoothstep(g.slope[i], 0.4, 0.9);
      c.copy(surface).lerp(bed, steep).multiplyScalar((0.88 + 0.24 * THREE.MathUtils.clamp(g.pos[i * 3 + 1] / 45, 0, 1)) * shade);
    } else if (g.kind[i] === 1) c.copy(wall).multiplyScalar(0.85 * shade);
    else c.copy(bed).multiplyScalar(0.5);
    out[i * 3] = c.r;
    out[i * 3 + 1] = c.g;
    out[i * 3 + 2] = c.b;
  }
  return out;
}

export interface ColoredShard {
  geo: PieceGeo;
  col: Float32Array;
}

/** Merge terrain and architecture by sector. Only dirty sectors rebuild after an impact. */
class ShardRender {
  group = new THREE.Group();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
  private chunks = new Map<number, ColoredShard & { sector: number }>();
  private sectors = new Map<number, { ids: number[]; mesh: THREE.Mesh | null }>();

  constructor(private map: MapDef, dead: Set<number>, terrain: Terrain) {
    const { ground: def, half } = map;
    const fixed = terrain.geometry();
    const staticMesh = this.mesh([fixed], [colorize(fixed, def, 0)]);
    const outer = outerGeometry(def, half);
    outer.slope.fill(0.2);
    const outerMesh = this.mesh([outer], [colorize(outer, def, 1)]);
    outerMesh.castShadow = false;
    this.group.add(staticMesh, outerMesh);
    for (const { id, mesh, x, z, color } of map.pieces) {
      if (dead.has(id) && mesh) continue;
      const sector = this.sector(x, z);
      if (mesh) {
        const rgb = new THREE.Color(color);
        const col = new Float32Array(mesh.pos.length);
        for (let i = 0; i < col.length; i += 3) rgb.toArray(col, i);
        this.chunks.set(id, { geo: mesh, col, sector });
      } else {
        const geo = terrain.geometry(id); // a broken cell: its bedrock floor, if any
        if (!geo.idx.length) continue;
        this.chunks.set(id, { geo, col: colorize(geo, def, id), sector });
      }
      const sec = this.sectors.get(sector);
      if (sec) sec.ids.push(id);
      else this.sectors.set(sector, { ids: [id], mesh: null });
    }
    for (const k of this.sectors.keys()) this.rebuild(k);
  }

  private sector(x: number, z: number) {
    const def = this.map.ground;
    return Math.floor((z - def.z0) / def.cell / SECTOR) * Math.ceil(def.n / SECTOR) + Math.floor((x - def.x0) / def.cell / SECTOR);
  }

  private mesh(geos: PieceGeo[], cols: Float32Array[]): THREE.Mesh {
    let nv = 0;
    let ni = 0;
    for (const g of geos) {
      nv += g.pos.length / 3;
      ni += g.idx.length;
    }
    const pos = new Float32Array(nv * 3);
    const col = new Float32Array(nv * 3);
    const idx = new Uint32Array(ni);
    let vo = 0;
    let io = 0;
    geos.forEach((g, k) => {
      pos.set(g.pos, vo * 3);
      col.set(cols[k], vo * 3);
      for (let i = 0; i < g.idx.length; i++) idx[io + i] = g.idx[i] + vo;
      vo += g.pos.length / 3;
      io += g.idx.length;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    // no normals: the material is flat shaded, which takes them from the screen-space derivatives
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, this.mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  private rebuild(sector: number) {
    const sec = this.sectors.get(sector)!;
    if (sec.mesh) {
      sec.mesh.removeFromParent();
      sec.mesh.geometry.dispose();
      sec.mesh = null;
    }
    const ids = sec.ids = sec.ids.filter((id) => this.chunks.has(id));
    if (!ids.length) return;
    sec.mesh = this.mesh(ids.map((id) => this.chunks.get(id)!.geo), ids.map((id) => this.chunks.get(id)!.col));
    this.group.add(sec.mesh);
  }

  /** broken pieces leave; ground cells around them show what they covered. Returns the chunks to throw. */
  remove(ids: number[], surfaces: Map<number, GroundGeo>, terrain: Terrain): ColoredShard[] {
    const dirty = new Set<number>();
    const debris: ColoredShard[] = [];
    for (const id of ids) {
      const piece = this.chunks.get(id);
      if (!piece) continue;
      dirty.add(piece.sector);
      this.chunks.delete(id);
      if (!this.map.pieces[id].ground) debris.push(piece);
      else {
        const geo = terrain.solid(id);
        debris.push({ geo, col: colorize(geo, this.map.ground, id) });
      }
    }
    for (const [id, geo] of surfaces) {
      const p = this.map.pieces[id];
      const sector = this.sector(p.x, p.z);
      dirty.add(sector);
      if (!geo.idx.length) {
        this.chunks.delete(id);
        continue;
      }
      this.chunks.set(id, { geo, col: colorize(geo, this.map.ground, id), sector });
      const sec = this.sectors.get(sector);
      if (!sec) this.sectors.set(sector, { ids: [id], mesh: null });
      else if (!sec.ids.includes(id)) sec.ids.push(id);
    }
    for (const sector of dirty) this.rebuild(sector);
    return debris;
  }

  dispose() {
    this.group.removeFromParent();
    this.mat.dispose();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }
}

export class MapRender {
  group = new THREE.Group();
  private shards: ShardRender;
  private disposables: { dispose(): void }[] = [];
  private wallTexs: THREE.CanvasTexture[] = [];
  private t = 0;

  constructor(
    public map: MapDef,
    destroyed: Iterable<number>,
    private terrain: Terrain,
  ) {
    this.shards = new ShardRender(map, new Set(destroyed), terrain);
    this.group.add(this.shards.group);
    const fieldTex = forceFieldTexture();
    this.disposables.push(fieldTex);
    for (const b of map.walls) {
      const tex = fieldTex.clone();
      tex.needsUpdate = true;
      tex.repeat.set(Math.max(2, Math.round((b.hx * 2) / 14)), Math.max(1, Math.round((b.hy * 2) / 14)));
      this.wallTexs.push(tex);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: 0x7fe0ff,
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      this.disposables.push(tex, mat);
      const mesh = new THREE.Mesh(BOX, mat);
      mesh.position.set(b.x, b.y, b.z);
      mesh.scale.set(b.hx * 2, b.hy * 2, b.hz * 2);
      this.group.add(mesh);
      // bright edge bands top and bottom, like a contained energy sheet
      const edgeMat = new THREE.MeshBasicMaterial({ color: 0xd8f8ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      this.disposables.push(edgeMat);
      for (const s of [-1, 1]) {
        const edge = new THREE.Mesh(BOX, edgeMat);
        edge.position.set(b.x, b.y + s * (b.hy - 0.15), b.z);
        edge.scale.set(b.hx * 2 + 0.1, 0.3, b.hz * 2 + 0.1);
        this.group.add(edge);
      }
    }

  }

  remove(ids: number[], surfaces: Map<number, GroundGeo>) {
    return this.shards.remove(ids, surfaces, this.terrain);
  }

  /** scroll the force field's hex pattern slowly upward */
  update(dt: number) {
    this.t += dt;
    for (const tex of this.wallTexs) tex.offset.y = -this.t * 0.05;
  }

  dispose() {
    this.group.removeFromParent();
    this.shards.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

/** where the sun sits relative to the player (the shadow box follows them) */
export const SUN_OFFSET = new THREE.Vector3(150, 300, 100);

export function addLights(scene: THREE.Scene, map: MapDef): THREE.DirectionalLight {
  scene.background = new THREE.Color(map.sky);
  // clear out to the longest weapon range, gone by the end of the decorative ground past the walls
  scene.fog = new THREE.Fog(map.fog, 250, Math.max(800, map.half * 2.5));
  scene.add(new THREE.HemisphereLight(0xdde8ff, 0x3a3328, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
  sun.position.copy(SUN_OFFSET);
  sun.castShadow = true;
  sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap);
  const s = Q.shadowBox;
  sun.shadow.camera.left = -s;
  sun.shadow.camera.right = s;
  sun.shadow.camera.top = s;
  sun.shadow.camera.bottom = -s;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 900;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);
  return sun;
}
