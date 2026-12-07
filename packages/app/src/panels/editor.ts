import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import type { PanelContent } from "../panel";
import { getTheme, onTheme } from "../theme";
import { attachKeyMode } from "../keymode";

(self as any).MonacoEnvironment = { getWorker: () => new EditorWorker() };

export function createEditor(props: Record<string, any>, onChange: () => void, setTitle: (t: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;width:100%;height:100%";
  const host = document.createElement("div");
  host.style.cssText = "flex:1;min-height:0";
  const status = document.createElement("div");
  status.className = "key-status";
  status.style.cssText = "display:none;flex:none;padding:2px 10px;font:12px ui-monospace,monospace;background:var(--panel-2);border-top:1px solid var(--border);color:var(--dim)";
  el.append(host, status);
  const ed = monaco.editor.create(host, {
    value: props.text ?? "",
    language: props.language ?? "plaintext",
    theme: getTheme() === "dark" ? "vs-dark" : "vs",
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 13,
  });

  const detachKeys = attachKeyMode(ed, status);
  onTheme((t) => monaco.editor.setTheme(t === "dark" ? "vs-dark" : "vs"));

  const load = async () => {
    if (!props.path) return;
    const r = await fetch(`/api/file?path=${encodeURIComponent(props.path)}`);
    if (r.ok) ed.setValue((await r.json()).content);
    const ext = String(props.path).split(".").pop();
    const lang = monaco.languages.getLanguages().find((l) => l.extensions?.includes("." + ext));
    if (lang) monaco.editor.setModelLanguage(ed.getModel()!, lang.id);
    setTitle(String(props.path).split("/").pop()!);
  };
  load();

  const save = async () => {
    if (!props.path) return;
    await fetch(`/api/file?path=${encodeURIComponent(props.path)}`, {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: ed.getValue() }),
    });
  };
  ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, save);
  ed.onDidChangeModelContent(() => { if (!props.path) { props.text = ed.getValue(); onChange(); } });

  return { el, focus: () => ed.focus(), dispose: () => { detachKeys(); ed.dispose(); }, searchText: () => ed.getValue() };
}
