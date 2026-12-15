import { GAME, type QualityTier } from "../content/data";
import { settings } from "./settings";
import { isTouch } from "./touch";

/** low on phones and tablets and on machines with few cores, unless the pilot picked a tier */
export const LOW = settings.quality === "low" || (settings.quality === "auto" && (isTouch || (navigator.hardwareConcurrency ?? 8) <= 4));

/** the render tier for this session (antialias is fixed when the context is made, so a change applies on reload) */
export const Q: QualityTier = LOW ? GAME.quality.low : GAME.quality.high;

/**
 * Adaptive resolution: when frames stay slow the render scale drops a step, when they stay fast it climbs back,
 * between `minScale` and the tier's pixel ratio. Feed it every frame; it returns the pixel ratio to use.
 */
export class Adaptive {
  private avg = 16;
  private slow = 0;
  private fast = 0;
  scale = 1;

  constructor(private base: number) {}

  frame(dt: number): number {
    const a = GAME.quality.adaptive;
    this.avg += (dt * 1000 - this.avg) * 0.05;
    this.slow = this.avg > a.slowMs ? this.slow + dt : 0;
    this.fast = this.avg < a.fastMs ? this.fast + dt : 0;
    if (this.slow > a.hold && this.scale > a.minScale) {
      this.scale = Math.max(a.minScale, this.scale - a.step);
      this.slow = 0;
    } else if (this.fast > a.hold * 2 && this.scale < 1) {
      this.scale = Math.min(1, this.scale + a.step);
      this.fast = 0;
    }
    return this.base * this.scale;
  }
}
