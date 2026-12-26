// Modo de teclado del editor: normal, Vim o Emacs (se aplica a todos los editores abiertos)
import type * as Monaco from "monaco-editor";
import { initVimMode } from "monaco-vim";
// @ts-ignore (monaco-emacs no trae tipos)
import { EmacsExtension } from "monaco-emacs";

export type KeyMode = "normal" | "vim" | "emacs";
const KEY = "kern.keymode";
// antes se guardaba en «kern.keys», que es la clave de los atajos: elegir Vim o Emacs impedía volver a abrir la app
const old = localStorage.getItem("kern.keys");
if (old === "vim" || old === "emacs" || old === "normal") { localStorage.removeItem("kern.keys"); if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, old); }
export const getKeyMode = (): KeyMode => (["vim", "emacs"].includes(localStorage.getItem(KEY) ?? "") ? (localStorage.getItem(KEY) as KeyMode) : "normal");

interface Handle { ed: Monaco.editor.IStandaloneCodeEditor; status: HTMLElement; off?: () => void }
const handles = new Set<Handle>();
const listeners = new Set<(m: KeyMode) => void>();

function apply(h: Handle, mode: KeyMode) {
  h.off?.(); h.off = undefined;
  h.status.style.display = mode === "normal" ? "none" : "block";
  h.status.textContent = "";
  if (mode === "vim") { const v = initVimMode(h.ed, h.status); h.off = () => v.dispose(); }
  else if (mode === "emacs") { const x = new EmacsExtension(h.ed); x.start(); h.status.textContent = "Emacs"; h.off = () => x.dispose(); }
}

/** Registra un editor; devuelve la función para soltarlo */
export function attachKeyMode(ed: Monaco.editor.IStandaloneCodeEditor, status: HTMLElement): () => void {
  const h: Handle = { ed, status };
  handles.add(h);
  apply(h, getKeyMode());
  return () => { h.off?.(); handles.delete(h); };
}

export function setKeyMode(mode: KeyMode) {
  localStorage.setItem(KEY, mode);
  handles.forEach((h) => apply(h, mode));
  listeners.forEach((l) => l(mode));
}
