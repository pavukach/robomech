import "./style.css";
import { App } from "./core/app";
import { initTouch } from "./core/touch";
import { initPhysics } from "./sim/physics";
import { TitleScene } from "./scenes/TitleScene";
import { compareKindOf } from "./ui/ComparePage";

async function main() {
  // /compare/weapons and /compare/mechs: a plain page, no game
  const compare = compareKindOf(location.pathname.slice(import.meta.env.BASE_URL.length - 1));
  if (compare) {
    const { mountComparePage } = await import("./ui/ComparePage");
    const ui = document.getElementById("ui")!;
    document.getElementById("gl")?.remove();
    document.getElementById("rotate")?.remove();
    ui.style.pointerEvents = "auto";
    mountComparePage(ui, compare);
    return;
  }
  initTouch();
  void initPhysics(); // fetched in the background: the title screen does not wait for it
  const app = new App(document.getElementById("gl") as HTMLCanvasElement, document.getElementById("ui")!);
  await app.go(new TitleScene(app));
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const base = import.meta.env.BASE_URL;
  navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch((e) => console.warn("service worker", e));
}

main().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML("beforeend", `<pre style="color:#f66;padding:20px">${String(e?.stack ?? e)}</pre>`);
});
