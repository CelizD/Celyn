// Voran: el robot de Celyn. Vive en una esquina, avisa de lo que pasa y lo dice en voz alta con las voces del sistema
// (speechSynthesis: no se descarga nada ni sale audio ni texto de este equipo). Por ahora solo habla; no escucha.
import type { Mood } from "./say";

const ls = (k: string, d: string) => localStorage.getItem(k) ?? d;
const num = (k: string, d: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(ls(k, String(d))) || d));

const ROBOT = `
<svg viewBox="-4 -10 128 160" width="84" height="105" aria-hidden="true" focusable="false">
  <g class="vr-all">
    <line x1="60" y1="8" x2="60" y2="26" stroke="var(--text)" stroke-width="3" stroke-linecap="round"/>
    <circle class="vr-bulb" cx="60" cy="8" r="6" fill="var(--vr-accent, var(--accent))" stroke="var(--text)" stroke-width="2.5"/>
    <rect x="12" y="46" width="10" height="20" rx="4" fill="var(--panel-2)" stroke="var(--text)" stroke-width="3"/>
    <rect x="98" y="46" width="10" height="20" rx="4" fill="var(--panel-2)" stroke="var(--text)" stroke-width="3"/>
    <rect x="22" y="26" width="76" height="60" rx="18" fill="var(--panel-2)" stroke="var(--text)" stroke-width="3"/>
    <rect x="31" y="36" width="58" height="40" rx="11" fill="var(--code-bg)" stroke="var(--border)" stroke-width="2"/>
    <rect class="vr-eye" x="40" y="45" width="13" height="15" rx="5" fill="var(--vr-accent, var(--accent))"/>
    <rect class="vr-eye" x="67" y="45" width="13" height="15" rx="5" fill="var(--vr-accent, var(--accent))"/>
    <rect class="vr-talk" x="46" y="65" width="28" height="7" rx="3.5" fill="var(--vr-accent, var(--accent))"/>
    <path class="vr-smile" d="M46 65Q60 74 74 65" fill="none" stroke="var(--vr-accent, var(--accent))" stroke-width="3.5" stroke-linecap="round"/>
    <path class="vr-frown" d="M46 71Q60 63 74 71" fill="none" stroke="var(--danger)" stroke-width="3.5" stroke-linecap="round"/>
    <rect class="vr-flat" x="48" y="66" width="24" height="4" rx="2" fill="var(--vr-accent, var(--accent))"/>
    <rect x="36" y="90" width="48" height="38" rx="13" fill="var(--panel-2)" stroke="var(--text)" stroke-width="3"/>
    <circle class="vr-led" cx="60" cy="109" r="6" fill="var(--vr-accent, var(--accent))"/>
    <rect x="22" y="94" width="11" height="24" rx="5" fill="var(--panel-2)" stroke="var(--text)" stroke-width="3"/>
    <rect x="87" y="94" width="11" height="24" rx="5" fill="var(--panel-2)" stroke="var(--text)" stroke-width="3"/>
    <rect x="40" y="130" width="16" height="12" rx="5" fill="var(--panel-2)" stroke="var(--text)" stroke-width="3"/>
    <rect x="64" y="130" width="16" height="12" rx="5" fill="var(--panel-2)" stroke="var(--text)" stroke-width="3"/>
    <g class="vr-acc vr-acc-sombrero"><rect x="34" y="14" width="52" height="7" rx="3" fill="var(--text)"/><rect x="44" y="-6" width="32" height="22" rx="4" fill="var(--text)"/><rect x="44" y="8" width="32" height="5" fill="var(--vr-accent, var(--accent))"/></g>
    <g class="vr-acc vr-acc-corona"><path d="M38 28L36 10L48 18L60 6L72 18L84 10L82 28Z" fill="#e9b949" stroke="var(--text)" stroke-width="2.5" stroke-linejoin="round"/></g>
    <g class="vr-acc vr-acc-gafas"><rect x="35" y="43" width="22" height="19" rx="7" fill="none" stroke="var(--text)" stroke-width="3"/><rect x="63" y="43" width="22" height="19" rx="7" fill="none" stroke="var(--text)" stroke-width="3"/><line x1="57" y1="52" x2="63" y2="52" stroke="var(--text)" stroke-width="3"/></g>
    <g class="vr-acc vr-acc-lazo"><path d="M60 92L46 85V99ZM60 92L74 85V99Z" fill="var(--vr-accent, var(--accent))" stroke="var(--text)" stroke-width="2.5" stroke-linejoin="round"/><circle cx="60" cy="92" r="4" fill="var(--text)"/></g>
    <g class="vr-acc vr-acc-auriculares"><path d="M18 62V50a42 42 0 0 1 84 0V62" fill="none" stroke="var(--text)" stroke-width="4"/><rect x="10" y="50" width="12" height="22" rx="5" fill="var(--vr-accent, var(--accent))" stroke="var(--text)" stroke-width="2.5"/><rect x="98" y="50" width="12" height="22" rx="5" fill="var(--vr-accent, var(--accent))" stroke="var(--text)" stroke-width="2.5"/></g>
    <g class="vr-dots"><circle cx="100" cy="22" r="3"/><circle cx="110" cy="14" r="4"/><circle cx="102" cy="6" r="2.5"/></g>
  </g>
</svg>`;

interface Item { text: string; mood: Mood }
const queue: Item[] = [];
let speaking = false, root: HTMLElement, bubble: HTMLElement, btn: HTMLButtonElement, hideTimer: ReturnType<typeof setTimeout> | undefined;

export const isShown = () => ls("kern.voran.on", "1") === "1";
export const isVoiceOn = () => ls("kern.voran.voice", "1") === "1";
export const getSide = () => (ls("kern.voran.side", "right") === "left" ? "left" : "right");
export const getRate = () => num("kern.voran.rate", 1, 0.5, 2);
export const getPitch = () => num("kern.voran.pitch", 0.7, 0.2, 2);
export const getVolume = () => num("kern.voran.volume", 1, 0, 1);
export const voiceName = () => ls("kern.voran.voiceName", "");

/** Voces del sistema, las que hablan español primero */
export function voices(): SpeechSynthesisVoice[] {
  const all = window.speechSynthesis?.getVoices?.() ?? [];
  return [...all].sort((a, b) => Number(b.lang.toLowerCase().startsWith("es")) - Number(a.lang.toLowerCase().startsWith("es")) || a.name.localeCompare(b.name));
}
const pickVoice = () => { const v = voices(); return v.find((x) => x.name === voiceName()) ?? v.find((x) => x.lang.toLowerCase().startsWith("es")); };

function setMood(m: Mood | "idle") { root.dataset.mood = m; }
function show(text: string, mood: Mood, ms: number) {
  bubble.textContent = text; bubble.dataset.mood = mood; root.classList.add("vr-talking-bubble");
  setMood(mood);
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!speaking) { root.classList.remove("vr-talking-bubble"); setMood("idle"); } }, ms);
}

function next() {
  const it = queue.shift();
  if (!it) { speaking = false; root.classList.remove("vr-speaking"); show(bubble.textContent ?? "", (bubble.dataset.mood as Mood) ?? "info", 2500); return; }
  const synth = window.speechSynthesis;
  const readMs = Math.max(2800, it.text.length * 70);
  show(it.text, it.mood, readMs);
  if (!synth || !isVoiceOn()) { speaking = false; setTimeout(next, 0); return; }
  speaking = true; root.classList.add("vr-speaking");
  const u = new SpeechSynthesisUtterance(it.text);
  const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "es-ES";
  u.rate = getRate(); u.pitch = getPitch(); u.volume = getVolume();
  u.onend = u.onerror = () => next();
  try { synth.speak(u); } catch { next(); }
}

/** Dice algo: lo muestra en la burbuja y, si la voz está activada, lo pronuncia */
export function speak(text: string, mood: Mood = "info") {
  if (!root || !isShown() || !text.trim()) return;
  // si se acumulan avisos, los informativos viejos se descartan; los errores se conservan
  resetYawn();
  while (queue.length >= 3) { const i = queue.findIndex((q) => q.mood !== "error"); queue.splice(i < 0 ? 0 : i, 1); }
  queue.push({ text: text.trim(), mood });
  if (!speaking) next();
}

export function stopSpeaking() { queue.length = 0; try { window.speechSynthesis?.cancel(); } catch {} speaking = false; root?.classList.remove("vr-speaking"); }

export const COLORS: Record<string, string> = { terracota: "", azul: "#4f8cff", verde: "#3fae6a", violeta: "#9a6bff", rosa: "#e0568f", dorado: "#d9a521" };
export const ACCESSORIES = ["ninguno", "sombrero", "corona", "gafas", "lazo", "auriculares"];
export const getColor = () => (ls("kern.voran.color", "terracota") in COLORS ? ls("kern.voran.color", "terracota") : "terracota");
export const getAccessory = () => (ACCESSORIES.includes(ls("kern.voran.acc", "ninguno")) ? ls("kern.voran.acc", "ninguno") : "ninguno");
const dress = () => { if (!root) return; const c = COLORS[getColor()]; if (c) root.style.setProperty("--vr-accent", c); else root.style.removeProperty("--vr-accent"); root.dataset.acc = getAccessory(); };
export const setColor = (n: string) => { localStorage.setItem("kern.voran.color", n); dress(); };
export const setAccessory = (n: string) => { localStorage.setItem("kern.voran.acc", n); dress(); };

// se aburre: tras un rato sin que pase nada bosteza (y bosteza menos si se le deja en paz)
let yawnTimer: ReturnType<typeof setTimeout> | undefined;
const yawnAfter = () => num("kern.voran.yawnMs", 120000, 500, 3600000);
function resetYawn() { clearTimeout(yawnTimer); if (!root) return; yawnTimer = setTimeout(() => { if (speaking || root.hidden) return resetYawn(); root.classList.add("vr-yawn"); setTimeout(() => { root.classList.remove("vr-yawn"); resetYawn(); }, 2600); }, yawnAfter()); }

const place = () => { root.dataset.side = getSide(); root.hidden = !isShown(); };
const syncBtn = () => { btn.setAttribute("aria-pressed", String(!isVoiceOn())); btn.title = isVoiceOn() ? "Voran: clic para silenciar la voz" : "Voran silenciado: clic para activar la voz"; btn.setAttribute("aria-label", btn.title); root.classList.toggle("vr-muted", !isVoiceOn()); };

export const setShown = (on: boolean) => { localStorage.setItem("kern.voran.on", on ? "1" : "0"); if (!on) stopSpeaking(); place(); };
export const setVoiceOn = (on: boolean) => { localStorage.setItem("kern.voran.voice", on ? "1" : "0"); if (!on) stopSpeaking(); syncBtn(); };
export const setSide = (s: "left" | "right") => { localStorage.setItem("kern.voran.side", s); place(); };
export const setVoiceName = (n: string) => localStorage.setItem("kern.voran.voiceName", n);
export const setRate = (n: number) => localStorage.setItem("kern.voran.rate", String(Math.round(Math.min(2, Math.max(0.5, n)) * 10) / 10));
export const setPitch = (n: number) => localStorage.setItem("kern.voran.pitch", String(Math.round(Math.min(2, Math.max(0.2, n)) * 10) / 10));
export const setVolume = (n: number) => localStorage.setItem("kern.voran.volume", String(Math.round(Math.min(1, Math.max(0, n)) * 10) / 10));

export function initVoran() {
  root = document.createElement("div");
  root.id = "voran"; root.dataset.mood = "idle";
  bubble = document.createElement("div"); bubble.className = "vr-bubble"; bubble.setAttribute("role", "status"); bubble.setAttribute("aria-live", "polite");
  btn = document.createElement("button"); btn.className = "vr-body"; btn.type = "button"; btn.innerHTML = ROBOT;
  btn.addEventListener("click", () => { setVoiceOn(!isVoiceOn()); if (isVoiceOn()) speak("Voz activada. Aquí estoy.", "ok"); else show("Voz silenciada. Seguiré avisando por escrito.", "info", 3000); });
  root.append(bubble, btn);
  document.body.append(root);
  place(); syncBtn(); dress(); resetYawn();
  window.addEventListener("kern:busy", (e) => { root.dataset.busy = (e as CustomEvent<{ on: boolean }>).detail.on ? "1" : "0"; resetYawn(); });
  for (const ev of ["pointerdown", "keydown"]) window.addEventListener(ev, resetYawn, { passive: true });
  window.addEventListener("kern:say", (e) => { const d = (e as CustomEvent<Item>).detail; speak(d.text, d.mood); });
  // Chrome carga las voces de forma asíncrona
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => {});
  window.addEventListener("beforeunload", stopSpeaking);
}
