import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px";
const MAX_LINES = 5000;

const level = (l: string) => /\b(FATAL|CRIT(ICAL)?|ERROR|ERR|EXCEPTION|Traceback)\b|\berror:/i.test(l) ? "err" : /\bWARN(ING)?\b/i.test(l) ? "warn" : /\bDEBUG|TRACE\b/.test(l) ? "dbg" : "";
const COLOR: Record<string, string> = { err: "var(--danger)", warn: "var(--warn)", dbg: "var(--dim)" };

/** Sigue un archivo (tail -f) o un contenedor ("docker:<id o nombre>"), con filtro y resaltado por nivel */
export function createLogs(props: Record<string, any>, onChange: () => void, toast: (m: string) => void = () => {}): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border);flex-wrap:wrap">
      <input class="src" style="flex:2 1 160px;min-width:120px;${field}" placeholder="archivo (~/app.log) o docker:contenedor">
      <input class="flt" style="flex:1 1 110px;min-width:90px;${field}" placeholder="filtrar (texto)">
      <input class="alr" style="flex:1 1 130px;min-width:100px;${field}" placeholder="alerta (texto o /regex/)" title="Avisa cuando aparezca una línea que coincida y la resalta">
      <button class="lvl" title="Solo errores y avisos">${withIcon("warn", "Solo errores", 14)}</button><button class="pause" aria-label="Pausar">${icon("pause", 15)}</button><button class="clr" title="Limpiar" aria-label="Limpiar">${icon("clear", 15)}</button>
    </div>
    <div class="st" style="padding:2px 10px;color:var(--dim);font-size:12px"></div>
    <pre class="out" style="flex:1;margin:0;padding:6px 10px;overflow:auto;font:12px/1.45 ui-monospace,monospace;white-space:pre-wrap;word-break:break-all"></pre>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const src = q<HTMLInputElement>(".src"), flt = q<HTMLInputElement>(".flt"), out = q(".out"), st = q(".st"), lvlB = q(".lvl"), pauseB = q(".pause");
  const alr = q<HTMLInputElement>(".alr");
  src.value = props.src ?? ""; flt.value = props.flt ?? ""; alr.value = props.alr ?? "";
  /** Texto plano, o /regex/flags; null si está vacío o la regex no es válida */
  const alertRe = (): RegExp | null => {
    const v = alr.value.trim(); if (!v) return null;
    try { const m = /^\/(.+)\/([a-z]*)$/.exec(v); return m ? new RegExp(m[1], (m[2].includes("i") ? m[2] : m[2] + "i").replace(/[gy]/g, "")) : new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); } catch { return null; }
  };
  let alerts = 0, lastToast = 0;
  const countHits = (ls: string[]) => { const re = alertRe(); return re ? ls.filter((l) => re.test(l)).length : 0; };
  const raise = (n: number) => {
    if (n <= 0) return; alerts += n;
    if (Date.now() - lastToast > 5000) { lastToast = Date.now(); toast(`Logs: ${n} línea${n === 1 ? "" : "s"} con «${alr.value.trim()}»`); }
  };
  let lines: string[] = [], offset = -1, paused = false, onlyErr = !!props.onlyErr, timer: number | undefined, busy = false;

  const save = () => { props.src = src.value; props.flt = flt.value; props.alr = alr.value; props.onlyErr = onlyErr; onChange(); };
  const paintBtns = () => { lvlB.style.borderColor = onlyErr ? "var(--accent)" : ""; pauseB.innerHTML = icon(paused ? "play" : "pause", 15); };
  const render = () => {
    const f = flt.value.toLowerCase();
    const vis = lines.filter((l) => (!f || l.toLowerCase().includes(f)) && (!onlyErr || ["err", "warn"].includes(level(l))));
    const stick = out.scrollTop + out.clientHeight >= out.scrollHeight - 30;
    const are = alertRe();
    out.innerHTML = vis.map((l) => { const lv = level(l); const hit = are && are.test(l); return `<div${lv || hit ? ` style="${lv ? `color:${COLOR[lv]};` : ""}${hit ? "background:var(--accent-soft);font-weight:600" : ""}"` : ""}>${esc(l) || " "}</div>`; }).join("");
    st.textContent = `${vis.length} de ${lines.length} líneas${paused ? " · en pausa" : ""}${alerts ? ` · ${alerts} alerta${alerts === 1 ? "" : "s"}` : ""}`;
    if (stick) out.scrollTop = out.scrollHeight;
  };
  let open = false; // la última línea aún no ha terminado: lo siguiente que llegue va pegado a ella
  /** Añade texto y devuelve cuántas alertas nuevas trae */
  const add = (text: string) => {
    if (!text) return 0;
    const fresh = text.split("\n");
    let seen = 0;
    if (open && lines.length) { const prev = lines.pop()!; seen = countHits([prev]); fresh[0] = prev + fresh[0]; }
    open = fresh[fresh.length - 1] !== "";
    if (!open) fresh.pop();
    lines.push(...fresh); if (lines.length > MAX_LINES) lines = lines.slice(-MAX_LINES);
    return countHits(fresh) - seen;
  };

  const poll = async () => {
    if (busy || paused || !src.value.trim()) return;
    busy = true;
    try {
      const s = src.value.trim();
      if (s.startsWith("docker:")) {
        const r = await fetch(`/api/docker/logs?id=${encodeURIComponent(s.slice(7))}`); const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        const before = countHits(lines); lines = []; open = false; add(j.logs); raise(countHits(lines) - before);
      } else {
        const r = await fetch(`/api/logs/read?path=${encodeURIComponent(s)}&offset=${offset}`); const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        if (j.reset) open = false, lines.push("— archivo rotado —");
        offset = j.offset;
        if (j.text) raise(add(j.text));
      }
      render();
    } catch (e) { st.textContent = "Error: " + (e as Error).message; }
    busy = false;
  };
  const restart = () => { lines = []; open = false; offset = -1; save(); render(); poll(); };
  src.onkeydown = (e) => { if (e.key === "Enter") restart(); e.stopPropagation(); };
  flt.oninput = () => { save(); render(); };
  flt.onkeydown = (e) => e.stopPropagation();
  alr.oninput = () => { alerts = 0; save(); render(); };
  alr.onkeydown = (e) => e.stopPropagation();
  lvlB.onclick = () => { onlyErr = !onlyErr; paintBtns(); save(); render(); };
  pauseB.onclick = () => { paused = !paused; paintBtns(); render(); };
  q(".clr").onclick = () => { lines = []; open = false; alerts = 0; render(); };
  paintBtns(); render();
  timer = window.setInterval(poll, 1000);
  poll();
  return { el, dispose: () => clearInterval(timer), focus: () => src.focus(), searchText: () => lines.slice(-300).join("\n") };
}
