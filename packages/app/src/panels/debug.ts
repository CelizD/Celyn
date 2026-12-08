// Depurador (Node, TypeScript y Python): puntos de parada, pila, variables, evaluación y salida.
import { say } from "../say";
import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px;font:12px ui-monospace,monospace";
type Frame = { fn: string; file: string; line: number; col: number };
type State = { status: "starting" | "running" | "paused" | "exited"; reason: string; exitCode: number | null; frames: Frame[]; scopes: { name: string; vars: { name: string; value: string; type: string }[] }[]; output: string[] };

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? "error");
  return j;
}

export function createDebug(props: Record<string, any>, onChange: () => void, openAt: (path: string, line: number, col: number) => void, toast: (m: string) => void, panelId: string): PanelContent {
  const sid = "dbg" + panelId.replace(/[^\w-]/g, "");
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border);flex-wrap:wrap;align-items:center">
      <input class="cwd" style="flex:1 1 130px;min-width:100px;${field}" placeholder="carpeta (~/proyecto)">
      <input class="script" style="flex:1 1 130px;min-width:100px;${field}" placeholder="script (app.js, app.ts, app.py)">
      <input class="args" style="flex:1 1 90px;min-width:70px;${field}" placeholder="argumentos">
      <button class="start" title="Lanzar y pausar en la primera línea">${withIcon("play", "Depurar", 14)}</button>
      <button class="cont" title="Continuar hasta el siguiente punto de parada" disabled>Continuar</button>
      <button class="over" title="Paso por encima" disabled>Paso</button>
      <button class="into" title="Entrar en la función" disabled>Entrar</button>
      <button class="out" title="Salir de la función" disabled>Salir</button>
      <button class="stop" title="Detener" disabled>Parar</button>
    </div>
    <div class="st" style="padding:3px 10px;color:var(--dim);font-size:12px"></div>
    <div style="display:flex;flex:1;min-height:0">
      <div class="src" style="flex:3;min-width:0;overflow:auto;border-right:1px solid var(--border);font:12px/1.5 ui-monospace,monospace"></div>
      <div style="flex:2;min-width:0;display:flex;flex-direction:column;overflow:hidden">
        <div class="side" style="flex:1;overflow:auto"></div>
        <div style="border-top:1px solid var(--border);padding:4px 6px"><input class="eval" style="width:100%;box-sizing:border-box;${field}" placeholder="Evaluar expresión (Intro)"><div class="evres" style="font:12px ui-monospace,monospace;color:var(--dim);padding:2px 2px;white-space:pre-wrap"></div></div>
        <pre class="con" style="margin:0;height:25%;overflow:auto;border-top:1px solid var(--border);padding:4px 8px;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap"></pre>
      </div>
    </div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const cwd = q<HTMLInputElement>(".cwd"), script = q<HTMLInputElement>(".script"), args = q<HTMLInputElement>(".args");
  const src = q(".src"), side = q(".side"), con = q(".con"), st = q(".st"), ev = q<HTMLInputElement>(".eval"), evres = q(".evres");
  cwd.value = props.cwd ?? "~"; script.value = props.script ?? ""; args.value = props.args ?? "";
  const bps: { file: string; line: number }[] = props.bps ?? [];
  let state: State | null = null, shownFile = "", shownText = "", selFrame = 0, timer: number | undefined, busy = false, text = "";
  const abs = (p: string) => (p.startsWith("/") || /^[a-zA-Z]:/.test(p) || p.startsWith("~") ? p : cwd.value.replace(/[\\/]$/, "") + "/" + p);
  const save = () => { Object.assign(props, { cwd: cwd.value, script: script.value, args: args.value, bps }); onChange(); };
  [cwd, script, args].forEach((i) => { i.addEventListener("input", save); i.addEventListener("keydown", (e) => e.stopPropagation()); });
  ev.addEventListener("keydown", (e) => e.stopPropagation());

  const active = () => !!state && state.status !== "exited";
  const buttons = () => {
    const paused = state?.status === "paused";
    ["cont", "over", "into", "out"].forEach((c) => (q<HTMLButtonElement>("." + c).disabled = !paused));
    q<HTMLButtonElement>(".stop").disabled = !active();
    q<HTMLButtonElement>(".start").disabled = state?.status === "starting";
  };
  const bpSet = (file: string) => new Set(bps.filter((b) => b.file === file).map((b) => b.line));

  const drawSource = () => {
    const f = state?.frames[selFrame];
    const file = f?.file && !f.file.startsWith("node:") ? f.file : abs(script.value);
    const line = f && file === f.file ? f.line : 0;
    const render = () => {
      const marks = bpSet(file);
      src.innerHTML = shownText.split("\n").map((l, i) => {
        const n = i + 1, cur = n === line;
        return `<div class="ln${cur ? " cur" : ""}" data-n="${n}" style="display:flex;${cur ? "background:var(--accent-soft)" : ""}"><span class="gut" title="Punto de parada" style="width:46px;flex:none;text-align:right;padding:0 6px;color:var(--dim);cursor:pointer;user-select:none">${marks.has(n) ? dot("err") : ""} ${n}</span><span style="white-space:pre;padding-right:12px">${esc(l) || " "}</span></div>`;
      }).join("");
      src.querySelectorAll<HTMLElement>(".gut").forEach((g) => (g.onclick = () => toggleBp(file, +g.parentElement!.dataset.n!)));
      const cur = src.querySelector(".cur"); if (cur) (cur as HTMLElement).scrollIntoView({ block: "center" });
    };
    if (file !== shownFile) {
      shownFile = file; shownText = "";
      if (!file.trim()) { src.innerHTML = `<div style="padding:10px;color:var(--dim)">Escribe un script de Node, TypeScript o Python y pulsa Depurar. Haz clic en el número de línea para poner o quitar un punto de parada.</div>`; return; }
      fetch(`/api/file?path=${encodeURIComponent(file)}`).then((r) => r.json()).then((j) => { shownText = j.content ?? ""; text = shownText; render(); }).catch(() => {});
    } else render();
  };

  const toggleBp = async (file: string, line: number) => {
    const i = bps.findIndex((b) => b.file === file && b.line === line);
    if (i >= 0) bps.splice(i, 1); else bps.push({ file, line });
    save(); drawSource();
    if (active()) await post("/api/debug/cmd", { id: sid, action: "breakpoints", file, lines: bps.filter((b) => b.file === file).map((b) => b.line) }).catch((e) => toast((e as Error).message));
  };

  const draw = () => {
    buttons();
    if (!state) { st.textContent = "Sin sesión"; side.innerHTML = ""; drawSource(); return; }
    const s = state;
    st.innerHTML = s.status === "paused" ? `${dot("warn")} Pausado (${esc(s.reason === "Break on start" ? "primera línea" : s.reason === "other" ? "punto de parada" : s.reason)})`
      : s.status === "running" ? `${dot("run")} Ejecutando…` : s.status === "starting" ? `${dot("run")} Iniciando…` : `${dot(s.exitCode === 0 ? "ok" : "err")} Terminó con código ${s.exitCode}`;
    side.innerHTML = (s.frames.length ? `<div style="padding:4px 8px;background:var(--panel-2);font-weight:600">Pila</div>` + s.frames.filter((f) => !f.file.startsWith("node:")).slice(0, 25).map((f) => `<div class="fr" data-i="${s.frames.indexOf(f)}" style="padding:2px 10px;cursor:pointer;${s.frames.indexOf(f) === selFrame ? "background:var(--accent-soft)" : ""}">${esc(f.fn)} <span style="color:var(--dim)">${esc(f.file.split(/[\\/]/).pop())}:${f.line}</span></div>`).join("") : "") +
      (s.scopes.length ? s.scopes.map((sc) => `<div style="padding:4px 8px;background:var(--panel-2);font-weight:600">${esc(sc.name)}</div>` + (sc.vars.map((v) => `<div style="display:flex;gap:8px;padding:1px 10px;font:12px ui-monospace,monospace"><span style="color:var(--accent)">${esc(v.name)}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis" title="${esc(v.value)}">${esc(v.value)}</span></div>`).join("") || `<div style="padding:1px 10px;color:var(--dim)">(vacío)</div>`)).join("") : "");
    side.querySelectorAll<HTMLElement>(".fr").forEach((r) => (r.onclick = () => { selFrame = +r.dataset.i!; draw(); }));
    con.textContent = s.output.join("\n"); con.scrollTop = con.scrollHeight;
    drawSource();
  };

  const poll = async () => {
    if (busy || !active()) return; busy = true;
    try { const j = await (await fetch(`/api/debug/state?id=${sid}`)).json(); if (j.id) { const prev = state?.status; state = j; if (prev && prev !== "exited" && j.status === "exited") say(j.exitCode === 0 ? "El programa terminó bien." : `El programa terminó con código ${j.exitCode}.`, j.exitCode === 0 ? "ok" : "error"); if (prev !== j.status || j.status !== "running") { if (prev !== "paused" && j.status === "paused") selFrame = 0; draw(); } else con.textContent = j.output.join("\n"); } } catch {}
    busy = false;
  };
  const cmd = async (action: string) => { try { state = await post("/api/debug/cmd", { id: sid, action }); selFrame = 0; draw(); } catch (e) { toast((e as Error).message); } };
  q(".start").addEventListener("click", async () => {
    if (!script.value.trim()) return toast("Escribe el script que quieres depurar (.js, .ts o .py)");
    st.textContent = "Iniciando…"; evres.textContent = "";
    try {
      state = await post("/api/debug/start", { id: sid, script: script.value.trim(), cwd: cwd.value, args: args.value.trim() ? args.value.trim().split(/\s+/) : [], breakpoints: bps });
      selFrame = 0; shownFile = ""; save(); draw();
    } catch (e) { st.textContent = "Error: " + (e as Error).message; state = null; buttons(); }
  });
  q(".cont").addEventListener("click", () => cmd("continue"));
  q(".over").addEventListener("click", () => cmd("stepOver"));
  q(".into").addEventListener("click", () => cmd("stepInto"));
  q(".out").addEventListener("click", () => cmd("stepOut"));
  q(".stop").addEventListener("click", () => cmd("stop"));
  ev.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter" || !ev.value.trim()) return;
    try { const j = await post("/api/debug/cmd", { id: sid, action: "evaluate", expr: ev.value, frame: selFrame }); evres.textContent = "= " + j.result; } catch (er) { evres.textContent = (er as Error).message; }
  });
  buttons(); drawSource(); draw();
  timer = window.setInterval(poll, 500);
  return { el, dispose: (permanent) => { clearInterval(timer); if (permanent) void post("/api/debug/cmd", { id: sid, action: "stop" }).catch(() => {}); }, searchText: () => text };
}
