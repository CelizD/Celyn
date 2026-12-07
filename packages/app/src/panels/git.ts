import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export function createGit(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:12px ui-monospace,monospace";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border)">
      <input class="cwd" style="flex:1;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:4px;padding:3px 6px" placeholder="ruta del repo (~/proyecto)">
      <button class="refresh" title="Actualizar" aria-label="Actualizar">${icon("refresh", 15)}</button>
    </div>
    <div class="branch" style="padding:4px 8px;color:var(--accent)"></div>
    <div style="display:flex;flex:1;min-height:0">
      <div class="files" style="width:40%;overflow:auto;border-right:1px solid var(--border)"></div>
      <pre class="diff" style="flex:1;margin:0;padding:6px;overflow:auto"></pre>
    </div>`;
  const cwd = el.querySelector<HTMLInputElement>(".cwd")!;
  const files = el.querySelector<HTMLElement>(".files")!;
  const diff = el.querySelector<HTMLElement>(".diff")!;
  const branch = el.querySelector<HTMLElement>(".branch")!;
  cwd.value = props.cwd ?? "~";
  let text = "";

  const showDiff = async (path?: string) => {
    const r = await fetch(`/api/git/diff?cwd=${encodeURIComponent(cwd.value)}${path ? "&path=" + encodeURIComponent(path) : ""}`);
    const d = (await r.json()).diff ?? "";
    diff.innerHTML = d.split("\n").map((l: string) => {
      const c = l.startsWith("+") && !l.startsWith("+++") ? "var(--ok)" : l.startsWith("-") && !l.startsWith("---") ? "var(--danger)" : l.startsWith("@@") ? "var(--accent)" : "inherit";
      return `<div style="color:${c}">${esc(l) || " "}</div>`;
    }).join("");
    text += "\n" + d;
  };

  const refresh = async () => {
    props.cwd = cwd.value; onChange();
    const r = await fetch(`/api/git/status?cwd=${encodeURIComponent(cwd.value)}`);
    const j = await r.json();
    if (!r.ok) { branch.textContent = "Aviso: " + j.error; files.innerHTML = ""; return; }
    branch.innerHTML = icon("branch", 14) + " " + esc(j.branch || "(sin rama)");
    text = j.files.map((f: any) => f.path).join("\n") + "\n" + j.log.join("\n");
    files.innerHTML = j.files.length ? "" : `<div style="padding:8px;color:var(--dim)">Árbol limpio</div>`;
    for (const f of j.files) {
      const d = document.createElement("div");
      d.style.cssText = "padding:3px 8px;cursor:pointer;white-space:nowrap";
      d.innerHTML = `<span style="color:var(--warn)">${esc(f.status)}</span> ${esc(f.path)}`;
      d.onclick = () => showDiff(f.path);
      files.append(d);
    }
    if (j.files.length) showDiff();
    else diff.innerHTML = j.log.map((l: string) => `<div style="color:var(--dim)">${esc(l)}</div>`).join("");
  };
  el.querySelector(".refresh")!.addEventListener("click", refresh);
  cwd.addEventListener("keydown", (e) => { if (e.key === "Enter") refresh(); });
  const timer = setInterval(refresh, 5000);
  refresh();
  return { el, dispose: () => clearInterval(timer), searchText: () => text };
}
