import { envv } from "./env.js";
// Depurador: Node/TypeScript con --inspect-brk (protocolo del inspector, CDP) y Python con bdb (puente en socket local).
import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { WebSocket } from "ws";
import { PY_DEBUG_SCRIPT } from "./pydebug-script.js";
import { lineMapFromDataUrl, toGenerated, type LineMap } from "./sourcemap.js";
import { expand } from "./project.js";

export interface Frame { fn: string; file: string; line: number; col: number }
export interface Variable { name: string; value: string; type: string }
export interface DebugState {
  id: string; status: "starting" | "running" | "paused" | "exited"; reason: string; exitCode: number | null;
  frames: Frame[]; scopes: { name: string; vars: Variable[] }[]; output: string[]; breakpoints: { file: string; line: number }[]; script: string;
}

const sessions = new Map<string, Dbg>();
const dirs = new Map<string, string>(); // carpeta de trabajo de cada sesión, para resolver rutas relativas

/** Lo que el resto del daemon necesita de una sesión, sea de Node o de Python */
interface Dbg {
  state: DebugState;
  ready: Promise<void>;
  setBreakpoints(file: string, lines: number[]): Promise<void>;
  evaluate(expr: string, frame?: number): Promise<string>;
  step(action: string): Promise<void>;
  pause(): Promise<void>;
  stop(): void;
}
/** Ruta relativa a la carpeta del proyecto (o con ~ / absoluta) */
const within = (dir: string, p: string) => {
  const abs = p.startsWith("~") ? expand(p) : path.resolve(dir, p);
  // Node informa la ruta real (sin enlaces simbólicos ni nombres cortos de Windows): hay que usar la misma para que coincidan los puntos de parada
  try { return fs.realpathSync.native(abs); } catch { return abs; }
};
const MAX_OUT = 2000;
/** Junta los trozos que llegan de un flujo y entrega líneas completas (un print puede llegar en varias escrituras) */
const lines = (onLine: (l: string) => void) => {
  let buf = "";
  const dec = new StringDecoder("utf8");
  return {
    push(d: Buffer) { buf += dec.write(d); let i; while ((i = buf.indexOf("\n")) >= 0) { onLine(buf.slice(0, i).replace(/\r$/, "")); buf = buf.slice(i + 1); } },
    flush() { if (buf) { onLine(buf); buf = ""; } },
  };
};
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const preview = (o: any): string => {
  if (!o) return "undefined";
  if (o.type === "string") return JSON.stringify(o.value);
  if (o.type === "undefined") return "undefined";
  if (o.subtype === "null") return "null";
  if ("value" in o && o.type !== "object") return String(o.value);
  return o.description ?? o.className ?? o.type;
};

class Session implements Dbg {
  proc!: ChildProcess;
  ws?: WebSocket;
  seq = 0;
  pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  state: DebugState;
  callFrames: any[] = [];
  private turn = 0; // cambia en cada pausa, reanudación o final: descarta lo que llegue tarde
  bps = new Map<string, { file: string; line: number; ids: string[] }>();
  scriptUrls = new Map<string, string>(); // scriptId -> url
  maps = new Map<string, LineMap>(); // url -> líneas generadas/originales (TypeScript con enum o namespace, que Node reescribe)
  ready: Promise<void>;
  private readyResolve!: () => void;
  private readyReject!: (e: Error) => void;

  constructor(public id: string, script: string, cwd: string, args: string[], nodeFlags: string[] = []) {
    this.state = { id, status: "starting", reason: "", exitCode: null, frames: [], scopes: [], output: [], breakpoints: [], script };
    this.ready = new Promise((res, rej) => { this.readyResolve = res; this.readyReject = rej; });
    this.proc = spawn(process.execPath, ["--inspect-brk=127.0.0.1:0", ...nodeFlags, script, ...args], { cwd, env: { ...process.env, FORCE_COLOR: "0" } });
    let err = "";
    const onErr = (d: Buffer) => {
      const t = d.toString(); err += t;
      const m = /Debugger listening on (ws:\/\/\S+)/.exec(err);
      if (m && !this.ws) { err = ""; this.connect(m[1]).catch((e: Error) => { this.log("No se pudo conectar con el depurador: " + e.message); this.readyReject(e); try { this.proc.kill("SIGKILL"); } catch {} }); }
      // al acabar el script, Node espera a que el depurador se desconecte: lo soltamos para que salga con su código real
      if (/Waiting for the debugger to disconnect/.test(t)) { try { this.ws?.close(); } catch {} }
      errLines.push(d);
    };
    const errLines = lines((l) => { if (l && !/^(Debugger listening|For help, see|Debugger attached|Waiting for the debugger)/.test(l)) this.log(l); });
    this.proc.stderr!.on("data", onErr);
    const out = lines((l) => this.log(l));
    this.proc.stdout!.on("data", (d: Buffer) => out.push(d));
    this.proc.on("error", (e) => { this.log("No se pudo lanzar: " + e.message); this.finish(null); this.readyReject(e); });
    this.proc.on("close", (code) => { out.flush(); errLines.flush(); this.finish(code); this.readyReject(new Error("El programa terminó antes de pausarse")); });
  }

  log(l: string) { this.state.output.push(l); if (this.state.output.length > MAX_OUT) this.state.output.splice(0, this.state.output.length - MAX_OUT); }
  finish(code: number | null) { this.state.status = "exited"; this.state.exitCode = code; this.state.frames = []; this.state.scopes = []; this.callFrames = []; this.turn++; for (const p of this.pending.values()) p.reject(new Error("El programa ya terminó")); this.pending.clear(); try { this.ws?.close(); } catch {} }

  async connect(url: string) {
    const ws = (this.ws = new WebSocket(url));
    ws.on("message", (raw) => this.onMessage(JSON.parse(String(raw))));
    ws.on("error", () => {});
    await new Promise<void>((res, rej) => { ws.on("open", () => res()); ws.on("error", rej); });
    await this.send("Runtime.enable");
    await this.send("Debugger.enable");
    // "listo" es la primera pausa: hasta entonces no se ha compilado el script ni se conoce su source map
    await this.send("Runtime.runIfWaitingForDebugger"); // arranca y se detiene en la primera línea (--inspect-brk)
  }

  send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return reject(new Error("Depurador no conectado"));
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  onMessage(m: any) {
    if (m.id && this.pending.has(m.id)) {
      const p = this.pending.get(m.id)!; this.pending.delete(m.id);
      return m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
    if (m.method === "Debugger.scriptParsed") {
      this.scriptUrls.set(m.params.scriptId, m.params.url);
      if (m.params.sourceMapURL && /\.[cm]?ts$/.test(m.params.url)) { const lm = lineMapFromDataUrl(m.params.sourceMapURL); if (lm) this.maps.set(m.params.url, lm); }
    }
    else if (m.method === "Debugger.paused") void this.onPaused(m.params);
    else if (m.method === "Debugger.resumed") { this.turn++; this.state.status = "running"; this.state.frames = []; this.state.scopes = []; this.callFrames = []; }
    else if (m.method === "Runtime.exceptionThrown") this.log("Excepción: " + (m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text));
  }

  async onPaused(p: any) {
    const turn = ++this.turn;
    this.callFrames = p.callFrames;
    this.state.reason = p.reason;
    this.state.frames = p.callFrames.map((f: any) => ({ fn: f.functionName || "(anónima)", file: this.fileOf(f), line: this.origLine(f), col: f.location.columnNumber + 1 }));
    const scopes: DebugState["scopes"] = [];
    const top = p.callFrames[0];
    for (const sc of top?.scopeChain ?? []) {
      if (sc.type === "global") continue;
      try {
        const r = await this.send("Runtime.getProperties", { objectId: sc.object.objectId, ownProperties: true });
        scopes.push({ name: sc.type === "local" ? "Local" : sc.type === "closure" ? "Cierre" : sc.type === "module" ? "Módulo" : sc.type === "block" ? "Bloque" : sc.type, vars: r.result.filter((x: any) => x.value && !(x.name === "__proto__")).slice(0, 60).map((x: any) => ({ name: x.name, value: preview(x.value), type: x.value.subtype ?? x.value.type })) });
      } catch {}
    }
    if (turn !== this.turn || this.state.status === "exited") return;
    this.state.scopes = scopes;
    this.state.status = "paused";
    this.readyResolve();
  }

  origLine(f: any): number {
    const url = f.url || this.scriptUrls.get(f.location.scriptId) || "";
    return this.maps.get(url)?.genToOrig.get(f.location.lineNumber + 1) ?? f.location.lineNumber + 1;
  }

  mapFor(abs: string) { return this.maps.get(pathToFileURL(abs).href) ?? this.maps.get(abs); }

  fileOf(f: any): string {
    const url = f.url || this.scriptUrls.get(f.location.scriptId) || "";
    try { return url.startsWith("file:") ? fileURLToPath(url) : url; } catch { return url; }
  }

  async step(action: string) {
    const m = { continue: "Debugger.resume", stepOver: "Debugger.stepOver", stepInto: "Debugger.stepInto", stepOut: "Debugger.stepOut" }[action];
    if (!m) throw new Error("Acción de depuración desconocida");
    this.state.status = "running";
    await this.send(m);
  }
  async pause() { await this.send("Debugger.pause"); }

  async setBreakpoints(file: string, lines: number[]) {
    const abs = (() => { try { return fs.realpathSync.native(path.resolve(file)); } catch { return path.resolve(file); } })();
    const old = [...this.bps.entries()].filter(([, b]) => b.file === abs);
    for (const [key, b] of old) { for (const id of b.ids) await this.send("Debugger.removeBreakpoint", { breakpointId: id }).catch(() => {}); this.bps.delete(key); }
    for (const line of [...new Set(lines)].sort((a, b) => a - b)) {
      const gen = (() => { const lm = this.mapFor(abs); return lm ? toGenerated(lm, line) ?? line : line; })();
      const r = await this.send("Debugger.setBreakpointByUrl", { lineNumber: gen - 1, urlRegex: "^(?:" + [pathToFileURL(abs).href, abs].map(esc).join("|") + ")$" });
      this.bps.set(`${abs}:${line}`, { file: abs, line, ids: [r.breakpointId] });
    }
    this.state.breakpoints = [...this.bps.values()].map((b) => ({ file: b.file, line: b.line }));
  }

  async evaluate(expr: string, frame = 0): Promise<string> {
    if (this.state.status !== "paused") throw new Error("El programa no está pausado");
    const cf = this.callFrames[frame];
    const r = cf ? await this.send("Debugger.evaluateOnCallFrame", { callFrameId: cf.callFrameId, expression: expr, generatePreview: true }) : await this.send("Runtime.evaluate", { expression: expr });
    if (r.exceptionDetails) return "Error: " + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return preview(r.result);
  }

  stop() { try { this.proc.kill("SIGKILL"); } catch {} this.finish(this.state.exitCode); }
}


/** Intérprete de Python: KERN_PYTHON, o `python` en Windows y `python3` en el resto */
const pythonBin = () => envv("PYTHON") || (process.platform === "win32" ? "python" : "python3");

/** Copia el puente de Python a una carpeta propia y privada (un nombre fijo en /tmp lo podría crear antes otro usuario) */
let bridgeDir = "";
const pyBridge = () => {
  if (!bridgeDir || !fs.existsSync(bridgeDir)) bridgeDir = fs.mkdtempSync(path.join(os.tmpdir(), "kern-pydebug-"));
  const f = path.join(bridgeDir, "bridge.py");
  fs.writeFileSync(f, PY_DEBUG_SCRIPT);
  return f;
};

class PySession implements Dbg {
  proc!: ChildProcess;
  state: DebugState;
  server = net.createServer();
  sock?: net.Socket;
  buf = "";
  bps = new Map<string, number[]>();
  pendingEval = new Map<number, { ok: (r: string) => void; fail: (e: Error) => void }>();
  seq = 0;
  ready: Promise<void>;
  private readyResolve!: () => void;
  private readyReject!: (e: Error) => void;

  constructor(public id: string, script: string, cwd: string, args: string[]) {
    this.state = { id, status: "starting", reason: "", exitCode: null, frames: [], scopes: [], output: [], breakpoints: [], script };
    this.ready = new Promise((res, rej) => { this.readyResolve = res; this.readyReject = rej; });
    this.ready.catch(() => {});
    this.server.on("connection", (c) => {
      this.sock = c;
      c.setEncoding("utf8");
      c.on("data", (d: string) => { this.buf += d; let i; while ((i = this.buf.indexOf("\n")) >= 0) { const l = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); if (l) { try { this.onMessage(JSON.parse(l)); } catch {} } } });
      c.on("error", () => {});
      this.readyResolve();
    });
    this.server.listen(0, "127.0.0.1", () => {
      const port = (this.server.address() as net.AddressInfo).port;
      const file = pyBridge();
      this.proc = spawn(pythonBin(), ["-u", file, String(port), script, ...args], { cwd, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
      const out = lines((l) => this.log(l)), err = lines((l) => this.log(l));
      this.proc.stdout!.on("data", (d: Buffer) => out.push(d));
      this.proc.stderr!.on("data", (d: Buffer) => err.push(d));
      this.proc.on("error", (e) => { this.log("No se pudo lanzar Python (" + pythonBin() + "): " + e.message); this.finish(null); this.readyReject(e); });
      this.proc.on("close", (code) => { out.flush(); err.flush(); this.finish(code); this.readyReject(new Error("El programa terminó antes de pausarse")); });
    });
  }

  log(l: string) { this.state.output.push(l); if (this.state.output.length > MAX_OUT) this.state.output.splice(0, this.state.output.length - MAX_OUT); }
  finish(code: number | null) { this.state.status = "exited"; this.state.exitCode = code; this.state.frames = []; this.state.scopes = []; for (const p of this.pendingEval.values()) p.fail(new Error("El programa ya terminó")); this.pendingEval.clear(); try { this.sock?.destroy(); this.server.close(); } catch {} }
  tx(m: object) { this.sock?.write(JSON.stringify(m) + "\n"); }

  onMessage(m: any) {
    if (m.ev === "paused") {
      this.state.reason = m.reason;
      this.state.frames = m.frames.map((f: any) => ({ fn: f.fn, file: f.file, line: f.line, col: 1 }));
      this.state.scopes = m.scopes;
      this.state.status = "paused";
    } else if (m.ev === "result") { this.pendingEval.get(m.id)?.ok(m.result); this.pendingEval.delete(m.id); }
  }

  async setBreakpoints(file: string, lines: number[]) {
    const abs = (() => { try { return fs.realpathSync.native(path.resolve(file)); } catch { return path.resolve(file); } })();
    if (lines.length) this.bps.set(abs, [...new Set(lines)].sort((a, b) => a - b)); else this.bps.delete(abs);
    this.tx({ cmd: "breaks", files: Object.fromEntries(this.bps) });
    this.state.breakpoints = [...this.bps.entries()].flatMap(([f, ls]) => ls.map((line) => ({ file: f, line })));
  }

  async step(action: string) {
    const c = { continue: "continue", stepOver: "next", stepInto: "step", stepOut: "out" }[action];
    if (!c) throw new Error("Acción de depuración desconocida");
    this.state.status = "running"; this.state.frames = []; this.state.scopes = [];
    this.tx({ cmd: c });
  }
  async pause() { this.tx({ cmd: "pause" }); }

  evaluate(expr: string, frame = 0): Promise<string> {
    if (this.state.status !== "paused") return Promise.reject(new Error("El programa no está pausado"));
    const id = ++this.seq;
    return new Promise((resolve, reject) => { this.pendingEval.set(id, { ok: resolve, fail: reject }); this.tx({ cmd: "eval", id, expr, frame }); });
  }

  stop() { try { this.tx({ cmd: "stop" }); this.proc?.kill("SIGKILL"); } catch {} this.finish(this.state.exitCode); }
}

/** Parámetros de Node para ejecutar TypeScript sin compilarlo antes */
function tsFlags(): string[] {
  const [maj, min] = process.versions.node.split(".").map(Number);
  if (maj < 22 || (maj === 22 && min < 6)) throw new Error("Depurar TypeScript necesita Node 22.6 o superior");
  // transform-types (22.7+) también admite enum y namespace; reescribe el código, y las líneas se corrigen con el source map
  if (maj > 22 || min >= 7) return ["--no-warnings", "--experimental-transform-types"];
  return ["--no-warnings", ...(min < 18 ? ["--experimental-strip-types"] : [])];
}

export async function startDebug(id: string, scriptPath: string, cwd: string, args: string[] = [], breakpoints: { file: string; line: number }[] = []): Promise<DebugState> {
  if (!/^[\w-]+$/.test(id)) throw new Error("id inválido");
  sessions.get(id)?.stop();
  const dir = expand(cwd || "~");
  const script = within(dir, scriptPath);
  const isPy = /\.py$/.test(script), isTs = /\.(m|c)?ts$/.test(script);
  if (!isPy && !isTs && !/\.(m?js|cjs)$/.test(script)) throw new Error("El depurador admite Node (.js, .mjs, .cjs), TypeScript (.ts, .mts, .cts) y Python (.py)");
  const s: Dbg = isPy ? new PySession(id, script, dir, args) : new Session(id, script, dir, args, isTs ? tsFlags() : []);
  sessions.set(id, s);
  dirs.set(id, dir);
  await s.ready;
  const byFile = new Map<string, number[]>();
  for (const b of breakpoints) { const f = within(dir, b.file); byFile.set(f, [...(byFile.get(f) ?? []), b.line]); }
  for (const [f, ls] of byFile) await s.setBreakpoints(f, ls);
  await waitStatus(s, ["paused", "exited"]);
  return s.state;
}

const waitStatus = async (s: Dbg, want: string[], ms = 8000) => {
  const end = Date.now() + ms;
  while (!want.includes(s.state.status) && Date.now() < end) await new Promise((r) => setTimeout(r, 15));
};

const get = (id: string) => { const s = sessions.get(id); if (!s) throw new Error("No hay una sesión de depuración con ese id"); return s; };

export const debugState = (id: string): DebugState => get(id).state;

export async function debugCommand(id: string, action: string, arg: any = {}): Promise<DebugState | { result: string }> {
  const s = get(id);
  const run = async () => { if (s.state.status !== "paused") throw new Error("El programa no está pausado"); await s.step(action); await waitStatus(s, ["paused", "exited"], arg.wait ?? 3000); return s.state; };
  switch (action) {
    case "continue": case "stepOver": case "stepInto": case "stepOut": return run();
    case "pause": await s.pause(); await waitStatus(s, ["paused", "exited"]); return s.state;
    case "breakpoints": await s.setBreakpoints(within(dirs.get(id) ?? process.cwd(), String(arg.file)), (arg.lines as number[]).map(Number)); return s.state;
    case "evaluate": return { result: await s.evaluate(String(arg.expr ?? ""), Number(arg.frame) || 0) };
    case "stop": s.stop(); return s.state;
  }
  throw new Error("Acción de depuración desconocida");
}

export function stopAllDebug() { for (const s of sessions.values()) s.stop(); sessions.clear(); if (bridgeDir) { try { fs.rmSync(bridgeDir, { recursive: true, force: true }); } catch {} bridgeDir = ""; } }
