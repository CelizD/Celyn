import type { PanelContent } from "../panel";
const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:4px;padding:4px 6px;font:12px ui-monospace,monospace";

export function createSql(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;gap:6px;padding:8px;font-size:12px";
  el.innerHTML = `
    <div style="display:flex;gap:6px"><input class="db" style="flex:1;${field}" placeholder="archivo SQLite (~/datos.db) o postgres://… / mysql://…" title="SQLite: ruta del archivo. Postgres/MySQL: URL de conexión (postgres://usuario:clave@host:5432/base). Se guarda en el layout."><button class="go">Ejecutar (Ctrl+Enter)</button></div>
    <textarea class="q" rows="4" style="${field}" placeholder="SELECT * FROM tabla;"></textarea>
    <div class="st" style="color:var(--dim)"></div>
    <div class="res" style="flex:1;overflow:auto"></div>`;
  const db = el.querySelector<HTMLInputElement>(".db")!, q = el.querySelector<HTMLTextAreaElement>(".q")!;
  const st = el.querySelector<HTMLElement>(".st")!, res = el.querySelector<HTMLElement>(".res")!;
  db.value = props.db ?? "~/kern.db"; q.value = props.query ?? "";
  let text = "";
  const save = () => { props.db = db.value; props.query = q.value; onChange(); };
  db.addEventListener("input", save); q.addEventListener("input", save);

  const run = async () => {
    st.textContent = "…";
    const r = await fetch("/api/sql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ db: db.value, query: q.value }) });
    const j = await r.json();
    if (!r.ok) { st.textContent = "⚠ " + j.error; res.innerHTML = ""; return; }
    st.textContent = j.changes !== undefined ? `${j.changes} filas afectadas` : `${j.total} filas`;
    res.innerHTML = j.columns.length ? `<table style="border-collapse:collapse;font:12px ui-monospace,monospace"><tr>${j.columns.map((c: string) => `<th style="text-align:left;padding:3px 8px;border-bottom:1px solid var(--border);color:var(--accent)">${esc(c)}</th>`).join("")}</tr>` +
      j.rows.map((row: any) => `<tr>${j.columns.map((c: string) => `<td style="padding:3px 8px;border-bottom:1px solid var(--panel-2)">${esc(row[c] ?? "NULL")}</td>`).join("")}</tr>`).join("") + "</table>" : "";
    text = j.rows.map((r: any) => Object.values(r).join(" ")).join("\n");
  };
  el.querySelector(".go")!.addEventListener("click", run);
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run(); });
  return { el, searchText: () => q.value + "\n" + text };
}
