import { say } from "../say";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import "@xterm/xterm/css/xterm.css";
import { socket } from "../ws";
import { onTheme, xtermTheme } from "../theme";
import type { PanelContent } from "../panel";
import { findLinks } from "../termlinks";
import { openExternal } from "../html.js";

// programas interactivos: que sigan abiertos mucho rato no es "un comando largo"
const QUIET = new Set(["vim", "nvim", "vi", "nano", "less", "man", "top", "htop", "btop", "ssh", "tmux", "screen", "emacs", "claude", "mosh", "watch"]);
export interface TerminalHooks { openAt?: (path: string, line: number, col: number) => void; toast?: (m: string) => void }

export function createTerminal(id: string, cwd?: string, run?: string, envFile?: string, hooks: TerminalHooks = {}): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "width:100%;height:100%";
  const term = new Terminal({ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 13, theme: xtermTheme(), cursorBlink: true, allowTransparency: true });
  const offTheme = onTheme(() => { try { term.options.theme = xtermTheme(); } catch {} });
  const fit = new FitAddon();
  const ser = new SerializeAddon();
  term.loadAddon(fit); term.loadAddon(ser);
  term.open(el);

  // Ctrl/Cmd + clic en una URL o en «ruta:línea:col» de la salida: abre el navegador o el editor en esa línea
  term.registerLinkProvider({
    provideLinks(y, cb) {
      const text = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
      const hits = findLinks(text);
      cb(hits.length ? hits.map((h) => ({
        range: { start: { x: h.start + 1, y }, end: { x: h.end, y } },
        text: h.text,
        decorations: { underline: true, pointerCursor: true },
        activate: async (ev: MouseEvent) => {
          if (!(ev.ctrlKey || ev.metaKey)) { hooks.toast?.("Mantén Ctrl (o Cmd) y haz clic para abrir el enlace"); return; }
          if (h.kind === "url") { openExternal(h.text); return; }
          try {
            const j = await (await fetch(`/api/terminal/resolve?id=${encodeURIComponent(id)}&path=${encodeURIComponent(h.path!)}`)).json();
            if (j.path) hooks.openAt?.(j.path, h.line ?? 1, h.col ?? 1);
            else hooks.toast?.(`No encontré «${h.path}» desde la carpeta de esta terminal`);
          } catch { hooks.toast?.("No se pudo resolver la ruta"); }
        },
      })) : undefined);
    },
  });

  let ran = false, closed = false;
  // el daemon solo admite de 1 a 500: un panel gigante no debe provocar que rechace la conexión
  const size = () => ({ cols: Math.min(500, Math.max(1, term.cols)), rows: Math.min(500, Math.max(1, term.rows)) });
  const start = () => {
    try { fit.fit(); } catch {}
    socket.send({ type: "create", id, ...size(), cwd, envFile });
  };
  socket.subscribe(id, (m) => {
    if (m.type === "ready") {
      if (m.replay) { term.reset(); term.write(m.replay); }
      // comando inicial (plantillas): solo la primera vez, nunca al reconectar a una sesión que ya existía
      if (run && !m.existed && !ran) { ran = true; setTimeout(() => socket.send({ type: "input", id, data: run + "\r" }), 700); }
    }
    else if (m.type === "output") term.write(m.data);
    else if (m.type === "busy") window.dispatchEvent(new CustomEvent("kern:busy", { detail: { on: true, name: m.name } }));
    else if (m.type === "done") {
      window.dispatchEvent(new CustomEvent("kern:busy", { detail: { on: false, name: m.name } }));
      const min = Number(localStorage.getItem("kern.voran.longcmd") ?? 30);
      if (min > 0 && m.secs >= min && !QUIET.has(m.name)) say(`Terminó ${m.name} después de ${m.secs >= 90 ? Math.round(m.secs / 60) + " minutos" : m.secs + " segundos"}.`, "ok");
    }
    else if (m.type === "exit") term.write(`\r\n[proceso terminado: ${m.code}]\r\n`);
  });
  term.onData((data) => socket.send({ type: "input", id, data }));
  term.onResize(() => socket.send({ type: "resize", id, ...size() }));
  const offReconnect = socket.onReconnect(start); // sin darse de baja, una terminal cerrada resucitaría al reconectar
  requestAnimationFrame(() => { if (!closed) start(); });

  return {
    el,
    onResize() { try { fit.fit(); } catch {} },
    focus() { term.focus(); },
    insertText(t: string) { term.paste(t); term.focus(); },
    rows() {
      const b = term.buffer.active, out: string[] = [];
      for (let y = Math.max(0, b.length - 400); y < b.length; y++) {
        const l = b.getLine(y); if (!l) continue;
        if (l.isWrapped && out.length) out[out.length - 1] += l.translateToString(true); else out.push(l.translateToString(true));
      }
      return out;
    },
    dispose(permanent?: boolean) { closed = true; offReconnect(); offTheme(); if (permanent) socket.send({ type: "kill", id }); socket.unsubscribe(id); term.dispose(); },
    searchText() { return ser.serialize().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ""); },
  };
}
