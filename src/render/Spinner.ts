const RESUME_AFTER_MS = 7000;

/**
 * Turntable rotation: auto-spins, can be dragged with the mouse; after a drag
 * the auto-spin waits a few seconds before resuming.
 */
export class Spinner {
  yaw: number;
  /** true if the last pointer interaction moved the model (vs a plain click) */
  dragged = false;
  private dragging = false;
  private holdUntil = 0;
  private startX = 0;
  private cleanup: () => void;

  constructor(
    el: HTMLElement,
    private speed = 0.25,
    initialYaw = 0.6,
  ) {
    this.yaw = initialYaw;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.dragged = false;
      this.startX = e.clientX;
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!this.dragging) return;
      if (Math.abs(e.clientX - this.startX) > 3) this.dragged = true;
      this.yaw += e.movementX * 0.01;
    };
    const up = () => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.dragged) this.holdUntil = performance.now() + RESUME_AFTER_MS;
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    this.cleanup = () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }

  update(dt: number) {
    if (!this.dragging && performance.now() > this.holdUntil) this.yaw += this.speed * dt;
  }

  dispose() {
    this.cleanup();
  }
}
