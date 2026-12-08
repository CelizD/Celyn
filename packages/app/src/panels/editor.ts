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
const langFor = (file: string) => { const ext = file.split(".").pop(); return monaco.languages.getLanguages().find((l) => l.extensions?.includes("." + ext))?.id; };
const modelFor = (file: string, content: string) => {
  const uri = monaco.Uri.file(file);
  const m = monaco.editor.getModel(uri);
  if (m) return m;
  return monaco.editor.createModel(content, langFor(file), uri);
};

export function createEditor(props: Record<string, any>, onChange: () => void, setTitle: (t: string) => void, openAt?: (path: string, line: number, column: number) => void): PanelContent {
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
  onTheme(() => monaco.editor.setTheme(monacoTheme()));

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

  const load = async () => {
    if (!props.path) return;
    const r = await fetch(`/api/file?path=${encodeURIComponent(props.path)}`);
    if (r.ok) {
      const j = await r.json();
      const model = modelFor(j.path ?? props.path, j.content);
      if (model.getValue() !== j.content) model.setValue(j.content);
      ed.setModel(model);
      if (/\.[cm]?[jt]sx?$/.test(String(j.path ?? props.path))) loadImports();
    }
    setTitle(String(props.path).split(/[\\/]/).pop()!);
    syncPreview();
    if (props.line) { const n = Number(props.line); ed.revealLineInCenter(n); ed.setPosition({ lineNumber: n, column: Number(props.column) || 1 }); const dec = ed.createDecorationsCollection([{ range: new monaco.Range(n, 1, n, 1), options: { isWholeLine: true, className: "kern-hit-line" } }]); setTimeout(() => dec.clear(), 2500); }
  };
  load();

  const put = (content: string) => fetch(`/api/file?path=${encodeURIComponent(props.path)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }) });
  const save = async () => {
    if (!props.path) return;
    await put(ed.getValue());
    const saved = () => window.dispatchEvent(new CustomEvent("kern:saved", { detail: { path: props.path } }));
    if (localStorage.getItem("kern.formatOnSave") === "0") return saved();
    try {
      // Prettier lee el archivo ya guardado y devuelve el texto formateado
      const f = await (await fetch("/api/format", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: props.path }) })).json();
      if (f.formatted && typeof f.content === "string" && f.content !== ed.getValue()) {
        ed.executeEdits("format", [{ range: ed.getModel()!.getFullModelRange(), text: f.content }]);
        await put(f.content);
      }
    } catch { /* sin formateo: queda guardado tal cual */ }
    saved();
  };
  ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, save);
  ed.onDidChangeModelContent(() => { if (!props.path) { props.text = ed.getValue(); onChange(); } });

  return { el, insertText: (t: string) => { ed.focus(); ed.trigger("kern", "type", { text: t }); }, focus: () => ed.focus(), dispose: () => { detachKeys(); ed.dispose(); }, searchText: () => ed.getValue() };
}
