/** Fetches, unzips and decodes a baked map off the main thread (world.ts `loadMap`). Rules: docs/destruction.md. */
import { decodeMap, mapBuffers } from "./mapfile";

self.onmessage = async (e: MessageEvent<string>) => {
  try {
    const res = await fetch(e.data);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    let buf = await res.arrayBuffer();
    // gzip magic: a server that already decoded it (Content-Encoding) hands over the raw file
    const b = new Uint8Array(buf, 0, 2);
    if (b[0] === 0x1f && b[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const map = decodeMap(buf);
    (self as unknown as Worker).postMessage({ map }, mapBuffers(map));
  } catch (err) {
    (self as unknown as Worker).postMessage({ error: String((err as Error).message ?? err) });
  }
};
