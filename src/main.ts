import "./style.css";
import { App } from "./core/app";
import { initPhysics } from "./sim/physics";
import { TitleScene } from "./scenes/TitleScene";

async function main() {
  await initPhysics();
  const app = new App(document.getElementById("gl") as HTMLCanvasElement, document.getElementById("ui")!);
  await app.go(new TitleScene(app));
}

main().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML("beforeend", `<pre style="color:#f66;padding:20px">${String(e?.stack ?? e)}</pre>`);
});
