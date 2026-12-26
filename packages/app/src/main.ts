import { askText, askConfirm, tell, dialogHooks } from "./dialogs";
import { Canvas } from "./canvas";
import { Panel } from "./panel";
import { Palette, fuzzy, type Action } from "./palette";
import { createTerminalGroup } from "./panels/terminals";
import { BUILTIN, instantiate, collectVars, toTemplate, type Template } from "./templates";
import { createNotes } from "./panels/notes";
import { initVoran, speak, isShown, setShown, isVoiceOn, setVoiceOn, voices, voiceName, setVoiceName, getRate, setRate, getPitch, setPitch, getVolume, setVolume, COLORS, getColor, setColor, dictate, type VoiceTarget } from "./voran";
import { say } from "./say";
import { initBackdrop, setBackdrop, getBackdrop, BACKDROPS, refreshBackdrop, imageAvailable } from "./backdrop";
import { EFFECTS, getEffect, setEffect, getDim, setDim, getGlass, setGlass, pickImage, clearImage } from "./wallpaper";
import { parseSsh, sshCommand } from "./ssh";
import { createEditor } from "./panels/editor";
import { createGit } from "./panels/git";
import { createZone } from "./panels/zone";
import { Minimap } from "./minimap";
import { initTheme, toggleTheme, setThemeMode, getThemeMode, getContrast, setContrast, PALETTES, getPalette, setPalette } from "./theme";
import { initSidebar } from "./sidebar";
import { initDock, runAction } from "./dock";
import { createHttp } from "./panels/http";
import { createSql } from "./panels/sql";
import { createDocker } from "./panels/docker";
import qrcode from "qrcode-generator";
import { Links } from "./links";
import { icon } from "./icons";
import { getKeyMode, setKeyMode } from "./keymode";
import { createFiles } from "./panels/files";
import { createStatus } from "./panels/status";
import { createDebug } from "./panels/debug";
import { createReview } from "./panels/review";
import { createProblems, createTests, createTodos, createAudit } from "./panels/dev";
import { createHistory } from "./panels/history";
import { createSearch } from "./panels/search";
import { createLogs } from "./panels/logs";
import { createEnv } from "./panels/env";
import { remember, history as clipHistory, clearHistory, preview as clipPreview, snippets, saveSnippet, deleteSnippet, watchClipboard } from "./clipboard";
import { initSounds, play, soundOn, setSoundOn, startupOn, setStartupOn, soundVolume, setSoundVolume } from "./sounds";
import { createCompare } from "./panels/compare";
import { createTasks } from "./panels/tasks";
import { createPomodoro } from "./panels/pomodoro";
import { createBrowser } from "./panels/browser";
import { createGithub, createGitlab, createLinear, createAccounts } from "./panels/lists";
import { changedFiles, createAgent, lastAgents, pollAgents, watchAgents } from "./panels/agent";
import { findSummary, isAsking, VOICE_NOTE, Watch } from "./agentvoice";
import { socket } from "./ws";
import { showTour, maybeTour } from "./tour";
import { clientId, uid, saveLayout, loadLayout, listLayouts, migrateLayout, type Layout, type PanelState, type PanelType } from "./state";

// ---- plugin API ----
const pluginActions: Action[] = [];
const pluginPanels = new Map<string, (props: Record<string, any>, ctx: { persist(): void }) => PanelContent>();
import type { PanelContent } from "./panel";
import { esc } from "./html.js";
import { showPhone, phoneRequest } from "./phone";

initTheme();

const socketSend = (o: Record<string, any>) => socket.send(o);
const canvas = new Canvas();
initBackdrop(canvas);
const panels = new Map<string, Panel>();
let currentLayout = localStorage.getItem("kern.layout") ?? "default";
let timer: number | undefined;

const links = new Links(canvas.world, panels);
const snapshot = (): Layout => ({
  panels: [...panels.values()].map((p) => p.state),
  links: links.list,
  view: { x: canvas.x - canvas.left(), y: canvas.y, zoom: canvas.zoom },
});
let frozen = false; // no guardar: el lienzo no corresponde a lo que hay en disco (carga fallida o copia recién restaurada)
let saveFailed = false;
const store = (name: string) => saveLayout(name, snapshot()).then(() => { saveFailed = false; }, (e) => { if (!saveFailed) toast("No se pudo guardar el layout: " + (e as Error).message); saveFailed = true; });
const persist = () => {
  clearTimeout(timer); timer = undefined;
  if (frozen) return;
  timer = window.setTimeout(() => { timer = undefined; void store(currentLayout); syncChains(); }, 300);
};
canvas.onChange = persist;
const isAgent = (id: string) => panels.get(id)?.state.type === "agent";
links.directed = (a, b) => isAgent(a) && isAgent(b);
links.onChange = () => persist();
/** Avisa al daemon de los encadenados entre agentes (a → b) */
const syncChains = () => {
  const aid = (id: string) => panels.get(id)?.state.props.agentId as string | undefined;
  const pairs = links.list.filter(([a, b]) => isAgent(a) && isAgent(b) && aid(a) && aid(b)).map(([a, b]) => [aid(a)!, aid(b)!]);
  fetch("/api/agents/chain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ links: pairs }) }).catch(() => {});
};

// ---- zones: members are panels whose center lies inside the zone rect ----
let dragMembers: Panel[] = [];
const membersOf = (z: Panel) =>
  [...panels.values()].filter((p) => {
    if (p === z || p.state.type === "zone") return false;
    const cx = p.state.x + p.state.w / 2, cy = p.state.y + p.state.h / 2;
    return cx >= z.state.x && cx <= z.state.x + z.state.w && cy >= z.state.y && cy <= z.state.y + z.state.h;
  });
const syncCollapsed = () => {
  panels.forEach((p) => (p.el.style.display = ""));
  panels.forEach((z) => { if (z.state.type === "zone" && z.state.props.collapsed) membersOf(z).forEach((p) => (p.el.style.display = "none")); });
};

function unknownPanel(type: string): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "padding:12px;color:var(--dim)";
  el.textContent = `Tipo de panel desconocido: "${type}" (¿falta un plugin?)`;
  return { el };
}

function addPanel(st: PanelState) {
  const p = new Panel(st, canvas, {
    onChange: persist,
    onDragStart: (pp) => { dragMembers = pp.state.type === "zone" ? membersOf(pp) : []; },
    onMove: (pp, dx, dy) => { if (pp.state.type === "zone") dragMembers.forEach((m) => { m.state.x += dx; m.state.y += dy; m.layout(); }); },
    onCollapse: syncCollapsed,
    onFocus: (pp) => pp.content?.focus?.(),
    onClose: (pp) => { pp.content?.dispose?.(true); pp.el.remove(); panels.delete(pp.state.id); links.removePanel(pp.state.id); persist(); },
  });
  const c =
    st.type === "terminal" ? createTerminalGroup(st.id, st.props, persist, { openAt: (path, line, column) => newPanel("editor", { path, line, column }, path.split(/[\\/]/).pop()), toast }) :
    st.type === "notes" ? createNotes(st.props, persist) :
    pluginPanels.has(st.type) ? pluginPanels.get(st.type)!(st.props, { persist }) :
    st.type === "github" ? createGithub(st.props, persist, openReview) :
    st.type === "gitlab" ? createGitlab(st.props, persist, openReview) :
    st.type === "accounts" ? createAccounts(toast) :
    st.type === "linear" ? createLinear(st.props, persist) :
    st.type === "http" ? createHttp(st.props, persist) :
    st.type === "sql" ? createSql(st.props, persist) :
    st.type === "browser" ? createBrowser(st.props, persist) :
    st.type === "docker" ? createDocker(st.props, persist, (cid, cname) => {
      const t = newPanel("terminal", {}, `docker: ${cname}`);
      setTimeout(() => socketSend({ type: "input", id: t.state.id, data: `docker exec -it ${cid} sh\r` }), 800);
    }) :
    st.type === "agent" ? createAgent(st.props, (t) => { p.setTitle(t); }, () => { p.content?.dispose?.(true); p.el.remove(); panels.delete(st.id); persist(); }) :
    st.type === "files" ? createFiles(st.props, persist, (path) => newPanel("editor", { path }, path.split(/[\\/]/).pop())) :
    st.type === "search" ? createSearch(st.props, persist, (path, line, column) => newPanel("editor", { path, line, column }, path.split(/[\\/]/).pop()), toast) :
    st.type === "logs" ? createLogs(st.props, persist, toast) :
    st.type === "env" ? createEnv(st.props, persist, toast) :
    st.type === "compare" ? createCompare(st.props, persist, toast) :
    st.type === "pomodoro" ? createPomodoro(st.props, persist) :
    st.type === "tasks" ? createTasks(st.props, persist, toast) :
    st.type === "status" ? createStatus(st.props, persist) :
    st.type === "review" ? createReview(st.props, persist, toast) :
    st.type === "debug" ? createDebug(st.props, persist, (path, line, column) => newPanel("editor", { path, line, column }, path.split(/[\\/]/).pop()), toast, st.id) :
    st.type === "problems" ? createProblems(st.props, persist, (path, line, column) => newPanel("editor", { path, line, column }, path.split(/[\\/]/).pop())) :
    st.type === "tests" ? createTests(st.props, persist) :
    st.type === "todos" ? createTodos(st.props, persist, (path, line, column) => newPanel("editor", { path, line, column }, path.split(/[\\/]/).pop())) :
    st.type === "audit" ? createAudit(st.props, persist) :
    st.type === "history" ? createHistory(st.props, persist, {
      label: (id) => panels.get(id.replace(/-t\d+$/, ""))?.state.title,
      goTo: (id) => { const t = panels.get(id.replace(/-t\d+$/, "")); if (!t) return false; canvas.centerOn(t.state.x, t.state.y, t.state.w, t.state.h); t.focus(); return true; },
      toast,
    }) :
    st.type === "git" ? createGit(st.props, persist, (path, line, column) => newPanel("editor", { path, line, column }, path.split(/[\\/]/).pop()), toast) :
    st.type === "zone" ? createZone() :
    st.type === "editor" ? createEditor(st.props, persist, (t) => { if (t !== st.title) { p.setTitle(t); persist(); } }, (path, line, column) => newPanel("editor", { path, line, column }, path.split(/[\\/]/).pop()), toast) :
    unknownPanel(st.type);
  p.mount(c);
  canvas.world.append(p.el);
  panels.set(st.id, p);
  return p;
}

/** Abre la revisión de un PR o MR en un panel propio */
function openReview(provider: "github" | "gitlab", repo: string, number: number, title: string) {
  newPanel("review", { provider, repo, number }, `${provider === "github" ? "PR" : "MR"} #${number} ${title}`.slice(0, 48));
}

function newPanel(type: PanelType, props: Record<string, any> = {}, title?: string, id = uid()): Panel {
  const w = ["terminal", "agent", "browser", "docker", "history", "search", "logs", "tests", "problems", "todos", "audit", "compare"].includes(type) ? 640 : ["git", "debug", "review"].includes(type) ? 780 : type === "zone" ? 900 : 480, h = type === "terminal" || type === "agent" ? 440 : type === "zone" ? 600 : 360;
  const c = canvas.toWorld(canvas.center().x, canvas.center().y);
  const off = panels.size * 24;
  const p = addPanel({ id, type, x: c.x - w / 2 + off, y: c.y - h / 2 + off, w, h, title: title ?? type, props });
  p.focus();
  persist();
  return p;
}

async function applyLayout(l: Layout) {
  panels.forEach((p) => { p.content?.dispose?.(); p.el.remove(); });
  panels.clear();
  l.panels.forEach(addPanel);
  links.set(l.links);
  syncCollapsed();
  canvas.set(l.view.x + canvas.left(), l.view.y, l.view.zoom);
  // dejar el foco en el último panel para poder teclear sin hacer clic
  const last = [...panels.values()].filter((p) => p.state.type !== "zone").pop();
  if (last) setTimeout(() => last.focus(), 150);
}

let switchSeq = 0;
async function switchLayout(name: string) {
  const n = ++switchSeq;
  // lo que estuviera por guardar es del layout que se deja, no del nuevo
  if (timer !== undefined) { clearTimeout(timer); timer = undefined; if (name !== currentLayout) await store(currentLayout); }
  let l: Layout | null;
  try { l = await loadLayout(name); }
  catch (e) {
    if (n !== switchSeq) return;
    if (!panels.size) frozen = true;
    toast(`No se pudo abrir el layout «${name}»: ${(e as Error).message}${frozen ? ". No se guardará nada encima: recarga o abre otro layout." : ""}`);
    return;
  }
  if (n !== switchSeq) return; // se pidió otro mientras tanto
  frozen = false;
  currentLayout = name;
  localStorage.setItem("kern.layout", name);
  await applyLayout(l ?? { panels: [], view: { x: 0, y: 0, zoom: 1 } });
}

async function setSecret(key: string, label: string) {
  const status = await (await fetch("/api/secrets")).json();
  if (status.locked) { toast("Vault bloqueado; desbloquea la clave original"); return; }
  const configured: string[] = status.configured;
  const v = await askText(`${label}\n(se guarda solo en el daemon; ${configured.includes(key) ? "YA configurado — deja vacío para borrar" : "aún no configurado"})`, "");
  if (v === null) return;
  const result = await fetch("/api/secrets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, value: v.trim() }) });
  if (!result.ok) { toast((await result.json()).error ?? "No se guardó"); return; }
  toast(v.trim() ? "Guardado" : "Borrado");
}

// ---- agents ----
const focusedPanel = () => {
  const el = document.querySelector<HTMLElement>(".panel.focused");
  return el ? panels.get(el.dataset.id!) : undefined;
};

async function launchAgent(opts?: { count?: number }) {
  const meta = await (await fetch("/api/agents")).json();
  const repo = await askText("Ruta del repositorio git", localStorage.getItem("kern.repo") ?? "~/");
  if (!repo) return;
  localStorage.setItem("kern.repo", repo);
  const role = await askText(`Rol (${meta.roles.join(", ")})`, "implementacion");
  if (role === null) return;
  const preset = await askText("Agente: claude, codex, aider o un comando propio ($KERN_PROMPT contiene la tarea)", localStorage.getItem("kern.agent.preset") ?? "claude");
  if (preset === null) return;
  localStorage.setItem("kern.agent.preset", preset); localStorage.setItem("kern.agent.role", role);
  const task = await askText("Tarea para el agente", "");
  if (task === null) return;
  const err = await spawnAgents({ repo, role, preset, task, count: opts?.count });
  if (err) await tell(err);
}

/** Crea los agentes y sus paneles. Devuelve el mensaje de error, o null si todo fue bien */
async function spawnAgents({ repo, role, preset, task, count: n = 1, voice = false }: { repo: string; role: string; preset: string; task: string; count?: number; voice?: boolean }): Promise<string | null> {
  const cmd = ({ claude: 'claude "$KERN_PROMPT"', codex: 'codex "$KERN_PROMPT"', aider: 'aider --message "$KERN_PROMPT"' } as Record<string, string>)[preset] ?? preset;
  for (let i = 0; i < n; i++) {
    const id = uid();
    const r = await fetch("/api/agents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, repo, role, command: cmd, prompt: voice ? `${task}\n\n${VOICE_NOTE}` : task }) });
    const j = await r.json();
    if (!r.ok) return j.error ?? "No se pudo lanzar el agente";
    const c = canvas.toWorld(canvas.center().x, canvas.center().y);
    const p = addPanel({ id, type: "agent", x: c.x - 320 + i * 40, y: c.y - 220 + i * 40, w: 640, h: 440, title: j.name, props: { agentId: id, name: j.name, role: j.role, repo: j.repo, worktree: j.worktree } });
    p.focus();
    if (voice) followAgent(id, null);
  }
  persist();
  pollAgents();
  return null;
}

// ---- voz con los agentes: se les dicta y se lee su respuesta ----
const agentPanel = (aid: string) => [...panels.values()].find((p) => p.state.type === "agent" && p.state.props.agentId === aid);
const followed = new Map<string, Watch>();
let unfollow: (() => void) | null = null;
function followAgent(id: string, before: string | null) {
  followed.set(id, new Watch(before, Date.now()));
  unfollow ??= watchAgents((rows) => {
    for (const [aid, w] of followed) {
      const me = rows.find((x) => x.id === aid), p = agentPanel(aid);
      if (!p) { followed.delete(aid); continue; } // panel cerrado
      if (!me) continue;
      const news = w.look({ status: me.status, rows: p.content?.rows?.() ?? [] }, Date.now());
      if (!news) continue;
      if (news.kind === "asking") { say(`${me.name} te pide permiso. Respóndele en su panel.`, "error"); continue; }
      followed.delete(aid);
      if (news.kind === "result") say(`${me.name}: ${news.text}`, "ok");
      else void fetch(`/api/agent/${aid}/diff`).then((x) => x.json()).then((j) => changedFiles(j.diff ?? ""), () => 0)
        .then((n) => say(`${me.name} terminó${n ? ` y cambió ${n === 1 ? "un archivo" : n + " archivos"}` : ""}. Revisa su panel.`, "ok"));
    }
    if (!followed.size) queueMicrotask(() => { if (!followed.size) { unfollow?.(); unfollow = null; } });
  });
}
const ASKING_MSG = "El agente está pidiendo permiso. Respóndele en su panel antes de mandarle otra cosa.";
/** Escribe a un agente en marcha y pulsa Intro. Nunca con una pregunta de permiso a la vista: Intro podría aceptarla */
async function tellAgent(id: string, text: string): Promise<string | null> {
  const p = agentPanel(id);
  if (!p) return "Ese agente ya no está abierto.";
  const rows = () => p.content?.rows?.() ?? [];
  await pollAgents();
  if (lastAgents.find((a) => a.id === id)?.status === "done") return "Ese agente ya terminó. Lanza uno nuevo.";
  if (isAsking(rows())) return ASKING_MSG;
  const before = findSummary(rows());
  socketSend({ type: "input", id, data: `${text} (${VOICE_NOTE})` });
  await new Promise((res) => setTimeout(res, 300)); // aparte: muchos agentes toman texto e Intro juntos por un pegado
  if (isAsking(rows())) return ASKING_MSG;
  socketSend({ type: "input", id, data: "\r" });
  followAgent(id, before);
  p.focus();
  return null;
}
/** A quién se le puede dictar; el primero es el que se propone */
function voiceTargets(agentFirst: boolean): VoiceTarget[] {
  const cur = focusedPanel(), alive = [...panels.values()].filter((p) => p.state.type === "agent" && lastAgents.find((a) => a.id === p.state.props.agentId)?.status !== "done");
  const agent = (p: Panel): VoiceTarget => { const name = p.state.props.name ?? p.state.title; const aid: string = p.state.props.agentId; return { id: aid, label: name, verb: "Enviar", send: (t) => tellAgent(aid, t) }; };
  const repo = localStorage.getItem("kern.repo"), where = repo?.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  const fresh: VoiceTarget = { id: "new", label: where && where !== "~" ? `Agente nuevo en ${where}` : "Agente nuevo", verb: "Lanzar", send: async (t) => {
    const dir = repo && repo !== "~/" ? repo : await askText("Ruta del repositorio git", "~/");
    if (!dir) return "Falta la carpeta del proyecto.";
    const err = await spawnAgents({ repo: dir, role: localStorage.getItem("kern.agent.role") ?? "implementacion", preset: localStorage.getItem("kern.agent.preset") ?? "claude", task: t, voice: true });
    if (!err) localStorage.setItem("kern.repo", dir);
    return err;
  } };
  const note: VoiceTarget = { id: "note", label: "Nota nueva", verb: "Guardar", send: async (t) => { newPanel("notes", { text: t }, "dictado"); return null; } };
  const here: VoiceTarget[] = cur?.content?.insertText ? [{ id: "panel", label: cur.state.title, verb: "Insertar", send: async (t) => { cur.content.insertText!(t); return null; } }] : [];
  const agents = alive.sort((a, b) => Number(b === cur) - Number(a === cur)).map(agent);
  if (agentFirst || cur?.state.type === "agent") return [...agents, fresh, ...here, note];
  return [...here, ...(here.length ? [] : [note]), ...agents, fresh, ...(here.length ? [note] : [])];
}

async function sendContext(agentId: string) {
  const p = focusedPanel();
  if (!p || p.state.type === "agent") { await tell("Enfoca antes un panel que no sea el agente (editor, terminal o nota)."); return; }
  let ctx = `[Contexto Celyn] Panel activo: ${p.state.title} (${p.state.type}).`;
  if (p.state.props.path) ctx += ` Archivo: ${p.state.props.path}.`;
  const t = (p.content?.searchText?.() ?? "").trim();
  if (t) ctx += `\n${t.split("\n").slice(-30).join("\n").slice(-2000)}`;
  socketSend({ type: "input", id: agentId, data: ctx });
}

/** Carpeta del proyecto en uso: la del panel enfocado, o la de cualquier panel que tenga una */
const projectCwd = () => {
  const own = focusedPanel()?.state.props?.cwd;
  if (typeof own === "string" && own) return own;
  for (const p of [...panels.values()].reverse()) { const c = p.state.props?.cwd; if (typeof c === "string" && c && p.state.type !== "zone") return c; }
  return "~";
};
let projectSearchTimer: ReturnType<typeof setTimeout> | undefined;
/** Buscar en todo el proyecto desde la paleta: «/texto» */
async function projectSearch(text: string): Promise<Action[]> {
  await new Promise<void>((r) => { clearTimeout(projectSearchTimer); projectSearchTimer = setTimeout(r, 250); });
  const cwd = projectCwd();
  try {
    const r = await fetch("/api/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cwd, q: text, max: 40 }) });
    const j = await r.json();
    if (!r.ok) return [{ label: `Búsqueda: ${j.error}`, run: () => {} }];
    const hits: Action[] = (j.matches as { file: string; path: string; line: number; col: number; text: string }[]).map((m) => ({ label: `${m.file}:${m.line}  ${m.text.trim().slice(0, 90)}`, run: () => newPanel("editor", { path: m.path, line: m.line, column: m.col }, m.path.split(/[\\/]/).pop()) }));
    return hits.length ? hits : [{ label: `Sin resultados para «${text}» en ${cwd}`, run: () => {} }];
  } catch { return []; }
}

/** Pone el texto en el panel enfocado (terminal, editor o nota); si no admite texto, lo deja en el portapapeles */
function insertOrCopy(text: string) {
  const c = focusedPanel()?.content;
  if (c?.insertText) { c.insertText(text); return; }
  remember(text); navigator.clipboard?.writeText(text).then(() => toast("Copiado; pégalo con Ctrl+V"), () => toast("No se pudo copiar"));
}
async function actions(q: string): Promise<Action[]> {
  if (q.startsWith("/") && q.trim().length > 2) return projectSearch(q.slice(1).trim());
  const base: Action[] = [
    ...pluginActions,
    { label: "Ver registro de auditoría", run: async () => { const a = await (await fetch("/api/audit?n=1")).json(); newPanel("editor", { path: a.file }, "audit.log"); } },
    { label: "Plugins instalados", run: async () => { const p = await (await fetch("/api/plugins")).json(); toast(p.plugins.length ? `Plugins: ${p.plugins.join(", ")}` : `Sin plugins. Carpeta: ${p.dir}`); } },
    { label: "Nueva terminal", run: () => newPanel("terminal") },
    { label: "Nueva terminal SSH (se reconecta sola)…", run: async () => {
      const t = parseSsh(await askText("Servidor: usuario@host o usuario@host:puerto", localStorage.getItem("kern.ssh") ?? "") ?? "");
      if (!t) return toast("Servidor no válido. Ejemplo: dani@servidor.com o dani@10.0.0.5:2222");
      localStorage.setItem("kern.ssh", `${t.user ? t.user + "@" : ""}${t.host}${t.port ? ":" + t.port : ""}`);
      newPanel("terminal", { run: sshCommand(t, /win/i.test(navigator.platform)) }, `ssh ${t.host}`);
    } },
    { label: "Cambiar tema claro/oscuro", run: toggleTheme },
    ...BACKDROPS.filter((b) => b.id !== "imagen").map((b) => ({ label: `Fondo del lienzo: ${b.label}`, hint: getBackdrop() === b.id ? "activo" : "", run: () => { setBackdrop(b.id); toast(`Fondo: ${b.label}`); } })),
    ...PALETTES.map((p) => ({ label: `Paleta de color: ${p}`, hint: getPalette() === p ? "activa" : "", run: () => setPalette(p) })),
    { label: "Fondo del lienzo: imagen propia (elegir archivo…)", hint: "grabados, fotos, ilustraciones", run: async () => {
      try { if (await pickImage()) { setBackdrop("imagen"); await refreshBackdrop(); toast("Imagen puesta. Ajusta el efecto y la atenuación desde la paleta"); } } catch (e) { toast("No se pudo usar esa imagen: " + (e as Error).message); }
    } },
    ...(imageAvailable() ? [
      { label: "Fondo del lienzo: imagen propia (usar la guardada)", hint: getBackdrop() === "imagen" ? "activo" : "", run: () => { setBackdrop("imagen"); } },
      ...EFFECTS.map((e) => ({ label: `Imagen de fondo, efecto: ${e.label}`, hint: getEffect() === e.id ? "activo" : "", run: async () => { setEffect(e.id); setBackdrop("imagen"); await refreshBackdrop(); } })),
      { label: "Imagen de fondo: más tenue", hint: `${getDim()} %`, run: async () => { setDim(getDim() + 10); await refreshBackdrop(); } },
      { label: "Imagen de fondo: menos tenue", hint: `${getDim()} %`, run: async () => { setDim(getDim() - 10); await refreshBackdrop(); } },
      { label: "Imagen de fondo: quitar la imagen guardada", run: async () => { await clearImage(); if (getBackdrop() === "imagen") setBackdrop("puntos"); await refreshBackdrop(); toast("Imagen quitada"); } },
    ] : []),
    { label: isShown() ? "Voran: ocultar" : "Voran: mostrar", run: () => setShown(!isShown()) },
    { label: isVoiceOn() ? "Voran: silenciar la voz" : "Voran: activar la voz", run: () => { setVoiceOn(!isVoiceOn()); toast(isVoiceOn() ? "Voran hablará" : "Voran en silencio"); } },
    { label: "Voran: decir algo (probar la voz)", run: () => { if (!isShown()) setShown(true); speak("Hola, soy Voran. Si me oyes, la voz funciona.", "ok"); } },
    { label: "Dictar con la voz (hablas y se escribe)", run: () => dictate() },
    { label: "Hablar con un agente", hint: "le dictas y te lee el resultado", run: () => dictate(true) },
    ...voices().filter((v) => v.lang.toLowerCase().startsWith("es")).slice(0, 8).map((v) => ({ label: `Voran: voz ${v.name}`, hint: (voiceName() ? voiceName() === v.name : false) ? "activa" : v.lang, run: () => { setVoiceName(v.name); speak(`Esta es mi voz: ${v.name}.`, "info"); } })),
    { label: "Voran: hablar más rápido", hint: `${getRate()}×`, run: () => { setRate(getRate() + 0.1); speak("Hablo más rápido.", "info"); } },
    { label: "Voran: hablar más lento", hint: `${getRate()}×`, run: () => { setRate(getRate() - 0.1); speak("Hablo más lento.", "info"); } },
    { label: "Voran: voz más aguda", hint: `${getPitch()}`, run: () => { setPitch(getPitch() + 0.1); speak("Mi voz es más aguda.", "info"); } },
    { label: "Voran: voz más grave", hint: `${getPitch()}`, run: () => { setPitch(getPitch() - 0.1); speak("Mi voz es más grave.", "info"); } },
    ...Object.keys(COLORS).map((c) => ({ label: `Voran: color ${c}`, hint: getColor() === c ? "activo" : "", run: () => { setColor(c); speak(`Mis ondas son de color ${c}.`, "info"); } })),
    { label: "Voran: avisarme de comandos largos…", hint: `${Number(localStorage.getItem("kern.voran.longcmd") ?? 30)} s`, run: async () => { const v = await askText("Avisar si un comando de la terminal tarda al menos (segundos; 0 = nunca)", localStorage.getItem("kern.voran.longcmd") ?? "30"); if (v != null && /^\d+$/.test(v)) { localStorage.setItem("kern.voran.longcmd", v); toast(v === "0" ? "Sin avisos de comandos largos" : `Aviso a partir de ${v} s`); } } },
    { label: "Voran: resumen del proyecto ahora", run: () => { if (!isShown()) setShown(true); void projectSummary(true); } },
    { label: localStorage.getItem("kern.voran.summary") === "0" ? "Voran: activar el resumen al abrir" : "Voran: desactivar el resumen al abrir", run: () => { const off = localStorage.getItem("kern.voran.summary") !== "0"; localStorage.setItem("kern.voran.summary", off ? "0" : "1"); toast(off ? "Sin resumen al abrir" : "Con resumen al abrir"); } },
    { label: soundOn() ? "Sonidos: desactivar" : "Sonidos: activar (avisos cortos, sin descargar nada)", run: () => { setSoundOn(!soundOn()); toast(soundOn() ? "Sonidos activados" : "Sonidos desactivados"); play("ok"); } },
    { label: startupOn() ? "Sonidos: quitar el sonido de arranque" : "Sonidos: poner un sonido de arranque", run: () => { setStartupOn(!startupOn()); toast(startupOn() ? "Sonará al abrir Celyn" : "Sin sonido de arranque"); if (startupOn()) play("start", true); } },
    { label: "Sonidos: probar", hint: `${Math.round(soundVolume() * 100)} %`, run: () => play("ok", true) },
    { label: "Sonidos: más volumen", hint: `${Math.round(soundVolume() * 100)} %`, run: () => { setSoundVolume(soundVolume() + 0.1); play("ok", true); } },
    { label: "Sonidos: menos volumen", hint: `${Math.round(soundVolume() * 100)} %`, run: () => { setSoundVolume(soundVolume() - 0.1); play("ok", true); } },
    { label: "Voran: más volumen", hint: `${Math.round(getVolume() * 100)} %`, run: () => { setVolume(getVolume() + 0.1); speak("Más volumen.", "info"); } },
    { label: "Voran: menos volumen", hint: `${Math.round(getVolume() * 100)} %`, run: () => { setVolume(getVolume() - 0.1); speak("Menos volumen.", "info"); } },
    { label: "Paneles translúcidos (alternar)", hint: getGlass() ? "activo" : "", run: () => { setGlass(!getGlass()); toast(getGlass() ? "Paneles translúcidos" : "Paneles opacos"); } },
    { label: "Alto contraste (alternar)", hint: getContrast() ? "activo" : "", run: () => { setContrast(!getContrast()); toast(getContrast() ? "Alto contraste activado" : "Alto contraste desactivado"); } },
    ...([["system", "seguir al sistema"], ["time", "claro de día y oscuro de noche (7:00–19:00)"], ["manual", "manual"]] as const).map(([k, d]) => ({ label: `Tema automático: ${d}`, hint: getThemeMode() === k ? "activo" : "", run: () => { setThemeMode(k); toast(`Tema: ${d}`); } })),
    ...BUILTIN.map((t) => ({ label: `Plantilla: ${t.name}`, hint: t.desc, run: () => applyTemplate(t) })),
    { label: "Guardar el layout actual como plantilla…", run: async () => { const n = await askText("Nombre de la plantilla"); if (!n) return; await saveLayout("tpl-" + n.trim(), { panels: toTemplate(n, snapshot().panels).panels.map((p) => ({ ...p, id: uid() })), view: { x: canvas.x, y: canvas.y, zoom: canvas.zoom } }); toast(`Plantilla «${n}» guardada`); } },
    ...(window.kernDesktop?.lan ? [await (async () => {
      const on = (await window.kernDesktop!.lan!.get()).on;
      return { label: on ? "Acceso desde el móvil: desactivar (reinicia Celyn)" : "Acceso desde el móvil: activar (reinicia Celyn)", hint: on ? "activo" : "solo este equipo", run: async () => {
        const ask = on ? "Celyn volverá a escuchar solo en este equipo y se reiniciará.\n\n¿Continuar?"
          : "Celyn escuchará en tu red (con una clave secreta) para abrirlo desde el móvil.\n\nQuien tenga esa clave y esté en tu red tendría una shell completa de este equipo: no la compartas. Windows puede pedirte permiso en el firewall: acepta solo para redes privadas.\n\nCelyn se reiniciará. ¿Continuar?";
        if (await askConfirm(ask)) { const result = await window.kernDesktop!.lan!.set(!on); if (!result.ok) toast(result.message ?? "No se pudo activar el acceso móvil"); }
      } };
    })()] : []),
    { label: "Conectar mi celular…", hint: "desde cualquier lugar", run: () => void showPhone() },
    { label: "Abrir Celyn en el móvil (código QR)", hint: "misma red wifi", run: showMobileQr },
    { label: "Compartir terminal activa en solo lectura…", hint: "enlace temporal", run: shareTerminal },
    { label: "Compartir terminal activa SIN ocultar secretos…", hint: "avanzado", run: () => shareTerminal(false) },
    { label: "Dejar de compartir terminales", run: async () => { await fetch("/api/share/revoke", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); toast("Enlaces de solo lectura revocados"); } },
    { label: "Historial: conservar solo N días…", run: async () => { const cur = await (await fetch("/api/settings")).json(); const n = await askText("¿Cuántos días conservar el historial de terminales? (0 = siempre)", String(cur.historyDays)); if (n === null) return; await putSettings({ historyDays: Number(n) }); toast(Number(n) ? `Historial: se borra lo anterior a ${Number(n)} días` : "Historial: se conserva siempre"); } },
    { label: "Historial: pausar o reanudar la grabación", run: async () => { const cur = await (await fetch("/api/settings")).json(); await putSettings({ historyRecord: !cur.historyRecord }); toast(cur.historyRecord ? "Historial en pausa (las terminales nuevas no se graban)" : "Historial activado para las terminales nuevas"); } },
    { label: "Historial: tachar secretos al grabar (alternar)", run: async () => { const cur = await (await fetch("/api/settings")).json(); await putSettings({ historyRedact: !cur.historyRedact }); toast(cur.historyRedact ? "Los secretos se guardarán sin tachar" : "Los secretos se tachan antes de guardarse"); } },
    { label: "Exportar layout a un archivo", run: exportLayout },
    { label: "Importar layout desde un archivo…", run: importLayout },
    { label: "Abrir o plegar la barra lateral", hint: "Ctrl+B", run: () => sidebar.toggle() },
    { label: "Nueva nota", run: () => newPanel("notes") },
    { label: "Nuevo editor", run: () => newPanel("editor") },
    { label: "Lanzar agente…", run: () => launchAgent() },
    { label: "Lanzar varios agentes en paralelo…", run: async () => { const n = Number(await askText("¿Cuántos?", "3")); if (n > 0) launchAgent({ count: Math.min(n, 8) }); } },
    { label: "Memoria compartida de agentes", run: async () => { const meta = await (await fetch("/api/agents")).json(); newPanel("editor", { path: meta.memory }, "memoria.md"); } },
    ...lastAgents.map((a) => ({ label: `Enviar contexto del panel activo a: ${a.name}`, run: () => sendContext(a.id) })),
    { label: "Nuevo panel de GitHub (PRs, issues, CI)", run: () => newPanel("github", {}, "github") },
    { label: "Nuevo panel de Linear", run: () => newPanel("linear", {}, "linear") },
    { label: "Conectar cuentas (GitHub y GitLab)…", run: () => newPanel("accounts", {}, "cuentas") },
    { label: "Nuevo panel de GitLab (MRs, issues, pipelines)", run: () => newPanel("gitlab", {}, "gitlab") },
    { label: "Configurar token de GitHub…", run: () => setSecret("github_token", "Token de GitHub (permiso de lectura de repos)") },
    { label: "Configurar clave de Linear…", run: () => setSecret("linear_key", "API key de Linear") },
    { label: "Configurar webhook de Slack…", run: () => setSecret("slack_webhook", "URL del webhook entrante de Slack") },
    { label: "Configurar webhook de Discord…", run: () => setSecret("discord_webhook", "URL del webhook de Discord") },
    { label: "Probar notificación (Slack/Discord)", run: async () => { const r = await fetch("/api/notify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Prueba desde Celyn" }) }); const j = await r.json(); toast(r.ok ? (j.sent.length ? `Enviado a: ${j.sent.join(", ")}` : "No hay webhooks configurados") : j.error); } },
    { label: "Nuevo cliente HTTP", run: () => newPanel("http", {}, "http") },
    { label: "Nuevo cliente SQL (SQLite, Postgres, MySQL)", run: () => newPanel("sql", {}, "sql") },
    { label: "Nuevo árbol de archivos", run: () => newPanel("files", { root: "~" }, "archivos") },
    { label: "Nuevo estado del proyecto", run: () => newPanel("status", { cwd: "~" }, "estado") },
    { label: `Formatear al guardar (Prettier): ${localStorage.getItem("kern.formatOnSave") === "0" ? "desactivado, pulsa para activar" : "activado, pulsa para desactivar"}`, run: () => { const off = localStorage.getItem("kern.formatOnSave") === "0"; localStorage.setItem("kern.formatOnSave", off ? "1" : "0"); toast(off ? "Se formateará al guardar si el proyecto tiene Prettier" : "Formato al guardar desactivado"); } },
    { label: "Variables de entorno de la terminal activa (.env)…", run: async () => {
      const p = focusedPanel();
      if (!p || p.state.type !== "terminal") return toast("Enfoca primero una terminal");
      const v = await askText("Archivo .env que se carga al crear la sesión (relativo a la carpeta de la terminal, o ruta completa). Vacío para quitarlo.", p.state.props.envFile ?? ".env");
      if (v === null) return;
      if (v.trim()) p.state.props.envFile = v.trim(); else delete p.state.props.envFile;
      persist();
      toast(v.trim() ? "Se aplicará a las terminales nuevas de este panel (cierra y vuelve a abrir la terminal para estrenarlo)" : "Variables de entorno quitadas");
    } },
    { label: "Ver la visita guiada", run: () => showTour() },
    { label: "Nuevo depurador de Node", run: () => newPanel("debug", { cwd: "~" }, "depurador") },
    { label: "Nuevo panel de problemas (tsc, eslint…)", run: () => newPanel("problems", { cwd: "~" }, "problemas") },
    { label: "Nuevo panel de tests", run: () => newPanel("tests", { cwd: "~" }, "tests") },
    { label: "Nuevo panel de TODO y FIXME", run: () => newPanel("todos", { cwd: "~" }, "TODO") },
    { label: "Nuevo panel de auditoría de dependencias", run: () => newPanel("audit", { cwd: "~" }, "dependencias") },
    { label: "Buscar en el proyecto (escribe «/texto» en la paleta)", hint: "/texto", run: () => palette.open("/") },
    { label: "Nuevo buscar y reemplazar en el proyecto", run: () => newPanel("search", { cwd: "~" }, "buscar") },
    ...clipHistory().slice(0, 10).map((t, i) => ({ label: `Portapapeles ${i + 1}: ${clipPreview(t)}`, hint: "insertar", run: () => insertOrCopy(t) })),
    ...(clipHistory().length ? [{ label: "Portapapeles: guardar el último como fragmento…", run: async () => { const n = await askText("Nombre del fragmento", clipPreview(clipHistory()[0], 30)); if (n && saveSnippet(n, clipHistory()[0])) toast(`Fragmento «${n.trim()}» guardado`); } }, { label: "Portapapeles: vaciar el historial", run: () => { clearHistory(); toast("Historial del portapapeles vaciado"); } }] : []),
    ...snippets().flatMap((s) => [{ label: `Fragmento: ${s.name}`, hint: clipPreview(s.text, 40), run: () => insertOrCopy(s.text) }, { label: `Fragmento: borrar ${s.name}`, run: () => { deleteSnippet(s.name); toast(`Fragmento «${s.name}» borrado`); } }]),
    { label: "Nuevo fragmento de código…", run: async () => { const n = await askText("Nombre del fragmento"); if (!n) return; const t = await askText("Texto del fragmento (\\n = salto de línea)"); if (t && saveSnippet(n, t.replace(/\\n/g, "\n"))) toast(`Fragmento «${n.trim()}» guardado`); } },
    { label: "Nuevo comparador de archivos o ramas", run: () => newPanel("compare", { mode: "files", repo: localStorage.getItem("kern.repo") ?? "~" }, "comparar") },
    { label: "Nuevo pomodoro con registro de tiempo", run: () => newPanel("pomodoro", { dir: localStorage.getItem("kern.repo") ?? "~" }, "pomodoro") },
    { label: "Nuevo panel de tareas del proyecto", run: () => newPanel("tasks", { dir: localStorage.getItem("kern.repo") ?? "~" }, "tareas") },
    { label: "Nuevo editor de variables de entorno (.env)", run: () => newPanel("env", { dir: "~" }, "env") },
    { label: "Nuevo panel de logs (seguir archivo o contenedor)", run: () => newPanel("logs", {}, "logs") },
    { label: "Historial de terminales (buscar)", run: () => newPanel("history", {}, "historial") },
    { label: "Nuevo panel de Docker", run: () => newPanel("docker", {}, "docker") },
    { label: "Nuevo navegador", run: () => newPanel("browser", {}, "navegador") },
    { label: "Editar hooks…", run: async () => { const h = await (await fetch("/api/hooks")).json(); newPanel("editor", { path: h.file }, "hooks.json"); } },
    { label: "Nuevo panel de git", run: () => newPanel("git", { cwd: "~" }, "git") },
    { label: "Nueva zona", run: async () => { const n = await askText("Nombre de la zona", "zona"); if (n) newPanel("zone", {}, n); } },
    { label: "Modo focus (alternar)", hint: bindingLabel("focus"), run: toggleFocus },
    { label: "Minimapa (alternar)", hint: bindingLabel("minimap"), run: () => minimap.toggle() },
    ...(["normal", "vim", "emacs"] as const).map((k) => ({ label: `Teclado del editor: ${k === "normal" ? "normal" : k === "vim" ? "Vim" : "Emacs"}`, hint: getKeyMode() === k ? "activo" : "", run: () => { setKeyMode(k); toast(`Editor en modo ${k}`); } })),
    ...(window.kernDesktop?.checkUpdates ? [{ label: "Buscar actualizaciones de Celyn", run: async () => {
      const r = await window.kernDesktop!.checkUpdates!();
      toast(!r.ok ? (r.message ?? "No se pudo comprobar") : r.available ? `Hay una versión nueva (${r.latest}); se descarga sola` : `Celyn está al día (${r.current})`);
    } }] : []),
    { label: "Configurar atajos…", run: editBindings },
    { label: "Ver atajos de teclado", hint: "Ctrl+/", run: showShortcuts },
    ...[...panels.values()].filter((p) => p.state.type === "zone").map((z) => ({ label: `Ir a zona: ${z.state.title}`, run: () => { canvas.fit([z.state]); } })),
    { label: "Abrir archivo en editor…", run: async () => { const p = await askText("Ruta del archivo"); if (p) newPanel("editor", { path: p }, p.split("/").pop()); } },
    { label: "Guardar layout como…", run: async () => { const n = await askText("Nombre del layout"); if (n) { currentLayout = n; localStorage.setItem("kern.layout", n); await saveLayout(n, snapshot()); } } },
    { label: "Zoom para ver todo", run: () => canvas.fit([...panels.values()].map((p) => p.state)) },
    { label: "Zoom 100%", run: () => canvas.zoomAt(canvas.center().x, canvas.center().y, 1) },
  ];
  const lic: any = await fetch("/api/license").then((r) => r.json()).catch(() => null);
  if (lic) {
    const day = (t: number) => (t ? "hasta " + new Date(t).toISOString().slice(0, 10) : "sin vencimiento");
    base.push({ label: "Licencia: ver estado", hint: lic.state === "commercial" ? `comercial · ${lic.name}` : lic.state === "expired" ? "vencida" : lic.state === "invalid" ? "clave no válida" : "uso no comercial", run: () => void tell(
      lic.state === "commercial" ? `Licencia comercial activa.\n\nTitular: ${lic.name}\nPlan: ${lic.plan}\nVigencia: ${day(lic.exp)}`
      : lic.state === "expired" ? `La licencia de ${lic.name} venció el ${new Date(lic.exp).toISOString().slice(0, 10)}. Renueva y activa la clave nueva.`
      : lic.state === "invalid" ? "La clave guardada no es válida. Quítala o activa otra."
      : "Celyn funciona sin clave para uso personal, educativo y sin ánimo de lucro (licencia PolyForm Noncommercial).\n\nPara uso comercial necesitas una licencia comercial: actívala con «Licencia: activar con una clave…».") });
    if (lic.configured !== false) base.push({ label: "Licencia: activar con una clave…", run: async () => {
      const k = await askText("Pega tu clave de licencia (empieza por KERN-)");
      if (!k?.trim()) return;
      const r = await fetch("/api/license", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: k }) });
      const j = await r.json();
      toast(r.ok ? `Licencia activada para ${j.name ?? "tu equipo"}` : "Error: " + j.error);
    } });
    if (lic.state !== "noncommercial") base.push({ label: "Licencia: quitar la clave de este equipo", run: async () => { if (await askConfirm("¿Quitar la clave de licencia de este equipo?")) { await fetch("/api/license/remove", { method: "POST" }); toast("Clave quitada"); } } });
  }
  const bks: { name: string; files: number }[] = await fetch("/api/backups").then((r) => r.json()).then((j) => j.backups ?? []).catch(() => []);
  base.push({ label: "Copia de seguridad: hacer una ahora (layouts y ajustes)", hint: bks.length ? `${bks.length} guardadas` : "", run: async () => { const r = await (await fetch("/api/backups", { method: "POST" })).json(); toast(r.name ? `Copia ${r.name} hecha (${r.files} archivos)` : "No hay nada que copiar"); } });
  for (const b of bks.slice(0, 8)) base.push({ label: `Copia de seguridad: restaurar ${b.name}`, hint: `${b.files} archivos`, run: async () => {
    if (!await askConfirm(`¿Restaurar la copia ${b.name}? Se guarda antes una copia de lo actual y se recarga Celyn.`)) return;
    clearTimeout(timer); frozen = true; // el lienzo abierto no debe guardarse encima de lo restaurado
    const r = await (await fetch("/api/backups/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: b.name }) })).json();
    if (r.error) { frozen = false; return toast("Error: " + r.error); }
    toast(`Copia restaurada (${r.restored} archivos)`); setTimeout(() => location.reload(), 800);
  } });
  const all = await listLayouts();
  for (const n of all.filter((x) => !x.startsWith("snap-") && !x.startsWith("tpl-"))) base.push({ label: `Cargar layout: ${n}`, run: () => switchLayout(n) });
  base.push({ label: "Guardar snapshot del layout…", hint: "copia con nombre; no cambia de layout", run: async () => { const n = await askText("Nombre del snapshot (ej. review, debug)"); if (n) { await saveLayout("snap-" + n, snapshot()); toast(`Snapshot "${n}" guardado`); } } });
  for (const n of all.filter((x) => x.startsWith("tpl-"))) base.push({ label: `Plantilla: ${n.slice(4)}`, hint: "plantilla propia", run: async () => { const l = await loadLayout(n); if (l) applyTemplate({ name: n.slice(4), desc: "", panels: l.panels }); } });
  for (const n of all.filter((x) => x.startsWith("snap-"))) base.push({ label: `Snapshot: ${n.slice(5)}`, hint: "aplica sin cerrar terminales", run: async () => { const l = await loadLayout(n); if (l) { mergeLayout(l); canvas.set(l.view.x, l.view.y, l.view.zoom); persist(); } } });
  // macros
  const macros = await loadMacros();
  base.push(recording
    ? { label: `Macro: detener grabación (${recording.steps.length} pasos)`, run: stopRecording }
    : { label: "Macro: grabar…", hint: "graba las acciones de la paleta", run: startRecording });
  for (const n of Object.keys(macros)) {
    base.push({ label: `Macro: ejecutar ${n}`, hint: `${macros[n].length} pasos`, run: () => runMacro(n, macros[n]) });
    base.push({ label: `Macro: borrar ${n}`, run: async () => { delete macros[n]; await saveMacros(macros); toast(`Macro "${n}" borrada`); } });
  }
  const act = focusedPanel();
  if (/enlaz|link|unir|quitar|conect/i.test(q)) {
    const name = (id: string) => panels.get(id)?.state.title ?? id;
    if (!act) base.push({ label: "Enlazar: enfoca primero un panel", run: () => toast("Haz clic en un panel y vuelve a abrir la paleta") });
    else for (const p of panels.values()) if (p !== act && p.state.type !== "zone" && act.state.type !== "zone") {
      const on = links.has(act.state.id, p.state.id);
      const chain = act.state.type === "agent" && p.state.type === "agent";
      base.push({ label: `${on ? "Quitar enlace" : chain ? "Encadenar agentes" : "Enlazar"}: ${act.state.title} ${chain ? "→" : "↔"} ${p.state.title}`, hint: chain && !on ? "cuando el primero termine, su resultado pasa al segundo" : "", run: () => { on ? links.remove(act.state.id, p.state.id) : links.add(act.state.id, p.state.id); toast(on ? "Enlace quitado" : chain ? "Encadenados: el resultado de uno pasará al otro" : "Paneles enlazados"); } });
    }
    for (const [a, b] of links.list) base.push({ label: `Quitar enlace: ${name(a)} ↔ ${name(b)}`, run: () => links.remove(a, b) });
  } else base.push({ label: "Enlazar paneles… (escribe «enlazar»)", hint: "une el panel activo con otro mediante una línea", run: () => palette.open("Enlazar") });
  for (const p of panels.values()) base.push({ label: `Ir a: ${p.state.title}`, hint: p.state.type, run: () => { canvas.centerOn(p.state.x, p.state.y, p.state.w, p.state.h); p.focus(); } });
  if (!q) return base;
  // lo que contiene el texto tal cual va antes que las coincidencias sueltas de letras: «Nueva nota» + Enter no debe abrir otra cosa
  const lq = q.toLowerCase(), rank = (a: Action) => { const l = a.label.toLowerCase(); return l === lq ? 0 : l.startsWith(lq) ? 1 : l.includes(lq) ? 2 : 3; };
  const res = base.filter((a) => fuzzy(q, a.label)).sort((a, b) => rank(a) - rank(b));
  // unified search over panel content
  for (const p of panels.values()) {
    const t = p.content?.searchText?.() ?? "";
    const i = t.toLowerCase().indexOf(q.toLowerCase());
    if (i >= 0) res.push({ label: `Contenido en ${p.state.title}`, hint: t.slice(Math.max(0, i - 20), i + 40).replace(/\s+/g, " "), run: () => { canvas.centerOn(p.state.x, p.state.y, p.state.w, p.state.h); p.focus(); } });
  }
  return res;
}

// ---- teclado: Alt+flechas salta al panel más cercano en esa dirección ----
window.addEventListener("keydown", (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || !e.key.startsWith("Arrow")) return;
  const cur = focusedPanel();
  const list = [...panels.values()].filter((p) => p.state.type !== "zone" && p !== cur);
  if (!list.length) return;
  e.preventDefault();
  const c = cur ? { x: cur.state.x + cur.state.w / 2, y: cur.state.y + cur.state.h / 2 } : canvas.toWorld(canvas.center().x, canvas.center().y);
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] as number[];
  let best: Panel | undefined, bs = Infinity;
  for (const p of list) {
    const dx = p.state.x + p.state.w / 2 - c.x, dy = p.state.y + p.state.h / 2 - c.y;
    const along = dx * dir[0] + dy * dir[1];
    if (along <= 0) continue;
    const score = along + Math.abs(dx * dir[1] + dy * dir[0]) * 2; // penaliza desviarse del eje
    if (score < bs) { bs = score; best = p; }
  }
  if (best) { canvas.centerOn(best.state.x, best.state.y, best.state.w, best.state.h); best.focus(); }
}, true);

// ---- focus mode ----
let savedView: { x: number; y: number; zoom: number } | null = null;
function toggleFocus() {
  if (document.body.classList.contains("focus-mode")) {
    document.body.classList.remove("focus-mode");
    if (savedView) canvas.set(savedView.x, savedView.y, savedView.zoom);
    savedView = null;
    return;
  }
  const p = document.querySelector<HTMLElement>(".panel.focused");
  const panel = p && panels.get(p.dataset.id!);
  if (!panel) return;
  savedView = { x: canvas.x, y: canvas.y, zoom: canvas.zoom };
  document.body.classList.add("focus-mode");
  canvas.fit([panel.state]);
  panel.content?.onResize?.();
}

// ---- configurable keybindings (Ctrl+Shift+<key>) ----
const DEFAULT_KEYS: Record<string, string> = { terminal: "T", notes: "N", editor: "E", git: "G", zone: "Z", focus: "F", minimap: "M" };
/** Solo acciones conocidas con una tecla de verdad: un valor raro no debe impedir que arranque la app */
const validKeys = (v: any): Record<string, string> => Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter(([a, k]) => a in DEFAULT_KEYS && typeof k === "string" && k.trim())) as Record<string, string>;
const savedKeys = () => { try { return validKeys(JSON.parse(localStorage.getItem("kern.keys") ?? "{}")); } catch { return {}; } };
const keys: Record<string, string> = { ...DEFAULT_KEYS, ...savedKeys() };
const bindingLabel = (a: string) => `Ctrl+Shift+${keys[a]}`;
const commands: Record<string, () => void> = {
  terminal: () => newPanel("terminal"),
  notes: () => newPanel("notes"),
  editor: () => newPanel("editor"),
  git: () => newPanel("git", { cwd: "~" }, "git"),
  zone: () => newPanel("zone", {}, "zona"),
  focus: toggleFocus,
  minimap: () => minimap.toggle(),
};
async function editBindings() {
  const r = await askText("Atajos (Ctrl+Shift+letra) como JSON:", JSON.stringify(keys));
  if (!r) return;
  try { Object.assign(keys, validKeys(JSON.parse(r))); localStorage.setItem("kern.keys", JSON.stringify(keys)); } catch { await tell("JSON inválido"); }
}
window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return;
  const act = Object.keys(keys).find((a) => keys[a].toLowerCase() === e.key.toLowerCase());
  if (act && commands[act]) { e.preventDefault(); e.stopPropagation(); commands[act](); }
}, true);
function showShortcuts() {
  if (document.getElementById("shortcuts")) return;
  const rows: [string, string][] = [
    ["Ctrl+K", "Paleta de comandos"], ["Ctrl+B", "Menú lateral"], ["Ctrl+/", "Esta lista"],
    ...Object.keys(keys).map((a): [string, string] => [bindingLabel(a), { terminal: "Nueva terminal", notes: "Nueva nota", editor: "Nuevo editor", git: "Nuevo git", zone: "Nueva zona", focus: "Modo focus", minimap: "Minimapa" }[a] ?? a]),
    ["Alt+flechas", "Mover entre paneles"], ["Ctrl+rueda", "Zoom del lienzo"], ["Ctrl+clic", "Abrir enlace o ruta en la terminal"], ["Esc", "Cerrar"],
  ];
  const d = document.createElement("div");
  d.id = "shortcuts"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "Atajos de teclado");
  d.innerHTML = `<div class="sc-card"><h2>Atajos de teclado</h2><table>${rows.map(([k, t]) => `<tr><td><kbd>${k}</kbd></td><td>${t}</td></tr>`).join("")}</table></div>`;
  const close = () => { d.remove(); window.removeEventListener("keydown", onKey, true); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("keydown", onKey, true);
  d.addEventListener("click", (e) => { if (e.target === d) close(); });
  document.body.append(d);
}
window.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "/") { e.preventDefault(); showShortcuts(); } }, true);
window.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("focus-mode")) toggleFocus(); });

// ---- pantalla de bienvenida cuando no hay paneles ----
const emptyEl = document.getElementById("empty")!;
const syncEmpty = () => { emptyEl.hidden = canvas.world.querySelector(".panel") !== null; };

const hour = new Date().getHours();
document.getElementById("greeting")!.textContent = hour < 6 ? "Buenas noches" : hour < 13 ? "Buenos días" : hour < 20 ? "Buenas tardes" : "Buenas noches";
document.getElementById("empty-input")!.addEventListener("click", () => palette.open());
{
  const chips = document.getElementById("empty-chips")!;
  const cards: [string, string, string, RegExp][] = [
    ["terminal", "Nueva terminal", "Sigue viva aunque cierres Celyn", /^Nueva terminal$/],
    ["agent", "Lanzar agente", "Pídele una tarea y revisa sus cambios", /^Lanzar agente…$/],
    ["files", "Ver archivos", "Recorre las carpetas de tu proyecto", /^Nuevo árbol de archivos$/],
    ["git", "Abrir git", "Cambios, ramas e historial", /^Nuevo panel de git$/],
    ["key", "Conectar cuentas", "GitHub, GitLab y otros servicios", /^Conectar cuentas/],
    ["phone", "Conectar mi celular", "Usa tus terminales desde fuera", /^Conectar mi celular/],
  ];
  for (const [ico, title, text, re] of cards) {
    const b = document.createElement("button"), i = document.createElement("span"), t = document.createElement("span"), d = document.createElement("small");
    i.className = "c-ico"; i.innerHTML = icon(ico, 18); t.textContent = title; d.textContent = text;
    b.append(i, t, d);
    b.addEventListener("click", () => { void runAction(actions, re); });
    chips.append(b);
  }
}

const sidebar = initSidebar({
  canvas, panels, actions, search: () => palette.open(),
  goTo: (p) => { canvas.centerOn(p.state.x, p.state.y, p.state.w, p.state.h); p.focus(); },
  closePanel: (p) => { p.content?.dispose?.(true); p.el.remove(); panels.delete(p.state.id); links.removePanel(p.state.id); persist(); },
  currentLayout: () => currentLayout,
});
new MutationObserver(() => { syncEmpty(); sidebar.render(); }).observe(canvas.world, { childList: true });
syncEmpty();

// ---- toasts + commands from the CLI / hooks ----
const toasts = document.createElement("div");
toasts.id = "toasts";
document.body.append(toasts);
function toast(text: string) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = text;
  toasts.append(t);
  setTimeout(() => t.remove(), 6000);
}
socket.onStatus((up) => {
  if (up) { toast("Conexión con el daemon recuperada"); say("Conexión con el daemon recuperada.", "ok"); }
  else say("Perdí la conexión con el daemon. Intento reconectar.", "error");
});
initVoran(voiceTargets);
initSounds();
watchClipboard();
// primer encuentro: se presenta una sola vez, con el primer gesto del usuario (los navegadores no dejan hablar antes)
if (!localStorage.getItem("kern.voran.met")) {
  const hi = () => { localStorage.setItem("kern.voran.met", "1"); say("Hola, soy Voran, la voz de Celyn. Te aviso de lo importante: tests, errores, commits y conexión.", "ok"); };
  window.addEventListener("pointerdown", hi, { once: true }); window.addEventListener("keydown", hi, { once: true });
}
// resumen al abrir: con el primer gesto cuenta cómo está el último proyecto (como mucho cada 30 min, y se puede apagar)
async function projectSummary(force = false) {
  const dir = localStorage.getItem("kern.repo");
  if (!dir) { if (force) say("Aún no sé cuál es tu proyecto. Abre un panel de git o de tareas con su carpeta.", "info"); return; }
  try {
    const j = await (await fetch("/api/summary?dir=" + encodeURIComponent(dir))).json();
    if (j.text) say(j.text, "info");
  } catch {}
}
if (localStorage.getItem("kern.voran.summary") !== "0" && Date.now() - Number(localStorage.getItem("kern.voran.sumAt") ?? 0) > Number(localStorage.getItem("kern.voran.sumEvery") ?? 30 * 60_000)) {
  const go = () => { localStorage.setItem("kern.voran.sumAt", String(Date.now())); setTimeout(() => void projectSummary(), 600); };
  window.addEventListener("pointerdown", go, { once: true }); window.addEventListener("keydown", go, { once: true });
}
// recordatorio suave de licencia: solo si esta versión tiene licencias configuradas y no hay una vigente; cada 14 días como mucho
void (async () => {
  try {
    if (Date.now() - Number(localStorage.getItem("kern.licNag") ?? 0) < 14 * 86400_000) return;
    const l = await (await fetch("/api/license")).json();
    if (l.state === "commercial" || (l.state === "noncommercial" && !l.configured)) return;
    localStorage.setItem("kern.licNag", String(Date.now()));
    setTimeout(() => toast(l.state === "noncommercial" ? "Celyn es gratis para uso no comercial. ¿Lo usas en el trabajo? Paleta → «Licencia: activar con una clave…»" : "Tu licencia necesita atención: paleta → «Licencia: ver estado»"), 4000);
  } catch {}
})();
async function applyTemplate(t: Template) {
  const dir = await askText(`Carpeta del proyecto para «${t.name}»`, localStorage.getItem("kern.tplDir") ?? "~/");
  if (!dir) return;
  localStorage.setItem("kern.tplDir", dir);
  const vars: Record<string, string> = {};
  for (const v of collectVars(t)) { const a = await askText(`${t.name}: valor para «${v.name}»`, v.def); if (a === null) return; vars[v.name] = a; }
  const base = dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "proyecto";
  const name = `${t.name}-${base}`.replace(/[^\w .-]/g, "_");
  await saveLayout(name, { panels: instantiate(t, dir, uid, vars), view: { x: 40, y: 40, zoom: 0.8 } });
  await switchLayout(name);
  toast(`Plantilla aplicada: layout «${name}»`);
}

async function showMobileQr() {
  const j = await (await fetch("/api/lan", { method: "POST" })).json();
  const back = Object.assign(document.createElement("div"), { style: "position:fixed;inset:0;background:var(--overlay);z-index:200000;display:grid;place-items:center" });
  const card = document.createElement("div");
  card.style.cssText = "background:var(--panel);border:1px solid var(--border);border-radius:18px;padding:22px;max-width:min(420px,92vw);box-shadow:var(--shadow-lg);text-align:center";
  back.append(card);
  const close = () => back.remove();
  back.onclick = (e) => { if (e.target === back) close(); };
  window.addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); window.removeEventListener("keydown", k); } });
  if (!j.reachable || !j.urls.length) {
    card.innerHTML = `<h3 style="font-family:var(--serif)">Celyn solo escucha en este equipo</h3>${window.kernDesktop?.lan ? `<p style="color:var(--dim)">Abre la paleta (Ctrl+K) y elige <b>Acceso desde el móvil: activar</b>. Celyn se reiniciará con acceso desde la red.</p>` : `<p style="color:var(--dim)">Para abrirlo desde el móvil, reinicia Celyn con acceso a la red y un token:</p><pre style="text-align:left;background:var(--code-bg);padding:10px;border-radius:10px;overflow:auto">KERN_TLS_CERT, KERN_TLS_KEY, KERN_TLS_HOST y KERN_TOKEN; kern serve --host 0.0.0.0</pre><p style="color:var(--dim)">Luego vuelve a abrir esta opción.</p>`}<button>Cerrar</button>`;
  } else {
    const qr = qrcode(0, "M"); qr.addData(j.urls[0]); qr.make();
    card.innerHTML = `<h3 style="font-family:var(--serif);margin-top:0">Escanea con el móvil</h3><div class="qr" style="background:#fff;padding:10px;border-radius:12px;display:inline-block">${qr.createSvgTag({ cellSize: 5, margin: 0, scalable: true })}</div><p style="word-break:break-all;font:12px ui-monospace,monospace">${j.urls.map((u: string) => esc(u.replace(/invite=[^&]+/, "invite=••••"))).join("<br>")}</p><p style="color:var(--dim);font-size:12.5px">El móvil debe estar en la misma red. ${j.auth ? "La invitación caduca en 5 minutos y es de un solo uso. No la compartas. Usa una red de confianza o un túnel cifrado." : "Aviso: sin token, cualquiera en tu red podría entrar. Define KERN_TOKEN."}</p><button>Cerrar</button>`;
    const svg = card.querySelector<SVGElement>(".qr svg"); if (svg) { svg.style.width = "220px"; svg.style.height = "220px"; }
  }
  card.querySelector("button")!.onclick = close;
  document.body.append(back);
}

const putSettings = (patch: Record<string, unknown>) => fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });

async function shareTerminal(redact = true) {
  const p = focusedPanel();
  if (!p || p.state.type !== "terminal") { toast("Enfoca antes una terminal"); return; }
  const props = p.state.props;
  const tab = props.tabs?.includes(props.active) ? props.active : 0;
  if (!await askConfirm(redact
    ? "Quien abra el enlace verá esta terminal EN DIRECTO (solo lectura), incluido lo que ya hay en pantalla.\n\nCelyn tacha los tokens y claves que detecta, pero no puede garantizarlo todo.\n\n¿Compartir?"
    : "ATENCIÓN, SIN ocultar secretos: quien abra el enlace verá TODO lo que muestre esta terminal, incluidas contraseñas o tokens.\n\n¿Compartir de todos modos?")) return;
  const mins = Number(await askText("¿Cuántos minutos estará disponible el enlace?", "30"));
  if (!mins) return;
  const r = await fetch("/api/share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: tab === 0 ? p.state.id : `${p.state.id}-t${tab}`, minutes: mins, redact }) });
  const j = await r.json();
  if (!r.ok) { toast(j.error); return; }
  const link = location.origin + j.path;
  navigator.clipboard?.writeText(link).catch(() => {});
  toast(`Enlace copiado (solo lectura, caduca en ${mins} min): ${link}`);
}

/** Layout portable: ids nuevos, sin agentes ni URLs de bases de datos */
function exportLayout() {
  const l = snapshot();
  const map = new Map<string, string>();
  const panels = l.panels.filter((p) => p.type !== "agent" && p.type !== "accounts").map((p) => {
    const id = uid(); map.set(p.id, id);
    const props = JSON.parse(JSON.stringify(p.props));
    delete props.tabs; delete props.active;
    if (typeof props.db === "string" && /^[a-z]+:\/\//i.test(props.db)) props.db = "";
    return { ...p, id, props };
  });
  const links = (l.links ?? []).filter(([a, b]) => map.has(a) && map.has(b)).map(([a, b]) => [map.get(a)!, map.get(b)!]);
  const blob = new Blob([JSON.stringify({ kern: 1, name: currentLayout, panels, links, view: l.view }, null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `kern-${currentLayout}.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("Layout exportado (sin agentes ni contraseñas)");
}
function importLayout() {
  const inp = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
  inp.onchange = async () => {
    try {
      const raw = JSON.parse(await inp.files![0].text());
      if (!raw || !Array.isArray(raw.panels)) throw new Error("no es un layout de Celyn");
      const j = { ...migrateLayout(raw), name: raw.name };
      const map = new Map<string, string>();
      const panels: PanelState[] = j.panels.map((p: PanelState) => { const id = uid(); map.set(p.id, id); return { ...p, x: p.x ?? 0, y: p.y ?? 0, w: p.w ?? 480, h: p.h ?? 360, title: p.title ?? p.type, props: p.props ?? {}, id }; });
      const links = (j.links ?? []).filter(([a, b]: string[]) => map.has(a) && map.has(b)).map(([a, b]: string[]) => [map.get(a)!, map.get(b)!] as [string, string]);
      const name = await askText("Nombre para el layout importado", String(j.name ?? "importado").replace(/[^\w .-]/g, "_"));
      if (!name) return;
      await saveLayout(name, { panels, links, view: j.view ?? { x: 0, y: 0, zoom: 1 } });
      await switchLayout(name);
      toast(`Layout «${name}» importado`);
    } catch (e) { toast("No se pudo importar: " + (e as Error).message); }
  };
  inp.click();
}

function mergeLayout(l: Layout) {
  if (document.body.classList.contains("dragging")) return;
  const ids = new Set(l.panels.map((p) => p.id));
  [...panels.values()].filter((p) => !ids.has(p.state.id)).forEach((p) => { p.content?.dispose?.(); p.el.remove(); panels.delete(p.state.id); });
  for (const st of l.panels) {
    const ex = panels.get(st.id);
    if (!ex) { addPanel(st); continue; }
    Object.assign(ex.state, { x: st.x, y: st.y, w: st.w, h: st.h });
    ex.layout();
    if (ex.state.title !== st.title) ex.setTitle(st.title);
    ex.content?.onResize?.();
    ex.content?.update?.(st.props);
  }
  links.set(l.links);
  syncCollapsed();
}

const presenceEl = document.createElement("span");
document.getElementById("hud")!.append(presenceEl);

socket.onCommand(async (m) => {
  if (m.action === "presence") presenceEl.textContent = m.count > 1 ? ` · ${m.count} conectados` : "";
  else if (m.action === "layout-updated") {
    if (m.name === currentLayout && m.from !== clientId) { const l = await loadLayout(m.name).catch(() => null); if (l) mergeLayout(l); }
  }
  else if (m.action === "toast") toast(m.text);
  else if (m.action === "remote-request") phoneRequest();
  else if (m.action === "remote-terminal") { if (!panels.has(m.id)) newPanel("terminal", {}, "celular", m.id); }
  else if (m.action === "layout") switchLayout(m.name);
  else if (m.action === "new") newPanel(m.panel, m.props ?? {}, m.panel);
});

// ---- app de escritorio: captura rápida (atajo global) ----
window.kernDesktop?.onQuickCapture(() => {
  const p = newPanel("notes", {}, "captura");
  setTimeout(() => p.content?.focus?.(), 50);
});

const minimap = new Minimap(canvas, panels);
initDock({ canvas, panels, minimap, actions });
// ---- macros: graban acciones de la paleta (y las respuestas a sus diálogos) ----
interface Step { label: string; answers: (string | null)[] }
type Macros = Record<string, Step[]>;
let recording: { name: string; steps: Step[] } | null = null;
const loadMacros = async (): Promise<Macros> => (await fetch("/api/macros")).json();
const saveMacros = (m: Macros) => fetch("/api/macros", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(m) });
const record = (r: string | null) => { if (recording?.steps.length) recording.steps[recording.steps.length - 1].answers.push(r); };
const realPrompt = window.prompt.bind(window);
let replayAnswers: (string | null)[] | null = null;
window.prompt = (msg?: string, def?: string) => {
  if (replayAnswers) return replayAnswers.shift() ?? null;
  const r = realPrompt(msg, def);
  record(r);
  return r;
};
// en la app de escritorio no hay prompt(): las preguntas van por dialogs.ts
dialogHooks.answer = () => (replayAnswers ? replayAnswers.shift() ?? null : undefined);
dialogHooks.record = (r) => record(r);
async function startRecording() {
  const n = await askText("Nombre de la macro");
  if (!n) return;
  recording = { name: n, steps: [] };
  toast(`Grabando macro "${n}"… (paleta → "Macro: detener grabación")`);
}
async function stopRecording() {
  if (!recording) return;
  const macros = await loadMacros();
  macros[recording.name] = recording.steps;
  await saveMacros(macros);
  toast(`Macro "${recording.name}" guardada (${recording.steps.length} pasos)`);
  recording = null;
}
async function runMacro(name: string, steps: Step[]) {
  toast(`Ejecutando macro "${name}"…`);
  for (const s of steps) {
    const a = (await actions("")).find((x) => x.label === s.label);
    if (!a) { toast(`Macro "${name}": no encuentro la acción "${s.label}"`); return; }
    replayAnswers = [...s.answers];
    try { await a.run(); } finally { replayAnswers = null; }
    await new Promise((r) => setTimeout(r, 250));
  }
}

const palette = new Palette(actions, (a) => {
  if (recording && !a.label.startsWith("Macro:")) recording.steps.push({ label: a.label, answers: [] });
});

async function loadPlugins() {
  const api = {
    registerAction: (label: string, run: () => unknown) => pluginActions.push({ label, run }),
    registerPanel: (type: string, create: (props: Record<string, any>, ctx: { persist(): void }) => PanelContent) => pluginPanels.set(type, create),
    newPanel: (type: string, props: Record<string, any> = {}, title?: string) => newPanel(type, props, title),
    toast,
    version: 1,
  };
  try {
    const { plugins } = await (await fetch("/api/plugins")).json();
    for (const f of plugins) {
      try { (await import(/* @vite-ignore */ `/plugins/${f}`)).default?.(api); }
      catch (e) { toast(`Plugin ${f} falló: ${(e as Error).message}`); }
    }
  } catch {}
}

(async () => {
  await loadPlugins();
  await switchLayout(currentLayout);
  (window as any).kern = { canvas, panels, newPanel, snapshot, migrateLayout };
  if (panels.size === 0) maybeTour();
})();
