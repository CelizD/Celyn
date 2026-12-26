// Voran, la voz de Celyn: una barra abajo que avisa de lo que pasa, lo escribe y lo dice con las voces del sistema
// (speechSynthesis). También escucha: el dictado está en dictate.ts.
import type { Mood } from "./say";
import { askConfirm } from "./dialogs";
import { canDictate, isLocal, listen } from "./dictate";
import { icon } from "./icons";

const ls = (k: string, d: string) => localStorage.getItem(k) ?? d;
const num = (k: string, d: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(ls(k, String(d))) || d));

interface Item { text: string; mood: Mood }
const queue: Item[] = [];
let speaking = false, root: HTMLElement, bubble: HTMLElement, caption: HTMLElement, btn: HTMLButtonElement, hideTimer: ReturnType<typeof setTimeout> | undefined, typeTimer: ReturnType<typeof setInterval> | undefined;

export const isShown = () => ls("kern.voran.on", "1") === "1";
export const isVoiceOn = () => ls("kern.voran.voice", "1") === "1";
export const getRate = () => num("kern.voran.rate", 1, 0.5, 2);
export const getPitch = () => num("kern.voran.pitch", 0.7, 0.2, 2);
export const getVolume = () => num("kern.voran.volume", 1, 0, 1);
export const voiceName = () => ls("kern.voran.voiceName", "");

/** Voces del sistema, las que hablan español primero */
export function voices(): SpeechSynthesisVoice[] {
  const all = window.speechSynthesis?.getVoices?.() ?? [];
  return [...all].sort((a, b) => Number(b.lang.toLowerCase().startsWith("es")) - Number(a.lang.toLowerCase().startsWith("es")) || a.name.localeCompare(b.name));
}
const pickVoice = () => { const v = voices(); return v.find((x) => x.name === voiceName()) ?? v.find((x) => x.lang.toLowerCase().startsWith("es") && x.localService !== false) ?? v.find((x) => x.lang.toLowerCase().startsWith("es")); }; // antes las del equipo que las de internet

function setMood(m: Mood | "idle") { root.dataset.mood = m; }
/** Escribe el texto poco a poco, al ritmo de la voz; quien usa lector de pantalla lo recibe entero de una vez */
function typeOut(text: string, ms: number) {
  clearInterval(typeTimer);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { caption.textContent = text; return; }
  const t0 = performance.now();
  caption.textContent = "";
  typeTimer = setInterval(() => reveal(text, ((performance.now() - t0) / ms) * text.length), 40);
}
/** Nunca retrocede: el temporizador y los avisos de palabra de la voz van por su cuenta */
function reveal(text: string, n: number) {
  if (n > caption.textContent!.length) caption.textContent = text.slice(0, Math.ceil(n));
  caption.scrollTop = caption.scrollHeight;
  if (n >= text.length) clearInterval(typeTimer);
}
function show(text: string, mood: Mood, ms: number) {
  bubble.textContent = text; root.classList.add("vr-open");
  setMood(mood);
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!speaking) { root.classList.remove("vr-open"); setMood("idle"); } }, ms);
}

function next() {
  const it = queue.shift();
  if (!it) { speaking = false; root.classList.remove("vr-speaking"); clearInterval(typeTimer); caption.textContent = bubble.textContent; show(bubble.textContent ?? "", (root.dataset.mood as Mood) ?? "info", 2500); return; }
  const synth = window.speechSynthesis;
  show(it.text, it.mood, Math.max(2800, it.text.length * 70));
  if (!synth || !isVoiceOn() || listening) { speaking = false; typeOut(it.text, 500); setTimeout(() => { if (queue.length && !speaking) next(); }, 1500); return; }
  speaking = true; root.classList.add("vr-speaking");
  typeOut(it.text, (it.text.length * 62) / getRate());
  const u = new SpeechSynthesisUtterance(it.text);
  const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "es-ES";
  u.rate = getRate(); u.pitch = getPitch(); u.volume = getVolume();
  u.onboundary = (e) => reveal(it.text, e.charIndex + (e.charLength || 1));
  u.onend = u.onerror = () => next();
  try { synth.speak(u); } catch { next(); }
}

/** Dice algo: lo escribe en la barra y, si la voz está activada, lo pronuncia */
export function speak(text: string, mood: Mood = "info") {
  if (!root || !isShown() || !text.trim()) return;
  // si se acumulan avisos, los informativos viejos se descartan; los errores se conservan
  while (queue.length >= 3) { const i = queue.findIndex((q) => q.mood !== "error"); queue.splice(i < 0 ? 0 : i, 1); }
  queue.push({ text: text.trim(), mood });
  if (!speaking) next();
}

export function stopSpeaking() { queue.length = 0; try { window.speechSynthesis?.cancel(); } catch {} speaking = false; root?.classList.remove("vr-speaking"); }

export const COLORS: Record<string, string> = { terracota: "", azul: "#4f8cff", verde: "#3fae6a", violeta: "#9a6bff", rosa: "#e0568f", dorado: "#d9a521" };
export const getColor = () => (ls("kern.voran.color", "terracota") in COLORS ? ls("kern.voran.color", "terracota") : "terracota");
const dress = () => { if (!root) return; const c = COLORS[getColor()]; if (c) root.style.setProperty("--vr-accent", c); else root.style.removeProperty("--vr-accent"); };
export const setColor = (n: string) => { localStorage.setItem("kern.voran.color", n); dress(); };

const place = () => { root.hidden = !isShown(); };
const syncBtn = () => { btn.innerHTML = icon(isVoiceOn() ? "volume" : "mute", 17); btn.setAttribute("aria-pressed", String(!isVoiceOn())); btn.title = isVoiceOn() ? "Silenciar la voz" : "Activar la voz"; btn.setAttribute("aria-label", btn.title); root.classList.toggle("vr-muted", !isVoiceOn()); };

export const setShown = (on: boolean) => { localStorage.setItem("kern.voran.on", on ? "1" : "0"); if (!on) { stopSpeaking(); listening?.(); } place(); };
export const setVoiceOn = (on: boolean) => { localStorage.setItem("kern.voran.voice", on ? "1" : "0"); if (!on) stopSpeaking(); syncBtn(); };
export const setVoiceName = (n: string) => localStorage.setItem("kern.voran.voiceName", n);
export const setRate = (n: number) => localStorage.setItem("kern.voran.rate", String(Math.round(Math.min(2, Math.max(0.5, n)) * 10) / 10));
export const setPitch = (n: number) => localStorage.setItem("kern.voran.pitch", String(Math.round(Math.min(2, Math.max(0.2, n)) * 10) / 10));
export const setVolume = (n: number) => localStorage.setItem("kern.voran.volume", String(Math.round(Math.min(1, Math.max(0, n)) * 10) / 10));

// ---------- Dictado ----------
export interface VoiceTarget { id: string; label: string; /** texto del botón */ verb: string; /** null si salió bien; si no, el motivo, y lo dictado se conserva */ send(text: string): Promise<string | null> }
type Targets = (agentFirst: boolean) => VoiceTarget[];
let listening: (() => void) | null = null, starting = false;
let toggleMic: (agentFirst?: boolean) => void = () => {};
/** Empieza o termina de dictar (paleta y botón del micrófono) */
export const dictate = (agentFirst = false) => { if (!isShown()) setShown(true); toggleMic(agentFirst); };

function initMic(bars: HTMLElement[], targets: Targets) {
  const form = document.createElement("form"), input = document.createElement("input"), send = document.createElement("button"), cancel = document.createElement("button"), mic = document.createElement("button"), to = document.createElement("select");
  let list: VoiceTarget[] = [], sending = false;
  const target = () => list.find((t) => t.id === to.value) ?? list[0];
  to.className = "vr-to"; to.setAttribute("aria-label", "Para quién es"); to.title = "Para quién es";
  form.className = "vr-form"; form.hidden = true;
  input.className = "vr-text"; input.setAttribute("aria-label", "Texto dictado"); input.autocomplete = "off";
  send.className = "vr-send"; send.type = "submit";
  cancel.className = "vr-x"; cancel.type = "button"; cancel.innerHTML = icon("close", 15); cancel.title = "Descartar"; cancel.setAttribute("aria-label", "Descartar lo dictado");
  mic.className = "vr-mic"; mic.type = "button";
  form.append(input, to, send, cancel);
  const sync = () => {
    const on = !!listening; mic.innerHTML = icon(on ? "stop" : "mic", 17); mic.title = on ? "Terminar de dictar" : "Dictar: habla y se escribe"; mic.setAttribute("aria-label", mic.title); mic.setAttribute("aria-pressed", String(on));
    root.classList.toggle("vr-listening", on); send.disabled = sending || !input.value.trim(); send.textContent = target()?.verb ?? "Insertar";
    input.placeholder = on ? "Te escucho…" : "Escribe o dicta";
  };
  const close = () => { listening?.(); listening = null; input.value = ""; form.hidden = true; root.classList.remove("vr-form-on"); sync(); };
  const open = (agentFirst: boolean) => {
    list = targets(agentFirst); to.replaceChildren(...list.map((t) => new Option(t.label, t.id)));
    form.hidden = false; root.classList.add("vr-form-on"); sync(); input.focus();
  };
  const fail = (msg: string) => { typeOut(msg, 400); show(msg, "error", 6000); };

  const start = async (agentFirst: boolean) => {
    if (starting) return;
    starting = true;
    try {
      stopSpeaking();
      if (!canDictate()) { // el campo sirve igual con el dictado del sistema operativo
        open(agentFirst);
        const how = /Win/i.test(navigator.userAgent) ? "pulsa Windows + H y habla" : /Mac/i.test(navigator.userAgent) ? "pulsa dos veces la tecla del micrófono (o Fn) y habla" : "ábrela en Chrome, Edge o Safari";
        input.placeholder = `Aquí no hay dictado propio: ${how}`; return;
      }
      const local = await isLocal();
      if (!local && localStorage.getItem("kern.voran.cloud") !== "1") {
        if (!await askConfirm("Para escribir lo que dices, tu navegador envía el audio a su fabricante (Google, Microsoft o Apple). Celyn no lo recibe ni lo guarda.\n\nNo dictes contraseñas. ¿Usar el dictado?")) return;
        localStorage.setItem("kern.voran.cloud", "1");
      }
      open(agentFirst);
      const before = input.value.trim();
      let mine: (() => void) | null = null, ended = false;
      mine = listen(local, {
        text: (done, partial) => { if (form.hidden || (mine && listening !== mine)) return; input.value = [before, (done + partial).trim()].filter(Boolean).join(" "); input.scrollLeft = input.scrollWidth; send.disabled = !input.value.trim(); },
        level: (v) => { root.classList.add("vr-metered"); bars.forEach((b, i) => { const mid = 1 - Math.abs(i / (bars.length - 1) - 0.5) * 1.3; b.style.transform = `scaleY(${Math.max(0.12, v * mid * (0.65 + Math.random() * 0.5))})`; }); },
        end: (error) => {
          ended = true; root.classList.remove("vr-metered"); bars.forEach((b) => (b.style.transform = ""));
          if (listening === mine) listening = null;
          if (form.hidden) return sync();
          sync();
          if (!input.value.trim()) close(); else input.focus();
          if (error) fail(error);
        },
      });
      if (!ended) listening = mine;
      sync();
    } finally { starting = false; }
  };
  toggleMic = (agentFirst = false) => { if (listening) listening(); else void start(agentFirst); };
  to.addEventListener("change", sync);
  mic.addEventListener("click", () => toggleMic());
  cancel.addEventListener("click", close);
  input.addEventListener("input", sync);
  input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") close(); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.replace(/\s+/g, " ").trim(), t = target(); // sin saltos de línea: en la terminal nunca se ejecuta solo
    if (!text || !t || sending) return;
    listening?.(); listening = null; sending = true; sync();
    let error: string | null;
    try { error = await t.send(text); } catch { error = "No se pudo enviar. Lo dictado sigue aquí."; }
    sending = false;
    if (error) { sync(); fail(error); } else close();
  });
  sync();
  return { form, mic };
}

export function initVoran(targets: Targets) {
  root = document.createElement("div");
  root.id = "voran"; root.dataset.mood = "idle"; root.setAttribute("role", "group"); root.setAttribute("aria-label", "Voz");
  const wave = document.createElement("div"); wave.className = "vr-wave"; wave.setAttribute("aria-hidden", "true");
  const bars = Array.from({ length: 21 }, (_, i) => { const b = document.createElement("i"); b.style.animationDelay = `${-((i * 37) % 100) / 100}s`; b.style.animationDuration = `${0.55 + ((i * 29) % 50) / 100}s`; return b; });
  wave.append(...bars);
  caption = document.createElement("div"); caption.className = "vr-cap"; caption.setAttribute("aria-hidden", "true");
  bubble = document.createElement("div"); bubble.className = "vr-bubble"; bubble.setAttribute("role", "status"); bubble.setAttribute("aria-live", "polite");
  btn = document.createElement("button"); btn.className = "vr-body"; btn.type = "button";
  btn.addEventListener("click", () => { setVoiceOn(!isVoiceOn()); if (isVoiceOn()) speak("Voz activada. Aquí estoy.", "ok"); else { typeOut("Voz silenciada. Seguiré avisando por escrito.", 500); show("Voz silenciada. Seguiré avisando por escrito.", "info", 3000); } });
  const { form, mic } = initMic(bars, targets);
  root.append(wave, caption, bubble, form, mic, btn);
  document.body.append(root);
  place(); syncBtn(); dress();
  window.addEventListener("kern:busy", (e) => { root.dataset.busy = (e as CustomEvent<{ on: boolean }>).detail.on ? "1" : "0"; });
  window.addEventListener("kern:say", (e) => { const d = (e as CustomEvent<Item>).detail; speak(d.text, d.mood); });
  // Chrome carga las voces de forma asíncrona
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => {});
  window.addEventListener("beforeunload", () => { stopSpeaking(); listening?.(); });
}
