/**
 * Body paint: a material for a stock colour or a bought paint (docs/cosmetics.md). Patterns are computed in the shader
 * from the position within the part, so models need no texture coordinates and stay seamless across faces.
 */
import * as THREE from "three";
import type { Paint, Pattern } from "../content/cosmetics";

/** GLSL: `p` is the scaled position; returns how much of colour 1 (x) and colour 2 (y) covers the base */
const PATTERNS: Record<Exclude<Pattern, "solid">, string> = {
  stripes: "return vec2(step(0.5, fract((p.x + p.y + p.z) * 0.7)), 0.0);",
  bands: "return vec2(step(0.6, fract(p.y)), 0.0);",
  checker: "vec3 c = floor(p + 0.137); return vec2(mod(c.x + c.y + c.z, 2.0), 0.0);",
  tiger: "return vec2(step(0.25, sin(p.y * 6.0 + pnoise(p * vec3(1.2, 0.8, 1.2)) * 9.0)), 0.0);",
  camo: "return vec2(step(0.56, pnoise(p * 1.3)), step(0.62, pnoise(p * 1.7 + 31.7)));",
  digital: "vec3 c = floor(p + 0.137); float n = phash(c) * 0.45 + phash(floor(c / 2.0) + 7.0) * 0.55; return vec2(step(0.5, n), step(0.68, n));",
};

const NOISE = /* glsl */ `
float phash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float pnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(phash(i), phash(i + vec3(1, 0, 0)), f.x), mix(phash(i + vec3(0, 1, 0)), phash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(phash(i + vec3(0, 0, 1)), phash(i + vec3(1, 0, 1)), f.x), mix(phash(i + vec3(0, 1, 1)), phash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`;

/** a painted material and the colour it has when intact (the pattern's own colours are multiplied by it) */
export interface Coat {
  mat: THREE.MeshStandardMaterial;
  base: THREE.Color;
}

export function makeCoat(stock: number, paint: Paint | null): Coat {
  const mat = new THREE.MeshStandardMaterial({ color: stock, metalness: 0.25, roughness: 0.65, flatShading: true });
  if (!paint) return { mat, base: mat.color.clone() };
  if (paint.pattern === "solid") mat.color.set(paint.colors[0]);
  else {
    mat.color.set(0xffffff);
    const pattern = PATTERNS[paint.pattern];
    const cols = [0, 1, 2].map((i) => new THREE.Color(paint.colors[i] ?? paint.colors[0]));
    mat.onBeforeCompile = (s) => {
      s.uniforms.uPaint = { value: cols };
      s.uniforms.uPaintScale = { value: paint.scale ?? 1 };
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vPaint;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvPaint = position;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vPaint;\nuniform vec3 uPaint[3];\nuniform float uPaintScale;\n${NOISE}\nvec2 paintMask(vec3 p) { ${pattern} }`)
        .replace("#include <color_fragment>", "#include <color_fragment>\nvec2 pm = paintMask(vPaint * uPaintScale);\ndiffuseColor.rgb *= mix(mix(uPaint[0], uPaint[1], pm.x), uPaint[2], pm.y);");
    };
    // one program per pattern, however many paints use it
    mat.customProgramCacheKey = () => `paint:${paint.pattern}`;
  }
  return { mat, base: mat.color.clone() };
}
