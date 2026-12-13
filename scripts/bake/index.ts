import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { bake } from "./bake";

export const OUT_DIR = "src/generated";

/** bake and write src/generated/, touching only files whose content changed */
export function runBake(root: string): { hash: string; changed: string[] } {
  const files = bake();
  const changed: string[] = [];
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, OUT_DIR, rel);
    let old: string | null = null;
    try {
      old = readFileSync(path, "utf8");
    } catch {
      /* new file */
    }
    if (old === content) continue;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    changed.push(rel);
  }
  return { hash: (JSON.parse(files["bake.json"]) as { hash: string }).hash, changed };
}
