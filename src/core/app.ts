import * as THREE from "three";
import { clear } from "./dom";
import { prof } from "./profiler";

export interface Scene {
  enter(): void | Promise<void>;
  exit(): void;
  update(dt: number): void;
  resize?(w: number, h: number): void;
}

export class App {
  renderer: THREE.WebGLRenderer;
  ui: HTMLElement;
  private current: Scene | null = null;
  private last = performance.now();

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.ui = ui;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    window.addEventListener("resize", () => this.onResize());
    this.onResize();
    this.renderer.setAnimationLoop(() => this.frame());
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
    await scene.enter();
    scene.resize?.(this.width, this.height);
  }

  private onResize() {
    this.renderer.setSize(this.width, this.height);
    this.current?.resize?.(this.width, this.height);
  }

  private frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    prof.frame();
    prof.begin("frame");
    this.current?.update(dt);
    prof.end();
  }
}
