import { h } from "../core/dom";

/**
 * Wrap a number input between a minus and a plus button (the native spinner is hidden, style.css). The buttons
 * repeat while held and fire the input's own `input` and `change` events, so code listening to the field doesn't care.
 */
export function stepper(input: HTMLInputElement): HTMLElement {
  const press = (dir: 1 | -1) => {
    if (dir > 0) input.stepUp();
    else input.stepDown();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const button = (text: string, dir: 1 | -1) => {
    const b = h("button", { class: "btn", type: "button", tabindex: "-1" }, text);
    let wait = 0;
    let rep = 0;
    const stop = () => {
      clearTimeout(wait);
      clearInterval(rep);
    };
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      press(dir);
      stop();
      wait = window.setTimeout(() => (rep = window.setInterval(() => press(dir), 80)), 350);
    });
    for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, stop);
    return b;
  };
  return h("span", { class: "stepper" }, button("−", -1), input, button("+", 1));
}
