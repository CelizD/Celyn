// Apagado ordenado (F06): al recibir SIGINT/SIGTERM se deja de aceptar conexiones, se cierran terminales y
// depuradores y, sobre todo, se vacía la cola de auditoría antes de salir (sin esto se perdían los últimos eventos).
export interface ShutdownStep { name: string; run: () => unknown | Promise<unknown> }
export interface ShutdownOptions { steps: ShutdownStep[]; timeoutMs?: number; stepTimeoutMs?: number; exit: (code: number) => void; log?: (msg: string) => void }

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<"timeout" | T> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve("timeout"), ms); t.unref?.();
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });

/** Devuelve una función idempotente: la primera llamada ejecuta los pasos en orden; las siguientes esperan al mismo resultado. */
export function createShutdown(o: ShutdownOptions): (reason: string) => Promise<number> {
  let running: Promise<number> | null = null;
  const log = o.log ?? (() => {});
  return (reason: string) => {
    if (running) return running;
    running = (async () => {
      log(`apagado ordenado (${reason})`);
      const failed: string[] = [];
      const all = (async () => {
        for (const s of o.steps) {
          try {
            const r = await withTimeout(Promise.resolve().then(s.run), o.stepTimeoutMs ?? 3000);
            if (r === "timeout") { failed.push(s.name); log(`paso "${s.name}" excedió el tiempo`); }
          } catch (e) { failed.push(s.name); log(`paso "${s.name}" falló: ${String((e as Error)?.message ?? e)}`); }
        }
      })();
      const r = await withTimeout(all, o.timeoutMs ?? 8000);
      const code = r === "timeout" || failed.length ? 1 : 0;
      if (r === "timeout") log("apagado forzado: se agotó el tiempo total");
      o.exit(code);
      return code;
    })();
    return running;
  };
}
