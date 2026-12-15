/* Binary encoding for the two high-rate unreliable messages: snapshots ("s") and inputs ("in").
 * Everything else stays JSON, including destroy and init. Decoding returns the same object shapes as protocol.ts, so
 * game code never sees the wire format. Layouts (little endian):
 *
 * snapshot: u8 type | u32 k | i32 a | u16 time | u16 nMech | mech* | u8 hasMe [me] | u16 nFx | fx* | u16 nNpc | npc* | u16 nPickup | pickup*
 *   npc:    u16 id | u8 type | i16 x,y,z (2.5 cm) | u16 yaw | u16 hp | u8 flags | u16 turret yaw | i16 gun pitch (1e-4 rad)
 *   pickup: u16 id | i16 x,y,z (2.5 cm) | u8 kind
 *   mech:   u16 id | i16 x,y,z (2.5 cm) | u16 legYaw,torsoYaw | i16 pitch (1e-4 rad) | u8 flags (bit 0 alive, 1 ability mode, 2 slowed, 3 marked, 4 barrier up)
 *           | u16 hpTorso,hpLegs | u8 offline-weapons mask | u8 respawn | u16 score   = 23 B
 *   me:     f64 x,y,z,ly,ty,vy,jc,slow,rx,rz | u8 flags (bit 0 grounded, bit 1 ability key held, bit 2 ability mode) | u8 nW | weapon*
 *           (exact: reconciliation replays inputs from this state, and even float32 rounding
 *            flips character-controller decisions, causing visible corrections)
 *   weapon: u8 present | u16 ammo | u8 state | u16 timer | i16 cooldown | u16 sinceFire | u16 refillAcc (ms / 1e-3) | u16 hp | u8 armed
 *   fx "h": u8 0 | u16 mech | u8 mount | i16 end x,y,z (2.5 cm)
 *   fx "n": u8 2 | u8 weapon index | u16 npc | i16 origin x,y,z (2.5 cm) | i16 dir x,y,z (/32767)
 *   fx "p": u8 1 | u16 mech | u8 mount | u32 seq | u8 pellet | i16 origin x,y,z (2.5 cm) | i16 dir x,y,z (/32767)
 * inputs:   u8 type | u8 n | cmd*
 *   cmd:    u32 s | f32 mx,mz,y,p | u8 f | f32 aim x,y,z | f32 rt                    = 37 B
 */
import { wrapAngle } from "../sim/kinematics";
import type { ClientMsg, Fx, InputCmd, SnapMech, Snapshot } from "./protocol";

const T_SNAP = 1;
const T_INPUT = 2;
const POS = 40; // 2.5 cm, range ±819 m (maps are ±400 m)
const FX_END = 40; // 2.5 cm, range ±819 m (hitscan end points can leave the map)
const ANG = 65536 / (Math.PI * 2);
const PITCH = 10000;
const DIR = 32767;

class Writer {
  private buf = new ArrayBuffer(1024);
  private v = new DataView(this.buf);
  o = 0;
  private need(n: number) {
    if (this.o + n <= this.buf.byteLength) return;
    const next = new ArrayBuffer(Math.max(this.buf.byteLength * 2, this.o + n));
    new Uint8Array(next).set(new Uint8Array(this.buf, 0, this.o));
    this.buf = next;
    this.v = new DataView(next);
  }
  u8(x: number) {
    this.need(1);
    this.v.setUint8(this.o, clamp(x, 0, 255));
    this.o += 1;
  }
  u16(x: number) {
    this.need(2);
    this.v.setUint16(this.o, clamp(x, 0, 65535), true);
    this.o += 2;
  }
  i16(x: number) {
    this.need(2);
    this.v.setInt16(this.o, clamp(x, -32768, 32767), true);
    this.o += 2;
  }
  u32(x: number) {
    this.need(4);
    this.v.setUint32(this.o, clamp(x, 0, 4294967295), true);
    this.o += 4;
  }
  i32(x: number) {
    this.need(4);
    this.v.setInt32(this.o, clamp(x, -2147483648, 2147483647), true);
    this.o += 4;
  }
  f32(x: number) {
    this.need(4);
    this.v.setFloat32(this.o, x, true);
    this.o += 4;
  }
  f64(x: number) {
    this.need(8);
    this.v.setFloat64(this.o, x, true);
    this.o += 8;
  }
  done(): ArrayBuffer {
    return this.buf.slice(0, this.o);
  }
}

class Reader {
  private v: DataView;
  o = 0;
  constructor(buf: ArrayBuffer) {
    this.v = new DataView(buf);
  }
  u8() {
    return this.v.getUint8(this.o++);
  }
  u16() {
    const x = this.v.getUint16(this.o, true);
    this.o += 2;
    return x;
  }
  i16() {
    const x = this.v.getInt16(this.o, true);
    this.o += 2;
    return x;
  }
  u32() {
    const x = this.v.getUint32(this.o, true);
    this.o += 4;
    return x;
  }
  i32() {
    const x = this.v.getInt32(this.o, true);
    this.o += 4;
    return x;
  }
  f32() {
    const x = this.v.getFloat32(this.o, true);
    this.o += 4;
    return x;
  }
  f64() {
    const x = this.v.getFloat64(this.o, true);
    this.o += 8;
    return x;
  }
}

function clamp(x: number, lo: number, hi: number) {
  x = Math.round(x);
  return x < lo ? lo : x > hi ? hi : x || 0;
}
const angOut = (a: number) => ((wrapAngle(a) + Math.PI * 2) % (Math.PI * 2)) * ANG;
const angIn = (u: number) => wrapAngle(u / ANG);

// ---------------------------------------------------------------- snapshot

function encodeSnapshot(s: Snapshot): ArrayBuffer {
  const w = new Writer();
  w.u8(T_SNAP);
  w.u32(s.k);
  w.i32(s.a);
  w.u16(s.time);
  w.u16(s.m.length);
  for (const m of s.m) {
    w.u16(m[0]);
    w.i16(m[1] * POS);
    w.i16(m[2] * POS);
    w.i16(m[3] * POS);
    w.u16(angOut(m[4]));
    w.u16(angOut(m[5]));
    w.i16(m[6] * PITCH);
    w.u8(m[7]);
    w.u16(m[8]);
    w.u16(m[9]);
    w.u8(m[10]);
    w.u8(m[11]);
    w.u16(m[12]);
  }
  const me = s.me;
  w.u8(me ? 1 : 0);
  if (me) {
    for (const x of [me.x, me.y, me.z, me.ly, me.ty, me.vy, me.jc, me.sl, me.rx, me.rz]) w.f64(x);
    w.u8(me.g);
    w.u8(me.w.length);
    for (const ws of me.w) {
      w.u8(ws.length ? 1 : 0);
      if (!ws.length) continue;
      w.u16(ws[0]);
      w.u8(ws[1]);
      w.u16(ws[2] * 1000);
      w.i16(ws[3] * 1000);
      w.u16(Math.min(ws[4], 60) * 1000); // only compared against refill delays of a few seconds
      w.u16(ws[5] * 1000);
      w.u16(ws[6]);
      w.u8(ws[7] ?? 1);
    }
  }
  w.u16(s.fx.length);
  for (const f of s.fx) {
    if (f[0] === "n") {
      w.u8(2);
      w.u8(f[1]);
      w.u16(f[2]);
      for (let i = 3; i < 6; i++) w.i16((f[i] as number) * POS);
      for (let i = 6; i < 9; i++) w.i16((f[i] as number) * DIR);
    } else if (f[0] === "h") {
      w.u8(0);
      w.u16(f[1]);
      w.u8(f[2]);
      for (let i = 3; i < 6; i++) w.i16((f[i] as number) * FX_END);
    } else {
      w.u8(1);
      w.u16(f[1]);
      w.u8(f[2]);
      w.u32(f[3]);
      w.u8(f[4]);
      for (let i = 5; i < 8; i++) w.i16((f[i] as number) * POS);
      for (let i = 8; i < 11; i++) w.i16((f[i] as number) * DIR);
    }
  }
  w.u16(s.npc.length);
  for (const n of s.npc) {
    w.u16(n[0]);
    w.u8(n[1]);
    for (let i = 2; i < 5; i++) w.i16(n[i] * POS);
    w.u16(angOut(n[5]));
    w.u16(n[6]);
    w.u8(n[7]);
    w.u16(angOut(n[8]));
    w.i16(n[9] * PITCH);
  }
  w.u16(s.pk.length);
  for (const p of s.pk) {
    w.u16(p[0]);
    for (let i = 1; i < 4; i++) w.i16(p[i] * POS);
    w.u8(p[4]);
  }
  return w.done();
}

function decodeSnapshot(r: Reader): Snapshot {
  const k = r.u32();
  const a = r.i32();
  const time = r.u16();
  const m: SnapMech[] = [];
  for (let n = r.u16(); n > 0; n--) {
    m.push([
      r.u16(),
      r.i16() / POS,
      r.i16() / POS,
      r.i16() / POS,
      angIn(r.u16()),
      angIn(r.u16()),
      r.i16() / PITCH,
      r.u8(),
      r.u16(),
      r.u16(),
      r.u8(),
      r.u8(),
      r.u16(),
    ]);
  }
  const s: Snapshot = { t: "s", k, a, m, fx: [], npc: [], pk: [], time };
  if (r.u8()) {
    const [x, y, z, ly, ty, vy, jc, sl, rx, rz] = [r.f64(), r.f64(), r.f64(), r.f64(), r.f64(), r.f64(), r.f64(), r.f64(), r.f64(), r.f64()];
    const g = r.u8();
    const w: number[][] = [];
    for (let n = r.u8(); n > 0; n--) {
      if (!r.u8()) w.push([]);
      else w.push([r.u16(), r.u8(), r.u16() / 1000, r.i16() / 1000, r.u16() / 1000, r.u16() / 1000, r.u16(), r.u8()]);
    }
    s.me = { x, y, z, ly, ty, vy, g, jc, sl, rx, rz, w };
  }
  for (let n = r.u16(); n > 0; n--) {
    let f: Fx;
    const kind = r.u8();
    if (kind === 2) f = ["n", r.u8(), r.u16(), r.i16() / POS, r.i16() / POS, r.i16() / POS, r.i16() / DIR, r.i16() / DIR, r.i16() / DIR];
    else if (kind === 0) f = ["h", r.u16(), r.u8(), r.i16() / FX_END, r.i16() / FX_END, r.i16() / FX_END];
    else f = ["p", r.u16(), r.u8(), r.u32(), r.u8(), r.i16() / POS, r.i16() / POS, r.i16() / POS, r.i16() / DIR, r.i16() / DIR, r.i16() / DIR];
    s.fx.push(f);
  }
  for (let n = r.u16(); n > 0; n--) s.npc.push([r.u16(), r.u8(), r.i16() / POS, r.i16() / POS, r.i16() / POS, angIn(r.u16()), r.u16(), r.u8(), angIn(r.u16()), r.i16() / PITCH]);
  for (let n = r.u16(); n > 0; n--) s.pk.push([r.u16(), r.i16() / POS, r.i16() / POS, r.i16() / POS, r.u8()]);
  return s;
}

// ------------------------------------------------------------------ inputs

function encodeInputs(cmds: InputCmd[]): ArrayBuffer {
  const w = new Writer();
  w.u8(T_INPUT);
  w.u8(cmds.length);
  for (const c of cmds) {
    w.u32(c.s);
    w.f32(c.mx);
    w.f32(c.mz);
    w.f32(c.y);
    w.f32(c.p);
    w.u8(c.f);
    w.f32(c.a[0]);
    w.f32(c.a[1]);
    w.f32(c.a[2]);
    w.f32(c.rt);
  }
  return w.done();
}

function decodeInputs(r: Reader): ClientMsg {
  const c: InputCmd[] = [];
  for (let n = r.u8(); n > 0; n--) {
    c.push({ s: r.u32(), mx: r.f32(), mz: r.f32(), y: r.f32(), p: r.f32(), f: r.u8(), a: [r.f32(), r.f32(), r.f32()], rt: r.f32() });
  }
  return { t: "in", c };
}

/**
 * Round a command exactly the way the wire will. The client must predict with the
 * quantized command, or its prediction drifts from what the host simulates.
 */
export function quantizeCmd(cmd: InputCmd): InputCmd {
  return (decodeInputs(new Reader(encodeInputs([cmd]).slice(1))) as { c: InputCmd[] }).c[0];
}

// ------------------------------------------------------------------ public

/** Binary form for snapshots and inputs, null for messages that stay JSON. */
export function encodeMsg(msg: unknown): ArrayBuffer | null {
  const t = (msg as { t?: string } | null)?.t;
  if (t === "s") return encodeSnapshot(msg as Snapshot);
  if (t === "in") return encodeInputs((msg as { c: InputCmd[] }).c);
  return null;
}

/** Throws on malformed input. */
export function decodeMsg(buf: ArrayBuffer): unknown {
  const r = new Reader(buf);
  const t = r.u8();
  if (t === T_SNAP) return decodeSnapshot(r);
  if (t === T_INPUT) return decodeInputs(r);
  throw new Error(`unknown binary message ${t}`);
}
