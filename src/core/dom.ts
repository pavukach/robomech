type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown> & { class?: string; style?: string };

/** Tiny hyperscript helper. on* attributes become event listeners. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k === "value") (el as HTMLInputElement).value = String(v);
      else if (k === "checked") (el as HTMLInputElement).checked = !!v;
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

export function clear(el: Element) {
  while (el.firstChild) el.firstChild.remove();
}

export function toast(msg: string, kind: "info" | "error" = "info") {
  const host = document.getElementById("toasts") ?? document.body.appendChild(h("div", { id: "toasts" }));
  const t = h("div", { class: `toast ${kind}` }, msg);
  host.append(t);
  setTimeout(() => t.classList.add("out"), 3500);
  setTimeout(() => t.remove(), 4000);
}

/**
 * A `LOADING` readout over everything while a map is fetched and built. Resolves once it has been painted, so the
 * blocking work after it does not freeze a blank screen; call the returned function to remove it.
 */
export async function showLoading(): Promise<() => void> {
  const el = h("div", { class: "loading" }, "LOADING");
  document.body.append(el);
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  return () => el.remove();
}
