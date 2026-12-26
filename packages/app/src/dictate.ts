// Dictado: hablas y se escribe. Usa el reconocimiento del navegador (Chrome, Edge, Safari); Celyn no recibe ni guarda el audio.
// Si el navegador sabe hacerlo en el propio equipo, se usa eso; si no, el audio va a su fabricante y hay que aceptarlo antes.

interface Events { text(done: string, partial: string): void; level(v: number): void; end(error?: string): void }

const API = () => (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
/** En la aplicación de escritorio la API existe, pero no tiene servicio detrás */
export const canDictate = () => !!API() && !/Electron/i.test(navigator.userAgent);
const lang = () => (/^es(-|$)/i.test(navigator.language) ? navigator.language : "es-ES");

/** ¿Puede reconocer la voz sin enviar el audio fuera? */
export async function isLocal(): Promise<boolean> {
  try { return (await API()?.available?.({ langs: [lang()], processLocally: true })) === "available"; } catch { return false; }
}

const ERRORS: Record<string, string> = {
  "not-allowed": "El navegador no deja usar el micrófono. Actívalo en los permisos de esta página.",
  "service-not-allowed": "Este navegador no permite dictar aquí.",
  "audio-capture": "No encuentro ningún micrófono.",
  "no-speech": "No he oído nada. Vuelve a pulsar el micrófono.",
  network: "El servicio de voz del navegador no responde. Revisa la conexión.",
  "language-not-supported": "Este navegador no reconoce español.",
};

/** Empieza a escuchar. Devuelve la función que lo detiene (lo dicho hasta entonces se conserva). */
export function listen(local: boolean, on: Events): () => void {
  const rec = new (API())();
  rec.lang = lang(); rec.continuous = true; rec.interimResults = true;
  if (local) rec.processLocally = true;
  let error: string | undefined, over = false;
  const stopMeter = meter(on.level);
  const finish = () => { if (over) return; over = true; stopMeter(); on.end(error); };
  rec.onresult = (e: any) => {
    let done = "", partial = "";
    for (const r of Array.from(e.results) as any[]) { if (r.isFinal) done += r[0].transcript; else partial += r[0].transcript; }
    on.text(done, partial);
  };
  rec.onerror = (e: any) => { if (e.error !== "aborted") error = ERRORS[e.error] ?? "No se pudo dictar."; };
  rec.onend = finish;
  try { rec.start(); } catch { error = "No se pudo dictar."; finish(); }
  return () => { try { rec.stop(); } catch { finish(); } };
}

/** Volumen real del micrófono para las ondas. En móviles no: allí dos lectores del micrófono se estorban. */
function meter(level: (v: number) => void): () => void {
  let stopped = false, raf = 0, stream: MediaStream | undefined, ctx: AudioContext | undefined;
  const stop = () => { stopped = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); void ctx?.close().catch(() => {}); ctx = undefined; };
  if (matchMedia("(pointer: coarse)").matches || !navigator.mediaDevices?.getUserMedia) return stop;
  navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => {
    stream = s;
    if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
    ctx = new AudioContext();
    const an = ctx.createAnalyser(); an.fftSize = 512; ctx.createMediaStreamSource(s).connect(an);
    const buf = new Float32Array(an.fftSize);
    const tick = () => { an.getFloatTimeDomainData(buf); level(Math.min(1, Math.sqrt(buf.reduce((a, x) => a + x * x, 0) / buf.length) * 7)); raf = requestAnimationFrame(tick); };
    tick();
  }).catch(() => {}); // sin medidor las ondas se mueven solas
  return stop;
}
