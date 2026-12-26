import { askText } from "../dialogs";
import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
import { esc, num, openExternal } from "../html.js";

/** Un fallo de red se enseña en el panel como cualquier otro error (si no, se queda en «…») */
const getJson = async (url: string): Promise<{ r: { ok: boolean }; j: any }> => {
  try { const r = await fetch(url); return { r, j: await r.json() }; } catch (e) { return { r: { ok: false }, j: { error: "Sin respuesta del daemon: " + (e as Error).message } }; }
};
const CI: Record<string, string> = { success: dot("ok"), failure: dot("err"), pending: dot("warn"), none: dot("idle") };
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 6px;font:12px ui-monospace,monospace";
const link = (url: string) => `data-url="${esc(url)}" style="cursor:pointer"`;

function shell(placeholder: string, props: Record<string, any>, onChange: () => void, withInput: boolean, slug: RegExp = /^[\w.-]+(\/[\w.-]+)+$/) {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font-size:12px";
  el.innerHTML = `<div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border)">
      ${withInput ? `<input class="in" style="flex:1;${field}" placeholder="${esc(placeholder)}">` : `<span class="hd" style="flex:1;color:var(--dim);align-self:center"></span>`}
      <button class="rf" title="Actualizar" aria-label="Actualizar">${icon("refresh", 15)}</button></div>
    <div class="msg" style="padding:4px 8px;color:var(--dim)"></div>
    <div class="body" style="flex:1;overflow:auto"></div>`;
  const q = <T extends HTMLElement>(c: string) => el.querySelector<T>("." + c)!;
  const input = withInput ? q<HTMLInputElement>("in") : null;
  if (input) { input.value = props.repo ?? props.cwd ?? ""; }
  el.addEventListener("click", (e) => {
    const u = (e.target as HTMLElement).closest<HTMLElement>("[data-url]")?.dataset.url;
    if (u) openExternal(u);
  });
  return { el, q, input, save: () => { if (input) { const v = input.value.trim(); if (slug.test(v) && !/^[~./\\]|^[a-zA-Z]:/.test(v)) { props.repo = v; delete props.cwd; } else { props.cwd = v; delete props.repo; } onChange(); } } };
}

interface ForgeCfg { api: string; placeholder: string; prLabel: string; slug: RegExp; settings: string }
const GITHUB: ForgeCfg = { api: "/api/github", placeholder: "dueño/repo  o  carpeta del proyecto (~/mi-app)", prLabel: "Pull requests", slug: /^[\w.-]+\/[\w.-]+$/, settings: "configura uno desde la paleta: Conectar cuentas" };
const GITLAB: ForgeCfg = { api: "/api/gitlab", placeholder: "grupo/proyecto  o  carpeta del proyecto (~/mi-app)", prLabel: "Merge requests", slug: /^[\w.-]+(\/[\w.-]+)+$/, settings: "conecta tu cuenta desde la paleta: Conectar cuentas" };

type OpenReview = (provider: "github" | "gitlab", repo: string, number: number, title: string) => void;
export const createGithub = (props: Record<string, any>, onChange: () => void, openReview?: OpenReview) => createForge(props, onChange, GITHUB, "github", openReview);
export const createGitlab = (props: Record<string, any>, onChange: () => void, openReview?: OpenReview) => createForge(props, onChange, GITLAB, "gitlab", openReview);

function createForge(props: Record<string, any>, onChange: () => void, cfg: ForgeCfg, provider: "github" | "gitlab", openReview?: OpenReview): PanelContent {
  const { el, q, input, save } = shell(cfg.placeholder, props, onChange, true, cfg.slug);
  let text = "", lastRepo = "";
  const refresh = async () => {
    save();
    q("msg").textContent = "…";
    const v = input!.value.trim();
    const qs = cfg.slug.test(v) ? `repo=${encodeURIComponent(v)}` : `cwd=${encodeURIComponent(v || "~")}`;
    const { r, j } = await getJson(`${cfg.api}?${qs}`);
    if (!r.ok) { q("msg").innerHTML = `<span style="color:var(--danger)">${icon("warn", 14)} ${esc(j.error)}</span>`; q("body").innerHTML = ""; return; }
    lastRepo = j.repo;
    q("msg").textContent = `${j.repo}${j.authenticated ? "" : ` · sin token (límite bajo; ${cfg.settings})`}`;
    const row = (html: string, url: string) => `<div ${link(url)} class="row" style="padding:5px 8px;border-bottom:1px solid var(--panel-2);cursor:pointer">${html}</div>`;
    q("body").innerHTML =
      `<div style="padding:6px 8px;color:var(--accent)">${cfg.prLabel} (${j.prs.length})</div>` +
      (j.prs.map((p: any) => `<div class="row pr" data-pr="${num(p.number)}" data-title="${esc(p.title)}" title="Abrir la revisión" style="padding:5px 8px;border-bottom:1px solid var(--panel-2);cursor:pointer;display:flex;gap:6px;align-items:baseline"><span style="flex:1">${CI[p.ci] ?? CI.none} #${num(p.number)} ${esc(p.title)}${p.draft ? " <i>(borrador)</i>" : ""} <span style="color:var(--dim)">· ${esc(p.author)}</span></span><a ${link(p.url)} title="Abrir en la web" aria-label="Abrir en la web" style="color:var(--dim)">${icon("link", 14)}</a></div>`).join("") || `<div style="padding:4px 8px;color:var(--dim)">Ninguno abierto</div>`) +
      `<div style="padding:10px 8px 6px;color:var(--accent)">Issues (${j.issues.length})</div>` +
      (j.issues.map((i: any) => row(`#${num(i.number)} ${esc(i.title)} ${i.labels.map((l: string) => `<span style="background:var(--chip);border-radius:3px;padding:0 4px">${esc(l)}</span>`).join(" ")}`, i.url)).join("") || `<div style="padding:4px 8px;color:var(--dim)">Ninguno abierto</div>`);
    text = j.prs.map((p: any) => p.title).concat(j.issues.map((i: any) => i.title)).join("\n");
  };
  el.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-url]")) return;
    const r = t.closest<HTMLElement>(".pr");
    if (r && openReview && lastRepo) openReview(provider, lastRepo, Number(r.dataset.pr), r.dataset.title ?? "");
  });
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
    const { r, j } = await getJson("/api/linear");
    if (!r.ok) { q("msg").innerHTML = `<span style="color:var(--danger)">${icon("warn", 14)} ${esc(j.error)}</span>`; q("body").innerHTML = ""; return; }
    q("hd").textContent = `Asignadas a ${j.user}`;
    q("msg").textContent = `${j.issues.length} issues abiertas`;
    q("body").innerHTML = j.issues.map((i: any) => `<div ${link(i.url)} style="padding:5px 8px;border-bottom:1px solid var(--panel-2)"><b style="color:var(--accent)">${esc(i.identifier)}</b> ${esc(i.title)} <span style="color:var(--dim)">· ${esc(i.state?.name)}</span></div>`).join("");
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
  const put = async (key: string, value: string) => { const r = await fetch("/api/secrets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, value }) }); if (!r.ok) { toast((await r.json()).error ?? "No se guardó"); return false; } return true; };

  const connectGithub = async () => {
    const t = await askText("Token personal de GitHub\n\nCréalo en: github.com/settings/tokens\n(Fine-grained: permiso de lectura de 'Contents', 'Pull requests', 'Issues' y 'Commit statuses')");
    if (t === null) return;
    if (!await put("github_token", t.trim())) return; toast(t.trim() ? "Token de GitHub guardado" : "Desconectado de GitHub"); refresh();
  };
  const connectGitlab = async (cur?: string) => {
    const host = await askText("Dirección de tu GitLab\n(déjala así para gitlab.com; o la de tu empresa, p. ej. https://git.empresa.com)", cur ? `https://${cur}` : "https://gitlab.com");
    if (host === null) return;
    const t = await askText("Token de acceso personal de GitLab\n\nCréalo en: Preferencias → Tokens de acceso\n(scope: read_api)");
    if (t === null) return;
    if (!await put("gitlab_url", host.trim() === "https://gitlab.com" ? "" : host.trim())) return;
    if (!await put("gitlab_token", t.trim())) return; toast(t.trim() ? "Token de GitLab guardado" : "Desconectado de GitLab"); refresh();
  };

  let configured: string[] = [];
  let protection = "none";
  const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, j: await r.json() }));
  let flow: { name: string; html: string } | null = null;
  let flowTimer: number | undefined;

  /** Inicio de sesión con código de dispositivo: sin pegar tokens */
  const login = async (provider: "github" | "gitlab", name: string) => {
    clearTimeout(flowTimer);
    if (!configured.includes(`${provider}_client_id`)) {
      const id = await askText(`Client ID de tu app OAuth de ${name}\n\nRegístrala una vez (gratis) y activa «Device flow» (GitHub) o «Device authorization grant» (GitLab). Ver el README.`);
      if (!id) return;
      if (!await put(`${provider}_client_id`, id.trim())) return; configured.push(`${provider}_client_id`);
    }
    const { ok, j } = await post("/api/oauth/start", { provider });
    if (!ok) { toast(j.error); return refresh(); }
    openExternal(j.verification_uri);
    flow = { name, html: `Abre <b>${esc(j.verification_uri)}</b> e introduce el código:<div style="font:600 24px ui-monospace,monospace;letter-spacing:3px;margin:6px 0" class="usercode">${esc(j.user_code)}</div><span style="color:var(--dim)">Esperando a que lo autorices…</span> <button data-cancel>Cancelar</button>` };
    paint();
    let every = Math.max(j.interval, 2) * 1000;
    const tick = async () => {
      const r = await post("/api/oauth/poll", { id: j.id });
      if (!r.ok) { flow = null; toast(r.j.error ?? "No se pudo guardar la sesión"); return refresh(); }
      if (r.j.status === "ok") { flow = null; toast(`${name}: sesión iniciada`); return refresh(); }
      if (r.j.status === "error") { flow = null; toast(r.j.message ?? "Error"); return refresh(); }
      if (r.j.status === "slow") every += 5000;
      flowTimer = window.setTimeout(tick, every);
    };
    flowTimer = window.setTimeout(tick, every);
  };

  const card = (name: string, c: any, extra: string) => `
    <div style="border:1px solid var(--border);border-radius:8px;padding:12px;margin-bottom:12px">
      <div style="font-size:15px;margin-bottom:6px"><b>${name}</b> ${c.connected ? `<span style="color:var(--ok)">${dot("ok")} conectado como ${esc(c.user)}</span>` : c.hasToken ? `<span style="color:var(--danger)">${dot("err")} token inválido</span>` : `<span style="color:var(--dim)">${dot("off")} sin conectar</span>`}</div>
      <div style="color:var(--dim);margin-bottom:8px">${extra}${c.source ? ` · token desde ${esc(c.source)}` : ""}${c.error ? `<br><span style="color:var(--danger)">${esc(c.error)}</span>` : ""}</div>
      ${flow?.name === name ? `<div class="flow" style="margin:8px 0;padding:8px;background:var(--accent-soft);border-radius:8px">${flow.html}</div>` : `<button data-o="${name}">${c.hasToken ? "Volver a iniciar sesión" : "Iniciar sesión"}</button> `}
      <button data-a="${name}">${c.hasToken ? "Cambiar token" : "Pegar un token"}</button>
      ${c.hasToken && c.source === "Kern" ? ` <button data-d="${name}">Desconectar</button>` : ""}
    </div>`;

  let lastC: any = null;
  const paint = () => {
    const c = lastC;
    el.innerHTML = `<div style="color:var(--dim);margin-bottom:12px">Los tokens se guardan solo en tu equipo (<code>~/.kern/secrets.json</code>) y Celyn nunca los muestra. ${({ dpapi: "Cifrados con Windows (DPAPI).", keychain: "Cifrados con el Llavero de macOS.", "secret-service": "Cifrados con el llavero del sistema.", external: "Cifrado con clave externa.", none: "Vault bloqueado: no se guardan credenciales sin una clave válida.", locked: "Vault bloqueado o dañado: conserva los datos y desbloquea la clave original." } as Record<string, string>)[protection]}</div>` +
      card("GitHub", c.github, "github.com") + card("GitLab", c.gitlab, esc(c.gitlab.host));
    el.querySelector('[data-o="GitHub"]')?.addEventListener("click", () => login("github", "GitHub"));
    el.querySelector('[data-o="GitLab"]')?.addEventListener("click", () => login("gitlab", "GitLab"));
    el.querySelector("[data-cancel]")?.addEventListener("click", () => { clearTimeout(flowTimer); flow = null; paint(); });
    el.querySelector('[data-a="GitHub"]')!.addEventListener("click", connectGithub);
    el.querySelector('[data-a="GitLab"]')!.addEventListener("click", () => connectGitlab(c.gitlab.host === "gitlab.com" ? undefined : c.gitlab.host));
    el.querySelector('[data-d="GitHub"]')?.addEventListener("click", async () => { await put("github_token", ""); refresh(); });
    el.querySelector('[data-d="GitLab"]')?.addEventListener("click", async () => { await put("gitlab_token", ""); await put("gitlab_url", ""); refresh(); });
  };
  const refresh = async () => {
    if (!lastC) el.innerHTML = `<div style="color:var(--dim)">Comprobando cuentas…</div>`;
    const [conn, sec] = await Promise.all([fetch("/api/connections").then((r) => r.json()), fetch("/api/secrets").then((r) => r.json())]);
    lastC = conn; configured = sec.configured; protection = sec.locked ? "locked" : sec.protection ?? "none";
    paint();
  };
  refresh();
  return { el, dispose: () => clearTimeout(flowTimer), searchText: () => "cuentas github gitlab" };
}
