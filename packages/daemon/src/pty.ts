import * as pty from "node-pty";
import os from "node:os";

const MAX_BUFFER = 200_000;

export interface Session {
  id: string;
  proc: pty.IPty;
  buffer: string;
  exited: boolean;
  listeners: Set<(ev: { type: "output"; data: string } | { type: "exit"; code: number }) => void>;
}

export class PtyManager {
  sessions = new Map<string, Session>();

  create(id: string, cols = 80, rows = 24, cwd?: string, shell?: string, args: string[] = [], env: Record<string, string> = {}): Session {
    const existing = this.sessions.get(id);
    if (existing) return existing;
    const sh = shell ?? process.env.SHELL ?? (os.platform() === "win32" ? "powershell.exe" : "bash");
    const proc = pty.spawn(sh, args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd: cwd || os.homedir(),
      env: { ...(process.env as Record<string, string>), ...env },
    });
    const s: Session = { id, proc, buffer: "", exited: false, listeners: new Set() };
    proc.onData((data) => {
      s.buffer += data;
      if (s.buffer.length > MAX_BUFFER) s.buffer = s.buffer.slice(-MAX_BUFFER);
      s.listeners.forEach((l) => l({ type: "output", data }));
    });
    proc.onExit(({ exitCode }) => {
      s.exited = true;
      s.listeners.forEach((l) => l({ type: "exit", code: exitCode }));
      this.sessions.delete(id);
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
    this.sessions.get(id)?.proc.kill();
  }

  killAll() {
    for (const s of this.sessions.values()) s.proc.kill();
  }
}
