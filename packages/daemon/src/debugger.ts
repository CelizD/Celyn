// Depurador de Node: lanza el script con --inspect-brk y lo controla por el protocolo del inspector (CDP).
import { spawn, type ChildProcess } from "node:child_process";
import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { WebSocket } from "ws";
import { expand } from "./project.js";

export interface Frame { fn: string; file: string; line: number; col: number }
export interface Variable { name: string; value: string; type: string }
export interface DebugState {
  id: string; status: "starting" | "running" | "paused" | "exited"; reason: string; exitCode: number | null;
  frames: Frame[]; scopes: { name: string; vars: Variable[] }[]; output: string[]; breakpoints: { file: string; line: number }[]; script: string;
}

const sessions = new Map<string, Session>();
/** Ruta relativa a la carpeta del proyecto (o con ~ / absoluta) */
const within = (dir: string, p: string) => {
  const abs = p.startsWith("~") ? expand(p) : path.resolve(dir, p);
  // Node informa la ruta real (sin enlaces simbólicos ni nombres cortos de Windows): hay que usar la misma para que coincidan los puntos de parada
  try { return fs.realpathSync.native(abs); } catch { return abs; }
};
const MAX_OUT = 2000;

const preview = (o: any): string => {
  if (!o) return "undefined";
  if (o.type === "string") return JSON.stringify(o.value);
  if (o.type === "undefined") return "undefined";
  if (o.subtype === "null") return "null";
  if ("value" in o && o.type !== "object") return String(o.value);
  return o.description ?? o.className ?? o.type;
};

class Session {
  proc!: ChildProcess;
  ws?: WebSocket;
  seq = 0;
  pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  state: DebugState;
  callFrames: any[] = [];
  bps = new Map<string, { file: string; line: number; ids: string[] }>();
  scriptUrls = new Map<string, string>(); // scriptId -> url
  ready: Promise<void>;
  private readyResolve!: () => void;
  private readyReject!: (e: Error) => void;

  constructor(public id: string, script: string, cwd: string, args: string[]) {
    this.state = { id, status: "starting", reason: "", exitCode: null, frames: [], scopes: [], output: [], breakpoints: [], script };
    this.ready = new Promise((res, rej) => { this.readyResolve = res; this.readyReject = rej; });
    this.proc = spawn(process.execPath, ["--inspect-brk=127.0.0.1:0", script, ...args], { cwd, env: { ...process.env, FORCE_COLOR: "0" } });
    let err = "";
    const onErr = (d: Buffer) => {
      const t = d.toString(); err += t;
      const m = /Debugger listening on (ws:\/\/\S+)/.exec(err);
      if (m && !this.ws) { err = ""; void this.connect(m[1]); }
      // al acabar el script, Node espera a que el depurador se desconecte: lo soltamos para que salga con su código real
      if (/Waiting for the debugger to disconnect/.test(t)) { try { this.ws?.close(); } catch {} }
      for (const l of t.split("\n")) if (l && !/^(Debugger listening|For help, see|Debugger attached|Waiting for the debugger)/.test(l)) this.log(l);
    };
    this.proc.stderr!.on("data", onErr);
    this.proc.stdout!.on("data", (d: Buffer) => d.toString().split("\n").forEach((l, i, a) => { if (l || i < a.length - 1) this.log(l); }));
    this.proc.on("error", (e) => { this.log("No se pudo lanzar: " + e.message); this.finish(null); this.readyReject(e); });
    this.proc.on("close", (code) => { this.finish(code); this.readyReject(new Error("El programa terminó antes de pausarse")); });
  }

  log(l: string) { this.state.output.push(l); if (this.state.output.length > MAX_OUT) this.state.output.splice(0, this.state.output.length - MAX_OUT); }
  finish(code: number | null) { this.state.status = "exited"; this.state.exitCode = code; this.state.frames = []; this.state.scopes = []; this.callFrames = []; try { this.ws?.close(); } catch {} }

  async connect(url: string) {
    const ws = (this.ws = new WebSocket(url));
    ws.on("message", (raw) => this.onMessage(JSON.parse(String(raw))));
    ws.on("error", () => {});
    await new Promise<void>((res, rej) => { ws.on("open", () => res()); ws.on("error", rej); });
    await this.send("Runtime.enable");
    await this.send("Debugger.enable");
    this.readyResolve();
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
    if (m.method === "Debugger.scriptParsed") this.scriptUrls.set(m.params.scriptId, m.params.url);
    else if (m.method === "Debugger.paused") void this.onPaused(m.params);
    else if (m.method === "Debugger.resumed") { this.state.status = "running"; this.state.frames = []; this.state.scopes = []; this.callFrames = []; }
    else if (m.method === "Runtime.exceptionThrown") this.log("Excepción: " + (m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text));
  }

  async onPaused(p: any) {
    this.callFrames = p.callFrames;
    this.state.reason = p.reason;
    this.state.frames = p.callFrames.map((f: any) => ({ fn: f.functionName || "(anónima)", file: this.fileOf(f), line: f.location.lineNumber + 1, col: f.location.columnNumber + 1 }));
    const scopes: DebugState["scopes"] = [];
    const top = p.callFrames[0];
    for (const sc of top?.scopeChain ?? []) {
      if (sc.type === "global") continue;
      try {
        const r = await this.send("Runtime.getProperties", { objectId: sc.object.objectId, ownProperties: true });
        scopes.push({ name: sc.type === "local" ? "Local" : sc.type === "closure" ? "Cierre" : sc.type === "module" ? "Módulo" : sc.type === "block" ? "Bloque" : sc.type, vars: r.result.filter((x: any) => x.value && !(x.name === "__proto__")).slice(0, 60).map((x: any) => ({ name: x.name, value: preview(x.value), type: x.value.subtype ?? x.value.type })) });
      } catch {}
    }
    this.state.scopes = scopes;
    this.state.status = "paused";
  }

  fileOf(f: any): string {
    const url = f.url || this.scriptUrls.get(f.location.scriptId) || "";
    try { return url.startsWith("file:") ? new URL(url).pathname.replace(/^\/([a-zA-Z]:)/, "$1") : url; } catch { return url; }
  }

  async setBreakpoints(file: string, lines: number[]) {
    const abs = (() => { try { return fs.realpathSync.native(path.resolve(file)); } catch { return path.resolve(file); } })();
    const old = [...this.bps.entries()].filter(([, b]) => b.file === abs);
    for (const [key, b] of old) { for (const id of b.ids) await this.send("Debugger.removeBreakpoint", { breakpointId: id }).catch(() => {}); this.bps.delete(key); }
    for (const line of [...new Set(lines)].sort((a, b) => a - b)) {
      const r = await this.send("Debugger.setBreakpointByUrl", { lineNumber: line - 1, urlRegex: "^" + pathToFileURL(abs).href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$" });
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

export async function startDebug(id: string, scriptPath: string, cwd: string, args: string[] = [], breakpoints: { file: string; line: number }[] = []): Promise<DebugState> {
  if (!/^[\w-]+$/.test(id)) throw new Error("id inválido");
  sessions.get(id)?.stop();
  const dir = expand(cwd || "~");
  const script = within(dir, scriptPath);
  if (!/\.(m?js|cjs)$/.test(script)) throw new Error("El depurador solo admite scripts de Node (.js, .mjs, .cjs)");
  const s = new Session(id, script, dir, args);
  sessions.set(id, s);
  await s.ready;
  const byFile = new Map<string, number[]>();
  for (const b of breakpoints) { const f = within(dir, b.file); byFile.set(f, [...(byFile.get(f) ?? []), b.line]); }
  for (const [f, ls] of byFile) await s.setBreakpoints(f, ls);
  await waitStatus(s, ["paused", "exited"]);
  return s.state;
}

const waitStatus = async (s: Session, want: string[], ms = 8000) => {
  const end = Date.now() + ms;
  while (!want.includes(s.state.status) && Date.now() < end) await new Promise((r) => setTimeout(r, 15));
};

const get = (id: string) => { const s = sessions.get(id); if (!s) throw new Error("No hay una sesión de depuración con ese id"); return s; };

export const debugState = (id: string): DebugState => get(id).state;

export async function debugCommand(id: string, action: string, arg: any = {}): Promise<DebugState | { result: string }> {
  const s = get(id);
  const run = async (method: string) => { if (s.state.status !== "paused") throw new Error("El programa no está pausado"); s.state.status = "running"; await s.send(method); await waitStatus(s, ["paused", "exited"], arg.wait ?? 3000); return s.state; };
  switch (action) {
    case "continue": return run("Debugger.resume");
    case "stepOver": return run("Debugger.stepOver");
    case "stepInto": return run("Debugger.stepInto");
    case "stepOut": return run("Debugger.stepOut");
    case "pause": await s.send("Debugger.pause"); await waitStatus(s, ["paused", "exited"]); return s.state;
    case "breakpoints": await s.setBreakpoints(String(arg.file), (arg.lines as number[]).map(Number)); return s.state;
    case "evaluate": return { result: await s.evaluate(String(arg.expr ?? ""), Number(arg.frame) || 0) };
    case "stop": s.stop(); return s.state;
  }
  throw new Error("Acción de depuración desconocida");
}

export function stopAllDebug() { for (const s of sessions.values()) s.stop(); sessions.clear(); }
