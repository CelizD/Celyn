import { askText, askConfirm, tell } from "../dialogs";
import type { PanelContent } from "../panel";
import { Terminal } from "@xterm/xterm";
import { createTerminal } from "./terminal";
import { onTheme, xtermTheme } from "../theme";
import { icon, withIcon } from "../icons";
import { esc } from "../html.js";
import { AGENT_STATE, type AgentStatus } from "../agentstate";

export interface AgentRow { id: string; name: string; role: string; repo: string; branch: string; worktree: string; status: AgentStatus }

// shared poller
type Sub = (rows: AgentRow[]) => void;
const subs = new Set<Sub>();
let timer: number | undefined;
export let lastAgents: AgentRow[] = [];
async function poll() {
  try {
    const r = await (await fetch("/api/agents")).json();
    lastAgents = r.agents;
    subs.forEach((f) => f(lastAgents));
  } catch {}
}
function subscribe(f: Sub) {
  subs.add(f);
  if (!timer) timer = window.setInterval(poll, 1500);
  poll();
  return () => { subs.delete(f); if (!subs.size) { clearInterval(timer); timer = undefined; } };
}
export { poll as pollAgents, subscribe as watchAgents };
/** Archivos distintos que hay en un diff de git */
export const changedFiles = (d: string) => parseDiff(d).length;

interface Hunk { text: string }
interface FileDiff { file: string; header: string; isNew: boolean; hunks: Hunk[] }

function parseDiff(d: string): FileDiff[] {
  return d.split(/^(?=diff --git )/m).filter((x) => x.startsWith("diff --git")).map((chunk) => {
    const parts = chunk.split(/^(?=@@ )/m);
    const header = parts[0];
    const file = (header.match(/^\+\+\+ b\/(.+)$/m) ?? header.match(/^diff --git a\/(.+?) b\//m))?.[1] ?? "?";
    return { file, header, isNew: /^new file mode/m.test(header), hunks: parts.slice(1).map((t) => ({ text: t.endsWith("\n") ? t : t + "\n" })) };
  });
}

export function createAgent(props: Record<string, any>, setTitle: (t: string) => void, onClose: () => void): PanelContent {
  const id: string = props.agentId;
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%";
  el.innerHTML = `
    <div class="ag-bar" style="display:flex;gap:6px;align-items:center;padding:4px 8px;border-bottom:1px solid var(--border);font-size:12px">
      <span class="ag-status" style="flex:1;color:var(--dim)"></span>
      <button data-v="term">Terminal</button><button data-v="diff">Diff</button><button data-v="replay">Replay</button><button data-a="commit">Commit</button><button data-a="remove">Eliminar</button>
    </div>
    <div class="ag-term" style="flex:1;min-height:0"></div>
    <div class="ag-replay" style="flex:1;min-height:0;display:none;flex-direction:column">
      <div style="display:flex;gap:8px;align-items:center;padding:4px 8px;font-size:12px;border-bottom:1px solid var(--border)">
        <button class="rp-play" aria-label="Reproducir">${icon("play", 14)}</button><input class="rp-seek" type="range" min="0" max="0" value="0" style="flex:1"><span class="rp-time" style="color:var(--dim);min-width:90px"></span>
        <select class="rp-speed"><option value="1">1×</option><option value="4" selected>4×</option><option value="16">16×</option></select>
      </div>
      <div class="rp-term" style="flex:1;min-height:0"></div>
    </div>
    <div class="ag-diff" style="flex:1;min-height:0;overflow:auto;display:none;font:12px ui-monospace,monospace;padding:6px"></div>`;
  const term = createTerminal(id, props.worktree);
  el.querySelector(".ag-term")!.append(term.el);
  const diffEl = el.querySelector<HTMLElement>(".ag-diff")!;
  const termEl = el.querySelector<HTMLElement>(".ag-term")!;
  const statusEl = el.querySelector<HTMLElement>(".ag-status")!;
  let view: "term" | "diff" | "replay" = "term";
  let diffText = "", shown = "";

  const replayEl = el.querySelector<HTMLElement>(".ag-replay")!;
  const show = (v: "term" | "diff" | "replay") => {
    view = v;
    termEl.style.display = v === "term" ? "" : "none";
    diffEl.style.display = v === "diff" ? "" : "none";
    replayEl.style.display = v === "replay" ? "flex" : "none";
    if (v !== "replay") stopReplay();
    if (v === "diff") loadDiff(); else if (v === "replay") loadReplay(); else term.onResize?.();
  };

  // ---- replay: reconstruye la terminal del agente hasta cualquier instante ----
  let events: { t: number; d: string }[] = [];
  let rterm: Terminal | undefined, offTheme = () => {};
  let pos = 0, playing: number | undefined;
  const seek = el.querySelector<HTMLInputElement>(".rp-seek")!;
  const playBtn = el.querySelector<HTMLButtonElement>(".rp-play")!;
  const timeEl = el.querySelector<HTMLElement>(".rp-time")!;
  const speedEl = el.querySelector<HTMLSelectElement>(".rp-speed")!;
  const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  const renderTo = (n: number) => {
    if (!rterm) return;
    if (n < pos) { rterm.reset(); pos = 0; }
    rterm.write(events.slice(pos, n).map((e) => e.d).join(""));
    pos = n;
    seek.value = String(n);
    timeEl.textContent = `${fmt(events[Math.max(0, n - 1)]?.t ?? 0)} / ${fmt(events[events.length - 1]?.t ?? 0)}`;
  };
  const stopReplay = () => { if (playing) clearTimeout(playing); playing = undefined; playBtn.innerHTML = icon("play", 14); };
  const step = () => {
    if (pos >= events.length) return stopReplay();
    renderTo(pos + 1);
    const gap = Math.min(1000, (events[pos]?.t ?? 0) - (events[pos - 1]?.t ?? 0));
    playing = window.setTimeout(step, Math.max(5, gap / Number(speedEl.value)));
  };
  const loadReplay = async () => {
    const r = await (await fetch(`/api/agent/${id}/replay`)).json();
    events = r.events ?? [];
    const host = el.querySelector<HTMLElement>(".rp-term")!;
    if (!rterm) { rterm = new Terminal({ fontSize: 13, theme: xtermTheme(), allowTransparency: true, disableStdin: true, convertEol: false }); rterm.open(host); offTheme = onTheme(() => { if (rterm) rterm.options.theme = xtermTheme(); }); }
    rterm.reset(); pos = 0;
    seek.max = String(events.length);
    renderTo(events.length);
  };
  playBtn.onclick = () => { if (playing) return stopReplay(); if (pos >= events.length) { rterm?.reset(); pos = 0; } playBtn.innerHTML = icon("pause", 14); step(); };
  seek.oninput = () => { stopReplay(); renderTo(Number(seek.value)); };

  const loadDiff = async () => {
    const r = await fetch(`/api/agent/${id}/diff`);
    const j = await r.json();
    if (!r.ok) { diffEl.textContent = j.error; return; }
    diffText = j.diff;
    const files = parseDiff(j.diff);
    diffEl.innerHTML = files.length ? "" : `<div style="color:var(--dim)">Sin cambios pendientes de revisar</div>`;
    files.forEach((f, fi) => {
      const box = document.createElement("div");
      box.style.cssText = "margin-bottom:12px;border:1px solid var(--border);border-radius:8px";
      box.innerHTML = `<div style="padding:4px 8px;background:var(--panel-2);color:var(--accent)">${esc(f.file)}${f.isNew ? " (nuevo)" : ""}${f.isNew ? ` <span style="float:right"><button data-fi="${fi}" data-act="approve">Aprobar</button> <button data-fi="${fi}" data-act="reject">Rechazar</button></span>` : ""}</div>`;
      f.hunks.forEach((h, hi) => {
        const hb = document.createElement("div");
        hb.innerHTML = (f.isNew ? "" : `<div style="padding:3px 8px;text-align:right"><button data-fi="${fi}" data-hi="${hi}" data-act="approve">Aprobar bloque</button> <button data-fi="${fi}" data-hi="${hi}" data-act="reject">Rechazar</button></div>`) +
          `<pre style="margin:0;padding:4px 8px;overflow:auto">` + h.text.split("\n").map((l) => {
            const c = l.startsWith("+") ? "var(--ok)" : l.startsWith("-") ? "var(--danger)" : l.startsWith("@@") ? "var(--accent)" : "inherit";
            return `<div style="color:${c}">${esc(l) || " "}</div>`;
          }).join("") + "</pre>";
        box.append(hb);
      });
      box.querySelectorAll<HTMLButtonElement>("button[data-act]").forEach((b) => {
        b.onclick = async () => {
          const h = b.dataset.hi !== undefined ? f.hunks[+b.dataset.hi!] : f.hunks[0];
          const patch = f.header + (h?.text ?? "");
          const r = await fetch(`/api/agent/${id}/hunk`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: b.dataset.act, patch, file: f.file, isNew: f.isNew }) });
          if (!r.ok) await tell((await r.json()).error);
          loadDiff();
        };
      });
      diffEl.append(box);
    });
  };

  el.querySelectorAll<HTMLButtonElement>("button[data-v]").forEach((b) => (b.onclick = () => show(b.dataset.v as any)));
  el.querySelector<HTMLButtonElement>("[data-a=commit]")!.onclick = async () => {
    const m = await askText("Mensaje de commit (solo cambios aprobados)", `kern: ${props.name}`);
    if (m === null) return;
    const r = await fetch(`/api/agent/${id}/commit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: m }) });
    if (!r.ok) await tell((await r.json()).error);
  };
  el.querySelector<HTMLButtonElement>("[data-a=remove]")!.onclick = async () => {
    if (!await askConfirm("¿Eliminar agente y su worktree?")) return;
    await fetch(`/api/agent/${id}/remove`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    onClose();
  };

  const unsub = subscribe((rows) => {
    const me = rows.find((r) => r.id === id);
    const now = me?.status ?? "", changed = el.dataset.status !== now;
    el.dataset.status = now;
    const name = me?.name ?? props.name;
    if (name && name !== shown) setTitle(shown = name); // sin el estado: el nombre se guarda con el layout
    if (changed) window.dispatchEvent(new Event("kern:panel"));
    if (!me) { statusEl.textContent = "Agente no encontrado"; return; }
    const mark = document.createElement("span"); mark.className = "dot " + AGENT_STATE[me.status].dot;
    statusEl.replaceChildren(mark, ` ${AGENT_STATE[me.status].text} · ${me.role} · ${me.branch}`);
    if (view === "diff" && me.status === "working") loadDiff();
  });

  return {
    el,
    onResize: () => term.onResize?.(),
    focus: () => term.focus?.(),
    dispose: (permanent) => { unsub(); stopReplay(); offTheme(); rterm?.dispose(); term.dispose?.(permanent); },
    rows: () => term.rows?.() ?? [],
    searchText: () => diffText + "\n" + (term.searchText?.() ?? ""),
  };
}
