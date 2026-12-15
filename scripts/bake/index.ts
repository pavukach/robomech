import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { bake } from "./bake";

export const OUT_DIR = "src/generated";

/** bake and write src/generated/, touching only files whose content changed */
export function runBake(root: string): { hash: string; changed: string[] } {
  const files = bake();
  const changed: string[] = [];
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, OUT_DIR, rel);
    let old: Buffer | null = null;
    try {
      old = readFileSync(path);
    } catch {
      /* new file */
    }
    if (old?.equals(typeof content === "string" ? Buffer.from(content) : content)) continue;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    changed.push(rel);
  }
  // drop maps the bake no longer makes (a removed map, or the old .json format)
  const maps = join(root, OUT_DIR, "maps");
  for (const f of readdirSync(maps)) if (!(`maps/${f}` in files)) rmSync(join(maps, f));
  return { hash: (JSON.parse(files["bake.json"] as string) as { hash: string }).hash, changed };
}
