import { askText, askConfirm } from "../dialogs";
import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:4px;padding:4px 6px;font:12px ui-monospace,monospace";

export function createSql(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;gap:6px;padding:8px;font-size:12px";
  el.innerHTML = `
    <div style="display:flex;gap:6px"><input class="db" list="dbnames" style="flex:1;${field}" placeholder="archivo SQLite, postgres://… / mysql://… o @conexión" title="SQLite: ruta del archivo. Postgres/MySQL: URL de conexión; pulsa Guardar para guardarla con nombre (@nombre) y que la contraseña no quede en el layout."><datalist id="dbnames"></datalist><button class="save" title="Guardar esta URL con un nombre (queda fuera del layout)" aria-label="Guardar conexión">${icon("save", 15)}</button><button class="forget" title="Olvidar esta conexión guardada" style="display:none" aria-label="Olvidar conexión">${icon("trash", 15)}</button><button class="go">Ejecutar (Ctrl+Enter)</button></div>
    <textarea class="q" rows="4" style="${field}" placeholder="SELECT * FROM tabla;"></textarea>
    <div class="st" style="color:var(--dim)"></div>
    <div class="res" style="flex:1;overflow:auto"></div>`;
  const db = el.querySelector<HTMLInputElement>(".db")!, q = el.querySelector<HTMLTextAreaElement>(".q")!;
  const st = el.querySelector<HTMLElement>(".st")!, res = el.querySelector<HTMLElement>(".res")!;
  db.value = props.db ?? "~/kern.db"; q.value = props.query ?? "";
  let text = "";
  const save = () => { props.db = /^(postgres(ql)?|mysql|mariadb):\/\//i.test(db.value.trim()) ? "" : db.value; props.query = q.value; onChange(); };
  db.addEventListener("input", save); q.addEventListener("input", save);

  const names = el.querySelector<HTMLDataListElement>("#dbnames")!;
  const saveBtn = el.querySelector<HTMLElement>(".save")!, forgetBtn = el.querySelector<HTMLElement>(".forget")!;
  const isUrl = (v: string) => /^(postgres(ql)?|mysql|mariadb):\/\//i.test(v.trim());
  const sync = () => { saveBtn.style.display = isUrl(db.value) ? "" : "none"; forgetBtn.style.display = db.value.startsWith("@") ? "" : "none"; };
  const loadNames = async () => { const j = await (await fetch("/api/sql/connections")).json(); names.innerHTML = j.names.map((n: string) => `<option value="@${esc(n)}">`).join(""); };
  const putSecret = (key: string, value: string) => fetch("/api/secrets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, value }) });
  saveBtn.onclick = async () => {
    const n = await askText("Nombre para esta conexión (ej. produccion-lectura)");
    if (!n) return;
    const r = await putSecret("db:" + n.trim(), db.value.trim());
    if (!r.ok) { st.textContent = "Error: " + ((await r.json()).error ?? "no se pudo guardar"); return; }
    db.value = "@" + n.trim(); save(); sync(); loadNames();
    st.textContent = "Conexión guardada: la contraseña ya no aparece en el layout";
  };
  forgetBtn.onclick = async () => {
    if (!await askConfirm(`¿Olvidar la conexión ${db.value}?`)) return;
    const r = await putSecret("db:" + db.value.slice(1), ""); if (!r.ok) { st.textContent = "Vault bloqueado; no se eliminó la conexión"; return; } db.value = ""; save(); sync(); loadNames();
  };
  db.addEventListener("input", sync);
  sync(); loadNames();

  const run = async () => {
    st.textContent = "…";
    const r = await fetch("/api/sql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ db: db.value, query: q.value }) });
    const j = await r.json();
    if (!r.ok) { st.textContent = "Error: " + j.error; res.innerHTML = ""; return; }
    st.textContent = j.changes !== undefined ? `${j.changes} filas afectadas` : `${j.total} filas`;
    res.innerHTML = j.columns.length ? `<table style="border-collapse:collapse;font:12px ui-monospace,monospace"><tr>${j.columns.map((c: string) => `<th style="text-align:left;padding:3px 8px;border-bottom:1px solid var(--border);color:var(--accent)">${esc(c)}</th>`).join("")}</tr>` +
      j.rows.map((row: any) => `<tr>${j.columns.map((c: string) => `<td style="padding:3px 8px;border-bottom:1px solid var(--panel-2)">${esc(row[c] ?? "NULL")}</td>`).join("")}</tr>`).join("") + "</table>" : "";
    text = j.rows.map((r: any) => Object.values(r).join(" ")).join("\n");
  };
  el.querySelector(".go")!.addEventListener("click", run);
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run(); });
  return { el, searchText: () => q.value + "\n" + text };
}
