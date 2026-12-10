import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";

declare global {
  interface Window { kernDesktop?: { isDesktop: boolean; lan?: { get(): Promise<{ on: boolean }>; set(on: boolean): Promise<{ ok: boolean; message?: string }> }; onQuickCapture(cb: () => void): void; checkUpdates?(): Promise<{ ok: boolean; message?: string; current?: string; latest?: string; available?: boolean }> } }
}

/** En la app de escritorio usa un <webview> real (con DevTools); en el navegador, un iframe. */
export function createBrowser(props: Record<string, any>, onChange: () => void): PanelContent {
  const desktop = !!window.kernDesktop?.isDesktop;
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%";
  el.innerHTML = `<div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border)">
      ${desktop ? `<button class="bk" aria-label="Atrás">${icon("chevLeft", 15)}</button><button class="fw" aria-label="Adelante">${icon("chevRight", 15)}</button>` : ""}
      <button class="rl" title="Recargar" aria-label="Recargar">${icon("refresh", 15)}</button>
      <input class="u" style="flex:1;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:4px;padding:4px 6px" placeholder="http://localhost:3000">
      ${desktop ? `<button class="dt" title="DevTools" aria-label="DevTools">${icon("wrench", 15)}</button>` : ""}
    </div>
    ${desktop
      ? `<webview style="flex:1;background:#fff" partition="persist:kern-guest-v2"></webview>`
      : `<iframe title="Página web" style="flex:1;border:0;background:#fff" sandbox="allow-scripts allow-forms"></iframe>`}`;
  const u = el.querySelector<HTMLInputElement>(".u")!;
  const view = el.querySelector<any>(desktop ? "webview" : "iframe")!;
  u.value = props.url ?? "";

  const go = () => {
    let v = u.value.trim();
    if (v && !/^[a-z]+:\/\//i.test(v)) v = "http://" + v;
    if (v) {
      try { const target = new URL(v); if (!["http:", "https:"].includes(target.protocol) || target.username || target.password || target.origin === location.origin) return; } catch { return; }
    }
    u.value = v; props.url = v; onChange();
    view.src = v || "about:blank";
  };
  u.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  el.querySelector(".rl")!.addEventListener("click", () => (desktop && view.getURL?.() ? view.reload() : go()));

  if (desktop) {
    el.querySelector(".bk")!.addEventListener("click", () => view.canGoBack?.() && view.goBack());
    el.querySelector(".fw")!.addEventListener("click", () => view.canGoForward?.() && view.goForward());
    el.querySelector(".dt")!.addEventListener("click", () => view.openDevTools?.());
    // mantener la barra de direcciones sincronizada con la navegación
    view.addEventListener("did-navigate", (e: any) => { u.value = e.url; props.url = e.url; onChange(); });
    view.addEventListener("did-navigate-in-page", (e: any) => { if (e.isMainFrame) { u.value = e.url; props.url = e.url; onChange(); } });
  }
  if (u.value) go();
  return { el, searchText: () => u.value };
}
