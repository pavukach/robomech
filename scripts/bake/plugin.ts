import { resolve } from "node:path";
import { runnerImport, type Plugin } from "vite";

/** files the bake reads; editing one during `npm run dev` re-bakes */
const INPUTS = ["src/content/maps.ts", "src/content/relief.ts", "src/core/rng.ts", "data/destruction.json", "scripts/bake/"];

/**
 * Runs the bake (scripts/bake/index.ts) when Vite starts, for dev and build, and again in dev when one
 * of its inputs changes. Loaded through Vite's module runner so every run sees the current sources.
 */
export function bakePlugin(): Plugin {
  let root = process.cwd();
  const bake = async (log: (msg: string) => void) => {
    const t = performance.now();
    const { module } = await runnerImport<typeof import("./index")>(resolve(root, "scripts/bake/index.ts"), { root, configFile: false });
    const { hash, changed } = module.runBake(root);
    if (changed.length) log(`baked ${changed.join(", ")} (hash ${hash}, ${Math.round(performance.now() - t)} ms)`);
  };
  return {
    name: "robomech-bake",
    configResolved(c) {
      root = c.root;
    },
    async buildStart() {
      await bake((m) => this.info(m));
    },
    configureServer(server) {
      const inputs = INPUTS.map((p) => resolve(root, p) + (p.endsWith("/") ? "/" : ""));
      server.watcher.on("change", (file) => {
        if (!inputs.some((p) => file === p || (p.endsWith("/") && file.startsWith(p)))) return;
        bake((m) => server.config.logger.info(`[bake] ${m}`, { timestamp: true })).catch((e) =>
          server.config.logger.error(`[bake] ${(e as Error).stack ?? e}`, { timestamp: true }),
        );
      });
    },
  };
}
