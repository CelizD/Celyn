import { envv } from "./env.js";
import { limits, InputError } from "./limits.js";
import { endTerminalShares } from "./share.js";
import * as pty from "node-pty";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { makeRecorder } from "./history.js";

/** En macOS el paquete de node-pty puede traer `spawn-helper` sin permiso de ejecución (posix_spawnp failed). */
function fixSpawnHelper() {
  if (process.platform === "win32") return;
  try {
    const root = path.dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
    for (const d of [path.join(root, "prebuilds", `${process.platform}-${process.arch}`), path.join(root, "build", "Release")]) {
      const f = path.join(d, "spawn-helper");
      if (fs.existsSync(f)) fs.chmodSync(f, 0o755);
    }
  } catch { /* si falla, node-pty informará del error real */ }
}
fixSpawnHelper();

const MAX_BUFFER = 200_000;

export interface Session {
  id: string;
  proc: pty.IPty;
  buffer: string;
  cwd: string;
  exited: boolean;
  listeners: Set<(ev: PtyEvent) => void>;
}

export type PtyEvent =
  | { type: "output"; data: string }
  | { type: "exit"; code: number }
  | { type: "busy"; name: string }
  | { type: "done"; name: string; secs: number };

/** Vigila el proceso en primer plano de una terminal: avisa cuando un comando tarda y cuando termina */
export function watchForeground(getName: () => string, emit: (ev: PtyEvent) => void, opts: { every?: number; minBusy?: number; shell?: string } = {}) {
  const every = opts.every ?? 1000, minBusy = opts.minBusy ?? 2000;
  const base = (n: string) => path.basename(n || "").replace(/\.exe$/i, "");
  let shell = opts.shell ? base(opts.shell) : "", since = 0, name = "", announced = false;
  const timer = setInterval(() => {
    let cur = "";
    try { cur = base(getName()); } catch { return; }
    if (!shell) { shell = cur; return; }
    const now = Date.now();
    if (cur && cur !== shell) {
      if (!since) { since = now; name = cur; }
      else if (!announced && now - since >= minBusy) { announced = true; emit({ type: "busy", name }); }
    } else if (since) {
      if (announced) emit({ type: "done", name, secs: Math.round((now - since) / 1000) });
      since = 0; announced = false; name = "";
    }
  }, every);
  timer.unref?.();
  return () => clearInterval(timer);
}

export class PtyManager {
  sessions = new Map<string, Session>();
  constructor(private opts: { history?: boolean } = {}) {}

  create(id: string, cols = 80, rows = 24, cwd?: string, shell?: string, args: string[] = [], env: Record<string, string> = {}): Session {
    const existing = this.sessions.get(id);
    if (existing) return existing;
    if (this.sessions.size >= limits.terminals) throw new InputError(429, "Límite de terminales");
    // "~" no lo expande el sistema al hacer chdir
    if (cwd === "~" || cwd?.startsWith("~/") || cwd?.startsWith("~\\")) cwd = path.join(os.homedir(), cwd.slice(1));
    const sh = shell ?? process.env.SHELL ?? (os.platform() === "win32" ? "powershell.exe" : "bash");
    const proc = pty.spawn(sh, args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd: cwd || os.homedir(),
      env: { ...(process.env as Record<string, string>), ...env },
    });
    const s: Session = { id, proc, buffer: "", cwd: cwd || os.homedir(), exited: false, listeners: new Set() };
    const rec = this.opts.history === false ? null : makeRecorder(id);
    proc.onData((data) => {
      rec?.write(data);
      s.buffer += data;
      if (s.buffer.length > MAX_BUFFER) s.buffer = s.buffer.slice(-MAX_BUFFER);
      s.listeners.forEach((l) => l({ type: "output", data }));
    });
    const stopWatch = watchForeground(() => proc.process, (ev) => s.listeners.forEach((l) => l(ev)), { every: Number(envv("FG_POLL")) || 1000, shell: sh });
    proc.onExit(({ exitCode }) => {
      stopWatch();
      rec?.end();
      s.exited = true;
      s.listeners.forEach((l) => l({ type: "exit", code: exitCode }));
      if (this.sessions.get(id) === s) { endTerminalShares(id); this.sessions.delete(id); } // si ya hay otra con el mismo id, ni ella ni sus enlaces se tocan
    });
    this.sessions.set(id, s);
    return s;
  }

  get(id: string) {
    return this.sessions.get(id);
  }

  write(id: string, data: string) {
    this.sessions.get(id)?.proc.write(data);
  }

  resize(id: string, cols: number, rows: number) {
    try {
      this.sessions.get(id)?.proc.resize(cols, rows);
    } catch {}
  }

  kill(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    endTerminalShares(id);
    this.sessions.delete(id); // ya: si se vuelve a crear con el mismo id no debe engancharse a la que se está cerrando
    try { s.proc.kill(); } catch {}
  }

  killAll() {
    for (const s of this.sessions.values()) s.proc.kill();
  }
}
