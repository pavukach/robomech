import { settings } from "../core/settings";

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
    this.on(window, "keydown", (e) => {
      const k = e as KeyboardEvent;
      if (k.code === "Tab" || (this.locked && k.code === "Space")) k.preventDefault();
      if (!this.keys.has(k.code)) this.onKey?.(k.code, true);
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
    const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    p?.catch?.(() => {});
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private on(t: EventTarget, ev: string, fn: EventListener) {
    t.addEventListener(ev, fn);
    this.handlers.push([t, ev, fn]);
  }

  axis(): { mx: number; mz: number } {
    if (!this.locked) return { mx: 0, mz: 0 };
    const k = this.keys;
    return {
      mx: (k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0),
      mz: (k.has("KeyW") ? 1 : 0) - (k.has("KeyS") ? 1 : 0),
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
    const r = this.jumpLatch || this.keys.has("Space");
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
