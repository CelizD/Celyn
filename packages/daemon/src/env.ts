// Marca compatible (F06.11, ADR-016): cada variable de entorno acepta el prefijo nuevo CELYN_ y el histórico KERN_.
// CELYN_ tiene prioridad. Los datos del usuario NO se mueven: ver resolveHome().
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const envv = (name: string): string | undefined => process.env["CELYN_" + name] ?? process.env["KERN_" + name];
/** Elimina ambas variantes (para no propagar credenciales a procesos hijos). */
export function scrubEnv(name: string): void { delete process.env["CELYN_" + name]; delete process.env["KERN_" + name]; }

/**
 * Directorio de datos. Prioridad: CELYN_HOME > KERN_HOME > ~/.kern (si existe) > ~/.celyn (si existe) > ~/.kern.
 * Sin migración: una instalación v0.1.1 con ~/.kern sigue usando exactamente los mismos archivos (layouts, licencia, secretos),
 * y volver a una versión anterior no pierde nada. Una instalación nueva conserva ~/.kern hasta que el propietario decida otra cosa.
 */
export function resolveHome(): string {
  const explicit = envv("HOME");
  if (explicit) return explicit;
  const legacy = path.join(os.homedir(), ".kern"), next = path.join(os.homedir(), ".celyn");
  if (fs.existsSync(legacy)) return legacy;
  if (fs.existsSync(next)) return next;
  return legacy;
}
