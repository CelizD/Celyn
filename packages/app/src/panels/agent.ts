import type { PanelContent } from "../panel";
import { createTerminal } from "./terminal";

export interface AgentRow { id: string; name: string; role: string; repo: string; branch: string; worktree: string; status: "working" | "waiting" | "idle" | "done" }

const ICON: Record<string, string> = { working: "🟢 trabajando", waiting: "🟡 esperando aprobación", idle: "⚪ inactivo", done: "⚫ terminado" };
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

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
export { poll as pollAgents };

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
    <div class="ag-bar" style="display:flex;gap:6px;align-items:center;padding:4px 8px;border-bottom:1px solid #262932;font-size:12px">
      <span class="ag-status" style="flex:1;color:#7b8190"></span>
      <button data-v="term">Terminal</button><button data-v="diff">Diff</button><button data-a="commit">Commit</button><button data-a="remove">Eliminar</button>
    </div>
    <div class="ag-term" style="flex:1;min-height:0"></div>
    <div class="ag-diff" style="flex:1;min-height:0;overflow:auto;display:none;font:12px ui-monospace,monospace;padding:6px"></div>`;
  const term = createTerminal(id, props.worktree);
  el.querySelector(".ag-term")!.append(term.el);
  const diffEl = el.querySelector<HTMLElement>(".ag-diff")!;
  const termEl = el.querySelector<HTMLElement>(".ag-term")!;
  const statusEl = el.querySelector<HTMLElement>(".ag-status")!;
  let view: "term" | "diff" = "term";
  let diffText = "";

  const show = (v: "term" | "diff") => {
    view = v;
    termEl.style.display = v === "term" ? "" : "none";
    diffEl.style.display = v === "diff" ? "" : "none";
    if (v === "diff") loadDiff(); else term.onResize?.();
  };

  const loadDiff = async () => {
    const r = await fetch(`/api/agent/${id}/diff`);
    const j = await r.json();
    if (!r.ok) { diffEl.textContent = j.error; return; }
    diffText = j.diff;
    const files = parseDiff(j.diff);
    diffEl.innerHTML = files.length ? "" : `<div style="color:#7b8190">Sin cambios pendientes de revisar</div>`;
    files.forEach((f, fi) => {
      const box = document.createElement("div");
      box.style.cssText = "margin-bottom:12px;border:1px solid #262932;border-radius:6px";
      box.innerHTML = `<div style="padding:4px 8px;background:#1a1d24;color:#7c8cff">${esc(f.file)}${f.isNew ? " (nuevo)" : ""}${f.isNew ? ` <span style="float:right"><button data-fi="${fi}" data-act="approve">✓ Aprobar</button> <button data-fi="${fi}" data-act="reject">✗ Rechazar</button></span>` : ""}</div>`;
      f.hunks.forEach((h, hi) => {
        const hb = document.createElement("div");
        hb.innerHTML = (f.isNew ? "" : `<div style="padding:3px 8px;text-align:right"><button data-fi="${fi}" data-hi="${hi}" data-act="approve">✓ Aprobar bloque</button> <button data-fi="${fi}" data-hi="${hi}" data-act="reject">✗ Rechazar</button></div>`) +
          `<pre style="margin:0;padding:4px 8px;overflow:auto">` + h.text.split("\n").map((l) => {
            const c = l.startsWith("+") ? "#6ee787" : l.startsWith("-") ? "#ff7b72" : l.startsWith("@@") ? "#7c8cff" : "inherit";
            return `<div style="color:${c}">${esc(l) || " "}</div>`;
          }).join("") + "</pre>";
        box.append(hb);
      });
      box.querySelectorAll<HTMLButtonElement>("button[data-act]").forEach((b) => {
        b.onclick = async () => {
          const h = b.dataset.hi !== undefined ? f.hunks[+b.dataset.hi!] : f.hunks[0];
          const patch = f.header + (h?.text ?? "");
          const r = await fetch(`/api/agent/${id}/hunk`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: b.dataset.act, patch, file: f.file, isNew: f.isNew }) });
          if (!r.ok) alert((await r.json()).error);
          loadDiff();
        };
      });
      diffEl.append(box);
    });
  };

  el.querySelectorAll<HTMLButtonElement>("button[data-v]").forEach((b) => (b.onclick = () => show(b.dataset.v as any)));
  el.querySelector<HTMLButtonElement>("[data-a=commit]")!.onclick = async () => {
    const m = prompt("Mensaje de commit (solo cambios aprobados)", `kern: ${props.name}`);
    if (m === null) return;
    const r = await fetch(`/api/agent/${id}/commit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: m }) });
    if (!r.ok) alert((await r.json()).error);
  };
  el.querySelector<HTMLButtonElement>("[data-a=remove]")!.onclick = async () => {
    if (!confirm("¿Eliminar agente y su worktree?")) return;
    await fetch(`/api/agent/${id}/remove`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    onClose();
  };

  const unsub = subscribe((rows) => {
    const me = rows.find((r) => r.id === id);
    if (!me) { statusEl.textContent = "agente no encontrado"; return; }
    statusEl.textContent = `${ICON[me.status]} · ${me.role} · ${me.branch}`;
    setTitle(`${me.name} — ${me.status}`);
    el.dataset.status = me.status;
    if (view === "diff" && me.status === "working") loadDiff();
  });

  return {
    el,
    onResize: () => term.onResize?.(),
    focus: () => term.focus?.(),
    dispose: () => { unsub(); term.dispose?.(); },
    searchText: () => diffText + "\n" + (term.searchText?.() ?? ""),
  };
}
