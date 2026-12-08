// Sonidos opcionales sintetizados con WebAudio: no se descarga ni se incluye ningún audio. Apagados por defecto.
const ls = (k: string, d: string) => localStorage.getItem(k) ?? d;
export const soundOn = () => ls("kern.sound.on", "0") === "1";
export const startupOn = () => ls("kern.sound.startup", "0") === "1";
export const soundVolume = () => Math.min(1, Math.max(0, Number(ls("kern.sound.volume", "0.5")) || 0));
export const setSoundOn = (on: boolean) => localStorage.setItem("kern.sound.on", on ? "1" : "0");
export const setStartupOn = (on: boolean) => localStorage.setItem("kern.sound.startup", on ? "1" : "0");
export const setSoundVolume = (v: number) => localStorage.setItem("kern.sound.volume", String(Math.round(Math.min(1, Math.max(0, v)) * 10) / 10));

export type Tone = "ok" | "error" | "info" | "start" | "break";
// cada sonido es una secuencia de notas [frecuencia Hz, duración s, forma de onda]
const TONES: Record<Tone, [number, number, OscillatorType][]> = {
  ok: [[660, 0.09, "sine"], [880, 0.14, "sine"]],
  error: [[220, 0.16, "triangle"], [165, 0.24, "triangle"]],
  info: [[740, 0.1, "sine"]],
  start: [[392, 0.1, "sine"], [523, 0.1, "sine"], [659, 0.1, "sine"], [784, 0.22, "sine"]],
  break: [[784, 0.12, "sine"], [659, 0.12, "sine"], [523, 0.2, "sine"]],
};

let ctx: AudioContext | null = null;
export function play(tone: Tone, force = false) {
  if (!force && !soundOn()) return;
  try {
    const AC = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === "suspended") void ctx.resume();
    const vol = soundVolume() * 0.25; // suave: la escala completa sería muy fuerte
    if (vol <= 0) return;
    let t = ctx.currentTime;
    for (const [freq, dur, type] of TONES[tone]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + dur + 0.02);
      t += dur * 0.9;
    }
  } catch {}
}

/** Engancha los avisos de Voran (ok / error) y el sonido de arranque con el primer gesto */
export function initSounds() {
  window.addEventListener("kern:say", (e) => {
    const m = (e as CustomEvent<{ mood: string; text: string }>).detail;
    play(/descans/i.test(m.text) ? "break" : m.mood === "error" ? "error" : m.mood === "ok" ? "ok" : "info");
  });
  if (startupOn()) {
    const go = () => play("start");
    window.addEventListener("pointerdown", go, { once: true }); window.addEventListener("keydown", go, { once: true });
  }
}
