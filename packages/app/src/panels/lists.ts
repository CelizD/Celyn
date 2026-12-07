import type { PanelContent } from "../panel";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const CI: Record<string, string> = { success: "🟢", failure: "🔴", pending: "🟡", none: "⚪" };
const field = "background:#0b0c0f;color:inherit;border:1px solid #262932;border-radius:4px;padding:3px 6px;font:12px ui-monospace,monospace";
const link = (url: string) => `data-url="${esc(url)}" style="cursor:pointer"`;

function shell(placeholder: string, props: Record<string, any>, onChange: () => void, withInput: boolean) {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font-size:12px";
  el.innerHTML = `<div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid #262932">
      ${withInput ? `<input class="in" style="flex:1;${field}" placeholder="${placeholder}">` : `<span class="hd" style="flex:1;color:#7b8190;align-self:center"></span>`}
      <button class="rf">↻</button></div>
    <div class="msg" style="padding:4px 8px;color:#7b8190"></div>
    <div class="body" style="flex:1;overflow:auto"></div>`;
  const q = <T extends HTMLElement>(c: string) => el.querySelector<T>("." + c)!;
  const input = withInput ? q<HTMLInputElement>("in") : null;
  if (input) { input.value = props.repo ?? props.cwd ?? ""; }
  el.addEventListener("click", (e) => {
    const u = (e.target as HTMLElement).closest<HTMLElement>("[data-url]")?.dataset.url;
    if (u) window.open(u, "_blank");
  });
  return { el, q, input, save: () => { if (input) { const v = input.value.trim(); if (/^[\w.-]+\/[\w.-]+$/.test(v)) { props.repo = v; delete props.cwd; } else { props.cwd = v; delete props.repo; } onChange(); } } };
}

export function createGithub(props: Record<string, any>, onChange: () => void): PanelContent {
  const { el, q, input, save } = shell("dueño/repo  o  carpeta del proyecto (~/mi-app)", props, onChange, true);
  let text = "";
  const refresh = async () => {
    save();
    q("msg").textContent = "…";
    const v = input!.value.trim();
    const qs = /^[\w.-]+\/[\w.-]+$/.test(v) ? `repo=${encodeURIComponent(v)}` : `cwd=${encodeURIComponent(v || "~")}`;
    const r = await fetch(`/api/github?${qs}`);
    const j = await r.json();
    if (!r.ok) { q("msg").innerHTML = `<span style="color:#ff7b72">⚠ ${esc(j.error)}</span>`; q("body").innerHTML = ""; return; }
    q("msg").textContent = `${j.repo}${j.authenticated ? "" : " · sin token (límite bajo; configura uno desde la paleta)"}`;
    const row = (html: string, url: string) => `<div ${link(url)} class="row" style="padding:5px 8px;border-bottom:1px solid #1a1d24;cursor:pointer">${html}</div>`;
    q("body").innerHTML =
      `<div style="padding:6px 8px;color:#7c8cff">Pull requests (${j.prs.length})</div>` +
      (j.prs.map((p: any) => row(`${CI[p.ci] ?? "⚪"} #${p.number} ${esc(p.title)}${p.draft ? " <i>(borrador)</i>" : ""} <span style="color:#7b8190">· ${esc(p.author)}</span>`, p.url)).join("") || `<div style="padding:4px 8px;color:#7b8190">Ninguno abierto</div>`) +
      `<div style="padding:10px 8px 6px;color:#7c8cff">Issues (${j.issues.length})</div>` +
      (j.issues.map((i: any) => row(`#${i.number} ${esc(i.title)} ${i.labels.map((l: string) => `<span style="background:#23262e;border-radius:3px;padding:0 4px">${esc(l)}</span>`).join(" ")}`, i.url)).join("") || `<div style="padding:4px 8px;color:#7b8190">Ninguno abierto</div>`);
    text = j.prs.map((p: any) => p.title).concat(j.issues.map((i: any) => i.title)).join("\n");
  };
  q("rf").addEventListener("click", refresh);
  input!.addEventListener("keydown", (e) => { if (e.key === "Enter") refresh(); });
  const t = setInterval(() => { if (input!.value.trim()) refresh(); }, 60000);
  if (input!.value.trim()) refresh(); else q("msg").textContent = "Escribe dueño/repo o una carpeta con remoto de GitHub";
  return { el, dispose: () => clearInterval(t), searchText: () => text };
}

export function createLinear(props: Record<string, any>, onChange: () => void): PanelContent {
  const { el, q } = shell("", props, onChange, false);
  let text = "";
  const refresh = async () => {
    q("msg").textContent = "…";
    const r = await fetch("/api/linear");
    const j = await r.json();
    if (!r.ok) { q("msg").innerHTML = `<span style="color:#ff7b72">⚠ ${esc(j.error)}</span>`; q("body").innerHTML = ""; return; }
    q("hd").textContent = `Asignadas a ${j.user}`;
    q("msg").textContent = `${j.issues.length} issues abiertas`;
    q("body").innerHTML = j.issues.map((i: any) => `<div ${link(i.url)} style="padding:5px 8px;border-bottom:1px solid #1a1d24"><b style="color:#7c8cff">${esc(i.identifier)}</b> ${esc(i.title)} <span style="color:#7b8190">· ${esc(i.state?.name)}</span></div>`).join("");
    text = j.issues.map((i: any) => `${i.identifier} ${i.title}`).join("\n");
  };
  q("rf").addEventListener("click", refresh);
  const t = setInterval(refresh, 120000);
  refresh();
  return { el, dispose: () => clearInterval(t), searchText: () => text };
}
