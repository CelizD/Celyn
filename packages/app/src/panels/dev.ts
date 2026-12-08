// Paneles de desarrollo: problemas (tsc/eslint/…), tests, TODO/FIXME y auditoría de dependencias.
import { say } from "../say";
import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px";
type OpenAt = (path: string, line: number, col: number) => void;

function shell(extra: string) {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border);flex-wrap:wrap;align-items:center">
      <input class="cwd" style="flex:1;min-width:140px;${field}" placeholder="carpeta del proyecto (~/proyecto)">${extra}
    </div>
    <div class="st" style="padding:4px 10px;color:var(--dim)"></div>
    <div class="res" style="flex:1;overflow:auto"></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  return { el, q, cwd: q<HTMLInputElement>(".cwd"), st: q(".st"), res: q(".res") };
}
async function call(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? "error");
  return j;
}
const row = (html: string, attrs = "") => `<div class="drow" ${attrs} style="display:flex;gap:8px;align-items:baseline;padding:3px 10px;cursor:pointer;border-bottom:1px solid var(--border)">${html}</div>`;

// ---------------------------------------------------------------- Problemas
export function createProblems(props: Record<string, any>, onChange: () => void, openAt: OpenAt): PanelContent {
  const { el, q, cwd, st, res } = shell(`<label style="color:var(--dim)"><input type="checkbox" class="warn" checked> avisos</label><label style="color:var(--dim)" title="Vuelve a analizar cada vez que guardas un archivo"><input type="checkbox" class="live"> en vivo</label><button class="run">${withIcon("play", "Analizar", 14)}</button>`);
  cwd.value = props.cwd ?? "~";
  let text = "", busy = false, again = false, lastErrs = -1, all: any[] = [];
  const live = q<HTMLInputElement>(".live");
  live.checked = !!props.live;
  const showWarn = q<HTMLInputElement>(".warn");
  const draw = () => {
    const list = all.filter((p) => showWarn.checked || p.severity === "error");
    const files = new Map<string, any[]>();
    for (const p of list) (files.get(p.file) ?? files.set(p.file, []).get(p.file)!).push(p);
    res.innerHTML = [...files].map(([f, ps]) => `<div style="padding:4px 10px;background:var(--panel-2);font-weight:600">${esc(f)} <span style="color:var(--dim);font-weight:400">(${ps.length})</span></div>` +
      ps.map((p, i) => row(`${dot(p.severity === "error" ? "err" : "warn")}<span style="color:var(--dim);width:70px">${p.line}:${p.col}</span><span style="flex:1">${esc(p.message)}</span><span style="color:var(--dim)">${esc(p.source)}</span>`, `data-path="${esc(p.path)}" data-line="${p.line}" data-col="${p.col}" data-i="${i}"`)).join("")).join("");
    res.querySelectorAll<HTMLElement>(".drow").forEach((r) => (r.onclick = () => openAt(r.dataset.path!, +r.dataset.line!, +r.dataset.col!)));
  };
  const run = async () => {
    if (busy) { again = true; return; }
    busy = true; props.cwd = cwd.value; onChange();
    st.textContent = "Analizando…"; if (!live.checked) res.innerHTML = "";
    try {
      const j = await call("/api/problems", { cwd: cwd.value });
      all = j.problems;
      const errs = all.filter((p) => p.severity === "error").length;
      st.innerHTML = j.tools.length ? `${dot(errs ? "err" : "ok")} ${errs} error${errs === 1 ? "" : "es"}, ${all.length - errs} aviso${all.length - errs === 1 ? "" : "s"} · ${esc(j.tools.join(", "))}${j.note ? `<br><span style="color:var(--danger)">${esc(j.note)}</span>` : ""}` : esc(j.note);
      text = all.map((p) => `${p.file}:${p.line} ${p.message}`).join("\n");
      if (j.tools.length && errs !== lastErrs) { say(errs ? `Hay ${errs} error${errs === 1 ? "" : "es"} en el código.` : "El análisis no encontró errores.", errs ? "error" : "ok"); }
      lastErrs = errs;
      draw();
      if (j.tools.length && !all.length && !j.note) res.innerHTML = `<div style="padding:10px;color:var(--ok)">Sin problemas.</div>`;
    } catch (e) { st.textContent = "Error: " + (e as Error).message; } finally { busy = false; if (again) { again = false; void run(); } }
  };
  q(".run").addEventListener("click", run);
  showWarn.addEventListener("change", draw);
  live.addEventListener("change", () => { props.live = live.checked; onChange(); if (live.checked) void run(); });
  cwd.addEventListener("keydown", (e) => { if (e.key === "Enter") void run(); });
  // el editor avisa al guardar; se espera un instante por si se guardan varios archivos seguidos
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onSaved = () => { if (!live.checked) return; clearTimeout(timer); timer = setTimeout(() => void run(), 700); };
  window.addEventListener("kern:saved", onSaved);
  return { el, searchText: () => text, dispose: () => { clearTimeout(timer); window.removeEventListener("kern:saved", onSaved); } };
}

// ---------------------------------------------------------------- Tests
export function createTests(props: Record<string, any>, onChange: () => void): PanelContent {
  const { el, q, cwd, st, res } = shell(`<label style="color:var(--dim)"><input type="checkbox" class="cov"> cobertura</label><button class="run">${withIcon("play", "Ejecutar", 14)}</button><button class="rerun" style="display:none">Repetir fallidos</button>`);
  cwd.value = props.cwd ?? "~";
  let busy = false, tests: any[] = [], canRerun = false, filter: "all" | "fail" = "all", text = "";
  const cov = q<HTMLInputElement>(".cov"), rerunB = q<HTMLButtonElement>(".rerun");
  cov.checked = !!props.cov;
  const draw = () => {
    const list = tests.filter((t) => filter === "all" || t.status === "fail");
    res.innerHTML = list.map((t) => row(`${dot(t.status === "pass" ? "ok" : t.status === "fail" ? "err" : "idle")}<span style="flex:1">${esc(t.name)}</span><span style="color:var(--dim)">${t.file ? esc(t.file) : ""} ${t.ms != null ? t.ms + " ms" : ""}</span>`, `data-s="${t.status}"`) +
      (t.status === "fail" && t.error ? `<pre style="margin:0;padding:4px 10px 8px 28px;color:var(--danger);white-space:pre-wrap;font-size:12px">${esc(t.error)}</pre>` : "")).join("");
  };
  const run = async (only?: string[]) => {
    if (busy) return; busy = true; props.cwd = cwd.value; props.cov = cov.checked; onChange();
    st.textContent = "Ejecutando…"; res.innerHTML = ""; rerunB.style.display = "none";
    try {
      const j = await call("/api/tests", { cwd: cwd.value, coverage: cov.checked, only });
      if (only?.length) { const names = new Set(j.tests.map((t: any) => t.name)); tests = [...tests.filter((t) => !names.has(t.name)), ...j.tests]; } else tests = j.tests;
      canRerun = j.canRerun;
      const pass = tests.filter((t) => t.status === "pass").length, fail = tests.filter((t) => t.status === "fail").length, skip = tests.length - pass - fail;
      say(!tests.length ? "No encontré tests para ejecutar." : fail ? `Fallaron ${fail} de ${tests.length} tests.` : `Los ${pass} tests pasaron.`, !tests.length ? "info" : fail ? "error" : "ok");
      st.innerHTML = `${dot(j.code === 0 && !fail ? "ok" : "err")} ${pass} correctos, ${fail} fallidos${skip ? `, ${skip} omitidos` : ""} · ${esc(j.runner)} · ${(j.ms / 1000).toFixed(1)} s` +
        (j.coverage ? ` · cobertura ${Math.round(j.coverage.lines)}% líneas, ${Math.round(j.coverage.functions)}% funciones` : cov.checked ? ` · <span style="color:var(--dim)">sin datos de cobertura</span>` : "") +
        (` · <a href="#" class="f" style="color:var(--accent)">${filter === "all" ? "ver solo fallidos" : "ver todos"}</a>`);
      st.querySelector(".f")?.addEventListener("click", (e) => { e.preventDefault(); filter = filter === "all" ? "fail" : "all"; draw(); st.querySelector(".f")!.textContent = filter === "all" ? "ver solo fallidos" : "ver todos"; });
      rerunB.style.display = fail && canRerun ? "" : "none";
      text = tests.map((t) => `${t.status} ${t.name}`).join("\n");
      draw();
      if (!tests.length) res.innerHTML = `<pre style="margin:0;padding:8px 10px;white-space:pre-wrap;font-size:12px">${esc(j.output || "Sin resultados reconocibles.")}</pre>`;
    } catch (e) { st.textContent = "Error: " + (e as Error).message; } finally { busy = false; }
  };
  q(".run").addEventListener("click", () => run());
  rerunB.addEventListener("click", () => run(tests.filter((t) => t.status === "fail").map((t) => t.name)));
  cwd.addEventListener("keydown", (e) => { if (e.key === "Enter") void run(); });
  return { el, searchText: () => text };
}

// ---------------------------------------------------------------- TODO / FIXME
export function createTodos(props: Record<string, any>, onChange: () => void, openAt: OpenAt): PanelContent {
  const { el, q, cwd, st, res } = shell(`<select class="kind" aria-label="Tipo de marca" style="${field}"><option value="">Todos</option><option>TODO</option><option>FIXME</option><option>HACK</option><option>XXX</option></select><button class="run" title="Buscar de nuevo" aria-label="Buscar de nuevo">${icon("refresh", 15)}</button>`);
  cwd.value = props.cwd ?? "~";
  const kindSel = q<HTMLSelectElement>(".kind");
  kindSel.value = props.kind ?? "";
  let items: any[] = [], text = "";
  const color: Record<string, string> = { TODO: "var(--accent)", FIXME: "var(--danger)", HACK: "var(--warn)", XXX: "var(--warn)" };
  const draw = () => {
    const list = items.filter((i) => !kindSel.value || i.kind === kindSel.value);
    st.textContent = `${list.length} nota${list.length === 1 ? "" : "s"} en ${new Set(list.map((i) => i.file)).size} archivo(s)`;
    res.innerHTML = list.length ? list.map((i) => row(`<b style="color:${color[i.kind]};width:56px">${esc(i.kind)}</b><span style="flex:1">${esc(i.text) || "<i>(sin texto)</i>"}</span><span style="color:var(--dim)">${esc(i.file)}:${i.line}</span>`, `data-path="${esc(i.path)}" data-line="${i.line}" data-col="${i.col}"`)).join("") : `<div style="padding:10px;color:var(--dim)">Nada pendiente.</div>`;
    res.querySelectorAll<HTMLElement>(".drow").forEach((r) => (r.onclick = () => openAt(r.dataset.path!, +r.dataset.line!, +r.dataset.col!)));
  };
  const run = async () => {
    props.cwd = cwd.value; props.kind = kindSel.value; onChange(); st.textContent = "Buscando…";
    try { const j = await call("/api/todos?cwd=" + encodeURIComponent(cwd.value)); items = j.items; text = items.map((i) => `${i.kind} ${i.text} ${i.file}`).join("\n"); draw(); if (j.truncated) st.textContent += " (lista recortada)"; }
    catch (e) { st.textContent = "Error: " + (e as Error).message; }
  };
  q(".run").addEventListener("click", run);
  kindSel.addEventListener("change", () => { props.kind = kindSel.value; onChange(); draw(); });
  cwd.addEventListener("keydown", (e) => { if (e.key === "Enter") void run(); });
  return { el, searchText: () => text };
}

// ---------------------------------------------------------------- Auditoría de dependencias
export function createAudit(props: Record<string, any>, onChange: () => void): PanelContent {
  const { el, q, cwd, st, res } = shell(`<button class="run">${withIcon("shield", "Auditar", 14)}</button>`);
  cwd.value = props.cwd ?? "~";
  let busy = false, text = "";
  const kinds: Record<string, "err" | "warn" | "idle"> = { critical: "err", high: "err", moderate: "warn", low: "idle", info: "idle" };
  const label: Record<string, string> = { critical: "crítica", high: "alta", moderate: "media", low: "baja", info: "info" };
  const run = async () => {
    if (busy) return; busy = true; props.cwd = cwd.value; onChange(); st.textContent = "Consultando npm audit (necesita red)…"; res.innerHTML = "";
    try {
      const j = await call("/api/audit-deps", { cwd: cwd.value });
      const n = j.vulns.length;
      say(n ? `La auditoría encontró ${n} paquete${n === 1 ? "" : "s"} con vulnerabilidades.` : "La auditoría no encontró vulnerabilidades conocidas.", n ? "error" : "ok");
      st.innerHTML = n ? `${dot("err")} ${n} paquete${n === 1 ? "" : "s"} con vulnerabilidades` : `${dot("ok")} Sin vulnerabilidades conocidas`;
      res.innerHTML = j.vulns.map((v: any) => row(`${dot(kinds[v.severity] ?? "idle")}<b>${esc(v.name)}</b><span style="color:var(--dim)">${esc(label[v.severity] ?? v.severity)}${v.direct ? " · directa" : " · indirecta"}</span><span style="flex:1;color:var(--dim)">${v.via.map((x: any) => esc(x.title)).join("; ")}</span><span>${v.fix ? "arreglo: " + esc(v.fix) : v.fixAvailable ? "hay arreglo" : "sin arreglo"}</span>`)).join("");
      text = j.vulns.map((v: any) => `${v.name} ${v.severity}`).join("\n");
    } catch (e) { st.textContent = "Error: " + (e as Error).message; } finally { busy = false; }
  };
  q(".run").addEventListener("click", run);
  cwd.addEventListener("keydown", (e) => { if (e.key === "Enter") void run(); });
  return { el, searchText: () => text };
}
