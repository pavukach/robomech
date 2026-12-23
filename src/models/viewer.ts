/**
 * Dev-only model viewer: `npm run dev`, open /models.html. Edits to src/models/ hot-reload.
 * Query: show=mechs|weapons|npcs|pickups|<chassis id>, ids=<id,id,...> (only these weapons / NPCs), w=<n> (n-th weapon of each class on the mechs),
 * walk=1, mode=1 (rolled up / second weapon set / sieged / turbo on), burst=1 (ability at work: jets), repair=1|2 (drones: charging,
 * repairing), slow=1, paint=<paint id>, decal=<decal id> (worn everywhere), pitch=<rad>, yaw=<deg>, dead=1, cam=<deg> (camera orbit angle), zoom=<x>.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CHASSIS, chassis, MECH_SCALE as K } from "../content/mechs";
import { placesOf, sanitizeSkin } from "../content/cosmetics";
import { GAME } from "../content/data";
import { WEAPONS, weaponsForClass, type MountClass } from "../content/weapons";
import { MechModel, PLAYER_COLORS, WeaponModel } from "../render/MechModel";
import { Showroom } from "../render/Showroom";
import { NPCS } from "../content/npcs";
import { npcGroup, pickupGroup } from "../render/Npcs";

const q = new URLSearchParams(location.search);
const show = q.get("show") ?? "mechs";
const wi = Number(q.get("w") ?? 0);
const walk = q.get("walk") === "1";
const pitch = Number(q.get("pitch") ?? 0);
const yaw = (Number(q.get("yaw") ?? 0) * Math.PI) / 180;
const dead = q.get("dead") === "1";
const camAngle = (Number(q.get("cam") ?? 25) * Math.PI) / 180;
const zoom = Number(q.get("zoom") ?? 1);
const mode = Number(q.get("mode") ?? 0);
const ids = q.get("ids")?.split(",");
const fx = { burst: q.get("burst") === "1", repair: Number(q.get("repair") ?? 0), slow: q.get("slow") === "1" };
const picked = <T extends { id: string }>(list: T[]) => (ids ? list.filter((x) => ids.includes(x.id)) : list);

const canvas = document.getElementById("gl") as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const room = new Showroom();
const cam = room.camera;
const controls = new OrbitControls(cam, canvas);
const mechs: MechModel[] = [];
const label = document.getElementById("label")!;

function loadoutFor(id: string) {
  const c = chassis(id);
  const pick = (cls: MountClass) => {
    const list = weaponsForClass(cls);
    return list[wi % list.length]?.id ?? null;
  };
  const skin = sanitizeSkin(c.id, Object.fromEntries(placesOf(c.id).map((p) => [p.id, q.get(p.kind === "decal" ? "decal" : "paint")])));
  return { skin, chassis: c.id, weapons: c.mounts.map((m) => pick(m.cls)), groups: c.mounts.map((m) => m.group) };
}

let size = 8;
let centreY = 3;
if (show === "weapons") {
  const classes: MountClass[] = ["light", "medium", "heavy"];
  classes.forEach((cls, row) => {
    const list = picked(WEAPONS).filter((w) => w.cls === cls);
    list.forEach((w, i) => {
      const m = new WeaponModel(w);
      m.root.position.set((i - (list.length - 1) / 2) * 4 * GAME.weaponScale, 1 + (2 - row) * 1.8 * GAME.weaponScale, 0);
      m.root.rotation.y = Math.PI / 2 + yaw;
      room.stage.add(m.root);
    });
  });
  label.textContent = classes.map((c) => `${c}: ${picked(WEAPONS).filter((w) => w.cls === c).map((w) => w.name).join(", ")}`).reverse().join("\n");
  size = Math.max(13, 2.2 * Math.max(...classes.map((c) => picked(WEAPONS).filter((w) => w.cls === c).length))) * GAME.weaponScale;
  centreY = 1 + 1.8 * GAME.weaponScale;
} else if (show === "pickups") {
  ([0, 1] as const).forEach((k) => {
    const g = pickupGroup(k);
    g.position.set((k - 0.5) * 6, 2, 0);
    g.rotation.y = 0.6 + yaw;
    room.stage.add(g);
  });
  label.textContent = "REPAIR PACK, REMNANT";
  size = 9;
  centreY = 2;
} else if (show === "npcs") {
  const list = picked(NPCS);
  list.forEach((n, i) => {
    const g = npcGroup(n, i === 0, -0.5, 0.15);
    g.position.set((i - (list.length - 1) / 2) * 22, 0, 0);
    g.rotation.y = 0.6 + yaw;
    room.stage.add(g);
  });
  label.textContent = list.map((n) => `${n.name}: ${n.weapon ?? (n.suicide ? "suicide" : "unarmed")}, ${n.hp} hp`).join("\n");
  size = 22 * Math.max(1, list.length / 3);
  centreY = 6;
} else {
  const ids = show === "mechs" ? CHASSIS.map((c) => c.id) : [show];
  ids.forEach((id, i) => {
    const c = chassis(id);
    const m = new MechModel(c, loadoutFor(id), PLAYER_COLORS[i % PLAYER_COLORS.length]);
    m.root.userData.x = (i - (ids.length - 1) / 2) * 11 * K;
    m.setState(!dead);
    m.setFx(fx);
    room.stage.add(m.root);
    mechs.push(m);
  });
  label.textContent = ids.map((id) => `${id}: ${loadoutFor(id).weapons.join(", ")}`).join("\n");
  size = (ids.length > 1 ? 18 : 7) * K;
  centreY = (ids.length > 1 ? 3.2 : 3.6) * K;
}

const dist = (size * 1.6) / zoom;
cam.position.set(Math.sin(camAngle) * dist, centreY + size * 0.25, Math.cos(camAngle) * dist);
controls.target.set(0, centreY, 0);
controls.update();

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  room.resize(innerWidth, innerHeight);
}
addEventListener("resize", resize);
resize();

let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  for (const m of mechs) {
    const speed = walk ? 20 : 0;
    m.update({ x: m.root.userData.x, y: 0, z: 0, legYaw: yaw, torsoYaw: yaw, pitch, mode }, speed, dead ? 0.5 : dt);
  }
  controls.update();
  renderer.render(room.scene, cam);
});
