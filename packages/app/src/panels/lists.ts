import type { PanelContent } from "../panel";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const CI: Record<string, string> = { success: "🟢", failure: "🔴", pending: "🟡", none: "⚪" };
const field = "background:#0b0c0f;color:inherit;border:1px solid #262932;border-radius:4px;padding:3px 6px;font:12px ui-monospace,monospace";
const link = (url: string) => `data-url="${esc(url)}" style="cursor:pointer"`;

function shell(placeholder: string, props: Record<string, any>, onChange: () => void, withInput: boolean, slug: RegExp = /^[\w.-]+(\/[\w.-]+)+$/) {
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
  return { el, q, input, save: () => { if (input) { const v = input.value.trim(); if (slug.test(v) && !/^[~./\\]|^[a-zA-Z]:/.test(v)) { props.repo = v; delete props.cwd; } else { props.cwd = v; delete props.repo; } onChange(); } } };
}

interface ForgeCfg { api: string; placeholder: string; prLabel: string; slug: RegExp; settings: string }
const GITHUB: ForgeCfg = { api: "/api/github", placeholder: "dueño/repo  o  carpeta del proyecto (~/mi-app)", prLabel: "Pull requests", slug: /^[\w.-]+\/[\w.-]+$/, settings: "configura uno desde la paleta: Conectar cuentas" };
const GITLAB: ForgeCfg = { api: "/api/gitlab", placeholder: "grupo/proyecto  o  carpeta del proyecto (~/mi-app)", prLabel: "Merge requests", slug: /^[\w.-]+(\/[\w.-]+)+$/, settings: "conecta tu cuenta desde la paleta: Conectar cuentas" };

export const createGithub = (props: Record<string, any>, onChange: () => void) => createForge(props, onChange, GITHUB);
export const createGitlab = (props: Record<string, any>, onChange: () => void) => createForge(props, onChange, GITLAB);

function createForge(props: Record<string, any>, onChange: () => void, cfg: ForgeCfg): PanelContent {
  const { el, q, input, save } = shell(cfg.placeholder, props, onChange, true, cfg.slug);
  let text = "";
  const refresh = async () => {
    save();
    q("msg").textContent = "…";
    const v = input!.value.trim();
    const qs = cfg.slug.test(v) ? `repo=${encodeURIComponent(v)}` : `cwd=${encodeURIComponent(v || "~")}`;
    const r = await fetch(`${cfg.api}?${qs}`);
    const j = await r.json();
    if (!r.ok) { q("msg").innerHTML = `<span style="color:#ff7b72">⚠ ${esc(j.error)}</span>`; q("body").innerHTML = ""; return; }
    q("msg").textContent = `${j.repo}${j.authenticated ? "" : " · sin token (límite bajo; ${cfg.settings})"}`;
    const row = (html: string, url: string) => `<div ${link(url)} class="row" style="padding:5px 8px;border-bottom:1px solid #1a1d24;cursor:pointer">${html}</div>`;
    q("body").innerHTML =
      `<div style="padding:6px 8px;color:#7c8cff">${cfg.prLabel} (${j.prs.length})</div>` +
      (j.prs.map((p: any) => row(`${CI[p.ci] ?? "⚪"} #${p.number} ${esc(p.title)}${p.draft ? " <i>(borrador)</i>" : ""} <span style="color:#7b8190">· ${esc(p.author)}</span>`, p.url)).join("") || `<div style="padding:4px 8px;color:#7b8190">Ninguno abierto</div>`) +
      `<div style="padding:10px 8px 6px;color:#7c8cff">Issues (${j.issues.length})</div>` +
      (j.issues.map((i: any) => row(`#${i.number} ${esc(i.title)} ${i.labels.map((l: string) => `<span style="background:#23262e;border-radius:3px;padding:0 4px">${esc(l)}</span>`).join(" ")}`, i.url)).join("") || `<div style="padding:4px 8px;color:#7b8190">Ninguno abierto</div>`);
    text = j.prs.map((p: any) => p.title).concat(j.issues.map((i: any) => i.title)).join("\n");
  };
  q("rf").addEventListener("click", refresh);
  input!.addEventListener("keydown", (e) => { if (e.key === "Enter") refresh(); });
  const t = setInterval(() => { if (input!.value.trim()) refresh(); }, 60000);
  if (input!.value.trim()) refresh(); else q("msg").textContent = "Escribe el repositorio o una carpeta con su remoto";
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

// ---------- Cuentas conectadas (GitHub / GitLab) ----------
export function createAccounts(toast: (t: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "height:100%;overflow:auto;padding:12px;font-size:13px";
  const put = (key: string, value: string) => fetch("/api/secrets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, value }) });

  const connectGithub = async () => {
    const t = prompt("Token personal de GitHub\n\nCréalo en: github.com/settings/tokens\n(Fine-grained: permiso de lectura de 'Contents', 'Pull requests', 'Issues' y 'Commit statuses')");
    if (t === null) return;
    await put("github_token", t.trim()); toast(t.trim() ? "Token de GitHub guardado" : "Desconectado de GitHub"); refresh();
  };
  const connectGitlab = async (cur?: string) => {
    const host = prompt("Dirección de tu GitLab\n(déjala así para gitlab.com; o la de tu empresa, p. ej. https://git.empresa.com)", cur ? `https://${cur}` : "https://gitlab.com");
    if (host === null) return;
    const t = prompt("Token de acceso personal de GitLab\n\nCréalo en: Preferencias → Tokens de acceso\n(scope: read_api)");
    if (t === null) return;
    await put("gitlab_url", host.trim() === "https://gitlab.com" ? "" : host.trim());
    await put("gitlab_token", t.trim()); toast(t.trim() ? "Token de GitLab guardado" : "Desconectado de GitLab"); refresh();
  };

  const card = (name: string, c: any, extra: string) => `
    <div style="border:1px solid #262932;border-radius:8px;padding:12px;margin-bottom:12px">
      <div style="font-size:15px;margin-bottom:6px"><b>${name}</b> ${c.connected ? `<span style="color:#6ee787">● conectado como ${esc(c.user)}</span>` : c.hasToken ? `<span style="color:#ff7b72">● token inválido</span>` : `<span style="color:#7b8190">○ sin conectar</span>`}</div>
      <div style="color:#7b8190;margin-bottom:8px">${extra}${c.source ? ` · token desde ${esc(c.source)}` : ""}${c.error ? `<br><span style="color:#ff7b72">${esc(c.error)}</span>` : ""}</div>
      <button data-a="${name}">${c.hasToken ? "Cambiar token" : "Conectar"}</button>
      ${c.hasToken && c.source === "Kern" ? ` <button data-d="${name}">Desconectar</button>` : ""}
    </div>`;

  const refresh = async () => {
    el.innerHTML = `<div style="color:#7b8190">Comprobando cuentas…</div>`;
    const c = await (await fetch("/api/connections")).json();
    el.innerHTML = `<div style="color:#7b8190;margin-bottom:12px">Los tokens se guardan solo en tu equipo (<code>~/.kern/secrets.json</code>) y Kern nunca los muestra.</div>` +
      card("GitHub", c.github, "github.com") + card("GitLab", c.gitlab, esc(c.gitlab.host));
    el.querySelector('[data-a="GitHub"]')!.addEventListener("click", connectGithub);
    el.querySelector('[data-a="GitLab"]')!.addEventListener("click", () => connectGitlab(c.gitlab.host === "gitlab.com" ? undefined : c.gitlab.host));
    el.querySelector('[data-d="GitHub"]')?.addEventListener("click", async () => { await put("github_token", ""); refresh(); });
    el.querySelector('[data-d="GitLab"]')?.addEventListener("click", async () => { await put("gitlab_token", ""); await put("gitlab_url", ""); refresh(); });
  };
  refresh();
  return { el, searchText: () => "cuentas github gitlab" };
}
