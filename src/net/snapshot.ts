/* Snapshot delta coding (docs/netcode.md#wire-format). Layout (after the type byte):
 *
 *   u32 k | u8 dk (baseline = tick k - dk, 0: none, a full snapshot) | vi a - base.a | vi time - base.time
 *   table*3 (mechs, NPCs, pickups):  vu nRemoved | u16 id* | vu nChanged | (u16 id | u8 group mask | group fields)*
 *   me:      u8 present | u16 field mask | changed fields (f64 x,y,z,ly,ty,vy,jc,sl,rp,rx,rz,lk,lp,ld; u8 g) | u8 nWeapons | u16 changed mask | weapon*
 *   weapon:  u8 present | u16 ammo | u8 state | u16 timer | i16 cooldown | u16 sinceFire | u16 refillAcc (ms) | u16 hp | u8 armed
 *   fx:      vu n | entry*
 *     "h": u8 0 | u16 mech | u8 mount | i16 end x,y,z (2.5 cm)
 *     "p": u8 1 | u16 mech | u8 mount | vu seq | i16 origin x,y,z | u8 n | (u8 pellet | i16 dir x,y,z (/32767))*n   (one shot's pellets)
 *     "p" missile: u8 3 | the same, then vi target key | i16 climb height (x10) after the origin, before n
 *     "n": u8 2 | u8 weapon index | u16 npc | i16 origin x,y,z | i16 dir x,y,z
 *
 * The tables are described by the schemas below: a column has a kind (its wire form and quantization), and columns
 * are grouped; a changed entity sends the groups with a changed column. A new entity sends them all.
 *
 * The host keeps (per client) the snapshots it sent; the client acks the newest it decoded (in its inputs), and the
 * host diffs against that one. The client keeps what it decoded, so it can rebuild a full snapshot from a delta.
 */
import { WEAPONS } from "../content/weapons";
import { wrapAngle } from "../sim/kinematics";
import type { Fx, SnapMech, Snapshot } from "./protocol";
import { clamp, Reader, Writer } from "./wire";

const POS = 40; // 2.5 cm, range ±819 m (maps are ±400 m; hitscan end points can leave the map)
const DIR = 32767;
const PITCH = 10000;
const TWO_PI = Math.PI * 2;
const ANG = 65536 / TWO_PI;

/** a baseline older than this many ticks is not used (a full snapshot instead); must fit a byte */
const MAX_BASE_TICKS = 200;
/** a full snapshot at least this often (in snapshots), so any drift between host and client heals */
const KEY_EVERY = 150;
/** snapshots kept: by the host to find the acked one, by the client as baselines */
const SENT_KEEP = 48;
const RING_KEEP = 64;

// ------------------------------------------------------------------ columns

export type Kind = "u8" | "u16" | "i16" | "vu" | "pos" | "ang" | "pit";

export function quant(k: Kind, v: number): number {
  switch (k) {
    case "u8":
      return clamp(v, 0, 255);
    case "u16":
      return clamp(v, 0, 65535);
    case "i16":
      return clamp(v, -32768, 32767);
    case "vu":
      return clamp(v, 0, 4294967295);
    case "pos":
      return clamp(v * POS, -32768, 32767);
    case "pit":
      return clamp(v * PITCH, -32768, 32767);
    case "ang":
      return Math.round(((wrapAngle(v) + TWO_PI) % TWO_PI) * ANG) & 65535;
  }
}

export function dequant(k: Kind, q: number): number {
  switch (k) {
    case "pos":
      return q / POS;
    case "pit":
      return q / PITCH;
    case "ang":
      return wrapAngle(q / ANG);
    default:
      return q;
  }
}

function put(w: Writer, k: Kind, q: number) {
  switch (k) {
    case "u8":
      return w.u8(q);
    case "vu":
      return w.vu(q);
    case "u16":
    case "ang":
      return w.u16(q);
    default:
      return w.i16(q);
  }
}

function get(r: Reader, k: Kind): number {
  switch (k) {
    case "u8":
      return r.u8();
    case "vu":
      return r.vu();
    case "u16":
    case "ang":
      return r.u16();
    default:
      return r.i16();
  }
}

// ------------------------------------------------------------------- tables

interface Schema {
  cols: Kind[]; // column 0 is the entity id
  groups: number[][];
  full: number;
}
const schema = (cols: Kind[], groups: number[][]): Schema => ({ cols, groups, full: (1 << groups.length) - 1 });

/** mech: id, x, y, z, legYaw, torsoYaw, pitch, flags, hpTorso, hpLegs, offline mask, respawn, score */
const MECH = schema(["u16", "pos", "pos", "pos", "ang", "ang", "pit", "u8", "u16", "u16", "u8", "u8", "vu"], [[1, 2, 3], [4, 5, 6], [7], [8, 9], [10], [11], [12]]);
/** NPC: id, type, x, y, z, yaw, hp, flags, gun yaw, gun pitch, hull tilt (the type is its own group: sent when the NPC is new) */
const NPC = schema(["u16", "u8", "pos", "pos", "pos", "ang", "u16", "u8", "ang", "pit", "pit", "pit"], [[2, 3, 4, 5, 10, 11], [6], [7], [8, 9], [1]]);
/** pickup: id, x, y, z, kind */
const PICK = schema(["u16", "pos", "pos", "pos", "u8"], [[1, 2, 3], [4]]);
const TABLES = [MECH, NPC, PICK];

/** an entity: its quantized columns, and the tuple the game reads (made when decoded; shared while unchanged) */
interface Ent {
  q: number[];
  t: number[] | null;
}
type Tab = Map<number, Ent>;

export interface Frame {
  time: number;
  tabs: Tab[];
}

const frames = new WeakMap<object, Frame>();

/** the quantized form of a snapshot's shared part; built once however many clients it goes to (keyed by its mech list) */
function frameOf(s: Snapshot): Frame {
  let f = frames.get(s.m);
  if (f) return f;
  const lists = [s.m, s.npc, s.pk] as number[][][];
  f = {
    time: s.time,
    tabs: TABLES.map((sch, i) => {
      const tab: Tab = new Map();
      for (const t of lists[i]) {
        const q = new Array<number>(sch.cols.length);
        for (let c = 0; c < q.length; c++) q[c] = quant(sch.cols[c], t[c]);
        tab.set(q[0], { q, t: null });
      }
      return tab;
    }),
  };
  frames.set(s.m, f);
  return f;
}

const masks: number[] = [];

function writeTab(w: Writer, sch: Schema, cur: Tab, base: Tab | null) {
  let removed = 0;
  if (base) for (const id of base.keys()) if (!cur.has(id)) removed++;
  w.vu(removed);
  if (removed) for (const id of base!.keys()) if (!cur.has(id)) w.u16(id);

  masks.length = 0;
  let changed = 0;
  for (const [id, e] of cur) {
    const b = base?.get(id);
    let m = sch.full;
    if (b) {
      m = 0;
      for (let g = 0; g < sch.groups.length; g++) {
        for (const c of sch.groups[g]) {
          if (e.q[c] !== b.q[c]) {
            m |= 1 << g;
            break;
          }
        }
      }
    }
    masks.push(m);
    if (m) changed++;
  }
  w.vu(changed);
  let i = 0;
  for (const [id, e] of cur) {
    const m = masks[i++];
    if (!m) continue;
    w.u16(id);
    w.u8(m);
    for (let g = 0; g < sch.groups.length; g++) if (m & (1 << g)) for (const c of sch.groups[g]) put(w, sch.cols[c], e.q[c]);
  }
}

/** apply a table delta to the baseline's table (a new one: the baseline's entities that did not change are shared) */
function readTab(r: Reader, sch: Schema, base: Tab | null): Tab {
  const cur: Tab = new Map(base ?? undefined);
  for (let n = r.vu(); n > 0; n--) cur.delete(r.u16());
  const fresh: Ent[] = [];
  for (let n = r.vu(); n > 0; n--) {
    const id = r.u16();
    const m = r.u8();
    const old = cur.get(id);
    if (!old && m !== sch.full) throw new Error("delta for an entity the baseline lacks");
    const q = old ? old.q.slice() : new Array<number>(sch.cols.length).fill(0);
    q[0] = id;
    for (let g = 0; g < sch.groups.length; g++) if (m & (1 << g)) for (const c of sch.groups[g]) q[c] = get(r, sch.cols[c]);
    const e: Ent = { q, t: null };
    cur.set(id, e);
    fresh.push(e);
  }
  for (const e of fresh) e.t = e.q.map((v, i) => dequant(sch.cols[i], v));
  return cur;
}

// ----------------------------------------------------------------------- me

/** the weapon columns' wire kinds and scales (the timers go over in ms) */
const WK: Kind[] = ["u16", "u8", "u16", "i16", "u16", "u16", "u16", "u8"];
const WS = [1, 1, 1000, 1000, 1000, 1000, 1, 1];
/** time since firing is only ever compared with a refill delay, so it stops mattering past the longest one */
const SINCE_CAP = Math.ceil(Math.max(1, ...WEAPONS.map((x) => x.refillDelay ?? 1))) + 1;
const ME_FIELDS = 15; // x y z ly ty vy jc sl rp rx rz lk lp ld (f64), g (u8)
const ME_ALL = (1 << ME_FIELDS) - 1;

/** the recipient's own state, quantized where it is (the weapons' timers) and exact where it must be */
interface MeQ {
  f: number[];
  w: (number[] | null)[];
}

function meQ(me: NonNullable<Snapshot["me"]>): MeQ {
  return {
    f: [me.x, me.y, me.z, me.ly, me.ty, me.vy, me.jc, me.sl, me.rp, me.rx, me.rz, me.lk, me.lp, me.ld, me.g],
    w: me.w.map((ws) => (ws.length ? WK.map((k, i) => quant(k, (i === 4 ? Math.min(ws[i], SINCE_CAP) : (ws[i] ?? (i === 7 ? 1 : 0))) * WS[i])) : null)),
  };
}

function meOut(q: MeQ): NonNullable<Snapshot["me"]> {
  const [x, y, z, ly, ty, vy, jc, sl, rp, rx, rz, lk, lp, ld, g] = q.f;
  return { x, y, z, ly, ty, vy, g, jc, sl, rp, rx, rz, lk, lp, ld, w: q.w.map((ws) => (ws ? ws.map((v, i) => v / WS[i]) : [])) };
}

function sameWeapon(a: number[] | null | undefined, b: number[] | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function writeMe(w: Writer, me: MeQ | null, base: MeQ | null) {
  w.u8(me ? 1 : 0);
  if (!me) return;
  let mask = ME_ALL;
  if (base) {
    mask = 0;
    for (let i = 0; i < ME_FIELDS; i++) if (me.f[i] !== base.f[i]) mask |= 1 << i;
  }
  w.u16(mask);
  for (let i = 0; i < ME_FIELDS - 1; i++) if (mask & (1 << i)) w.f64(me.f[i]);
  if (mask & (1 << (ME_FIELDS - 1))) w.u8(me.f[ME_FIELDS - 1]);
  const n = Math.min(me.w.length, 16);
  w.u8(n);
  let wm = 0;
  for (let i = 0; i < n; i++) if (!base || !sameWeapon(me.w[i], base.w[i])) wm |= 1 << i;
  w.u16(wm);
  for (let i = 0; i < n; i++) {
    if (!(wm & (1 << i))) continue;
    const q = me.w[i];
    w.u8(q ? 1 : 0);
    if (q) for (let j = 0; j < WK.length; j++) put(w, WK[j], q[j]);
  }
}

function readMe(r: Reader, base: MeQ | null): MeQ | null {
  if (!r.u8()) return null;
  const mask = r.u16();
  if (!base && mask !== ME_ALL) throw new Error("delta for a state the baseline lacks");
  const f = base ? base.f.slice() : new Array<number>(ME_FIELDS).fill(0);
  for (let i = 0; i < ME_FIELDS - 1; i++) if (mask & (1 << i)) f[i] = r.f64();
  if (mask & (1 << (ME_FIELDS - 1))) f[ME_FIELDS - 1] = r.u8();
  const n = r.u8();
  const wm = r.u16();
  const w: (number[] | null)[] = [];
  for (let i = 0; i < n; i++) {
    if (wm & (1 << i)) w.push(r.u8() ? WK.map((k) => get(r, k)) : null);
    else w.push(base?.w[i] ?? null);
  }
  return { f, w };
}

// ----------------------------------------------------------------------- fx

/** two projectile effects of one shot (same shooter, mount and input, from the same muzzle): pellets */
function sameShot(a: Fx, b: Fx): boolean {
  const x = a as unknown as number[];
  const y = b as unknown as number[];
  return b[0] === "p" && x[1] === y[1] && x[2] === y[2] && x[3] === y[3] && x[5] === y[5] && x[6] === y[6] && x[7] === y[7];
}
const runs: number[] = [];

function writeFx(w: Writer, fx: Fx[]) {
  runs.length = 0;
  for (let i = 0; i < fx.length; ) {
    let j = i + 1;
    if (fx[i][0] === "p") while (j < fx.length && j - i < 255 && sameShot(fx[i], fx[j])) j++;
    runs.push(i, j);
    i = j;
  }
  w.vu(runs.length / 2);
  for (let r = 0; r < runs.length; r += 2) {
    const f = fx[runs[r]] as unknown as number[];
    const end = runs[r + 1];
    if (fx[runs[r]][0] === "n") {
      w.u8(2);
      w.u8(f[1]);
      w.u16(f[2]);
      for (let i = 3; i < 6; i++) w.i16(f[i] * POS);
      for (let i = 6; i < 9; i++) w.i16(f[i] * DIR);
    } else if (fx[runs[r]][0] === "h") {
      w.u8(0);
      w.u16(f[1]);
      w.u8(f[2]);
      for (let i = 3; i < 6; i++) w.i16(f[i] * POS);
    } else {
      const missile = f.length > 11;
      w.u8(missile ? 3 : 1);
      w.u16(f[1]);
      w.u8(f[2]);
      w.vu(f[3]);
      for (let i = 5; i < 8; i++) w.i16(f[i] * POS);
      if (missile) {
        w.vi(f[11]);
        w.i16(f[12] * 10);
      }
      w.u8(end - runs[r]);
      for (let k = runs[r]; k < end; k++) {
        const p = fx[k] as unknown as number[];
        w.u8(p[4]);
        for (let i = 8; i < 11; i++) w.i16(p[i] * DIR);
      }
    }
  }
}

function readFx(r: Reader): Fx[] {
  const out: Fx[] = [];
  for (let n = r.vu(); n > 0; n--) {
    const kind = r.u8();
    if (kind === 2) out.push(["n", r.u8(), r.u16(), r.i16() / POS, r.i16() / POS, r.i16() / POS, r.i16() / DIR, r.i16() / DIR, r.i16() / DIR]);
    else if (kind === 0) out.push(["h", r.u16(), r.u8(), r.i16() / POS, r.i16() / POS, r.i16() / POS]);
    else {
      const mech = r.u16();
      const mount = r.u8();
      const seq = r.vu();
      const [ox, oy, oz] = [r.i16() / POS, r.i16() / POS, r.i16() / POS];
      const tk = kind === 3 ? r.vi() : 0;
      const climb = kind === 3 ? r.i16() / 10 : 0;
      for (let c = r.u8(); c > 0; c--) {
        const pellet = r.u8();
        const d: [number, number, number] = [r.i16() / DIR, r.i16() / DIR, r.i16() / DIR];
        out.push(kind === 3 ? ["p", mech, mount, seq, pellet, ox, oy, oz, ...d, tk, climb] : ["p", mech, mount, seq, pellet, ox, oy, oz, ...d]);
      }
    }
  }
  return out;
}

// ----------------------------------------------------------- encoder, decoder

interface Sent {
  k: number;
  a: number;
  frame: Frame;
  me: MeQ | null;
}

/** Host side, one per client: what was sent, and which of it the client has confirmed. */
export class SnapEncoder {
  private sent: Sent[] = [];
  private acked: Sent | null = null;
  private since = 0;

  /** the client's ack: the low 16 bits of the newest snapshot tick it holds; 0: it holds none (send a full one) */
  ack(k16: number) {
    if (k16 === 0) {
      this.acked = null;
      return;
    }
    for (let i = this.sent.length - 1; i >= 0; i--) {
      const s = this.sent[i];
      if ((s.k & 0xffff) === k16) {
        if (!this.acked || s.k > this.acked.k) this.acked = s;
        return;
      }
    }
  }

  reset() {
    this.sent.length = 0;
    this.acked = null;
    this.since = 0;
  }

  write(w: Writer, s: Snapshot) {
    const frame = frameOf(s);
    let base = this.acked;
    if (base && (s.k <= base.k || s.k - base.k > MAX_BASE_TICKS || this.since >= KEY_EVERY)) base = null;
    this.since = base ? this.since + 1 : 0;
    w.u32(s.k);
    w.u8(base ? s.k - base.k : 0);
    w.vi(s.a - (base ? base.a : 0));
    w.vi(frame.time - (base ? base.frame.time : 0));
    for (let t = 0; t < TABLES.length; t++) writeTab(w, TABLES[t], frame.tabs[t], base ? base.frame.tabs[t] : null);
    const me = s.me ? meQ(s.me) : null;
    writeMe(w, me, base?.me ?? null);
    writeFx(w, s.fx);
    this.sent.push({ k: s.k, a: s.a, frame, me });
    if (this.sent.length > SENT_KEEP) this.sent.shift();
  }
}

interface Got {
  a: number;
  time: number;
  tabs: Tab[];
  me: MeQ | null;
}

/** Client side: what it decoded (the baselines), and the tick it acks. */
export class SnapDecoder {
  /** newest tick decoded; 0: none, or the last one failed (the ack then asks for a full snapshot) */
  latest = 0;
  private ring = new Map<number, Got>();

  reset() {
    this.ring.clear();
    this.latest = 0;
  }

  read(r: Reader): Snapshot {
    try {
      return this.decode(r);
    } catch (e) {
      this.latest = 0;
      throw e;
    }
  }

  private decode(r: Reader): Snapshot {
    const k = r.u32();
    const dk = r.u8();
    if (k + 300 < this.latest) this.reset(); // a new match began (ticks start over)
    const base = dk ? this.ring.get(k - dk) : undefined;
    if (dk && !base) throw new Error("baseline lost");
    const a = r.vi() + (base ? base.a : 0);
    const time = r.vi() + (base ? base.time : 0);
    const tabs = TABLES.map((sch, t) => readTab(r, sch, base ? base.tabs[t] : null));
    const me = readMe(r, base?.me ?? null);
    const fx = readFx(r);
    this.ring.set(k, { a, time, tabs, me });
    if (this.ring.size > RING_KEEP) this.ring.delete(this.ring.keys().next().value!);
    if (k > this.latest) this.latest = k;
    const list = (t: number) => Array.from(tabs[t].values(), (e) => e.t!);
    const s: Snapshot = { t: "s", k, a, m: list(0) as SnapMech[], fx, npc: list(1) as Snapshot["npc"], pk: list(2) as Snapshot["pk"], time };
    if (me) s.me = meOut(me);
    return s;
  }
}
