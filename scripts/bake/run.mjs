// `npm run bake`: run the bake without starting Vite (Vite's module runner resolves the TypeScript sources).
import { runnerImport } from "vite";

const { module } = await runnerImport("./scripts/bake/index.ts");
const t = performance.now();
const { hash, changed } = module.runBake(process.cwd());
console.log(`bake ${hash}: ${changed.length ? changed.join(", ") : "up to date"} (${Math.round(performance.now() - t)} ms)`);
