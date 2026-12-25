import { settings } from "../core/settings";
import { isTouch } from "../core/touch";

/** finger drags cover less distance than a mouse */
const TOUCH_LOOK = 1.6;

export class Input {
  keys = new Set<string>();
  buttons = 0; // bit 1 = LMB, 2 = RMB
  dx = 0;
  dy = 0;
  reload = false;
  private jumpLatch = false;
  locked = false;
  onLockChange: ((locked: boolean) => void) | null = null;
  onKey: ((code: string, down: boolean) => void) | null = null;

  private handlers: [EventTarget, string, EventListener][] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.locked = document.pointerLockElement === canvas; // the tutorial grabs the mouse before the match
    this.on(window, "keydown", (e) => {
      const k = e as KeyboardEvent;
      if (k.code === "Tab" || (this.locked && k.code === "Space")) k.preventDefault();
      if (!this.keys.has(k.code)) {
        this.onKey?.(k.code, true);
        if (k.code === "KeyH") this.repairLatch = true;
      }
      this.keys.add(k.code);
      if (k.code === "KeyR") this.reload = true;
      if (k.code === "Space") this.jumpLatch = true;
    });
    this.on(window, "keyup", (e) => {
      const k = e as KeyboardEvent;
      this.keys.delete(k.code);
      this.onKey?.(k.code, false);
    });
    this.on(window, "blur", () => {
      this.keys.clear();
      this.buttons = 0;
    });
    this.on(canvas, "mousedown", (e) => {
      const m = e as MouseEvent;
      if (isTouch) return; // touch resumes through the menu button
      if (!this.locked) {
        this.lock();
        return;
      }
      if (m.button === 0) this.buttons |= 1;
      if (m.button === 2) this.buttons |= 2;
    });
    this.on(window, "mouseup", (e) => {
      const m = e as MouseEvent;
      if (m.button === 0) this.buttons &= ~1;
      if (m.button === 2) this.buttons &= ~2;
    });
    this.on(window, "mousemove", (e) => {
      if (!this.locked) return;
      const m = e as MouseEvent;
      this.dx += m.movementX;
      this.dy += m.movementY;
    });
    this.on(canvas, "contextmenu", (e) => e.preventDefault());
    this.on(document, "pointerlockchange", () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) {
        this.buttons = 0;
        this.keys.clear();
      }
      this.onLockChange?.(this.locked);
    });
  }

  lock() {
    if (isTouch) return this.setLocked(true); // no pointer lock on touch: "locked" just means playing
    const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    p?.catch?.(() => {});
  }

  unlock() {
    if (isTouch) return this.setLocked(false);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private setLocked(v: boolean) {
    if (this.locked === v) return;
    this.locked = v;
    if (!v) this.releaseTouch();
    this.onLockChange?.(v);
  }

  // ---- touch (driven by TouchControls)

  /** virtual stick, -1..1 */
  touchMove = { mx: 0, mz: 0 };
  private jumpHeld = false;

  touchLook(dx: number, dy: number) {
    this.dx += dx * TOUCH_LOOK;
    this.dy += dy * TOUCH_LOOK;
  }
  touchButton(bit: number, down: boolean) {
    this.buttons = down ? this.buttons | bit : this.buttons & ~bit;
  }
  touchJump(down: boolean) {
    this.jumpHeld = down;
    if (down) this.jumpLatch = true;
  }
  /** self-repair: a press of H, or of the touch repair button, toggles it (read once by consumeRepair) */
  private repairLatch = false;
  touchRepair(down: boolean) {
    if (down) this.repairLatch = true;
  }
  consumeRepair(): boolean {
    const r = this.repairLatch && this.locked;
    this.repairLatch = false;
    return r;
  }
  touchReload() {
    this.reload = true;
  }
  /** feed a key through the same path as the keyboard (Tab = scores, DigitN = fire group) */
  touchKey(code: string, down: boolean) {
    this.onKey?.(code, down);
  }
  private releaseTouch() {
    this.touchMove.mx = this.touchMove.mz = 0;
    this.jumpHeld = false;
    this.buttons = 0;
  }

  private on(t: EventTarget, ev: string, fn: EventListener) {
    t.addEventListener(ev, fn);
    this.handlers.push([t, ev, fn]);
  }

  axis(): { mx: number; mz: number } {
    if (!this.locked) return { mx: 0, mz: 0 };
    const k = this.keys;
    const t = this.touchMove;
    return {
      mx: Math.max(-1, Math.min(1, (k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0) + t.mx)),
      mz: Math.max(-1, Math.min(1, (k.has("KeyW") ? 1 : 0) - (k.has("KeyS") ? 1 : 0) + t.mz)),
    };
  }

  /** consume accumulated mouse look in radians */
  look(): { yaw: number; pitch: number } {
    const s = 0.0022 * settings.sensitivity;
    const r = { yaw: -this.dx * s, pitch: -this.dy * s * (settings.invertY ? -1 : 1) };
    this.dx = 0;
    this.dy = 0;
    return r;
  }

  /** true while Space is held, or once after a tap shorter than a tick */
  consumeJump(): boolean {
    const r = this.jumpLatch || this.jumpHeld || this.keys.has("Space");
    this.jumpLatch = false;
    return this.locked && r;
  }

  consumeReload(): boolean {
    const r = this.reload;
    this.reload = false;
    return r;
  }

  dispose() {
    for (const [t, ev, fn] of this.handlers) t.removeEventListener(ev, fn);
    this.unlock();
  }
}
