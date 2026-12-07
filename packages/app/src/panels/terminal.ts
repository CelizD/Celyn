import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import "@xterm/xterm/css/xterm.css";
import { socket } from "../ws";
import { onTheme, xtermTheme } from "../theme";
import type { PanelContent } from "../panel";

export function createTerminal(id: string, cwd?: string, run?: string, envFile?: string): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "width:100%;height:100%";
  const term = new Terminal({ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 13, theme: xtermTheme(), cursorBlink: true });
  onTheme(() => { try { term.options.theme = xtermTheme(); } catch {} });
  const fit = new FitAddon();
  const ser = new SerializeAddon();
  term.loadAddon(fit); term.loadAddon(ser);
  term.open(el);

  let ran = false;
  const start = () => {
    try { fit.fit(); } catch {}
    socket.send({ type: "create", id, cols: term.cols, rows: term.rows, cwd, envFile });
  };
  socket.subscribe(id, (m) => {
    if (m.type === "ready") {
      if (m.replay) { term.reset(); term.write(m.replay); }
      // comando inicial (plantillas): solo la primera vez, nunca al reconectar a una sesión que ya existía
      if (run && !m.existed && !ran) { ran = true; setTimeout(() => socket.send({ type: "input", id, data: run + "\r" }), 700); }
    }
    else if (m.type === "output") term.write(m.data);
    else if (m.type === "exit") term.write(`\r\n[proceso terminado: ${m.code}]\r\n`);
  });
  term.onData((data) => socket.send({ type: "input", id, data }));
  term.onResize(({ cols, rows }) => socket.send({ type: "resize", id, cols, rows }));
  socket.onReconnect(start);
  requestAnimationFrame(start);

  return {
    el,
    onResize() { try { fit.fit(); } catch {} },
    focus() { term.focus(); },
    dispose(permanent?: boolean) { if (permanent) socket.send({ type: "kill", id }); socket.unsubscribe(id); term.dispose(); },
    searchText() { return ser.serialize().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ""); },
  };
}
