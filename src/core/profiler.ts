/**
 * In-game profiler: nested timed sections, averaged per frame over short windows, plus GPU time (where the
 * browser has the WebGL timer query) and renderer counters. F3 or `?prof` shows the overlay; `prof.report()`
 * in the console prints the last window. Costs nothing while off. Rules: docs/ui-design.md#profiler.
 */
import type * as THREE from "three";

interface Stat {
  total: number;
  max: number;
  calls: number;
}

interface Row {
  path: string;
  /** ms per frame, worst single call (ms), calls per frame */
  avg: number;
  max: number;
  calls: number;
}

const WINDOW_MS = 500;

class Profiler {
  on = typeof location !== "undefined" && new URLSearchParams(location.search).has("prof");
  private stack: { path: string; t: number }[] = [];
  private stats = new Map<string, Stat>();
  /** order sections were first seen in, so the overlay reads top to bottom like the frame */
  private order: string[] = [];
  private frames = 0;
  private windowStart = performance.now();
  private lastFrame = 0;
  private frameMax = 0;
  rows: Row[] = [];
  fps = 0;
  frameAvg = 0;
  frameWorst = 0;
  gpu: number | null = null;
  info = { calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 };
  private el: HTMLElement | null = null;
  // GPU timer queries in flight (results arrive a few frames later)
  private gl: WebGL2RenderingContext | null = null;
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private queries: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  private gpuTotal = 0;
  private gpuCount = 0;

  constructor() {
    if (typeof window === "undefined") return; // the bake and tests run without a page
    window.addEventListener("keydown", (e) => {
      if (e.code !== "F3") return;
      e.preventDefault();
      this.toggle(!this.on);
    });
    queueMicrotask(() => this.show());
    (window as unknown as { prof: Profiler }).prof = this;
  }

  /** show or hide the overlay (F3, or the menu's PROFILER switch on touch devices that have no F3) */
  toggle(on: boolean) {
    this.on = on;
    this.stats.clear();
    this.order = [];
    this.stack.length = 0;
    this.show();
  }

  /** start a section; nested sections are named by their path ("frame/render") */
  begin(name: string) {
    if (!this.on) return;
    const parent = this.stack[this.stack.length - 1];
    this.stack.push({ path: parent ? `${parent.path}/${name}` : name, t: performance.now() });
  }

  end() {
    if (!this.on) return;
    const top = this.stack.pop();
    if (!top) return;
    const dt = performance.now() - top.t;
    let s = this.stats.get(top.path);
    if (!s) {
      this.stats.set(top.path, (s = { total: 0, max: 0, calls: 0 }));
      this.order.push(top.path);
    }
    s.total += dt;
    s.max = Math.max(s.max, dt);
    s.calls++;
  }

  /** time `fn` as a section */
  time<T>(name: string, fn: () => T): T {
    if (!this.on) return fn();
    this.begin(name);
    try {
      return fn();
    } finally {
      this.end();
    }
  }

  /** once per animation frame, before anything else */
  frame() {
    const now = performance.now();
    if (this.lastFrame) this.frameMax = Math.max(this.frameMax, now - this.lastFrame);
    this.lastFrame = now;
    if (!this.on) return;
    this.pollGpu();
    this.frames++;
    if (now - this.windowStart < WINDOW_MS) return;
    const span = now - this.windowStart;
    const f = Math.max(1, this.frames);
    this.fps = (this.frames * 1000) / span;
    this.frameAvg = span / f;
    this.frameWorst = this.frameMax;
    this.rows = this.order.map((path) => {
      const s = this.stats.get(path)!;
      return { path, avg: s.total / f, max: s.max, calls: s.calls / f };
    });
    this.gpu = this.gpuCount ? this.gpuTotal / this.gpuCount : this.ext ? 0 : null;
    this.stats.clear();
    this.order = [];
    this.frames = 0;
    this.frameMax = 0;
    this.gpuTotal = 0;
    this.gpuCount = 0;
    this.windowStart = now;
    this.draw();
  }

  /** around renderer.render: CPU time as a section, GPU time by timer query, and the renderer's counters */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.on) return renderer.render(scene, camera);
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (this.gl !== gl) {
      this.gl = gl;
      this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
      this.queries = [];
    }
    if (this.ext && !this.active && this.queries.length < 4) {
      this.active = gl.createQuery();
      if (this.active) gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
    }
    this.begin("render");
    renderer.render(scene, camera);
    this.end();
    if (this.ext && this.active) {
      gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.queries.push(this.active);
      this.active = null;
    }
    const r = renderer.info;
    this.info = { calls: r.render.calls, triangles: r.render.triangles, geometries: r.memory.geometries, textures: r.memory.textures, programs: r.programs?.length ?? 0 };
  }

  private pollGpu() {
    const gl = this.gl;
    if (!gl || !this.ext) return;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this.queries.length) {
      const q = this.queries[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!disjoint) {
        this.gpuTotal += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        this.gpuCount++;
      }
      gl.deleteQuery(q);
      this.queries.shift();
    }
  }

  private show() {
    if (this.on && !this.el) {
      this.el = document.createElement("pre");
      this.el.className = "prof";
      document.body.appendChild(this.el);
      this.draw();
    } else if (!this.on && this.el) {
      this.el.remove();
      this.el = null;
    }
  }

  private text(): string {
    const ms = (v: number) => v.toFixed(2).padStart(7);
    const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    const lines = [
      `FPS ${this.fps.toFixed(0).padStart(4)}   FRAME ${ms(this.frameAvg)} AVG ${ms(this.frameWorst)} MAX`,
      `GPU ${this.gpu === null ? "    n/a" : ms(this.gpu)}   DRAWS ${this.info.calls}   TRIS ${(this.info.triangles / 1000).toFixed(0)}K`,
      `GEOS ${this.info.geometries}   TEX ${this.info.textures}   PROGS ${this.info.programs}${heap ? `   HEAP ${(heap / 1048576).toFixed(0)}M` : ""}`,
      "",
      `${"SECTION".padEnd(30)}    AVG     MAX  CALLS`,
    ];
    for (const r of this.rows) {
      const depth = r.path.split("/").length - 1;
      const name = ("  ".repeat(depth) + r.path.slice(r.path.lastIndexOf("/") + 1)).toUpperCase();
      lines.push(`${name.padEnd(30).slice(0, 30)} ${ms(r.avg)} ${ms(r.max)} ${r.calls.toFixed(1).padStart(6)}`);
    }
    return lines.join("\n");
  }

  private draw() {
    if (this.el) this.el.textContent = this.text();
  }

  /** the last window as a table in the console */
  report() {
    console.table(this.rows.map((r) => ({ section: r.path, "avg ms/frame": +r.avg.toFixed(3), "max ms": +r.max.toFixed(3), "calls/frame": +r.calls.toFixed(2) })));
    console.log(`fps ${this.fps.toFixed(1)}, frame ${this.frameAvg.toFixed(2)} ms (worst ${this.frameWorst.toFixed(2)}), gpu ${this.gpu?.toFixed(2) ?? "n/a"} ms`, this.info);
  }
}

export const prof = new Profiler();
