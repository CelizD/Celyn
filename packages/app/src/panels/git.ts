import { askText, askConfirm } from "../dialogs";
import { say } from "../say";
import type { PanelContent } from "../panel";
import { icon, withIcon } from "../icons";
import { esc, num } from "../html.js";

type F = { x: string; y: string; path: string; from?: string; staged: boolean; unstaged: boolean; conflict: boolean };
/** Un renombrado son dos rutas: la nueva y la vieja */
const both = (f: F) => (f.from ? [f.path, f.from] : [f.path]);
type Sel = { path: string; staged: boolean; untracked: boolean } | null;

async function api(op: string, cwd: string, body: Record<string, unknown> = {}) {
  const r = await fetch("/api/git/" + op, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cwd, ...body }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? "error de git");
  return j;
}

/** Divide un diff en cabecera + fragmentos (hunks) */
export function splitDiff(d: string) {
  const i = d.indexOf("\n@@");
  if (i < 0) return { head: d, hunks: [] as string[] };
  return { head: d.slice(0, i + 1), hunks: d.slice(i + 1).split(/\n(?=@@)/).map((h) => h.replace(/\n?$/, "\n")) };
}

/** Pares (izquierda, derecha) de un fragmento para la vista lado a lado */
export function sideBySide(hunk: string) {
  const rows: { l?: string; r?: string; kind: "ctx" | "chg" | "hdr" }[] = [];
  let del: string[] = [], add: string[] = [];
  const flush = () => { const n = Math.max(del.length, add.length); for (let i = 0; i < n; i++) rows.push({ l: del[i], r: add[i], kind: "chg" }); del = []; add = []; };
  for (const line of hunk.split("\n")) {
    if (line.startsWith("@@")) { flush(); rows.push({ l: line, kind: "hdr" }); }
    else if (line.startsWith("-")) del.push(line.slice(1));
    else if (line.startsWith("+")) add.push(line.slice(1));
    else if (line.startsWith("\\")) continue;
    else if (line !== "" || del.length || add.length) { flush(); rows.push({ l: line.slice(1), r: line.slice(1), kind: "ctx" }); }
  }
  flush();
  return rows;
}

export function createGit(props: Record<string, any>, onChange: () => void, openAt?: (path: string, line: number, col: number) => void, toast: (m: string) => void = () => {}): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border);flex-wrap:wrap">
      <input class="cwd" style="flex:1;min-width:140px;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 6px" placeholder="ruta del repo (~/proyecto)">
      <select class="branches" title="Cambiar de rama" style="max-width:150px;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px"></select>
      <button class="newbr" title="Crear rama" aria-label="Crear rama">${icon("plus", 15)}</button>
      <button class="fetch" title="Traer cambios (fetch)">Fetch</button><button class="pull" title="Actualizar (pull, solo avance rápido)">Pull</button><button class="push" title="Subir (push)">Push</button>
      <button class="stash" title="Guardar los cambios en un stash">Stash</button><button class="stashes" title="Ver y restaurar stashes">Stashes</button>
      <button class="refresh" title="Actualizar" aria-label="Actualizar">${icon("refresh", 15)}</button>
    </div>
    <div style="display:flex;gap:2px;padding:4px 6px;border-bottom:1px solid var(--border)">
      <button class="tab" data-t="changes">Cambios</button><button class="tab" data-t="history">Historial</button>
      <span class="info" style="margin-left:auto;color:var(--accent);align-self:center"></span>
    </div>
    <div class="msg" style="display:none;padding:3px 8px;color:var(--danger);white-space:pre-wrap"></div>
    <div class="changes" style="display:flex;flex:1;min-height:0">
      <div style="width:44%;min-width:210px;display:flex;flex-direction:column;border-right:1px solid var(--border)">
        <div class="files" style="flex:1;overflow:auto"></div>
        <div style="border-top:1px solid var(--border);padding:6px;display:flex;flex-direction:column;gap:4px">
          <textarea class="cmsg" rows="2" placeholder="Mensaje del commit" style="resize:vertical;background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 6px;font:inherit"></textarea>
          <div style="display:flex;gap:6px;align-items:center"><button class="commit">Confirmar</button><label style="color:var(--dim);white-space:nowrap"><input type="checkbox" class="amend"> enmendar</label></div>
        </div>
      </div>
      <div style="flex:1;min-width:0;display:flex;flex-direction:column">
        <div class="dbar" style="display:flex;gap:6px;padding:4px 6px;border-bottom:1px solid var(--border);align-items:center">
          <span class="dname" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dim)"></span>
          <button class="blame" style="display:none">Blame</button><button class="mode" title="Alternar vista">Lado a lado</button>
        </div>
        <div class="diff" style="flex:1;overflow:auto;padding:4px 0;font:12px/1.55 var(--mono)"></div>
      </div>
    </div>
    <div class="history" style="display:none;flex:1;overflow:auto;padding:6px"></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const cwdIn = q<HTMLInputElement>(".cwd"), filesEl = q(".files"), diffEl = q(".diff"), msgEl = q(".msg"), info = q(".info"), brSel = q<HTMLSelectElement>(".branches");
  const histEl = q(".history"), changesEl = q(".changes"), dname = q(".dname"), blameB = q<HTMLButtonElement>(".blame"), modeB = q<HTMLButtonElement>(".mode");
  cwdIn.value = props.cwd ?? "~";
  let root = cwdIn.value, sel: Sel = null, files: F[] = [], text = "", diffText = "", split = props.split === true, tab: "changes" | "history" = "changes", blameOn = false;
  const dirKey = () => root;

  const fail = (e: unknown) => { msgEl.style.display = "block"; msgEl.textContent = (e as Error).message; };
  const clearMsg = () => { msgEl.style.display = "none"; };
  const act = async (fn: () => Promise<unknown>, ok?: string) => { try { clearMsg(); await fn(); if (ok) { toast(ok); say(ok + ".", "ok"); } } catch (e) { fail(e); } await refresh(); };

  const btn = (label: string, cls: string, title: string) => `<button class="${cls}" title="${title}" aria-label="${title}" style="padding:0 6px;font-size:11px">${label}</button>`;
  /** El daemon admite 500 rutas por petición */
  const many = async (op: string, paths: string[]) => { for (let i = 0; i < paths.length; i += 400) await api(op, root, { paths: paths.slice(i, i + 400) }); };
  const group = (title: string, list: F[], kind: "conflict" | "staged" | "unstaged") => {
    if (!list.length) return;
    const h = document.createElement("div");
    h.style.cssText = "padding:4px 8px;color:var(--dim);display:flex;align-items:center;gap:6px;background:var(--panel-2)";
    h.innerHTML = `<b style="flex:1">${title} (${list.length})</b>` + (kind === "staged" ? btn("Quitar todo", "all-un", "Quitar todo del commit") : kind === "unstaged" ? btn("Preparar todo", "all-st", "Preparar todos los cambios") : "");
    h.querySelector(".all-un")?.addEventListener("click", () => act(() => many("unstage", list.flatMap(both))));
    h.querySelector(".all-st")?.addEventListener("click", () => act(() => many("stage", list.map((f) => f.path))));
    filesEl.append(h);
    for (const f of list) {
      const untracked = f.x === "?";
      const code = kind === "staged" ? f.x : f.conflict ? "!" : untracked ? "?" : f.y;
      const row = document.createElement("div");
      row.className = "frow"; row.dataset.path = f.path; row.dataset.kind = kind;
      const active = sel && sel.path === f.path && sel.staged === (kind === "staged");
      row.style.cssText = `display:flex;align-items:center;gap:6px;padding:2px 8px;cursor:pointer;${active ? "background:var(--accent-soft)" : ""}`;
      row.innerHTML = `<span style="color:var(--warn);width:12px">${esc(code)}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(f.path)}">${esc(f.path)}</span>` +
        (kind === "conflict" ? btn("Mía", "ours", "Quedarme con mi versión") + btn("Suya", "theirs", "Quedarme con la otra versión") + btn("Resuelto", "done", "Marcar como resuelto (ya editado)") :
         kind === "staged" ? btn("−", "un", "Quitar de los preparados") :
         btn("+", "st", "Preparar") + btn(icon("trash", 12), "dis", "Descartar los cambios de este archivo"));
      row.onclick = (e) => { if ((e.target as HTMLElement).closest("button")) return; sel = { path: f.path, staged: kind === "staged", untracked }; blameOn = false; refreshList(); showDiff(); };
      row.ondblclick = () => openAt?.(root.replace(/\/$/, "") + "/" + f.path, 1, 1);
      const on = (c: string, fn: () => Promise<unknown>) => row.querySelector(c)?.addEventListener("click", () => act(fn));
      on(".st", () => api("stage", root, { paths: [f.path] }));
      on(".un", () => api("unstage", root, { paths: both(f) }));
      on(".ours", () => api("resolve", root, { path: f.path, side: "ours" }));
      on(".theirs", () => api("resolve", root, { path: f.path, side: "theirs" }));
      on(".done", () => api("resolve", root, { path: f.path, side: "add" }));
      row.querySelector(".dis")?.addEventListener("click", async () => {
        if (!await askConfirm(`¿Descartar los cambios de «${f.path}»? No se puede deshacer.`)) return;
        void act(() => api("discard", root, { path: f.path, untracked }));
      });
      filesEl.append(row);
    }
  };
  const refreshList = () => {
    filesEl.replaceChildren();
    if (!files.length) filesEl.innerHTML = `<div style="padding:8px;color:var(--dim)">Árbol limpio</div>`;
    group("Conflictos", files.filter((f) => f.conflict), "conflict");
    group("Preparados", files.filter((f) => f.staged), "staged");
    group("Cambios", files.filter((f) => f.unstaged), "unstaged");
  };

  const lineHtml = (l: string) => {
    const c = l.startsWith("+") ? "var(--ok)" : l.startsWith("-") ? "var(--danger)" : "inherit";
    const bg = l.startsWith("+") ? "background:color-mix(in srgb,var(--ok) 12%,transparent)" : l.startsWith("-") ? "background:color-mix(in srgb,var(--danger) 12%,transparent)" : "";
    return `<div style="color:${c};${bg};padding:0 8px;white-space:pre">${esc(l) || " "}</div>`;
  };
  const showDiff = async () => {
    blameB.style.display = sel && !sel.untracked ? "" : "none";
    modeB.textContent = split ? "Unificado" : "Lado a lado";
    if (!sel) { dname.textContent = ""; diffEl.innerHTML = `<div style="padding:8px;color:var(--dim)">Elige un archivo para ver sus cambios.</div>`; return; }
    dname.textContent = sel.path + (sel.staged ? " (preparado)" : "");
    try {
      if (blameOn) return await showBlame();
      const url = `/api/git/diff?cwd=${encodeURIComponent(root)}&path=${encodeURIComponent(sel.path)}&staged=${sel.staged ? 1 : 0}&untracked=${sel.untracked ? 1 : 0}`;
      const r = await fetch(url), j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "error de git");
      const d: string = j.diff ?? "";
      diffText = d;
      const { head, hunks } = splitDiff(d);
      if (!hunks.length) { diffEl.innerHTML = `<div style="padding:8px;color:var(--dim)">${d ? esc(d) : "Sin cambios de texto (¿binario o solo permisos?)."}</div>`; return; }
      diffEl.replaceChildren();
      hunks.forEach((h, i) => {
        const box = document.createElement("div");
        box.className = "hunk";
        const bar = document.createElement("div");
        bar.style.cssText = "display:flex;gap:6px;align-items:center;padding:2px 8px;background:var(--panel-2);color:var(--accent)";
        const title = h.split("\n")[0];
        bar.innerHTML = `<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(title)}</span>` +
          (sel!.untracked ? "" : sel!.staged ? btn("Quitar", "hun", "Quitar este fragmento de los preparados") : btn("Preparar", "hst", "Preparar solo este fragmento") + btn("Descartar", "hdis", "Descartar solo este fragmento"));
        const patch = head + h;
        bar.querySelector(".hun")?.addEventListener("click", () => act(() => api("patch", root, { patch, mode: "unstage" })));
        bar.querySelector(".hst")?.addEventListener("click", () => act(() => api("patch", root, { patch, mode: "stage" })));
        bar.querySelector(".hdis")?.addEventListener("click", async () => { if (await askConfirm("¿Descartar este fragmento? No se puede deshacer.")) void act(() => api("patch", root, { patch, mode: "discard" })); });
        box.append(bar);
        const body = document.createElement("div");
        if (!split) body.innerHTML = h.split("\n").slice(1).filter((l, j, a) => l !== "" || j < a.length - 1).map(lineHtml).join("");
        else {
          body.style.cssText = "display:grid;grid-template-columns:1fr 1fr";
          for (const r of sideBySide(h).filter((r) => r.kind !== "hdr")) {
            const cell = (t: string | undefined, add: boolean) => `<div style="padding:0 8px;white-space:pre;overflow:hidden;${t === undefined ? "background:var(--panel-2)" : r.kind === "chg" ? `background:color-mix(in srgb,var(--${add ? "ok" : "danger"}) 14%,transparent)` : ""}">${t === undefined ? " " : esc(t) || " "}</div>`;
            body.insertAdjacentHTML("beforeend", cell(r.l, false) + cell(r.r, true));
          }
        }
        box.append(body); diffEl.append(box); void i;
      });
    } catch (e) { fail(e); }
  };

  const showBlame = async () => {
    const j = await api("blame", root, { path: sel!.path });
    diffEl.innerHTML = j.lines.map((l: any) => `<div style="display:flex;gap:8px;padding:0 8px;white-space:pre" title="${esc(l.summary)}"><span style="color:var(--dim);width:68px">${esc(l.hash)}</span><span style="color:var(--dim);width:90px;overflow:hidden">${esc(l.author)}</span><span style="color:var(--dim);width:76px">${esc(l.date)}</span><span style="color:var(--dim);width:28px;text-align:right">${num(l.line)}</span><span>${esc(l.text)}</span></div>`).join("");
  };

  const loadHistory = async () => {
    try {
      const j = await api("graph", root, { n: 120 });
      histEl.innerHTML = j.rows.map((r: any) => `<div class="hrow" style="display:flex;gap:8px;white-space:pre;line-height:1.5"><span style="color:var(--accent)">${esc(r.graph)}</span>${r.hash ? `<span style="color:var(--warn)">${esc(r.hash)}</span><span style="color:var(--ok)">${esc(r.refs)}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis" title="${esc(r.subject)}">${esc(r.subject)}</span><span style="color:var(--dim)">${esc(r.author)} · ${esc(r.date)}</span>` : ""}</div>`).join("") || `<div style="color:var(--dim)">Sin commits todavía.</div>`;
    } catch (e) { histEl.textContent = (e as Error).message; }
  };

  const setTab = (t: "changes" | "history") => {
    tab = t; props.tab = t; onChange();
    changesEl.style.display = t === "changes" ? "flex" : "none";
    histEl.style.display = t === "history" ? "block" : "none";
    el.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) => (b.style.borderColor = b.dataset.t === t ? "var(--accent)" : ""));
    if (t === "history") void loadHistory();
  };
  el.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) => (b.onclick = () => setTab(b.dataset.t as any)));

  let busy = false;
  const refresh = async () => {
    if (busy) return; busy = true;
    props.cwd = cwdIn.value; onChange();
    try {
      const r = await fetch(`/api/git/status?cwd=${encodeURIComponent(cwdIn.value)}`);
      const j = await r.json();
      if (!r.ok) { info.textContent = ""; filesEl.innerHTML = `<div style="padding:8px;color:var(--danger)">${esc(j.error)}</div>`; return; }
      root = j.root || cwdIn.value; files = j.files;
      text = j.files.map((f: any) => f.path).join("\n") + "\n" + j.log.join("\n");
      info.innerHTML = `${icon("branch", 14)} ${esc(j.branch || "(sin rama)")}${j.ahead ? ` · ${num(j.ahead)} por subir` : ""}${j.behind ? ` · ${num(j.behind)} por bajar` : ""}`;
      if (sel && !files.some((f) => f.path === sel!.path)) sel = null;
      if (!sel && files.length) { const f = files.find((f) => f.conflict) ?? files[0]; sel = { path: f.path, staged: !f.conflict && f.staged && !f.unstaged, untracked: f.x === "?" }; }
      refreshList();
      if (tab === "changes") await showDiff(); else await loadHistory();
      const b = await api("branches", root).catch(() => ({ branches: [] }));
      const local = (b.branches as any[]).filter((x) => !x.remote);
      const sig = local.map((x) => x.name + x.current).join();
      if (brSel.dataset.sig !== sig) {
        brSel.dataset.sig = sig;
        brSel.innerHTML = local.map((x) => `<option value="${esc(x.name)}"${x.current ? " selected" : ""}>${esc(x.name)}</option>`).join("");
      }
    } catch (e) { fail(e); } finally { busy = false; }
  };

  q(".refresh").addEventListener("click", refresh);
  cwdIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { sel = null; void refresh(); } });
  brSel.addEventListener("change", () => act(() => api("checkout", root, { branch: brSel.value }), "Rama cambiada"));
  q(".newbr").addEventListener("click", async () => { const n = await askText("Nombre de la nueva rama"); if (n) void act(() => api("branch", root, { name: n }), "Rama creada"); });
  q(".fetch").addEventListener("click", () => act(() => api("fetch", root), "Fetch hecho"));
  q(".pull").addEventListener("click", () => act(() => api("pull", root), "Pull hecho"));
  q(".push").addEventListener("click", () => act(() => api("push", root), "Push hecho"));
  q(".stash").addEventListener("click", async () => { const m = await askText("Mensaje del stash (opcional)", ""); if (m !== null) void act(() => api("stash", root, { action: "push", arg: m || undefined }), "Cambios guardados en un stash"); });
  q(".stashes").addEventListener("click", async () => {
    try {
      const j = await api("stash", root, { action: "list" });
      const list: string[] = j.out;
      if (!list.length) return toast("No hay stashes");
      const n = await askText(`Stashes:\n${list.join("\n")}\n\nEscribe el número a restaurar (pop), o «d N» para borrar:`, "0");
      if (n === null) return;
      const d = /^d\s*(\d+)$/.exec(n.trim());
      if (d) await act(() => api("stash", root, { action: "drop", arg: `stash@{${d[1]}}` }), "Stash borrado");
      else if (/^\d+$/.test(n.trim())) await act(() => api("stash", root, { action: "pop", arg: `stash@{${n.trim()}}` }), "Stash restaurado");
    } catch (e) { fail(e); }
  });
  q(".commit").addEventListener("click", () => {
    const ta = q<HTMLTextAreaElement>(".cmsg"), am = q<HTMLInputElement>(".amend");
    void act(async () => { await api("commit", root, { message: ta.value, amend: am.checked }); ta.value = ""; am.checked = false; }, "Commit creado");
  });
  blameB.onclick = () => { blameOn = !blameOn; void showDiff(); };
  modeB.onclick = () => { split = !split; props.split = split; onChange(); void showDiff(); };

  setTab(props.tab === "history" ? "history" : "changes");
  const timer = setInterval(() => { if (document.visibilityState === "visible" && !el.querySelector(".cmsg:focus")) void refresh(); }, 5000);
  void refresh();
  void dirKey;
  return { el, dispose: () => clearInterval(timer), searchText: () => text + "\n" + diffText };
}
