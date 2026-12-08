// Comando para una terminal SSH que se reconecta sola si la conexión se cae.
export interface SshTarget { user: string; host: string; port: string }

/** «usuario@host», «host» o «usuario@host:2222» (el puerto es opcional). Devuelve null si no es válido */
export function parseSsh(input: string): SshTarget | null {
  const m = /^(?:([A-Za-z0-9_][A-Za-z0-9_.\-]*)@)?([A-Za-z0-9][A-Za-z0-9.\-]*)(?::(\d{1,5}))?$/.exec(input.trim());
  if (!m) return null;
  if (m[3] && Number(m[3]) > 65535) return null;
  return { user: m[1] ?? "", host: m[2], port: m[3] ?? "" };
}

/** Línea que se escribe en la terminal: reintenta mientras ssh falle y se detiene cuando sales con normalidad (código 0) */
export function sshCommand(t: SshTarget, windows: boolean, delay = 3): string {
  const dest = (t.user ? t.user + "@" : "") + t.host;
  const opts = `-o ServerAliveInterval=30 -o ServerAliveCountMax=3${t.port ? " -p " + t.port : ""}`;
  const msg = (code: string) => `[Celyn] conexión perdida (código ${code}); reintentando en ${delay} s. Ctrl+C cancela`;
  return windows
    ? `while ($true) { ssh ${opts} ${dest}; if ($LASTEXITCODE -eq 0) { break }; Write-Host "${msg("$LASTEXITCODE")}"; Start-Sleep ${delay} }`
    : `while true; do ssh ${opts} ${dest}; c=$?; [ $c -eq 0 ] && break; echo "${msg("$c")}"; sleep ${delay}; done`;
}
