import { askText, askConfirm } from "../dialogs";
import type { PanelContent } from "../panel";
import { diffLines, interpolate } from "../linediff";
import { icon, withIcon } from "../icons";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:4px;padding:4px 6px;font:12px ui-monospace,monospace";

interface Saved { name: string; method: string; url: string; headers: string; body: string }
const load = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? "") as T; } catch { return d; } };

export function createHttp(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;gap:6px;padding:8px;font-size:12px";
  el.innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <select class="col" title="Peticiones guardadas" style="max-width:170px;${field}"></select>
      <button class="savereq" title="Guardar esta petición en la colección">${withIcon("save", "Guardar", 14)}</button>
      <button class="delreq" title="Borrar la petición elegida" aria-label="Borrar petición">${icon("trash", 14)}</button>
      <span style="flex:1"></span>
      <select class="env" title="Entorno activo: sus variables sustituyen {{nombre}}" style="max-width:150px;${field}"></select>
      <button class="editenv" title="Crear o editar entornos">Entornos</button>
    </div>
    <div style="display:flex;gap:6px"><select class="m" aria-label="Método HTTP" style="${field}">${["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => `<option>${m}</option>`).join("")}</select>
      <input class="u" style="flex:1;${field}" placeholder="{{base}}/recurso  o  https://api.ejemplo.com/recurso"><button class="go">Enviar</button></div>
    <textarea class="h" rows="3" style="${field}" placeholder="Headers (uno por línea)  Nombre: valor"></textarea>
    <textarea class="b" rows="3" style="${field}" placeholder="Body"></textarea>
    <div style="display:flex;gap:6px;align-items:center"><div class="st" style="flex:1;color:var(--dim)"></div>
      <button class="pin" title="Fija esta respuesta para compararla con la siguiente">Fijar respuesta</button><button class="cmp" title="Compara la respuesta fijada con la actual" style="display:none">Comparar</button></div>
    <pre class="out" style="flex:1;margin:0;overflow:auto;background:var(--code-bg);border:1px solid var(--border);border-radius:4px;padding:6px;white-space:pre-wrap"></pre>`;
  const q = <T extends HTMLElement>(c: string) => el.querySelector<T>("." + c)!;
  const m = q<HTMLSelectElement>("m"), u = q<HTMLInputElement>("u"), h = q<HTMLTextAreaElement>("h"), b = q<HTMLTextAreaElement>("b");
  const colSel = q<HTMLSelectElement>("col"), envSel = q<HTMLSelectElement>("env"), cmpB = q<HTMLButtonElement>("cmp"), out = q("out");
  m.value = props.method ?? "GET"; u.value = props.url ?? ""; h.value = props.headers ?? ""; b.value = props.body ?? "";
  let text = "", last = "", pinned: string | null = null;
  const save = () => { Object.assign(props, { method: m.value, url: u.value, headers: h.value, body: b.value, env: envSel.value }); onChange(); };
  [m, u, h, b].forEach((x) => x.addEventListener("input", save));

  // ---- colección de peticiones y entornos (se guardan en este navegador)
  const saved = () => load<Saved[]>("kern.http.saved", []);
  const envs = () => load<Record<string, Record<string, string>>>("kern.http.envs", {});
  const fillCol = () => { colSel.innerHTML = `<option value="">Peticiones guardadas…</option>` + saved().map((s) => `<option value="${esc(s.name)}">${esc(s.name)}</option>`).join(""); };
  const fillEnv = () => { envSel.innerHTML = `<option value="">Sin entorno</option>` + Object.keys(envs()).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join(""); envSel.value = envs()[props.env] ? props.env : ""; };
  fillCol(); fillEnv();
  colSel.addEventListener("change", () => {
    const s = saved().find((x) => x.name === colSel.value); if (!s) return;
    m.value = s.method; u.value = s.url; h.value = s.headers; b.value = s.body; save();
  });
  q("savereq").addEventListener("click", async () => {
    const name = await askText("Nombre de la petición", colSel.value || u.value.replace(/^https?:\/\//, "").slice(0, 40)); if (!name) return;
    const list = saved().filter((s) => s.name !== name); list.push({ name, method: m.value, url: u.value, headers: h.value, body: b.value });
    localStorage.setItem("kern.http.saved", JSON.stringify(list)); fillCol(); colSel.value = name;
  });
  q("delreq").addEventListener("click", async () => {
    if (!colSel.value || !await askConfirm(`¿Borrar «${colSel.value}»?`)) return;
    localStorage.setItem("kern.http.saved", JSON.stringify(saved().filter((s) => s.name !== colSel.value))); fillCol();
  });
  envSel.addEventListener("change", save);
  q("editenv").addEventListener("click", async () => {
    const all = envs();
    const name = await askText(`Entorno a crear o editar${Object.keys(all).length ? ` (existentes: ${Object.keys(all).join(", ")})` : ""}.\nDéjalo vacío para borrar el elegido.`, envSel.value || "local");
    if (name === null) return;
    if (!name.trim()) { if (envSel.value && await askConfirm(`¿Borrar el entorno «${envSel.value}»?`)) { delete all[envSel.value]; localStorage.setItem("kern.http.envs", JSON.stringify(all)); props.env = ""; fillEnv(); save(); } return; }
    const cur = Object.entries(all[name.trim()] ?? { base: "http://localhost:3000" }).map(([k, v]) => `${k}=${v}`).join("\n");
    const body = await askText(`Variables de «${name.trim()}» (una por línea, nombre=valor). Úsalas como {{nombre}}.\nSe guardan solo en este navegador.`, cur);
    if (body === null) return;
    const vars: Record<string, string> = {};
    body.split("\n").forEach((l) => { const i = l.indexOf("="); if (i > 0) vars[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
    all[name.trim()] = vars; localStorage.setItem("kern.http.envs", JSON.stringify(all)); props.env = name.trim(); fillEnv(); save();
  });

  // ---- envío
  const send = async () => {
    const vars = envs()[envSel.value] ?? {};
    const miss: string[] = [];
    const sub = (s: string) => { const r = interpolate(s, vars); miss.push(...r.missing); return r.text; };
    const url = sub(u.value), body = sub(b.value);
    const headers: Record<string, string> = {};
    sub(h.value).split("\n").forEach((l) => { const i = l.indexOf(":"); if (i > 0) headers[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
    if (miss.length) { q("st").textContent = `Error: faltan variables: ${[...new Set(miss)].join(", ")}${envSel.value ? "" : " (elige un entorno)"}`; return; }
    q("st").textContent = "…";
    const r = await fetch("/api/http", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method: m.value, url, headers, body }) });
    const j = await r.json();
    if (!r.ok) { q("st").textContent = "Error: " + j.error; out.textContent = ""; return; }
    q("st").textContent = `${j.status} ${j.statusText} · ${j.ms} ms`;
    let res = j.body;
    try { res = JSON.stringify(JSON.parse(res), null, 2); } catch {}
    text = last = res;
    out.innerHTML = esc(res);
  };
  q("go").addEventListener("click", send);
  u.addEventListener("keydown", (e) => { if (e.key === "Enter") send(); });
  q("pin").addEventListener("click", () => { if (!last) return; pinned = last; cmpB.style.display = ""; q("st").textContent += " · respuesta fijada"; });
  cmpB.addEventListener("click", () => {
    if (pinned === null) return;
    const d = diffLines(pinned, last);
    const changes = d.filter((x) => x.kind !== "same").length;
    out.innerHTML = (changes ? "" : `<div style="color:var(--ok)">Las dos respuestas son idénticas.</div>`) + d.map((x) =>
      `<div style="color:${x.kind === "add" ? "var(--ok)" : x.kind === "del" ? "var(--danger)" : "var(--dim)"};white-space:pre-wrap">${x.kind === "add" ? "+ " : x.kind === "del" ? "- " : "  "}${esc(x.text)}</div>`).join("");
  });
  return { el, searchText: () => u.value + "\n" + text };
}
