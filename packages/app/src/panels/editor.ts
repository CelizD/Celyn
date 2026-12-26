import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import type { PanelContent } from "../panel";
import { monacoTheme, onTheme } from "../theme";
import { attachKeyMode } from "../keymode";
import { renderMarkdown } from "../markdown";
import { icon, withIcon, dot } from "../icons";

(self as any).MonacoEnvironment = {
  getWorker: (_id: string, label: string) =>
    label === "typescript" || label === "javascript" ? new TsWorker()
    : label === "json" ? new JsonWorker()
    : ["css", "scss", "less"].includes(label) ? new CssWorker()
    : ["html", "handlebars", "razor"].includes(label) ? new HtmlWorker()
    : new EditorWorker(),
};

// Ir a la definición entre archivos: el worker de TS solo ve los modelos que existen,
// así que al abrir un archivo se cargan los que importa (ver /api/imports).
const ts = (monaco.languages as any).typescript;
ts.typescriptDefaults.setCompilerOptions({ target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.NodeJs, allowJs: true, allowNonTsExtensions: true, jsx: ts.JsxEmit.Preserve, esModuleInterop: true, resolveJsonModule: true });
ts.javascriptDefaults.setCompilerOptions({ target: ts.ScriptTarget.ESNext, allowNonTsExtensions: true, allowJs: true, checkJs: false });
ts.typescriptDefaults.setEagerModelSync(true);
ts.javascriptDefaults.setEagerModelSync(true);
// Monaco cancela sus propias promesas al cerrar vistas o saltar de archivo; no es un error
window.addEventListener("unhandledrejection", (e) => { if ((e.reason as Error)?.name === "Canceled" || (e.reason as Error)?.message === "Canceled") e.preventDefault(); });
const openers = new WeakMap<object, (path: string, line: number, column: number) => void>();
monaco.editor.registerEditorOpener({
  openCodeEditor(source, resource, sel) {
    if (source.getModel()?.uri.toString() === resource.toString()) return false; // mismo archivo: lo resuelve Monaco
    const open = openers.get(source);
    if (!open) return false;
    const pos = sel && "startLineNumber" in sel ? { l: sel.startLineNumber, c: sel.startColumn } : sel && "lineNumber" in sel ? { l: sel.lineNumber, c: sel.column } : { l: 1, c: 1 };
    open(resource.fsPath, pos.l, pos.c);
    return true;
  },
});
const langFor = (file: string) => {
  const base = file.split(/[\\/]/).pop()!, ext = "." + base.split(".").pop()!.toLowerCase(), ls = monaco.languages.getLanguages();
  return (ls.find((l) => l.filenames?.some((n) => n.toLowerCase() === base.toLowerCase())) ?? ls.find((l) => l.extensions?.includes(ext)))?.id;
};
/** Lo que hay en disco de cada archivo abierto (el modelo lo comparten todos los editores del mismo archivo) */
interface Disk { file: string; text: string; bom: boolean; editors: number; /** cambios sin guardar de un editor cerrado al cambiar de layout */ keep?: boolean }
const disks = new WeakMap<monaco.editor.ITextModel, Disk>();
// Borradores: lo escrito y no guardado se copia en este navegador (o app), así recargar o cerrar no lo pierde
const DRAFT = "kern.draft:";
interface Draft { text: string; /** lo que había en disco al empezar a cambiarlo */ base: string; t: number }
const pendingDrafts = new Map<monaco.editor.ITextModel, ReturnType<typeof setTimeout> | undefined>();
const unsavedDrafts = new Set<string>(); // no cupieron
const readDraft = (file: string): Draft | null => {
  try { const d = JSON.parse(localStorage.getItem(DRAFT + file) ?? "null"); return typeof d?.text === "string" ? d : null; } catch { return null; }
};
const syncDraft = (m: monaco.editor.ITextModel) => {
  clearTimeout(pendingDrafts.get(m)); pendingDrafts.delete(m);
  const d = disks.get(m);
  if (!d || m.isDisposed()) return;
  unsavedDrafts.delete(d.file);
  const text = m.getValue();
  if (text === d.text || (!d.editors && !d.keep)) { localStorage.removeItem(DRAFT + d.file); return; } // guardado o descartado
  try { localStorage.setItem(DRAFT + d.file, JSON.stringify({ text, base: d.text, t: Date.now() } satisfies Draft)); } catch { unsavedDrafts.add(d.file); }
};
const watchDraft = (m: monaco.editor.ITextModel) => m.onDidChangeContent(() => { clearTimeout(pendingDrafts.get(m)); pendingDrafts.set(m, setTimeout(() => syncDraft(m), 400)); });
const flushDrafts = () => [...pendingDrafts.keys()].forEach(syncDraft);
window.addEventListener("pagehide", flushDrafts);
// si un borrador no cupo, el navegador pregunta antes de salir (en Electron eso impediría cerrar sin explicar por qué)
window.addEventListener("beforeunload", (e) => { flushDrafts(); if (unsavedDrafts.size && !window.kernDesktop) e.preventDefault(); });
for (const k of Object.keys(localStorage)) if (k.startsWith(DRAFT) && !((readDraft(k.slice(DRAFT.length))?.t ?? 0) > Date.now() - 30 * 86400_000)) localStorage.removeItem(k); // olvidados hace más de un mes

const modelFor = (file: string, content: string) => {
  const uri = monaco.Uri.file(file);
  const m = monaco.editor.getModel(uri);
  if (m) return m;
  return monaco.editor.createModel(content, langFor(file), uri);
};

export function createEditor(props: Record<string, any>, onChange: () => void, setTitle: (t: string) => void, openAt?: (path: string, line: number, column: number) => void, toast: (m: string) => void = () => {}): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;width:100%;height:100%";
  const host = document.createElement("div");
  host.style.cssText = "flex:1;min-height:0";
  const status = document.createElement("div");
  status.className = "key-status";
  status.style.cssText = "display:none;flex:none;padding:2px 10px;font:12px ui-monospace,monospace;background:var(--panel-2);border-top:1px solid var(--border);color:var(--dim)";
  const view = document.createElement("div");
  view.className = "md-view md-editor-view";
  view.style.cssText = "display:none;flex:1;min-height:0;overflow:auto;padding:10px 18px";
  const prevBtn = document.createElement("button");
  prevBtn.className = "md-edit-toggle";
  prevBtn.innerHTML = withIcon("eye", "Vista previa", 14);
  prevBtn.style.cssText = "display:none;position:absolute;top:6px;right:18px;z-index:5;padding:1px 10px;font-size:12px";
  el.style.position = "relative";
  el.append(prevBtn, host, view, status);
  const ed = monaco.editor.create(host, {
    value: props.text ?? "",
    language: props.language ?? "plaintext",
    theme: monacoTheme(),
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 13,
  });

  if (openAt) openers.set(ed, openAt);
  const detachKeys = attachKeyMode(ed, status);
  const offTheme = onTheme(() => monaco.editor.setTheme(monacoTheme()));

  let previewing = !!props.preview;
  const isMd = () => /\.(md|markdown)$/i.test(String(props.path ?? ""));
  const syncPreview = () => {
    const on = isMd() && previewing;
    prevBtn.style.display = isMd() ? "block" : "none";
    prevBtn.innerHTML = on ? withIcon("edit", "Editar", 14) : withIcon("eye", "Vista previa", 14);
    host.style.display = on ? "none" : "block";
    view.style.display = on ? "block" : "none";
    if (on) view.innerHTML = renderMarkdown(ed.getValue());
    props.preview = previewing; 
  };
  prevBtn.onclick = () => { previewing = !previewing; syncPreview(); onChange(); if (!previewing) ed.focus(); };
  ed.onDidChangeModelContent(() => { if (previewing && isMd()) view.innerHTML = renderMarkdown(ed.getValue()); });

  const loadImports = async () => {
    try {
      const r = await fetch(`/api/imports?path=${encodeURIComponent(props.path)}`);
      if (!r.ok) return;
      for (const f of (await r.json()).files as { path: string; content: string }[]) modelFor(f.path, f.content);
    } catch { /* sin definiciones entre archivos */ }
  };

  let blocked = "", closed = false, held: Disk | undefined, heldModel: monaco.editor.ITextModel | undefined;
  /** Suelta el archivo. Si era el último editor y se cerró al cambiar de layout, sus cambios sin guardar se conservan */
  const release = (keep = false) => {
    if (!held || !heldModel) return;
    if (--held.editors === 0) held.keep = keep && !heldModel.isDisposed() && heldModel.getValue() !== held.text;
    if (!heldModel.isDisposed()) syncDraft(heldModel);
    held = heldModel = undefined;
  };
  const load = async () => {
    if (!props.path) return;
    blocked = "";
    const r = await fetch(`/api/file?path=${encodeURIComponent(props.path)}`).catch(() => null);
    let j = await r?.json().catch(() => null);
    if (closed) return;
    if (r?.status === 404) { // archivo nuevo: vacío (o lo que ya se estuviera escribiendo en otro panel)
      const open = monaco.editor.getModel(monaco.Uri.file(props.path));
      j = { path: props.path, content: open ? disks.get(open)?.text ?? open.getValue() : props.text ?? "" };
    }
    if ((r?.ok || r?.status === 404) && j) {
      const bom = j.content.startsWith("\uFEFF"), content = bom ? j.content.slice(1) : j.content; // Monaco quita la marca BOM: se repone al guardar
      const model = modelFor(j.path ?? props.path, content);
      let d = disks.get(model);
      if (!d) { d = { file: j.path ?? props.path, text: "", bom, editors: 0 }; disks.set(model, d); watchDraft(model); }
      d.bom = bom;
      if (d.editors > 0 && model.getValue() !== d.text) toast("Este archivo ya está abierto con cambios sin guardar: se muestran esos cambios");
      else if (d.keep) toast("Se recuperaron los cambios que dejaste sin guardar");
      else { if (model.getValue() !== content) model.setValue(content); d.text = model.getValue();
        const draft = d.editors || j.lossy ? null : readDraft(d.file);
        if (draft && draft.text !== d.text) {
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: draft.text }], () => null); // como una edición: Ctrl+Z vuelve a lo que hay en disco
          toast(draft.base === d.text ? "Se recuperaron los cambios que dejaste sin guardar" : "Se recuperaron tus cambios sin guardar, pero el archivo ha cambiado en disco desde entonces: Ctrl+Z muestra lo que hay ahora");
        }
      }
      d.keep = false;
      release(); held = d; held.editors++; heldModel = model;
      ed.setModel(model);
      if (j.lossy) { blocked = "Este archivo es binario o no está en UTF-8: se abre solo para lectura, porque guardarlo lo estropearía"; toast(blocked); }
      if (/\.[cm]?[jt]sx?$/.test(String(j.path ?? props.path))) loadImports();
    } else if (r?.status !== 404) {
      blocked = `No se pudo leer el archivo (${j?.error ?? "sin respuesta del daemon"}): no se guardará encima. Vuelve a abrirlo.`;
      toast(blocked);
    }
    ed.updateOptions({ readOnly: !!blocked });
    setTitle(String(props.path).split(/[\\/]/).pop()!);
    syncPreview();
    if (props.line) { const n = Number(props.line); ed.revealLineInCenter(n); ed.setPosition({ lineNumber: n, column: Number(props.column) || 1 }); const dec = ed.createDecorationsCollection([{ range: new monaco.Range(n, 1, n, 1), options: { isWholeLine: true, className: "kern-hit-line" } }]); setTimeout(() => dec.clear(), 2500); }
  };
  load();

  const put = async (content: string) => {
    const r = await fetch(`/api/file?path=${encodeURIComponent(props.path)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: (held?.bom ? "\uFEFF" : "") + content }) }).catch(() => null);
    if (!r?.ok) throw new Error((await r?.json().catch(() => null))?.error ?? "sin respuesta del daemon");
    if (held) { held.text = content; if (heldModel && !heldModel.isDisposed()) syncDraft(heldModel); }
  };
  const save = async () => {
    if (!props.path) return;
    if (blocked) { toast(blocked); return; }
    const text = ed.getValue(), version = ed.getModel()?.getVersionId();
    try { await put(text); } catch (e) { toast("No se pudo guardar: " + (e as Error).message); return; }
    const saved = () => window.dispatchEvent(new CustomEvent("kern:saved", { detail: { path: props.path } }));
    if (localStorage.getItem("kern.formatOnSave") === "0") return saved();
    try {
      // Prettier lee el archivo ya guardado y devuelve el texto formateado
      const f = await (await fetch("/api/format", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: props.path }) })).json();
      const out = typeof f.content === "string" ? f.content.replace(/^\uFEFF/, "") : "";
      // si se ha seguido escribiendo mientras tanto, no se toca: se formateará al guardar otra vez
      if (f.formatted && out && out !== text && !closed && ed.getModel()?.getVersionId() === version) {
        ed.executeEdits("format", [{ range: ed.getModel()!.getFullModelRange(), text: out }]);
        await put(ed.getValue());
      }
    } catch { /* sin formateo: queda guardado tal cual */ }
    saved();
  };
  // addAction y no addCommand: los comandos de Monaco son globales y Ctrl+S guardaría siempre el último editor abierto
  ed.addAction({ id: "celyn.save", label: "Guardar", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS], run: () => { void save(); } });
  ed.onDidChangeModelContent(() => { if (!props.path) { props.text = ed.getValue(); onChange(); } });

  return { el, insertText: (t: string) => { ed.focus(); ed.trigger("kern", "type", { text: t }); }, focus: () => ed.focus(), dispose: (permanent?: boolean) => { closed = true; offTheme(); release(!permanent); detachKeys(); ed.dispose(); }, searchText: () => ed.getValue() };
}
