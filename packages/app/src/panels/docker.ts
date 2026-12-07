import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
const esc = (s: string) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export function createDocker(props: Record<string, any>, onChange: () => void, openShell: (id: string, name: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;height:100%;font:12px ui-monospace,monospace";
  el.innerHTML = `<div class="list" style="width:45%;overflow:auto;border-right:1px solid var(--border)"></div><pre class="logs" style="flex:1;margin:0;padding:6px;overflow:auto;white-space:pre-wrap"></pre>`;
  const list = el.querySelector<HTMLElement>(".list")!, logs = el.querySelector<HTMLElement>(".logs")!;
  let sel: string | undefined = props.sel;
  let text = "";

  const loadLogs = async () => {
    if (!sel) return;
    const r = await fetch(`/api/docker/logs?id=${encodeURIComponent(sel)}`);
    const j = await r.json();
    text = r.ok ? j.logs : j.error;
    logs.textContent = text;
    logs.scrollTop = logs.scrollHeight;
  };
  const act = async (id: string, action: string) => {
    await fetch("/api/docker/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, action }) });
    refresh();
  };
  const refresh = async () => {
    const r = await fetch("/api/docker/ps");
    const j = await r.json();
    if (!r.ok) { list.innerHTML = `<div style="padding:8px;color:var(--danger)">${icon("warn", 14)} ${esc(j.error)}</div>`; return; }
    list.innerHTML = "";
    if (!j.containers.length) list.innerHTML = `<div style="padding:8px;color:var(--dim)">Sin contenedores</div>`;
    for (const c of j.containers) {
      const d = document.createElement("div");
      d.style.cssText = `padding:6px 8px;cursor:pointer;border-bottom:1px solid var(--panel-2);${c.id === sel ? "background:var(--accent-soft)" : ""}`;
      const run = c.state === "running";
      d.innerHTML = `<div>${dot(run ? "ok" : "off")} <b>${esc(c.name)}</b> <span style="color:var(--dim)">${esc(c.image)}</span></div><div style="color:var(--dim)">${esc(c.status)}</div>
        <div><button data-a="${run ? "stop" : "start"}">${run ? "Parar" : "Iniciar"}</button> <button data-a="restart">Reiniciar</button> ${run ? `<button data-a="shell">Terminal</button>` : ""}</div>`;
      d.onclick = () => { sel = c.id; props.sel = sel; onChange(); refresh(); loadLogs(); };
      d.querySelectorAll<HTMLButtonElement>("button").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); b.dataset.a === "shell" ? openShell(c.id, c.name) : act(c.id, b.dataset.a!); }));
      list.append(d);
    }
  };
  refresh(); loadLogs();
  const t1 = setInterval(refresh, 5000), t2 = setInterval(loadLogs, 2500);
  return { el, dispose: () => { clearInterval(t1); clearInterval(t2); }, searchText: () => text };
}
