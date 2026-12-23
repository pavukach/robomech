/**
 * What the pilot sees when something breaks (docs/ui-design.md#faults). Every failure passes through `report`:
 * that is where crash reporting would hook in.
 */
import { h } from "./dom";

let panel: HTMLElement | null = null;

export function report(err: unknown): string {
  console.error(err);
  return String((err as Error)?.stack ?? (err as Error)?.message ?? err);
}

/** a panel over everything; `canContinue`: the game may well still be running underneath */
export function fault(title: string, err?: unknown, canContinue = false): void {
  const detail = err === undefined ? "" : report(err);
  if (panel) return; // the first fault is the one that matters (a broken frame loop throws every frame)
  document.exitPointerLock?.();
  const close = () => {
    panel?.remove();
    panel = null;
  };
  panel = h(
    "div",
    { class: "fault", role: "alertdialog" },
    h(
      "div",
      { class: "panel fault-panel" },
      h("div", { class: "label" }, title),
      detail ? h("pre", { class: "fault-detail" }, detail) : null,
      h("button", { class: "btn primary big", onclick: () => location.reload() }, "Reload"),
      detail ? h("button", { class: "btn small", onclick: () => void navigator.clipboard?.writeText(detail).catch(() => {}) }, "Copy details") : null,
      canContinue ? h("button", { class: "btn small", onclick: close }, "Continue") : null,
    ),
  );
  document.body.append(panel);
}

export function clearFault(): void {
  panel?.remove();
  panel = null;
}

export function initErrors(): void {
  window.addEventListener("error", (e) => {
    // without an error object it is a browser notice or another origin's script (an extension), not us
    if (e.error) fault("System fault", e.error, true);
  });
  window.addEventListener("unhandledrejection", (e) => {
    // the browser refusing something (pointer lock, fullscreen, clipboard) is not a fault
    if (e.reason instanceof DOMException) console.warn(e.reason);
    else fault("System fault", e.reason, true);
  });
}
