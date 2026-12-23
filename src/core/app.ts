import * as THREE from "three";
import { clear } from "./dom";
import { clearFault, fault } from "./errors";
import { prof } from "./profiler";
import { Adaptive, Q } from "./quality";

export interface Scene {
  enter(): void | Promise<void>;
  exit(): void;
  update(dt: number): void;
  resize?(w: number, h: number): void;
  /** frame cap: menus animate slowly and need not run at the display rate (saves battery and heat on phones) */
  maxFps?: number;
}

export class App {
  renderer: THREE.WebGLRenderer;
  ui: HTMLElement;
  private current: Scene | null = null;
  private last = performance.now();
  private adaptive = new Adaptive(Math.min(Q.pixelRatio, devicePixelRatio));

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.ui = ui;
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: Q.antialias, powerPreference: "high-performance" });
    } catch (e) {
      fault("WebGL unavailable", e);
      throw e;
    }
    // three.js restores the context's state itself; until then there is nothing to show
    canvas.addEventListener("webglcontextlost", () => fault("Graphics lost"));
    canvas.addEventListener("webglcontextrestored", clearFault);
    this.renderer.setPixelRatio(Math.min(Q.pixelRatio, devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    window.addEventListener("resize", () => this.onResize());
    this.onResize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** the adaptive resolution's current scale (1 = the tier's full pixel ratio) */
  get renderScale() {
    return this.adaptive.scale;
  }

  get width() {
    return window.innerWidth;
  }
  get height() {
    return window.innerHeight;
  }

  async go(scene: Scene) {
    this.current?.exit();
    clear(this.ui);
    this.renderer.clear();
    this.current = scene;
    try {
      await scene.enter();
    } catch (e) {
      // a half-built scene: only a reload gets out of it
      this.current = null;
      fault("Load failed", e);
      return;
    }
    scene.resize?.(this.width, this.height);
  }

  private onResize() {
    this.renderer.setSize(this.width, this.height);
    this.current?.resize?.(this.width, this.height);
  }

  private frame() {
    const now = performance.now();
    const cap = this.current?.maxFps;
    // a capped scene skips display frames until its interval is up (with a little slack for timer jitter)
    if (cap && now - this.last < 1000 / cap - 2) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    // drop the render resolution while frames stay slow, raise it again when they recover (capped frames are slow on purpose)
    const ratio = cap ? this.renderer.getPixelRatio() : this.adaptive.frame(dt);
    if (Math.abs(ratio - this.renderer.getPixelRatio()) > 0.01) {
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(this.width, this.height);
    }
    prof.frame();
    prof.begin("frame");
    this.current?.update(dt);
    prof.end();
  }
}
