/** The compare page, /compare/weapons and /compare/mechs. Design: docs/ui-design.md#compare. Reads the same stats as the carousel. */
import { clear, h } from "../core/dom";
import { CHASSIS } from "../content/mechs";
import { WEAPONS } from "../content/weapons";
import { CHASSIS_STATS, WEAPON_STATS, chassisItem, weaponItem } from "./statDefs";
import type { CarouselItem, StatDef } from "./Carousel";

export type CompareKind = "weapons" | "mechs";

interface Row {
  item: CarouselItem<string>;
  cls: string;
  type: string;
}

const KINDS: CompareKind[] = ["weapons", "mechs"];
const SHOWN_KIND: Record<string, string> = { hitscan: "hitscan", projectile: "projectile", shield: "shield", barrier: "barrier", passive: "passive" };

function rowsFor(kind: CompareKind): { rows: Row[]; stats: StatDef[] } {
  if (kind === "weapons") {
    return {
      rows: WEAPONS.map((w) => {
        const item = weaponItem(w);
        return { item, cls: w.cls, type: SHOWN_KIND[w.kind] };
      }),
      stats: WEAPON_STATS,
    };
  }
  return { rows: CHASSIS.map((c) => ({ item: chassisItem(c), cls: "", type: c.ability?.name.toLowerCase() ?? "none" })), stats: CHASSIS_STATS };
}

/** the kind named by a path like /compare/weapons, or null when the path is not a compare page */
export function compareKindOf(path: string): CompareKind | null {
  const m = /^\/compare\/?([^/]*)\/?$/.exec(path);
  if (!m) return null;
  return (KINDS as string[]).includes(m[1]) ? (m[1] as CompareKind) : "weapons";
}

export function mountComparePage(root: HTMLElement, kind: CompareKind): void {
  const { rows, stats } = rowsFor(kind);
  const byId = new Map(rows.map((r) => [r.item.value, r]));
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  document.title = `ROBOMECH compare ${kind}`;

  const params = new URLSearchParams(location.search);
  let picked: string[] = (params.get("ids") ?? "").split(",").filter((id) => byId.has(id));
  let ref: string | null = picked[0] ?? null;
  let sort: { key: string; dir: 1 | -1 } | null = null;
  let q = "";
  let cls = "";
  let type = "";

  const matching = () =>
    rows.filter((r) => {
      if (cls && r.cls !== cls) return false;
      if (type && r.type !== type) return false;
      const s = q.trim().toLowerCase();
      return !s || r.item.name.toLowerCase().includes(s) || r.item.value.includes(s);
    });

  const save = () => {
    const u = new URL(location.href);
    if (picked.length) u.searchParams.set("ids", picked.join(","));
    else u.searchParams.delete("ids");
    history.replaceState(null, "", u);
  };
  const add = (ids: string[]) => {
    for (const id of ids) if (!picked.includes(id)) picked.push(id);
    if (!ref || !picked.includes(ref)) ref = picked[0] ?? null;
    render();
  };
  const remove = (id: string) => {
    picked = picked.filter((p) => p !== id);
    if (ref === id) ref = picked[0] ?? null;
    render();
  };

  // ---- form (built once so the inputs keep focus while typing)
  const select = (opts: [string, string][], on: (v: string) => void) =>
    h("select", { class: "input", onchange: (e: Event) => { on((e.target as HTMLSelectElement).value); renderList(); } }, opts.map(([v, t]) => h("option", { value: v }, t)));
  const search = h("input", { class: "input", type: "search", placeholder: "FILTER", oninput: (e: Event) => { q = (e.target as HTMLInputElement).value; renderList(); } });
  const types = [...new Set(rows.map((r) => r.type))];
  const filters = h(
    "div",
    { class: "cmp-filters" },
    search,
    kind === "weapons"
      ? select([["", "ALL CLASSES"], ["light", "LIGHT"], ["medium", "MEDIUM"], ["heavy", "HEAVY"]], (v) => (cls = v))
      : null,
    types.length > 1 ? select([["", "ALL TYPES"], ...types.map((t): [string, string] => [t, t.toUpperCase()])], (v) => (type = v)) : null,
  );
  const addAll = h("button", { class: "btn primary", onclick: () => add(matching().map((r) => r.item.value)) });
  const clearBtn = h("button", { class: "btn danger", onclick: () => { picked = []; ref = null; render(); } }, "CLEAR");
  const list = h("div", { class: "cmp-list" });
  const table = h("div", { class: "cmp-scroll" });

  function renderList() {
    const m = matching();
    addAll.textContent = `ADD ALL MATCHING (${m.length})`;
    (addAll as HTMLButtonElement).disabled = !m.length;
    clear(list);
    for (const r of m) {
      const on = picked.includes(r.item.value);
      list.append(
        h(
          "button",
          { class: `cmp-opt${on ? " on" : ""}`, disabled: on, onclick: () => add([r.item.value]) },
          h("span", { class: r.cls ? `cmp-dot cls-${r.cls}` : "cmp-dot" }),
          r.item.name,
          h("span", { class: "cmp-type" }, r.type),
        ),
      );
    }
    if (!m.length) list.append(h("div", { class: "cmp-empty" }, "NO MATCH"));
  }

  function fmt(s: StatDef, v: number): string {
    return s.fmt ? s.fmt(v) : String(+v.toFixed(2));
  }

  function renderTable() {
    clear(table);
    if (!picked.length) {
      table.append(h("div", { class: "cmp-empty" }, "ADD ITEMS TO COMPARE"));
      return;
    }
    // sorting only reorders the rows; the reference stays the item picked as one
    const shown = picked.map((id) => byId.get(id)!);
    if (sort) {
      const { key, dir } = sort;
      shown.sort((a, b) => {
        if (key === "name") return dir * a.item.name.localeCompare(b.item.name);
        const x = a.item.stats[key];
        const y = b.item.stats[key];
        if (x == null && y == null) return 0;
        if (x == null) return 1; // no value: always last
        if (y == null) return -1;
        return dir * (x - y);
      });
    }
    const cols = stats.filter((s) => shown.some((r) => r.item.stats[s.key] != null));
    const refRow = ref ? byId.get(ref) : undefined;

    const head = (key: string, label: string) => {
      const on = sort?.key === key;
      return h(
        "th",
        {
          class: on ? "sorted" : "",
          title: "Sort",
          onclick: () => {
            // first press: biggest first for stats, A-Z for names; second reverses; third clears
            const first: 1 | -1 = key === "name" ? 1 : -1;
            sort = !on ? { key, dir: first } : sort!.dir === first ? { key, dir: (-first) as 1 | -1 } : null;
            renderTable();
          },
        },
        label,
        on ? h("span", { class: "arrow" }, sort!.dir === 1 ? " ▲" : " ▼") : null,
      );
    };

    const tr = (r: Row) => {
      const isRef = r.item.value === ref;
      return h(
        "tr",
        { class: isRef ? "ref" : "" },
        h(
          "th",
          { class: "name", title: isRef ? "Reference" : "Compare the others against this", onclick: () => { ref = r.item.value; renderTable(); } },
          h("button", { class: "cmp-x", title: "Remove", onclick: (e: Event) => { e.stopPropagation(); remove(r.item.value); } }, "✕"),
          h("span", { class: r.cls ? `cmp-dot cls-${r.cls}` : "cmp-dot" }),
          r.item.name,
          isRef ? h("span", { class: "cmp-ref" }, "REF") : null,
        ),
        cols.map((s) => {
          const v = r.item.stats[s.key];
          if (v == null) return h("td", { class: "none" }, "–");
          const rv = refRow?.item.stats[s.key];
          let cell: HTMLElement[] = [];
          let style = "";
          let tone = "";
          if (!isRef && rv != null && v !== rv) {
            // positive = better than the reference, whichever direction counts as better
            const diff = (s.better === "high" ? v - rv : rv - v) / (rv === 0 ? Math.abs(v) : Math.abs(rv));
            tone = diff > 0 ? "good" : "bad";
            style = `--k:${Math.min(0.5, 0.12 + Math.abs(diff) * 0.4).toFixed(2)}`;
            const pct = ((v - rv) / (rv === 0 ? Math.abs(v) : Math.abs(rv))) * 100;
            cell = [h("small", null, `${pct > 0 ? "+" : ""}${pct.toFixed(Math.abs(pct) < 10 ? 1 : 0)}%`)];
          }
          return h("td", { class: tone, style }, fmt(s, v), cell);
        }),
      );
    };

    table.append(
      h(
        "table",
        { class: "cmp-table" },
        h("thead", null, h("tr", null, head("name", "NAME"), cols.map((s) => head(s.key, s.label.toUpperCase())))),
        h("tbody", null, shown.map(tr)),
      ),
    );
  }

  function render() {
    save();
    renderList();
    renderTable();
  }

  const tab = (k: CompareKind) => h("a", { class: `cmp-tab${k === kind ? " on" : ""}`, href: `${base}/compare/${k}` }, k.toUpperCase());

  clear(root);
  root.classList.add("compare");
  root.append(
    h("div", { class: "cmp-bar" }, h("span", { class: "label" }, "COMPARE"), KINDS.map(tab), h("a", { class: "cmp-tab", href: `${base}/` }, "GAME")),
    h("div", { class: "panel cmp-form" }, h("div", { class: "label" }, "ADD"), filters, addAll, clearBtn, list),
    h("div", { class: "panel cmp-main" }, table),
  );
  render();
}
