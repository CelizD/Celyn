import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { initTheme, xtermTheme } from "./theme";

initTheme();
const state = document.getElementById("state")!;
const token = location.pathname.split("/").pop()!;
const term = new Terminal({ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 13, theme: xtermTheme(), disableStdin: true, cursorBlink: false, cols: 100, rows: 30, scrollback: 5000 });
term.open(document.getElementById("term")!);

let ended = false;
function connect() {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?share=${encodeURIComponent(token)}`);
  ws.onopen = () => (state.textContent = "en directo");
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "ready") { if (m.redacted) state.title = "Se ocultan tokens y claves detectados"; if (m.cols && m.rows) term.resize(m.cols, m.rows); term.reset(); term.write(m.replay ?? ""); }
    else if (m.type === "output") term.write(m.data);
    else if (m.type === "exit") { ended = true; state.textContent = "terminal cerrada"; }
  };
  ws.onclose = (event) => { if (ended) return; state.textContent = event.code === 1008 ? event.reason || "enlace no disponible" : "enlace caducado o sin conexión"; };
}
connect();
