import type { PanelContent } from "../panel";
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:4px;padding:4px 6px;font:12px ui-monospace,monospace";

export function createHttp(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;gap:6px;padding:8px;font-size:12px";
  el.innerHTML = `
    <div style="display:flex;gap:6px"><select class="m" style="${field}">${["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => `<option>${m}</option>`).join("")}</select>
      <input class="u" style="flex:1;${field}" placeholder="https://api.ejemplo.com/recurso"><button class="go">Enviar</button></div>
    <textarea class="h" rows="3" style="${field}" placeholder="Headers (uno por línea)  Nombre: valor"></textarea>
    <textarea class="b" rows="3" style="${field}" placeholder="Body"></textarea>
    <div class="st" style="color:var(--dim)"></div>
    <pre class="out" style="flex:1;margin:0;overflow:auto;background:var(--code-bg);border:1px solid var(--border);border-radius:4px;padding:6px;white-space:pre-wrap"></pre>`;
  const q = <T extends HTMLElement>(c: string) => el.querySelector<T>("." + c)!;
  const m = q<HTMLSelectElement>("m"), u = q<HTMLInputElement>("u"), h = q<HTMLTextAreaElement>("h"), b = q<HTMLTextAreaElement>("b");
  m.value = props.method ?? "GET"; u.value = props.url ?? ""; h.value = props.headers ?? ""; b.value = props.body ?? "";
  let text = "";
  const save = () => { Object.assign(props, { method: m.value, url: u.value, headers: h.value, body: b.value }); onChange(); };
  [m, u, h, b].forEach((x) => x.addEventListener("input", save));

  const send = async () => {
    const headers: Record<string, string> = {};
    h.value.split("\n").forEach((l) => { const i = l.indexOf(":"); if (i > 0) headers[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
    q("st").textContent = "…";
    const r = await fetch("/api/http", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method: m.value, url: u.value, headers, body: b.value }) });
    const j = await r.json();
    if (!r.ok) { q("st").textContent = "Error: " + j.error; q("out").textContent = ""; return; }
    q("st").textContent = `${j.status} ${j.statusText} · ${j.ms} ms`;
    let body = j.body;
    try { body = JSON.stringify(JSON.parse(body), null, 2); } catch {}
    text = body;
    q("out").innerHTML = esc(body);
  };
  q("go").addEventListener("click", send);
  u.addEventListener("keydown", (e) => { if (e.key === "Enter") send(); });
  return { el, searchText: () => u.value + "\n" + text };
}
