import type { PanelContent } from "../panel";
import { createTerminal, type TerminalHooks } from "./terminal";
import { icon, withIcon, dot } from "../icons";

/** Un panel de terminal con pestañas y vista dividida. La primera pestaña usa el id del panel (compatible con layouts antiguos). */
export function createTerminalGroup(panelId: string, props: Record<string, any>, onChange: () => void, hooks: TerminalHooks = {}): PanelContent {
  const tabsKey = (n: number) => (n === 0 ? panelId : `${panelId}-t${n}`);
  // props.tabs: números de pestaña vivos (0 = la original)
  if (!Array.isArray(props.tabs) || !props.tabs.length) props.tabs = [0];
  let active: number = props.tabs.includes(props.active) ? props.active : props.tabs[0];
  let split = props.view === "split";

  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;width:100%;height:100%";
  el.innerHTML = `<div class="tbar" style="flex:none;display:flex;gap:4px;align-items:center;padding:3px 6px;background:var(--panel-2);border-bottom:1px solid var(--border);overflow:hidden"></div><div class="tbody" style="flex:1;min-height:0;display:flex"></div>`;
  const bar = el.querySelector<HTMLElement>(".tbar")!, body = el.querySelector<HTMLElement>(".tbody")!;

  const terms = new Map<number, { c: PanelContent; box: HTMLElement }>();
  const open = (n: number) => {
    const box = document.createElement("div");
    box.style.cssText = "flex:1;min-width:0;min-height:0;position:relative";
    box.dataset.tab = String(n);
    const c = createTerminal(tabsKey(n), props.cwd, n === 0 ? props.run : undefined, props.envFile, hooks);
    box.append(c.el);
    body.append(box);
    terms.set(n, { c, box });
  };
  props.tabs.forEach(open);

  const refit = () => requestAnimationFrame(() => terms.forEach((t) => t.c.onResize?.()));
  const draw = () => {
    bar.replaceChildren();
    props.tabs.forEach((n: number, i: number) => {
      const b = document.createElement("button");
      b.className = "ttab"; b.dataset.tab = String(n);
      b.style.cssText = `padding:0 10px;font-size:12px;${n === active ? "border-color:var(--accent);color:var(--accent)" : ""}`;
      b.textContent = `${i + 1}`;
      b.title = "Terminal " + (i + 1);
      b.onclick = () => { active = n; props.active = n; onChange(); draw(); terms.get(n)?.c.focus?.(); };
      bar.append(b);
      if (props.tabs.length > 1) {
        const x = document.createElement("button");
        x.textContent = "×"; x.title = "Cerrar esta terminal"; x.className = "tclose";
        x.style.cssText = "padding:0 5px;font-size:12px;margin-left:-6px;border-radius:0 999px 999px 0";
        x.onclick = () => closeTab(n);
        bar.append(x);
      }
    });
    const add = document.createElement("button");
    add.className = "tadd"; add.textContent = "+"; add.title = "Nueva terminal en este panel"; add.style.cssText = "padding:0 9px";
    add.onclick = addTab;
    const sp = document.createElement("button");
    sp.className = "tsplit"; sp.innerHTML = split ? withIcon("tabs", "Pestañas", 14) : withIcon("split", "Dividir", 14); sp.title = "Alternar vista dividida"; sp.style.cssText = "padding:0 9px;font-size:12px;margin-left:auto";
    sp.onclick = () => { split = !split; props.view = split ? "split" : "tabs"; onChange(); draw(); };
    bar.append(add, sp);
    terms.forEach((t, n) => { t.box.style.display = split || n === active ? "block" : "none"; t.box.style.borderLeft = split && n !== props.tabs[0] ? "1px solid var(--border)" : "none"; });
    refit();
  };
  const addTab = () => {
    const n = Math.max(...props.tabs) + 1;
    props.tabs.push(n); active = n; props.active = n;
    open(n); onChange(); draw();
    setTimeout(() => terms.get(n)?.c.focus?.(), 200);
  };
  const closeTab = (n: number) => {
    if (props.tabs.length < 2) return;
    terms.get(n)?.c.dispose?.(true);
    terms.get(n)?.box.remove(); terms.delete(n);
    props.tabs = props.tabs.filter((x: number) => x !== n);
    if (active === n) active = props.tabs[0];
    props.active = active; onChange(); draw();
  };
  draw();

  return {
    el,
    onResize: refit,
    focus: () => terms.get(active)?.c.focus?.(),
    insertText: (t: string) => terms.get(active)?.c.insertText?.(t),
    dispose(permanent) { terms.forEach((t) => t.c.dispose?.(permanent)); },
    searchText: () => [...terms.values()].map((t) => t.c.searchText?.() ?? "").join("\n"),
  };
}
