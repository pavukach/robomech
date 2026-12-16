/* Binary encoding of the frequent messages. Everything else stays JSON (lobby, roster, chat, kills). Decoding returns
 * the same object shapes as protocol.ts, so game code never sees the wire format. Little endian; the first byte is
 * the message type.
 *
 *   1 snapshot   see snapshot.ts (deltas against the snapshot the client acked)
 *   2 inputs     u16 ack | u8 n | vu seq of the first | cmd*n
 *      cmd:      u8 mask (bit 0 axes, 1 yaw, 2 pitch, 3 aim, 4 flags, 5 render tick) | the fields the mask names, in that order:
 *                i8 mx, mz (/127) | u16 yaw | i16 pitch (1e-4 rad) | i16 aim x,y,z (1/16 m) | u8 flags | render tick
 *      A cmd is coded against the one before it (the first against all zeros); the commands of a message are consecutive.
 *      The render tick is in 1/16 tick: the first cmd's as a varint, the others' as vi (difference - 16, 16 being one tick).
 *      ack: the low 16 bits of the newest snapshot tick the sender decoded, 0: none (see SnapEncoder.ack)
 *   3 hit marks  vu n | (vi damage | u8 killed | i16 x,y,z (0.1 m) | vi target)*n
 *   4 destroy    vu n | vi (id - previous id)*n | i16 origin x,y,z (2.5 cm)
 *   5 boom       i16 x,y,z (2.5 cm) | u16 radius (cm)
 *   6 start      vu n | vu (id - previous id)*n (the destroyed pieces, ascending) | the rest of the init as JSON
 */
import type { ClientMsg, HitMark, InputCmd } from "./protocol";
import { dequant, quant, SnapDecoder, SnapEncoder } from "./snapshot";
import { clamp, Reader, Writer } from "./wire";

const T_SNAP = 1;
const T_INPUT = 2;
const T_HM = 3;
const T_DESTROY = 4;
const T_BOOM = 5;
const T_START = 6;
const POS = 40;
const PITCH = 10000;
const AXIS = 127;
const AIM = 16;
const RT = 16;
const MAX_CMDS = 8;

/** The snapshot state of one link end: what it sent (and was acked) and what it decoded. */
export interface Link {
  enc: SnapEncoder;
  dec: SnapDecoder;
}

const W = new Writer();
const TE = new TextEncoder();
const TD = new TextDecoder();

// ------------------------------------------------------------------ inputs

/** a command in wire units */
interface QCmd {
  mx: number;
  mz: number;
  y: number;
  p: number;
  f: number;
  a: [number, number, number];
  rt: number;
}
const ZERO: QCmd = { mx: 0, mz: 0, y: 0, p: 0, f: 0, a: [0, 0, 0], rt: 0 };

function qCmd(c: InputCmd): QCmd {
  return {
    mx: clamp(c.mx * AXIS, -AXIS, AXIS),
    mz: clamp(c.mz * AXIS, -AXIS, AXIS),
    y: quant("ang", c.y),
    p: quant("i16", c.p * PITCH),
    f: clamp(c.f, 0, 255),
    a: [quant("i16", c.a[0] * AIM), quant("i16", c.a[1] * AIM), quant("i16", c.a[2] * AIM)],
    rt: clamp(c.rt * RT, 0, 4294967295),
  };
}

function fromQ(q: QCmd, s: number): InputCmd {
  return {
    s,
    mx: q.mx / AXIS,
    mz: q.mz / AXIS,
    y: dequant("ang", q.y),
    p: q.p / PITCH,
    f: q.f,
    a: [q.a[0] / AIM, q.a[1] / AIM, q.a[2] / AIM],
    rt: q.rt / RT,
  };
}

function encodeInputs(w: Writer, cmds: InputCmd[], ack: number) {
  // the commands of one message are consecutive: take the newest run
  let first = cmds.length - 1;
  while (first > 0 && cmds.length - first < MAX_CMDS && cmds[first - 1].s + 1 === cmds[first].s) first--;
  w.u8(T_INPUT);
  w.u16(ack);
  w.u8(cmds.length - first);
  w.vu(cmds[first].s);
  let p = ZERO;
  for (let i = first; i < cmds.length; i++) {
    const q = qCmd(cmds[i]);
    const rt = q.rt - p.rt - RT;
    let m = 0;
    if (q.mx !== p.mx || q.mz !== p.mz) m |= 1;
    if (q.y !== p.y) m |= 2;
    if (q.p !== p.p) m |= 4;
    if (q.a[0] !== p.a[0] || q.a[1] !== p.a[1] || q.a[2] !== p.a[2]) m |= 8;
    if (q.f !== p.f) m |= 16;
    if (i > first && rt !== 0) m |= 32;
    w.u8(m);
    if (m & 1) {
      w.i8(q.mx);
      w.i8(q.mz);
    }
    if (m & 2) w.u16(q.y);
    if (m & 4) w.i16(q.p);
    if (m & 8) for (const v of q.a) w.i16(v);
    if (m & 16) w.u8(q.f);
    if (i === first) w.vu(q.rt);
    else if (m & 32) w.vi(rt);
    p = q;
  }
}

function decodeInputs(r: Reader, link: Link): ClientMsg {
  const ack = r.u16();
  const n = r.u8();
  const s = r.vu();
  const c: InputCmd[] = [];
  let p = ZERO;
  for (let i = 0; i < n; i++) {
    const m = r.u8();
    const q: QCmd = { ...p, a: [...p.a] };
    if (m & 1) {
      q.mx = r.i8();
      q.mz = r.i8();
    }
    if (m & 2) q.y = r.u16();
    if (m & 4) q.p = r.i16();
    if (m & 8) q.a = [r.i16(), r.i16(), r.i16()];
    if (m & 16) q.f = r.u8();
    q.rt = i === 0 ? r.vu() : p.rt + RT + (m & 32 ? r.vi() : 0);
    c.push(fromQ(q, s + i));
    p = q;
  }
  link.enc.ack(ack);
  return { t: "in", c };
}

/**
 * Round a command exactly the way the wire will. The client must predict with the quantized command, or its
 * prediction drifts from what the host simulates.
 */
export function quantizeCmd(cmd: InputCmd): InputCmd {
  return fromQ(qCmd(cmd), cmd.s);
}

// ----------------------------------------------------------------- reliable

function encodeHits(w: Writer, v: HitMark[]) {
  w.u8(T_HM);
  w.vu(v.length);
  for (const [dmg, killed, x, y, z, tgt] of v) {
    w.vi(dmg);
    w.u8(killed);
    w.i16(x * 10);
    w.i16(y * 10);
    w.i16(z * 10);
    w.vi(tgt);
  }
}

function decodeHits(r: Reader): unknown {
  const v: HitMark[] = [];
  for (let n = r.vu(); n > 0; n--) v.push([r.vi(), r.u8(), r.i16() / 10, r.i16() / 10, r.i16() / 10, r.vi()]);
  return { t: "hm", v };
}

function encodeStart(w: Writer, msg: { init: { destroyed: number[] } }) {
  const ids = [...msg.init.destroyed].sort((a, b) => a - b);
  w.u8(T_START);
  w.vu(ids.length);
  let prev = 0;
  for (const id of ids) {
    w.vu(id - prev);
    prev = id;
  }
  w.bytes(TE.encode(JSON.stringify({ ...msg, init: { ...msg.init, destroyed: [] } })));
}

function decodeStart(r: Reader): unknown {
  const destroyed: number[] = [];
  let prev = 0;
  for (let n = r.vu(); n > 0; n--) destroyed.push((prev += r.vu()));
  const msg = JSON.parse(TD.decode(r.rest()));
  msg.init.destroyed = destroyed;
  return msg;
}

// ------------------------------------------------------------------- public

/** Binary form of the messages that have one, null for those that stay JSON. `link`: this end's snapshot state. */
export function encodeMsg(msg: unknown, link: Link): ArrayBuffer | null {
  const m = msg as { t?: string } | null;
  switch (m?.t) {
    case "s":
      W.reset().u8(T_SNAP);
      link.enc.write(W, msg as Parameters<SnapEncoder["write"]>[1]);
      return W.done();
    case "in":
      encodeInputs(W.reset(), (msg as { c: InputCmd[] }).c, link.dec.latest & 0xffff);
      return W.done();
    case "hm":
      encodeHits(W.reset(), (msg as { v: HitMark[] }).v);
      return W.done();
    case "destroy": {
      const d = msg as { ids: number[]; ox: number; oy: number; oz: number };
      W.reset().u8(T_DESTROY);
      W.vu(d.ids.length);
      let prev = 0;
      for (const id of d.ids) {
        W.vi(id - prev);
        prev = id;
      }
      W.i16(d.ox * POS);
      W.i16(d.oy * POS);
      W.i16(d.oz * POS);
      return W.done();
    }
    case "boom": {
      const b = msg as { x: number; y: number; z: number; r: number };
      W.reset().u8(T_BOOM);
      W.i16(b.x * POS);
      W.i16(b.y * POS);
      W.i16(b.z * POS);
      W.u16(b.r * 100);
      return W.done();
    }
    case "start":
      link.enc.reset(); // a new match: its first snapshots are full
      encodeStart(W.reset(), msg as { init: { destroyed: number[] } });
      return W.done();
    default:
      return null;
  }
}

/** Throws on malformed input. */
export function decodeMsg(buf: ArrayBuffer, link: Link): unknown {
  const r = new Reader(buf);
  switch (r.u8()) {
    case T_SNAP:
      return link.dec.read(r);
    case T_INPUT:
      return decodeInputs(r, link);
    case T_HM:
      return decodeHits(r);
    case T_DESTROY: {
      const ids: number[] = [];
      let prev = 0;
      for (let n = r.vu(); n > 0; n--) ids.push((prev += r.vi()));
      return { t: "destroy", ids, ox: r.i16() / POS, oy: r.i16() / POS, oz: r.i16() / POS };
    }
    case T_BOOM:
      return { t: "boom", x: r.i16() / POS, y: r.i16() / POS, z: r.i16() / POS, r: r.u16() / 100 };
    case T_START:
      link.dec.reset();
      return decodeStart(r);
    default:
      throw new Error("unknown binary message");
  }
}
