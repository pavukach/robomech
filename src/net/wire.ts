/* Byte writer and reader for the binary messages (little endian, see codec.ts for the layouts). */

/** round and clamp to an integer range (NaN becomes 0) */
export function clamp(x: number, lo: number, hi: number) {
  x = Math.round(x);
  return x < lo ? lo : x > hi ? hi : x || 0;
}

/** Messages are built and copied out synchronously, so one shared buffer serves them all (`reset` before use). */
export class Writer {
  private buf = new ArrayBuffer(4096);
  private v = new DataView(this.buf);
  private b = new Uint8Array(this.buf);
  o = 0;

  reset(): this {
    this.o = 0;
    return this;
  }

  private need(n: number) {
    if (this.o + n <= this.buf.byteLength) return;
    const next = new ArrayBuffer(Math.max(this.buf.byteLength * 2, this.o + n));
    new Uint8Array(next).set(this.b.subarray(0, this.o));
    this.buf = next;
    this.v = new DataView(next);
    this.b = new Uint8Array(next);
  }
  u8(x: number) {
    this.need(1);
    this.b[this.o++] = clamp(x, 0, 255);
  }
  i8(x: number) {
    this.need(1);
    this.v.setInt8(this.o++, clamp(x, -128, 127));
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
  f64(x: number) {
    this.need(8);
    this.v.setFloat64(this.o, x, true);
    this.o += 8;
  }
  /** unsigned LEB128: 1 byte below 128, 2 below 16384, ... */
  vu(x: number) {
    x = clamp(x, 0, Number.MAX_SAFE_INTEGER);
    this.need(8);
    while (x >= 128) {
      this.b[this.o++] = (x % 128) | 128;
      x = Math.floor(x / 128);
    }
    this.b[this.o++] = x;
  }
  /** signed, zigzag: small magnitudes either way are small */
  vi(x: number) {
    x = Math.round(x) || 0;
    this.vu(x >= 0 ? x * 2 : -x * 2 - 1);
  }
  bytes(a: Uint8Array) {
    this.need(a.length);
    this.b.set(a, this.o);
    this.o += a.length;
  }
  /** a copy of what was written */
  done(): ArrayBuffer {
    return this.buf.slice(0, this.o);
  }
}

export class Reader {
  private v: DataView;
  o = 0;
  constructor(private buf: ArrayBuffer) {
    this.v = new DataView(buf);
  }
  u8() {
    return this.v.getUint8(this.o++);
  }
  i8() {
    return this.v.getInt8(this.o++);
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
  f64() {
    const x = this.v.getFloat64(this.o, true);
    this.o += 8;
    return x;
  }
  vu() {
    let x = 0;
    let m = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.v.getUint8(this.o++);
      x += (b & 127) * m;
      if (b < 128) return x;
      m *= 128;
    }
    throw new Error("bad varint");
  }
  vi() {
    const z = this.vu();
    return z % 2 ? -(z + 1) / 2 : z / 2;
  }
  /** the rest of the message */
  rest(): Uint8Array {
    const a = new Uint8Array(this.buf, this.o);
    this.o = this.buf.byteLength;
    return a;
  }
}
