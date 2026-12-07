import type { PanelContent } from "../panel";

export function createBrowser(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%";
  el.innerHTML = `<div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid #262932">
      <button class="rl">↻</button>
      <input class="u" style="flex:1;background:#0b0c0f;color:inherit;border:1px solid #262932;border-radius:4px;padding:4px 6px" placeholder="http://localhost:3000">
    </div>
    <iframe style="flex:1;border:0;background:#fff" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>`;
  const u = el.querySelector<HTMLInputElement>(".u")!, f = el.querySelector<HTMLIFrameElement>("iframe")!;
  u.value = props.url ?? "";
  const go = () => {
    let v = u.value.trim();
    if (v && !/^[a-z]+:\/\//i.test(v)) v = "http://" + v;
    u.value = v; props.url = v; onChange();
    f.src = v || "about:blank";
  };
  u.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  el.querySelector(".rl")!.addEventListener("click", go);
  if (u.value) go();
  // iframe swallows pointer events while dragging the panel: let panel.ts toggle this class
  return { el, searchText: () => u.value };
}
