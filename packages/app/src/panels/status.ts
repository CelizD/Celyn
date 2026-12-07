import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

interface Check { name: string; command: string; state?: "idle" | "run" | "ok" | "fail"; ms?: number; output?: string }

export function createStatus(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border)">
      <input class="cwd" style="flex:1;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px" placeholder="carpeta del proyecto (~/proyecto)">
      <button class="all">${withIcon("play", "Todo", 14)}</button><button class="detect" title="Detectar comprobaciones" aria-label="Detectar comprobaciones">${icon("refresh", 15)}</button>
    </div>
    <div class="git" style="padding:6px 10px;border-bottom:1px solid var(--border)"></div>
    <div class="checks" style="overflow:auto;flex:none;max-height:50%"></div>
    <pre class="out" style="flex:1;margin:0;padding:8px;overflow:auto;white-space:pre-wrap;font:12px ui-monospace,monospace;background:var(--code-bg);display:none"></pre>
    <div class="add" style="display:flex;gap:6px;padding:6px;border-top:1px solid var(--border)">
      <input class="cmd" style="flex:1;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px" placeholder="+ comando propio (npm run e2e)"><button class="addbtn">Añadir</button>
    </div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const cwd = q<HTMLInputElement>(".cwd"), gitEl = q(".git"), list = q(".checks"), out = q(".out"), cmd = q<HTMLInputElement>(".cmd");
  cwd.value = props.cwd ?? "~";
  let checks: Check[] = (props.checks ?? []).map((c: Check) => ({ name: c.name, command: c.command, state: "idle" }));
  let shown = -1;
  const save = () => { props.cwd = cwd.value; props.checks = checks.map(({ name, command }) => ({ name, command })); onChange(); };
  const stIcon = (c: Check) => dot(({ idle: "idle", run: "run", ok: "ok", fail: "err" } as const)[c.state ?? "idle"]);

  const draw = () => {
    list.replaceChildren();
    if (!checks.length) list.innerHTML = `<div style="padding:8px 10px;color:var(--dim)">Sin comprobaciones. Pulsa «Detectar» para encontrarlas o añade un comando.</div>`;
    checks.forEach((c, i) => {
      const row = document.createElement("div");
      row.className = "chk";
      row.dataset.name = c.name;
      row.dataset.state = c.state ?? "idle";
      row.style.cssText = `display:flex;align-items:center;gap:8px;padding:4px 10px;cursor:pointer;${i === shown ? "background:var(--accent-soft)" : ""}`;
      row.innerHTML = `<span>${stIcon(c)}</span><b>${esc(c.name)}</b><span style="color:var(--dim);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.command)}</span><span style="color:var(--dim)">${c.ms != null ? (c.ms / 1000).toFixed(1) + " s" : ""}</span><button class="go" aria-label="Ejecutar">${icon("play", 14)}</button><button class="rm" title="Quitar">×</button>`;
      row.onclick = () => { shown = i; draw(); showOut(); };
      row.querySelector<HTMLElement>(".go")!.onclick = (e) => { e.stopPropagation(); shown = i; run(c); };
      row.querySelector<HTMLElement>(".rm")!.onclick = (e) => { e.stopPropagation(); checks.splice(i, 1); shown = -1; save(); draw(); showOut(); };
      list.append(row);
    });
  };
  const showOut = () => {
    const c = checks[shown];
    out.style.display = c?.output != null ? "block" : "none";
    out.textContent = c?.output ?? "";
  };
  const run = async (c: Check) => {
    c.state = "run"; draw();
    try {
      const r = await fetch("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cwd: cwd.value, command: c.command }) });
      const j = await r.json();
      c.state = j.code === 0 ? "ok" : "fail"; c.ms = j.ms;
      c.output = (j.timedOut ? "Tiempo agotado\n" : "") + (j.output || `(sin salida, código ${j.code})`);
    } catch (e) { c.state = "fail"; c.output = String(e); }
    draw(); showOut();
  };
  const runAll = async () => { for (const c of checks) await run(c); };

  const git = async () => {
    try {
      const r = await fetch(`/api/git/status?cwd=${encodeURIComponent(cwd.value)}`);
      const j = await r.json();
      if (!r.ok) { gitEl.innerHTML = `<span style="color:var(--dim)">Sin repositorio git</span>`; return; }
      const n = (j.files ?? j.changes ?? []).length;
      gitEl.innerHTML = `${icon("branch", 14)} <b>${esc(j.branch ?? "?")}</b> · ${n ? `<span style="color:var(--warn)">${n} cambio${n === 1 ? "" : "s"} sin confirmar</span>` : `<span style="color:var(--ok)">limpio</span>`}`;
    } catch { gitEl.textContent = ""; }
  };
  const detect = async () => {
    const j = await (await fetch(`/api/project/detect?cwd=${encodeURIComponent(cwd.value)}`)).json();
    const mine = checks.filter((c) => !j.checks.some((d: Check) => d.command === c.command));
    checks = [...j.checks.map((d: Check) => checks.find((c) => c.command === d.command) ?? { ...d, state: "idle" }), ...mine];
    save(); draw();
  };

  cwd.onkeydown = (e) => { if (e.key === "Enter") { save(); git(); detect(); } e.stopPropagation(); };
  cmd.onkeydown = (e) => { if (e.key === "Enter") q(".addbtn").click(); e.stopPropagation(); };
  q(".addbtn").onclick = () => { const c = cmd.value.trim(); if (!c) return; checks.push({ name: c.split(/\s+/).slice(0, 3).join(" "), command: c, state: "idle" }); cmd.value = ""; save(); draw(); };
  q(".all").onclick = runAll;
  q(".detect").onclick = () => { git(); detect(); };
  draw(); git();
  if (!checks.length) detect();
  const t = setInterval(git, 10000);
  return { el, dispose: () => clearInterval(t), focus: () => cwd.focus() };
}
