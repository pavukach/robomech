import * as THREE from "three";
import type { MapDef } from "../content/world";
import { heightAt } from "../sim/ground";

/** how long the run lasts (s) and how high over the ground the camera flies (m) */
const DURATION = 30;
const HEIGHT = 30;

export interface BenchResult {
  fps: number;
  avg: number;
  p95: number;
  max: number;
}

/**
 * The benchmark: the camera flies the same loop over the arena every run (it depends only on the map), so frame
 * times can be compared between quality tiers and devices. Rules: docs/ui-design.md#profiler.
 */
export class Bench {
  private t = 0;
  private times: number[] = [];
  private look = new THREE.Vector3();

  constructor(private map: MapDef) {}

  /** where the camera is `k` (0..1) of the way round: a loop at 60% of the arena, swinging in and out */
  private at(k: number, out: THREE.Vector3) {
    const a = k * Math.PI * 2;
    const r = this.map.half * (0.6 + 0.2 * Math.sin(a * 3));
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r;
    return out.set(x, heightAt(this.map.ground, x, z) + HEIGHT, z);
  }

  /** place the camera for this frame; returns the result once the loop is done */
  update(dt: number, camera: THREE.Camera): BenchResult | null {
    // the first frames after starting are skipped: they carry the menu closing
    if (this.t > 0.5) this.times.push(dt * 1000);
    this.t += dt;
    const k = Math.min(1, this.t / DURATION);
    this.at(k, camera.position);
    this.at(Math.min(1, k + 0.01), this.look);
    this.look.y -= 8; // a little down at the ground ahead
    camera.lookAt(this.look);
    if (this.t < DURATION) return null;
    const s = [...this.times].sort((a, b) => a - b);
    const sum = s.reduce((a, b) => a + b, 0);
    return { fps: (s.length * 1000) / sum, avg: sum / s.length, p95: s[Math.floor(s.length * 0.95)] ?? 0, max: s[s.length - 1] ?? 0 };
  }
}
