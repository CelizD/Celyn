import { askConfirm } from "../dialogs";
import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px";
interface M { file: string; path: string; line: number; col: number; text: string }

export function createSearch(props: Record<string, any>, onChange: () => void, openAt: (path: string, line: number, col: number) => void, toast: (m: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:5px;padding:6px;border-bottom:1px solid var(--border)">
      <div style="display:flex;gap:6px"><input class="cwd" style="flex:1;${field}" placeholder="carpeta del proyecto"><input class="inc" style="width:120px;${field}" placeholder="*.ts,*.md"></div>
      <div style="display:flex;gap:6px"><input class="q" style="flex:1;${field}" placeholder="Buscar…"><button class="cs" title="Distinguir mayúsculas">Aa</button><button class="rx" title="Expresión regular">.*</button><button class="go">Buscar</button></div>
      <div style="display:flex;gap:6px"><input class="rep" style="flex:1;${field}" placeholder="Reemplazar por…"><button class="doRep" title="Reemplaza en los archivos marcados">Reemplazar</button><button class="undoRep" title="Deshace el último reemplazo (solo los archivos que no has vuelto a tocar)">${withIcon("undo", "Deshacer", 14)}</button></div>
    </div>
    <div class="st" style="padding:4px 10px;color:var(--dim)"></div>
    <div class="res" style="flex:1;overflow:auto"></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const cwd = q<HTMLInputElement>(".cwd"), inc = q<HTMLInputElement>(".inc"), qi = q<HTMLInputElement>(".q"), rep = q<HTMLInputElement>(".rep");
  const st = q(".st"), res = q(".res"), csB = q(".cs"), rxB = q(".rx");
  cwd.value = props.cwd ?? "~"; inc.value = props.include ?? ""; qi.value = props.q ?? ""; rep.value = props.rep ?? "";
  let cs = !!props.cs, rx = !!props.rx, last: M[] = [], text = "";
  const checked = new Set<string>();
  const paintToggles = () => { csB.style.borderColor = cs ? "var(--accent)" : ""; rxB.style.borderColor = rx ? "var(--accent)" : ""; };
  const save = () => { Object.assign(props, { cwd: cwd.value, include: inc.value, q: qi.value, rep: rep.value, cs, rx }); onChange(); };
  paintToggles();
  csB.onclick = () => { cs = !cs; paintToggles(); save(); };
  rxB.onclick = () => { rx = !rx; paintToggles(); save(); };

  const draw = () => {
    res.replaceChildren();
    const byFile = new Map<string, M[]>();
    last.forEach((m) => byFile.set(m.file, [...(byFile.get(m.file) ?? []), m]));
    for (const [file, ms] of byFile) {
      const h = document.createElement("div");
      h.className = "sr-file";
      h.style.cssText = "padding:4px 10px;background:var(--panel-2);position:sticky;top:0;display:flex;gap:6px;align-items:center";
      const cb = Object.assign(document.createElement("input"), { type: "checkbox", checked: checked.has(file) });
      cb.onchange = () => { cb.checked ? checked.add(file) : checked.delete(file); };
      h.append(cb, Object.assign(document.createElement("b"), { textContent: file }), Object.assign(document.createElement("span"), { textContent: `(${ms.length})`, style: "color:var(--dim)" }));
      res.append(h);
      for (const m of ms) {
        const r = document.createElement("div");
        r.className = "sr-hit"; r.dataset.file = file; r.dataset.line = String(m.line);
        r.style.cssText = "padding:2px 10px 2px 28px;cursor:pointer;font:12px ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
        r.innerHTML = `<span style="color:var(--dim)">${m.line}:</span> ${esc(m.text)}`;
        r.onmouseenter = () => (r.style.background = "var(--accent-soft)"); r.onmouseleave = () => (r.style.background = "");
        r.onclick = () => openAt(m.path, m.line, m.col);
        res.append(r);
      }
    }
  };
  const post = async (url: string, body: unknown) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { ok: r.ok, j: await r.json() }; };
  const search = async () => {
    save(); st.textContent = "Buscando…";
    const { ok, j } = await post("/api/search", { cwd: cwd.value, q: qi.value, regex: rx, caseSensitive: cs, include: inc.value });
    if (!ok) { st.textContent = "Error: " + j.error; res.replaceChildren(); return; }
    last = j.matches; checked.clear(); last.forEach((m) => checked.add(m.file));
    st.textContent = `${j.matches.length} resultado${j.matches.length === 1 ? "" : "s"} en ${j.files} archivo${j.files === 1 ? "" : "s"}${j.truncated ? " (recortado)" : ""}`;
    text = last.map((m) => m.text).join("\n");
    draw();
  };
  q(".go").onclick = search;
  [cwd, inc, qi, rep].forEach((i) => (i.onkeydown = (e) => { if (e.key === "Enter") search(); e.stopPropagation(); }));
  q(".doRep").onclick = async () => {
    const files = [...checked];
    if (!last.length || !files.length) { toast("Busca primero y marca archivos"); return; }
    if (!await askConfirm(`¿Reemplazar «${qi.value}» por «${rep.value}» en ${files.length} archivo(s)? Puedes deshacerlo con «Deshacer».`)) return;
    const { ok, j } = await post("/api/replace", { cwd: cwd.value, q: qi.value, replace: rep.value, regex: rx, caseSensitive: cs, files });
    toast(ok ? `${j.replacements} reemplazos en ${j.changed} archivos${j.skipped ? ` · ${j.skipped} sin tocar (no son UTF-8)` : ""}` : j.error);
    if (ok) search();
  };
  q(".undoRep").onclick = async () => {
    const { ok, j } = await post("/api/replace/undo", {});
    toast(ok ? `Restaurados ${j.restored} archivo(s)${j.skipped ? `; ${j.skipped} se saltaron porque cambiaron después` : ""}` : j.error);
    if (ok) search();
  };
  return { el, focus: () => qi.focus(), searchText: () => text };
}
